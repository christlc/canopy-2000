import { smoothNoise2D } from './prng';
import { DIFFICULTY_PROFILES, GRID_SIZE, type FiscalDifficulty, type MapPresetId, type WorldState } from './types';
import { applyToolToTile, CARDINAL_DIRS, createEmptyWorld, idxOf, inBounds, isTileInOwnedParcel } from './world';
import { recomputeFlowGraph } from './systems/hydrology';
import { refreshDerivedSystems, stepSimulation } from './engine';

function generateTerracedElevation(
  world: WorldState,
  preset: Exclude<MapPresetId, 'demo_city'>
): void {
  const { size, seed, elevation } = world;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = idxOf(x, y, size);
      const nx = x / size;
      const ny = y / size;

      const n1 = smoothNoise2D(x * 0.14, y * 0.14, seed);
      const n2 = smoothNoise2D(x * 0.28, y * 0.28, seed + 51) * 0.45;
      const n = n1 * 0.72 + n2 * 0.28;

      if (preset === 'river_delta') {
        // Winding diagonal river cutting across a valley with a generous buildable south bank inside the starting parcel
        const riverCenter = 0.43 + Math.sin(nx * Math.PI * 2.1 + 0.5) * 0.12;
        const distRiver = Math.abs(ny - riverCenter);
        if (distRiver < 0.055) {
          elevation[idx] = 0;
        } else {
          const ridge = Math.pow(Math.min(1, (distRiver - 0.055) / 0.4), 1.15);
          const h = ridge * 3.1 + n * 1.65;
          elevation[idx] = Math.max(1, Math.min(4, Math.floor(h) + 1));
        }
      } else if (preset === 'coastal_bay') {
        // Curved southern harbor bay dipping into the southern edge of the starting center parcel
        // so Coastal Bay starts with live waterfront for Ferries, Wetlands & Offshore Wind on Day 1
        const bayCurve = 0.59 + Math.abs(nx - 0.5) * 0.24 - Math.sin(nx * Math.PI) * 0.04;
        if (ny > bayCurve) {
          elevation[idx] = 0;
        } else {
          const inland = Math.max(0, (bayCurve - ny) / 0.58);
          const h = inland * 3.1 + n * 1.45;
          elevation[idx] = Math.max(1, Math.min(4, Math.floor(h) + 1));
        }
      } else {
        // Twin Ridge Basin: elevated plateaus on West & East, river/basin in middle
        const distCenter = Math.abs(nx - 0.5);
        if (distCenter < 0.07 && ny > 0.12 && ny < 0.88) {
          elevation[idx] = 0;
        } else {
          const ridge = Math.pow(Math.min(1, distCenter / 0.45), 1.25);
          const h = ridge * 3.4 + n * 1.4;
          elevation[idx] = Math.max(1, Math.min(5, Math.floor(h) + 1));
        }
      }
    }
  }

  // Smooth isolated 1-tile spikes for crisp SC2000-like buildable terraces
  const smoothed = new Uint8Array(elevation);
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const idx = idxOf(x, y, size);
      if (elevation[idx] === 0) continue;
      const neighbors = [
        elevation[idxOf(x - 1, y, size)],
        elevation[idxOf(x + 1, y, size)],
        elevation[idxOf(x, y - 1, size)],
        elevation[idxOf(x, y + 1, size)],
      ];
      const sameOrHigher = neighbors.filter((e) => e >= elevation[idx]).length;
      if (sameOrHigher === 0) {
        smoothed[idx] = Math.max(1, elevation[idx] - 1);
      }
    }
  }
  elevation.set(smoothed);
}

/**
 * Populates Veridia Bay — a vibrant, playable showcase eco-city with a grass-track
 * tram spine, protected bike greenways, last-mile bike hubs, coastal wetlands,
 * upland sponge parks + retention pond, ridge wind turbines, solar + batteries,
 * and organically developed neighborhoods.
 */
function populateDemoCity(world: WorldState): void {
  const { size } = world;
  const place = (x: number, y: number, tool: Parameters<typeof applyToolToTile>[3]) => {
    if (!inBounds(x, y, size)) return;
    applyToolToTile(world, x, y, tool, { free: true });
  };

  // Sculpt a clean coastal amphitheater for the demo showcase
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = idxOf(x, y, size);
      const wave = Math.sin((x / size) * Math.PI * 1.3) * 2.2;
      if (y >= 25 + Math.round(wave * 0.6)) {
        world.elevation[idx] = 0; // Southern bay
      } else if (y >= 19) {
        world.elevation[idx] = 1; // Waterfront terrace
      } else if (y >= 11) {
        world.elevation[idx] = 2; // Mid-city terrace
      } else if (y >= 6) {
        world.elevation[idx] = 3; // Upper hill terrace
      } else {
        world.elevation[idx] = 4; // Wind-rich northern ridge
      }
    }
  }

  // East-West Grass-Track Tram Spine along y = 15
  for (let x = 5; x <= 26; x++) {
    place(x, 15, 'tram_avenue');
  }
  place(8, 15, 'tram_stop');
  place(15, 15, 'tram_stop');
  place(23, 15, 'tram_stop');

  // Last-Mile Bike Hubs paired beside Tram Stops & Metro!
  place(8, 14, 'bike_hub');
  place(23, 14, 'bike_hub');

  // Two Metro Stations connecting Waterfront Hub & Uptown Ridge
  place(15, 14, 'metro_station');
  place(15, 21, 'metro_station');
  place(16, 21, 'bike_hub');

  // Protected Bike Greenways (North-South shaded corridors)
  for (let y = 9; y <= 23; y++) {
    if (y !== 15) {
      place(8, y, 'bike_greenway');
      place(19, y, 'bike_greenway');
    }
  }
  for (let x = 6; x <= 25; x++) {
    if (x !== 8 && x !== 15 && x !== 19 && x !== 23) {
      place(x, 11, 'bike_greenway');
    }
  }

  // Complete Streets (for Eco-Industry freight & deliveries)
  for (let x = 5; x <= 26; x++) {
    if (x !== 8 && x !== 15 && x !== 19) {
      place(x, 20, 'complete_street');
    }
  }
  for (let y = 12; y <= 23; y++) {
    if (y !== 15) {
      place(12, y, 'complete_street');
      place(23, y, 'complete_street');
    }
  }

  // Pedestrian Plazas forming a lively walkable town square
  for (let x = 13; x <= 18; x++) {
    place(x, 16, 'pedestrian_plaza');
  }
  place(15, 17, 'pedestrian_plaza');
  place(16, 17, 'pedestrian_plaza');

  // Zones: Commercial & Civic Hub around central Tram + Metro + Plaza
  for (let x = 13; x <= 18; x++) {
    if (x !== 15 && x !== 16) place(x, 17, 'commercial_hub');
    place(x, 18, 'commercial_hub');
  }
  place(14, 14, 'commercial_hub');
  place(16, 14, 'commercial_hub');
  place(17, 14, 'commercial_hub');

  // Mixed-Use Neighborhoods flanking the Tram & Bikeways
  const mixedCoords: Array<[number, number]> = [
    [9, 14], [10, 14], [11, 14], [9, 16], [10, 16], [11, 16],
    [13, 13], [14, 13], [15, 13], [16, 13], [17, 13], [18, 13],
    [20, 14], [21, 14], [22, 14], [20, 16], [21, 16], [22, 16],
    [13, 21], [14, 21], [17, 21], [18, 21],
  ];
  for (const [x, y] of mixedCoords) {
    place(x, y, 'mixed_use');
  }

  // Green Residential Garden Quarters on shaded terraces
  const resCoords: Array<[number, number]> = [
    [6, 12], [7, 12], [9, 12], [10, 12], [11, 12],
    [6, 13], [7, 13], [9, 13], [10, 13], [11, 13],
    [6, 16], [7, 16], [6, 17], [7, 17], [9, 17], [10, 17],
    [20, 12], [21, 12], [22, 12], [20, 13], [21, 13], [22, 13],
    [13, 10], [14, 10], [15, 10], [16, 10], [17, 10], [18, 10],
  ];
  for (const [x, y] of resCoords) {
    place(x, y, 'green_res');
  }

  // Eco-Industry & Cargo-Bike Makers District on the Eastern Freight Street
  const indCoords: Array<[number, number]> = [
    [24, 17], [25, 17], [24, 18], [25, 18], [24, 19], [25, 19],
    [24, 21], [25, 21], [24, 22], [25, 22],
  ];
  for (const [x, y] of indCoords) {
    place(x, y, 'eco_industry');
  }

  // Climate & Sponge City Infrastructure: Upland Sponge Parks + Retention Ponds + Coastal Wetlands
  const parkCoords: Array<[number, number]> = [
    [10, 9], [11, 9], [16, 9], [17, 9], [21, 9],
    [11, 17], [20, 17], [10, 19], [18, 19], [21, 19],
  ];
  for (const [x, y] of parkCoords) {
    place(x, y, 'sponge_park');
  }
  place(13, 19, 'retention_pond');
  place(14, 19, 'retention_pond');
  place(16, 19, 'retention_pond');
  place(22, 19, 'retention_pond');
  place(9, 10, 'retention_pond');
  place(19, 10, 'retention_pond');

  // Living Coastal Wetlands & Bayfront Electric Ferry Piers along the exact curved shoreline
  for (let x = 7; x <= 24; x++) {
    const wave = Math.sin((x / size) * Math.PI * 1.3) * 2.2;
    const waterY = 25 + Math.round(wave * 0.6);
    const shoreLandY = waterY - 1;
    if (x === 9 || x === 21) {
      place(x, shoreLandY, 'ferry_pier');
      // Link pier up to the waterfront bikeway/promenade
      for (let py = 23; py < shoreLandY; py++) {
        place(x, py, 'pedestrian_plaza');
      }
    } else if (x % 3 !== 0) {
      place(x, shoreLandY, 'wetland');
    } else {
      place(x, shoreLandY, 'sponge_park');
    }
  }

  // Extend East Tram Spine to Map Edge as a Regional Neighbor Rail Link!
  for (let x = 27; x < size; x++) {
    place(x, 15, 'tram_avenue');
  }
  // Electric Bus Stop on Southern Complete Street
  place(21, 20, 'bus_stop');

  // Eco-Civic Services (Cooling Clinic, Library/Eco-School, Resilience Depot) & District Cooling
  place(18, 14, 'district_cooling');
  place(12, 16, 'civic_school');
  place(19, 13, 'cooling_clinic');
  place(22, 18, 'resilience_depot');

  // Clean Energy Microgrid: Wind Turbines on the Northern Ridge + Solar Arrays + Grid Batteries
  // Sized so Veridia Bay rides cleanly through normal nights while still feeling heatwave/storm load
  for (const wx of [6, 9, 12, 15, 18, 21, 24, 27]) {
    place(wx, 3, 'wind_turbine');
  }
  for (const wx of [5, 8, 11, 17, 22, 25]) {
    place(wx, 5, 'wind_turbine');
  }

  for (const sx of [8, 9, 10, 11, 12, 13, 14, 15]) {
    place(sx, 7, 'solar_array');
  }
  for (const bx of [18, 19, 20, 21, 22]) {
    place(bx, 7, 'battery_bank');
  }

  // Enable signature green ordinances on the showcase city
  world.ordinances.canopy_protection = true;
  world.ordinances.cool_roofs = true;
  world.ordinances.smart_microgrid = true;
  world.metrics.batteryStoredMWh = 2200;

  // Give starter buildings organic Tiers 1..3 so the showcase starts alive immediately
  recomputeFlowGraph(world);
  for (let i = 0; i < world.tiles.length; i++) {
    const t = world.tiles[i];
    if (t.zone === 'commercial_hub') {
      t.tier = t.variant % 2 === 0 ? 3 : 2;
    } else if (t.zone === 'mixed_use') {
      t.tier = t.variant % 2 === 0 ? 3 : 2;
    } else if (t.zone === 'green_res') {
      t.tier = t.variant % 2 === 0 ? 2 : 1;
    } else if (t.zone === 'eco_industry') {
      t.tier = 2;
    }
  }

  // Run 4 warm-up ticks so all fields, corridors, demand, and advisors are 100% live
  for (let k = 0; k < 4; k++) {
    stepSimulation(world);
  }
  world.metrics.treasury = 5400;
  world.metrics.batteryStoredMWh = 2200;
  world.sandboxMode = true;
  world.ownedParcels = Array(9).fill(true);
  world.milestoneTier = 5;
  world.unlockedLandmarks = [
    'mayors_hall',
    'botanical_conservatory',
    'grand_mobility_hub',
    'offshore_tidal_array',
  ];
  world.districts = [
    { id: 'd_core', x: 15, y: 14, name: 'Veridia Core' },
    { id: 'd_bay', x: 15, y: 22, name: 'Bayfront Promenade' },
    { id: 'd_makers', x: 24, y: 19, name: 'Makers Quarter' },
    { id: 'd_ridge', x: 14, y: 4, name: 'Wind Ridge' },
  ];
  world.clock.tick = 0;
  world.clock.hour = 10;
  world.clock.day = 1;
  world.clock.season = 'summer';
  world.history = []; // Reset warmup snapshots so chart begins cleanly on Summer D1 (SU D1)
  refreshDerivedSystems(world, false);
}

export interface PresetOptions {
  allParcelsOpen?: boolean;
  sandboxMode?: boolean;
  difficulty?: FiscalDifficulty;
  terraformMode?: boolean;
}

export function createWorldFromPreset(
  preset: MapPresetId,
  seed: number = 2042,
  size: number = GRID_SIZE,
  options?: PresetOptions
): WorldState {
  const cityNames: Record<MapPresetId, string> = {
    demo_city: 'Veridia Bay',
    river_delta: 'River Delta Valley',
    coastal_bay: 'Coastal Terrace Bay',
    twin_ridge: 'Twin Ridge Basin',
  };

  const difficulty: FiscalDifficulty = options?.difficulty ?? 'standard';
  const profile = DIFFICULTY_PROFILES[difficulty];
  const effectiveSize = preset === 'demo_city' ? GRID_SIZE : size;
  const world = createEmptyWorld(preset, seed, effectiveSize, cityNames[preset]);
  world.difficulty = difficulty;

  if (preset === 'demo_city') {
    populateDemoCity(world);
    // Seed a natural SimCity 4 social-class geography:
    // - Makers Quarter & western/northern terrace cottages start § Working (affordable workforce!)
    // - Midtown Mixed-Use & central avenues form a harmonious §§ Middle-Income buffer
    // - Scenic Bayfront Promenade & central Tier-3/4 commercial hubs start §§§ Affluent
    for (let i = 0; i < world.tiles.length; i++) {
      const t = world.tiles[i];
      if (t.zone === 'none' || t.tier <= 0) continue;
      const x = i % world.size;
      const y = Math.floor(i / world.size);
      if (t.zone === 'eco_industry') {
        t.wealth = t.tier >= 3 ? 3 : t.tier === 2 ? 2 : 1;
      } else if (t.zone === 'commercial_hub') {
        t.wealth = t.tier >= 3 && x >= 15 && x <= 18 ? 3 : 2;
      } else if (t.zone === 'green_res') {
        // Outer green residential & western/northern/Makers-edge terraces keep affordable § working-class housing
        if (x <= 12 || y <= 13 || x >= 20) {
          t.wealth = 1;
          // Protect Veridia Bay's historic western & Makers-edge co-op cottages with Affordable (§) Covenants
          if (x <= 7 || (x >= 20 && y <= 13)) {
            t.affordableLock = true;
          }
        } else {
          t.wealth = 2;
        }
      } else if (t.zone === 'mixed_use') {
        // Bayfront Promenade (y >= 20) starts §§§; Makers-edge outer mixed-use keeps § affordable; central midtown is §§ bridge
        if (y >= 20 && x >= 13 && x <= 18) {
          t.wealth = 3;
        } else if (x >= 20 || x <= 11) {
          t.wealth = 1;
        } else {
          t.wealth = 2;
        }
      }
      t.gentrifyProgress = 0;
      t.dilapidated = false;
    }
    world.difficulty = difficulty;
    world.terraformMode = false;
    world.metrics.treasury = profile.demoTreasury;
    if (options?.sandboxMode !== undefined) {
      world.sandboxMode = options.sandboxMode;
    }
    refreshDerivedSystems(world, false);
    return world;
  }

  generateTerracedElevation(world, preset);
  recomputeFlowGraph(world);

  // Career progression on fresh maps unless Sandbox is enabled; 48x48 uses 3x3 expansion parcels
  world.sandboxMode = options?.sandboxMode ?? false;
  world.metrics.treasury = profile.startingTreasury;
  world.milestoneTier = world.sandboxMode ? 5 : 1;
  if (world.sandboxMode) {
    world.unlockedLandmarks = [
      'mayors_hall',
      'botanical_conservatory',
      'grand_mobility_hub',
      'offshore_tidal_array',
      'eco_arcology',
    ];
    world.metrics.arcologyUnlocked = true;
  }

  const openAll = options?.allParcelsOpen ?? (effectiveSize <= 32);
  world.ownedParcels = openAll
    ? Array(9).fill(true)
    : [false, false, false, false, true, false, false, false, false];

  // Place starter Wind Turbine + Grid Battery on a visible elevated terrace inside the central owned parcel
  const cx = Math.floor(effectiveSize / 2);
  const cy = Math.floor(effectiveSize / 2);
  const searchRadius = effectiveSize >= 64 ? 10 : effectiveSize >= 48 ? 7 : 9;
  let bestIdx = -1;
  let bestScore = -Infinity;
  for (let y = 3; y < effectiveSize - 3; y++) {
    for (let x = 3; x < effectiveSize - 3; x++) {
      if (!isTileInOwnedParcel(world, x, y)) continue;
      const idx = idxOf(x, y, effectiveSize);
      const elev = world.elevation[idx];
      if (elev === 0) continue;
      const dist = Math.hypot(x - cx, y - cy);
      if (dist > searchRadius) continue;
      const hasOwnedNeighbor = CARDINAL_DIRS.some(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        return inBounds(nx, ny, effectiveSize) && isTileInOwnedParcel(world, nx, ny) && world.elevation[idxOf(nx, ny, effectiveSize)] > 0;
      });
      const score = elev * 10 - dist * 0.8 + (hasOwnedNeighbor ? 4 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
  }
  if (bestIdx >= 0) {
    const rx = bestIdx % effectiveSize;
    const ry = Math.floor(bestIdx / effectiveSize);
    applyToolToTile(world, rx, ry, 'wind_turbine', { free: true });
    for (const [dx, dy] of CARDINAL_DIRS) {
      const bx = rx + dx;
      const by = ry + dy;
      if (
        inBounds(bx, by, effectiveSize) &&
        isTileInOwnedParcel(world, bx, by) &&
        world.elevation[idxOf(bx, by, effectiveSize)] > 0
      ) {
        applyToolToTile(world, bx, by, 'battery_bank', { free: true });
        world.metrics.batteryStoredMWh = 220;
        break;
      }
    }
  }

  // Enable Pre-Founding Terrain Sculptor mode AFTER starter infrastructure so applyToolToTile doesn't auto-clear it
  world.terraformMode = options?.terraformMode ?? false;

  // Always start fresh blank maps in crisp morning daylight (09:00) with a seasonal spring forecast
  world.clock.tick = 0;
  world.clock.hour = 9;
  world.clock.day = 1;
  world.clock.season = 'spring';
  world.forecast = {
    event: 'cloudburst',
    daysUntil: 4,
    durationDays: 1,
    label: 'Spring Cloudburst',
  };
  world.history = [];
  refreshDerivedSystems(world, false);
  return world;
}
