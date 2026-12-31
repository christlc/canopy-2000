import {
  DIFFICULTY_PROFILES,
  GRID_SIZE,
  INFRA_TYPES,
  NETWORK_TYPES,
  TOOL_CATALOG,
  ZONE_TYPES,
  type FiscalDifficulty,
  type FiscalStatus,
  type InfraType,
  type MapPresetId,
  type NetworkType,
  type OrdinanceId,
  type TileEntity,
  type ToolId,
  type WorldState,
  type ZoneType,
} from './types';
import { hash2D } from './prng';

export function idxOf(x: number, y: number, size: number = GRID_SIZE): number {
  return y * size + x;
}

export function coordsOf(idx: number, size: number = GRID_SIZE): { x: number; y: number } {
  return { x: idx % size, y: Math.floor(idx / size) };
}

export function inBounds(x: number, y: number, size: number = GRID_SIZE): boolean {
  return x >= 0 && y >= 0 && x < size && y < size;
}

export const CARDINAL_DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export const ALL_8_DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

export function createEmptyTile(x: number, y: number, seed: number): TileEntity {
  return {
    zone: 'none',
    tier: 0,
    growthProgress: 0,
    network: 'none',
    infra: 'none',
    population: 0,
    jobs: 0,
    powered: true,
    flooded: false,
    floodedTicks: 0,
    variant: Math.floor(hash2D(x, y, seed + 91) * 4),
    heightCap: 4,
    bottleneck: 'Natural permeable earth',
  };
}

export function createEmptyWorld(
  mapPreset: MapPresetId,
  seed: number,
  size: number = GRID_SIZE,
  cityName: string = 'Veridia Bay'
): WorldState {
  const count = size * size;
  const tiles: TileEntity[] = new Array(count);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      tiles[y * size + x] = createEmptyTile(x, y, seed);
    }
  }

  const ordinances: Record<OrdinanceId, boolean> = {
    cool_roofs: false,
    bike_rebate: false,
    congestion_pricing: false,
    free_transit: false,
    canopy_protection: false,
    smart_microgrid: false,
    community_land_trust: false,
    rent_stabilization: false,
    luxury_levy: false,
  };

  return {
    size,
    seed,
    mapPreset,
    cityName,
    clock: {
      tick: 0,
      hour: 9,
      day: 1,
      season: 'spring',
      year: 2026,
    },
    activeEvent: 'clear',
    eventTicksRemaining: 0,
    forecast: {
      event: 'heatwave',
      daysUntil: 4,
      durationDays: 2,
      label: 'Early Summer Heatwave',
    },
    ordinances,
    metrics: {
      population: 0,
      jobs: 0,
      treasury: DIFFICULTY_PROFILES.standard.startingTreasury,
      monthlyIncome: 0,
      monthlyUpkeep: 0,
      netCashflow: 0,
      bondDebt: 0,
      bondPayment: 0,
      transitFunding: 100,
      civicFunding: 100,
      regionalConnections: 0,
      taxRates: {
        green_res: 8,
        mixed_use: 8,
        commercial_hub: 9,
        eco_industry: 8,
      },
      wealthTaxRates: {
        low: 8,
        mid: 8,
        high: 9,
      },
      wealthPop: { low: 0, mid: 0, high: 0 },
      wealthJobs: { low: 0, mid: 0, high: 0 },
      wealthDemand: { low: 65, mid: 55, high: 30 },
      affordabilityScore: 82,
      rentPressure: 25,
      demand: {
        green_res: 65,
        mixed_use: 75,
        commercial_hub: 45,
        eco_industry: 50,
      },
      ambientTempC: 23,
      avgCityTempC: 23,
      maxCityTempC: 24,
      rainfallMmHr: 0,
      floodedTiles: 0,
      spongeCapacityPct: 100,
      walkPct: 45,
      bikePct: 30,
      transitPct: 15,
      carPct: 10,
      avgReach15Min: 0,
      congestedStreets: 0,
      crowdedStops: 0,
      powerDemandMW: 0,
      powerGenMW: 0,
      solarGenMW: 0,
      windGenMW: 0,
      rooftopSolarMW: 0,
      batteryStoredMWh: 0,
      batteryCapMWh: 0,
      gridChargePct: 100,
      cleanEnergyPct: 100,
      brownoutRatio: 0,
      resilienceScore: 80,
      happinessScore: 78,
      arcologyUnlocked: false,
    },
    ownedParcels: Array(9).fill(true),
    sandboxMode: true,
    difficulty: 'standard',
    terraformMode: false,
    deficitStrikes: 0,
    fiscalStatus: 'healthy',
    milestoneTier: 1,
    unlockedLandmarks: [],
    connectedNeighbors: { north: false, east: false, south: false, west: false },
    tradeContracts: {
      power_export: false,
      rail_pact: false,
      flood_mutual_aid: false,
      eco_freight: false,
    },
    activeDilemma: null,
    dilemmaCooldownTicks: 48,
    dilemmaHistory: [],
    annualReports: [],
    unreadReport: null,
    scenario: null,
    elevation: new Uint8Array(count).fill(1),
    heatOffset: new Float32Array(count),
    tileTemp: new Float32Array(count).fill(23),
    thermalComfort: new Float32Array(count).fill(0.9),
    permeability: new Float32Array(count).fill(0.75),
    waterDepth: new Float32Array(count),
    retentionFill: new Float32Array(count),
    flowDownIdx: new Int32Array(count).fill(-1),
    flowAccumulation: new Float32Array(count).fill(1),
    walkScore: new Float32Array(count),
    bikeScore: new Float32Array(count),
    transitScore: new Float32Array(count),
    reach15Min: new Float32Array(count),
    customerAccess: new Float32Array(count),
    reachableShoppers: new Float32Array(count),
    jobAccess: new Float32Array(count),
    reachableJobs: new Float32Array(count),
    serviceAccess: new Float32Array(count),
    freightAccess: new Float32Array(count),
    workerAccess: new Float32Array(count),
    goodsAccess: new Float32Array(count),
    clinicAccess: new Float32Array(count),
    schoolAccess: new Float32Array(count),
    depotAccess: new Float32Array(count),
    landValue: new Float32Array(count).fill(50),
    gentrificationRisk: new Float32Array(count),
    neighborWealthFriction: new Float32Array(count),
    streetTraffic: new Float32Array(count),
    freightTraffic: new Float32Array(count),
    tramFreightLoad: new Float32Array(count),
    stopRidership: new Float32Array(count),
    stopCapacity: new Float32Array(count),
    tiles,
    corridors: [],
    advisors: [],
    citizenFeed: [],
    history: [],
    districts: [],
  };
}

export const PARCEL_GRID = 3;

export function parcelCoordsOf(world: WorldState, x: number, y: number): { px: number; py: number; pIdx: number } {
  const span = world.size / PARCEL_GRID;
  const px = Math.max(0, Math.min(PARCEL_GRID - 1, Math.floor(x / span)));
  const py = Math.max(0, Math.min(PARCEL_GRID - 1, Math.floor(y / span)));
  return { px, py, pIdx: py * PARCEL_GRID + px };
}

export function isTileInOwnedParcel(world: WorldState, x: number, y: number): boolean {
  if (!world.ownedParcels || world.ownedParcels.length < 9) return true;
  const { pIdx } = parcelCoordsOf(world, x, y);
  return world.ownedParcels[pIdx] !== false;
}

export function getParcelPrice(world: WorldState): number {
  if (world.sandboxMode) return 0;
  const ownedCount = world.ownedParcels.filter(Boolean).length;
  const base = 1500 + Math.max(0, ownedCount - 1) * 450;
  const mult = DIFFICULTY_PROFILES[world.difficulty ?? 'standard'].parcelMult;
  return Math.round((base * mult) / 25) * 25;
}

export function buyParcel(world: WorldState, px: number, py: number): { bought: boolean; cost: number; reason?: string } {
  if (px < 0 || py < 0 || px >= PARCEL_GRID || py >= PARCEL_GRID) {
    return { bought: false, cost: 0, reason: 'Invalid parcel' };
  }
  const pIdx = py * PARCEL_GRID + px;
  if (world.ownedParcels[pIdx]) {
    return { bought: false, cost: 0, reason: 'Parcel already owned' };
  }
  const cost = getParcelPrice(world);
  if (!world.sandboxMode && world.metrics.treasury < cost) {
    return { bought: false, cost, reason: `Needs §${cost.toLocaleString()} to buy expansion parcel` };
  }
  world.metrics.treasury -= cost;
  world.ownedParcels[pIdx] = true;
  return { bought: true, cost };
}

const TOOL_UNLOCK_TIER: Partial<Record<Exclude<ToolId, 'none'>, { tier: number; label: string }>> = {
  tram_avenue: { tier: 2, label: 'Tier 2: Eco-Town (250 Pop)' },
  tram_stop: { tier: 2, label: 'Tier 2: Eco-Town (250 Pop)' },
  ferry_pier: { tier: 2, label: 'Tier 2: Eco-Town (250 Pop)' },
  civic_school: { tier: 2, label: 'Tier 2: Eco-Town (250 Pop)' },
  geothermal_plant: { tier: 2, label: 'Tier 2: Eco-Town (250 Pop)' },
  metro_station: { tier: 3, label: 'Tier 3: Transit Hub (650 Pop)' },
  district_cooling: { tier: 3, label: 'Tier 3: Transit Hub (650 Pop)' },
};

const LANDMARK_UNLOCK_INFO: Partial<Record<Exclude<InfraType, 'none'>, string>> = {
  mayors_hall: 'Tier 1: Garden Settlement (80 Pop)',
  botanical_conservatory: 'Tier 2: Eco-Town (250 Pop)',
  grand_mobility_hub: 'Tier 3: Transit Hub (650 Pop, 62% Green)',
  offshore_tidal_array: 'Tier 4: Sponge City (1,200 Pop, 68 Resil)',
  eco_arcology: 'Tier 5: Climate Metropolis (2,200 Pop)',
};

export function getToolLockReason(world: WorldState, tool: Exclude<ToolId, 'none'>): string | null {
  if (world.sandboxMode) {
    return null;
  }
  const landmarkReq = LANDMARK_UNLOCK_INFO[tool as Exclude<InfraType, 'none'>];
  if (landmarkReq) {
    const unlocked =
      world.unlockedLandmarks.includes(tool as Exclude<InfraType, 'none'>) ||
      (tool === 'eco_arcology' && world.metrics.arcologyUnlocked);
    return unlocked ? null : `Unlocks at ${landmarkReq}`;
  }
  const coreGate = TOOL_UNLOCK_TIER[tool];
  if (coreGate && world.milestoneTier < coreGate.tier) {
    return `Unlocks at ${coreGate.label}`;
  }
  return null;
}

export function isZoneTool(tool: ToolId): tool is Exclude<ZoneType, 'none'> {
  return (ZONE_TYPES as string[]).includes(tool);
}

export function isNetworkTool(tool: ToolId): tool is Exclude<NetworkType, 'none'> {
  return (NETWORK_TYPES as string[]).includes(tool);
}

export function isInfraTool(tool: ToolId): tool is Exclude<InfraType, 'none'> {
  return (INFRA_TYPES as string[]).includes(tool);
}

export interface ToolApplyResult {
  changed: boolean;
  terrainChanged: boolean;
  cost: number;
  reason?: string;
}

export interface ToolValidation {
  valid: boolean;
  reason?: string;
  cost: number;
}

function hasAdjacentElevation(
  world: WorldState,
  x: number,
  y: number,
  predicate: (elev: number) => boolean
): boolean {
  for (const [dx, dy] of CARDINAL_DIRS) {
    if (inBounds(x + dx, y + dy, world.size)) {
      if (predicate(world.elevation[idxOf(x + dx, y + dy, world.size)])) {
        return true;
      }
    }
  }
  return false;
}

export const BRIDGE_COST_MULT: Record<Exclude<NetworkType, 'none'>, number> = {
  pedestrian_plaza: 2.0,
  bike_greenway: 2.2,
  complete_street: 3.0,
  tram_avenue: 3.2,
};

export const BRIDGE_UPKEEP_MULT = 1.75;

/**
 * Computes the tile-specific construction cost for a tool, including water bridge multipliers.
 */
export function getToolTileCost(
  world: WorldState,
  x: number,
  y: number,
  tool: Exclude<ToolId, 'none'>
): number {
  const base = TOOL_CATALOG[tool].cost;
  if (!inBounds(x, y, world.size)) {
    return base;
  }
  const isWater = world.elevation[idxOf(x, y, world.size)] === 0;
  if (isWater && tool === 'wind_turbine') {
    return 280; // Offshore marine monopile foundation
  }
  if (!isNetworkTool(tool)) {
    return base;
  }
  if (isWater) {
    return Math.round(base * BRIDGE_COST_MULT[tool]);
  }
  return base;
}

/**
 * Pure side-effect-free placement validator used both by the 3D red/green cursor ghost
 * and by applyToolToTile so players always know WHY a tile can or cannot be built on.
 */
export function validateToolPlacement(
  world: WorldState,
  x: number,
  y: number,
  tool: Exclude<ToolId, 'none'>,
  options?: { heightCapValue?: number; free?: boolean }
): ToolValidation {
  if (!inBounds(x, y, world.size)) {
    return { valid: false, cost: 0, reason: 'Out of map bounds' };
  }
  if (tool === 'inspect') {
    return { valid: true, cost: 0 };
  }

  const free = options?.free ?? false;
  const isTerraformTool = tool === 'raise_terrain' || tool === 'lower_terrain';
  const freeTerraform = Boolean(world.terraformMode) && isTerraformTool;

  if (!freeTerraform && !isTileInOwnedParcel(world, x, y)) {
    return {
      valid: false,
      cost: 0,
      reason: `Outside owned parcel — click to expand (§${getParcelPrice(world).toLocaleString()})`,
    };
  }

  const idx = idxOf(x, y, world.size);
  const tile = world.tiles[idx];
  const elev = world.elevation[idx];
  const cost = free || freeTerraform ? 0 : getToolTileCost(world, x, y, tool);

  if (!free && !freeTerraform) {
    const lockReason = getToolLockReason(world, tool);
    if (lockReason) {
      return { valid: false, cost, reason: lockReason };
    }
    if (world.fiscalStatus === 'receivership' && cost > 0 && tool !== 'bulldoze') {
      return {
        valid: false,
        cost,
        reason: 'Municipal Receivership — cut funding/ordinances or raise taxes until treasury ≥ §0',
      };
    }
  }

  if (!free && !freeTerraform && world.metrics.treasury < cost) {
    return { valid: false, cost, reason: `Insufficient funds (needs §${cost})` };
  }

  if (tool === 'height_cap') {
    if (elev === 0) return { valid: false, cost: 0, reason: 'Apply Height Cap on land tiles' };
    return { valid: true, cost: 0 };
  }
  if (tool === 'affordable_covenant') {
    if (tile.zone !== 'green_res' && tile.zone !== 'mixed_use') {
      return { valid: false, cost: 0, reason: 'Apply Affordable Covenant on Green Res or Mixed-Use lots' };
    }
    return { valid: true, cost: 0 };
  }
  if (tool === 'raise_terrain') {
    if (elev >= 5) return { valid: false, cost: 0, reason: 'Maximum terrace height (L5) reached' };
    return { valid: true, cost };
  }
  if (tool === 'lower_terrain') {
    if (elev <= 0) return { valid: false, cost: 0, reason: 'Already at water level' };
    return { valid: true, cost };
  }
  if (tool === 'bulldoze') {
    if (tile.zone === 'none' && tile.network === 'none' && tile.infra === 'none') {
      return { valid: false, cost: 0, reason: 'Nothing to clear here' };
    }
    return { valid: true, cost };
  }

  if (tool === 'offshore_tidal_array') {
    const isWater = elev === 0;
    const isShoreLand = elev === 1 && hasAdjacentElevation(world, x, y, (e) => e === 0);
    if (!isWater && !isShoreLand) {
      return { valid: false, cost, reason: 'Place Offshore Tidal Array in coastal water or shoreline' };
    }
    return { valid: true, cost };
  }

  if (tool === 'ferry_pier') {
    const isShoreWater = elev === 0 && hasAdjacentElevation(world, x, y, (e) => e > 0);
    const isShoreLand = elev === 1 && hasAdjacentElevation(world, x, y, (e) => e === 0);
    if (!isShoreWater && !isShoreLand) {
      return { valid: false, cost, reason: 'Place Ferry Pier along bay or river shoreline' };
    }
    return { valid: true, cost };
  }

  if (tool === 'wetland' || tool === 'seawall') {
    if (elev === 0) {
      if (!hasAdjacentElevation(world, x, y, (e) => e > 0)) {
        return { valid: false, cost, reason: 'Place wetlands/seawalls along coastal shoreline' };
      }
      return { valid: true, cost };
    }
    if (elev === 1 && hasAdjacentElevation(world, x, y, (e) => e === 0)) {
      return { valid: true, cost };
    }
    return { valid: false, cost, reason: 'Must border coastal or river water' };
  }

  if (elev === 0) {
    if (isNetworkTool(tool) || tool === 'wind_turbine') {
      return { valid: true, cost }; // Bridges & Offshore Wind turbines allowed on water!
    }
    return { valid: false, cost, reason: 'Cannot build on water (use Wind Turbine, Ferry Pier, or Raise Terrace)' };
  }

  // Prevent unnatural sheer-cliff road snapping across 2+ terrace drops (Δelev = 1 auto-ramps cleanly!)
  if (isNetworkTool(tool) || tool === 'bus_stop' || tool === 'tram_stop') {
    for (const [dx, dy] of CARDINAL_DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(nx, ny, world.size)) continue;
      const nIdx = idxOf(nx, ny, world.size);
      const ne = world.elevation[nIdx];
      const nt = world.tiles[nIdx];
      if (ne > 0 && nt.network !== 'none' && Math.abs(ne - elev) >= 2) {
        return {
          valid: false,
          cost: 0,
          reason: 'Slope too steep (2+ terraces) — grade terrain with Raise/Lower first',
        };
      }
    }
  }

  // Require Bus Stops to sit on Complete Streets and Tram Stops on Tramways (or upgrading a Bus Stop)
  if (!free && tool === 'bus_stop' && tile.network !== 'complete_street' && !tile.sharedStreet) {
    return {
      valid: false,
      cost: 0,
      reason: 'Place Electric Bus Stop directly on a Complete Street',
    };
  }
  if (!free && tool === 'tram_stop' && tile.network !== 'tram_avenue' && tile.infra !== 'bus_stop') {
    return {
      valid: false,
      cost: 0,
      reason: 'Place Tram Stop directly on a Grass-Track Tramway (or upgrade a Bus Stop)',
    };
  }

  // Protect existing streets, transit lines, and civic/utility buildings when zoning (especially drag-box zoning)
  if (isZoneTool(tool)) {
    if (tile.network !== 'none') {
      return { valid: false, cost: 0, reason: 'Street or transit line here (use Clear first)' };
    }
    if (tile.infra !== 'none') {
      return { valid: false, cost: 0, reason: 'Civic or utility structure here (use Clear first)' };
    }
  }

  // Protect existing civic/utility/energy infrastructure when dragging roads/networks (allow Bus/Tram stops)
  if (
    isNetworkTool(tool) &&
    !free &&
    tile.infra !== 'none' &&
    tile.infra !== 'bus_stop' &&
    tile.infra !== 'tram_stop'
  ) {
    return {
      valid: false,
      cost: 0,
      reason: `Tile already has ${TOOL_CATALOG[tile.infra].name} — use Clear/bulldoze first`,
    };
  }

  // Protect existing streets and transit lines when placing standalone buildings/utilities/parks
  if (
    isInfraTool(tool) &&
    !free &&
    tool !== 'bus_stop' &&
    tool !== 'tram_stop' &&
    tile.network !== 'none'
  ) {
    return {
      valid: false,
      cost: 0,
      reason: `Street or transit line here (${TOOL_CATALOG[tile.network].shortName}) — use Clear/bulldoze first`,
    };
  }

  // Prevent accidentally bulldozing an existing utility/civic/landmark when placing another structure (allow Bus -> Tram stop upgrades)
  if (
    isInfraTool(tool) &&
    !free &&
    tile.infra !== 'none' &&
    tile.infra !== tool &&
    !(tool === 'tram_stop' && tile.infra === 'bus_stop')
  ) {
    return {
      valid: false,
      cost: 0,
      reason: `Tile already has ${TOOL_CATALOG[tile.infra].name} — use Clear/bulldoze first`,
    };
  }

  return { valid: true, cost };
}

export function applyToolToTile(
  world: WorldState,
  x: number,
  y: number,
  tool: Exclude<ToolId, 'none'>,
  options?: { heightCapValue?: number; affordableLockValue?: boolean; free?: boolean }
): ToolApplyResult {
  if (tool === 'inspect') {
    return { changed: false, terrainChanged: false, cost: 0 };
  }

  const check = validateToolPlacement(world, x, y, tool, options);
  if (!check.valid) {
    return { changed: false, terrainChanged: false, cost: 0, reason: check.reason };
  }

  // Placing any non-terraform city structure automatically transitions out of pre-founding Terraform Mode
  if (world.terraformMode && tool !== 'raise_terrain' && tool !== 'lower_terrain') {
    world.terraformMode = false;
  }

  const idx = idxOf(x, y, world.size);
  const tile = world.tiles[idx];
  const elev = world.elevation[idx];
  const cost = check.cost;

  if (tool === 'height_cap') {
    const cap = Math.max(1, Math.min(4, options?.heightCapValue ?? 2));
    if (tile.heightCap === cap) {
      return { changed: false, terrainChanged: false, cost: 0 };
    }
    tile.heightCap = cap;
    if (tile.tier > cap) {
      tile.tier = cap;
    }
    return { changed: true, terrainChanged: false, cost: 0 };
  }

  if (tool === 'affordable_covenant') {
    const targetLock = options?.affordableLockValue ?? true;
    if (Boolean(tile.affordableLock) === targetLock && (!targetLock || tile.wealth === 1)) {
      return { changed: false, terrainChanged: false, cost: 0 };
    }
    tile.affordableLock = targetLock;
    if (targetLock) {
      tile.wealth = 1;
      tile.gentrifyProgress = 0;
      tile.dilapidated = false;
    }
    return { changed: true, terrainChanged: false, cost: 0 };
  }

  if (tool === 'raise_terrain') {
    world.elevation[idx] = elev + 1;
    if (elev === 0) {
      tile.zone = 'none';
      tile.network = 'none';
      tile.infra = 'none';
    }
    world.metrics.treasury -= cost;
    return { changed: true, terrainChanged: true, cost };
  }

  if (tool === 'lower_terrain') {
    world.elevation[idx] = elev - 1;
    if (world.elevation[idx] === 0) {
      tile.zone = 'none';
      tile.tier = 0;
      tile.growthProgress = 0;
      tile.constructionTicks = 0;
      tile.network = 'none';
      tile.sharedBike = false;
      tile.sharedStreet = false;
      tile.infra = 'none';
      tile.population = 0;
      tile.jobs = 0;
    }
    world.metrics.treasury -= cost;
    return { changed: true, terrainChanged: true, cost };
  }

  if (tool === 'bulldoze') {
    tile.zone = 'none';
    tile.tier = 0;
    tile.growthProgress = 0;
    tile.constructionTicks = 0;
    tile.network = 'none';
    tile.sharedBike = false;
    tile.sharedStreet = false;
    tile.infra = 'none';
    tile.population = 0;
    tile.jobs = 0;
    tile.bottleneck = elev === 0 ? 'Coastal / river waterway' : 'Natural permeable earth';
    tile.bottlenecks = [tile.bottleneck];
    world.metrics.treasury -= cost;
    return { changed: true, terrainChanged: false, cost };
  }

  if (isNetworkTool(tool)) {
    const prevNet = tile.network;

    // Smart multimodal crossings: never accidentally sever a street or tramway when crossing!
    if (
      (prevNet === 'complete_street' && tool === 'bike_greenway') ||
      (prevNet === 'bike_greenway' && tool === 'complete_street')
    ) {
      if (tile.network === 'complete_street' && tile.sharedBike) {
        return { changed: false, terrainChanged: false, cost: 0 };
      }
      tile.network = 'complete_street';
      tile.sharedBike = true;
      tile.bottleneck = 'Operational';
      tile.bottlenecks = ['Operational'];
      world.metrics.treasury -= cost;
      return { changed: true, terrainChanged: false, cost };
    }

    if (
      (prevNet === 'tram_avenue' && tool === 'complete_street') ||
      (prevNet === 'complete_street' && tool === 'tram_avenue')
    ) {
      if (tile.network === 'tram_avenue' && tile.sharedStreet) {
        return { changed: false, terrainChanged: false, cost: 0 };
      }
      tile.network = 'tram_avenue';
      tile.sharedStreet = true;
      tile.bottleneck = 'Operational';
      tile.bottlenecks = ['Operational'];
      world.metrics.treasury -= cost;
      return { changed: true, terrainChanged: false, cost };
    }

    if (
      (prevNet === 'tram_avenue' && tool === 'bike_greenway') ||
      (prevNet === 'bike_greenway' && tool === 'tram_avenue')
    ) {
      if (tile.network === 'tram_avenue' && tile.sharedBike) {
        return { changed: false, terrainChanged: false, cost: 0 };
      }
      tile.network = 'tram_avenue';
      tile.sharedBike = true;
      tile.bottleneck = 'Operational';
      tile.bottlenecks = ['Operational'];
      world.metrics.treasury -= cost;
      return { changed: true, terrainChanged: false, cost };
    }

    if (
      tile.network === tool &&
      tile.zone === 'none' &&
      (tile.infra === 'none' || tile.infra === 'tram_stop' || tile.infra === 'bus_stop')
    ) {
      return { changed: false, terrainChanged: false, cost: 0 };
    }
    tile.network = tool;
    tile.sharedBike = false;
    tile.sharedStreet = false;
    tile.zone = 'none';
    tile.tier = 0;
    tile.growthProgress = 0;
    tile.constructionTicks = 0;
    tile.population = 0;
    tile.jobs = 0;
    tile.bottleneck = 'Operational';
    tile.bottlenecks = ['Operational'];
    if (tool !== 'tram_avenue' && tile.infra === 'tram_stop') {
      tile.infra = 'none';
    } else if (tool !== 'complete_street' && tile.infra === 'bus_stop') {
      tile.infra = 'none';
    } else if (tile.infra !== 'tram_stop' && tile.infra !== 'bus_stop') {
      tile.infra = 'none';
    }
    world.metrics.treasury -= cost;
    return { changed: true, terrainChanged: false, cost };
  }

  if (isZoneTool(tool)) {
    if (tile.zone === tool) {
      return { changed: false, terrainChanged: false, cost: 0 };
    }
    tile.zone = tool;
    tile.tier = 0;
    tile.growthProgress = 12;
    tile.constructionTicks = 0;
    tile.network = 'none';
    tile.sharedBike = false;
    tile.sharedStreet = false;
    tile.infra = 'none';
    tile.population = 0;
    tile.jobs = 0;
    tile.bottleneck = 'Zoned — ready for development';
    tile.bottlenecks = ['Zoned — ready for development'];
    world.metrics.treasury -= cost;
    return { changed: true, terrainChanged: false, cost };
  }

  if (isInfraTool(tool)) {
    if (tool === 'tram_stop') {
      if (tile.infra === 'tram_stop' && tile.network === 'tram_avenue') {
        return { changed: false, terrainChanged: false, cost: 0 };
      }
      tile.network = 'tram_avenue';
      tile.infra = 'tram_stop';
      tile.zone = 'none';
      tile.tier = 0;
      tile.constructionTicks = 0;
      tile.population = 0;
      tile.jobs = 0;
      tile.bottleneck = 'Operational';
      tile.bottlenecks = ['Operational'];
      world.metrics.treasury -= cost;
      return { changed: true, terrainChanged: false, cost };
    }

    if (tool === 'bus_stop') {
      if (tile.infra === 'bus_stop' && tile.network === 'complete_street') {
        return { changed: false, terrainChanged: false, cost: 0 };
      }
      tile.network = 'complete_street';
      tile.infra = 'bus_stop';
      tile.zone = 'none';
      tile.tier = 0;
      tile.constructionTicks = 0;
      tile.population = 0;
      tile.jobs = 0;
      tile.bottleneck = 'Operational';
      tile.bottlenecks = ['Operational'];
      world.metrics.treasury -= cost;
      return { changed: true, terrainChanged: false, cost };
    }

    if (tile.infra === tool) {
      return { changed: false, terrainChanged: false, cost: 0 };
    }
    tile.infra = tool;
    tile.zone = 'none';
    tile.tier = 0;
    tile.growthProgress = 0;
    tile.constructionTicks = 0;
    tile.network = 'none';
    tile.sharedBike = false;
    tile.sharedStreet = false;
    tile.bottleneck = 'Operational';
    tile.bottlenecks = ['Operational'];
    if (tool === 'eco_arcology') {
      tile.population = 360;
      tile.jobs = 220;
    } else {
      tile.population = 0;
      tile.jobs = 0;
    }
    world.metrics.treasury -= cost;
    return { changed: true, terrainChanged: false, cost };
  }

  return { changed: false, terrainChanged: false, cost: 0 };
}

export interface SerializedWorld {
  version: 1 | 2;
  size: number;
  seed: number;
  mapPreset: MapPresetId;
  cityName: string;
  clock: WorldState['clock'];
  activeEvent: WorldState['activeEvent'];
  eventTicksRemaining: number;
  forecast: WorldState['forecast'];
  ordinances: WorldState['ordinances'];
  metrics: WorldState['metrics'];
  elevation: number[];
  waterDepth: number[];
  retentionFill: number[];
  tiles: Array<TileEntity | null>;
  history?: WorldState['history'];
  // v2 Pass B fields (optional for seamless v1 migration)
  ownedParcels?: boolean[];
  sandboxMode?: boolean;
  difficulty?: FiscalDifficulty;
  terraformMode?: boolean;
  deficitStrikes?: number;
  fiscalStatus?: FiscalStatus;
  milestoneTier?: WorldState['milestoneTier'];
  unlockedLandmarks?: WorldState['unlockedLandmarks'];
  connectedNeighbors?: WorldState['connectedNeighbors'];
  tradeContracts?: WorldState['tradeContracts'];
  activeDilemma?: WorldState['activeDilemma'];
  dilemmaCooldownTicks?: number;
  dilemmaHistory?: string[];
  activeChallenge?: WorldState['activeChallenge'];
  completedChallenges?: string[];
  annualReports?: WorldState['annualReports'];
  unreadReport?: WorldState['unreadReport'];
  annualStats?: WorldState['annualStats'];
  scenario?: WorldState['scenario'];
  districts?: WorldState['districts'];
}

function isDefaultEmptyTile(t: TileEntity): boolean {
  return (
    t.zone === 'none' &&
    t.network === 'none' &&
    t.infra === 'none' &&
    t.tier === 0 &&
    t.population === 0 &&
    t.jobs === 0 &&
    t.growthProgress === 0 &&
    !t.flooded &&
    t.floodedTicks === 0 &&
    t.heightCap === 4 &&
    !t.sharedBike &&
    !t.sharedStreet &&
    !t.affordableLock &&
    !t.dilapidated &&
    !t.distressTicks &&
    !t.constructionTicks &&
    !t.gentrifyProgress
  );
}

function roundCompactArray(arr: Float32Array): number[] {
  const out = new Array<number>(arr.length);
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    out[i] = v < 0.001 ? 0 : Math.round(v * 1000) / 1000;
  }
  return out;
}

export function serializeWorld(world: WorldState): SerializedWorld {
  return {
    version: 2,
    size: world.size,
    seed: world.seed,
    mapPreset: world.mapPreset,
    cityName: world.cityName,
    clock: { ...world.clock },
    activeEvent: world.activeEvent,
    eventTicksRemaining: world.eventTicksRemaining,
    forecast: { ...world.forecast },
    ordinances: { ...world.ordinances },
    metrics: {
      ...world.metrics,
      taxRates: { ...world.metrics.taxRates },
      wealthTaxRates: world.metrics.wealthTaxRates
        ? { ...world.metrics.wealthTaxRates }
        : { low: 8, mid: 8, high: 9 },
      wealthPop: world.metrics.wealthPop ? { ...world.metrics.wealthPop } : { low: 0, mid: 0, high: 0 },
      wealthJobs: world.metrics.wealthJobs ? { ...world.metrics.wealthJobs } : { low: 0, mid: 0, high: 0 },
      wealthDemand: world.metrics.wealthDemand ? { ...world.metrics.wealthDemand } : { low: 65, mid: 55, high: 30 },
      demand: { ...world.metrics.demand },
    },
    elevation: Array.from(world.elevation),
    waterDepth: roundCompactArray(world.waterDepth),
    retentionFill: roundCompactArray(world.retentionFill),
    tiles: world.tiles.map((t) => (isDefaultEmptyTile(t) ? null : { ...t })),
    history: world.history.map((h) => ({ ...h })),
    ownedParcels: [...world.ownedParcels],
    sandboxMode: world.sandboxMode,
    difficulty: world.difficulty ?? 'standard',
    terraformMode: Boolean(world.terraformMode),
    deficitStrikes: world.deficitStrikes ?? 0,
    fiscalStatus: world.fiscalStatus ?? 'healthy',
    milestoneTier: world.milestoneTier,
    unlockedLandmarks: [...world.unlockedLandmarks],
    connectedNeighbors: { ...world.connectedNeighbors },
    tradeContracts: { ...world.tradeContracts },
    activeDilemma: world.activeDilemma ? { ...world.activeDilemma } : null,
    dilemmaCooldownTicks: world.dilemmaCooldownTicks,
    dilemmaHistory: [...world.dilemmaHistory],
    activeChallenge: world.activeChallenge ? { ...world.activeChallenge } : null,
    completedChallenges: [...(world.completedChallenges ?? [])],
    annualReports: world.annualReports.map((r) => ({ ...r, activeNeighbors: [...r.activeNeighbors] })),
    unreadReport: world.unreadReport
      ? { ...world.unreadReport, activeNeighbors: [...world.unreadReport.activeNeighbors] }
      : null,
    annualStats: world.annualStats ? { ...world.annualStats } : undefined,
    scenario: world.scenario
      ? { ...world.scenario, objectives: world.scenario.objectives.map((o) => ({ ...o })) }
      : null,
    districts: (world.districts ?? []).map((d) => ({ ...d })),
  };
}

export function deserializeWorld(data: SerializedWorld): WorldState {
  const world = createEmptyWorld(data.mapPreset, data.seed, data.size, data.cityName);
  world.clock = { ...data.clock };
  world.activeEvent = data.activeEvent;
  world.eventTicksRemaining = data.eventTicksRemaining;
  world.forecast = { ...data.forecast };
  world.ordinances = {
    ...world.ordinances,
    ...data.ordinances,
  };
  world.metrics = {
    ...world.metrics,
    ...data.metrics,
    transitFunding: data.metrics.transitFunding ?? 100,
    civicFunding: data.metrics.civicFunding ?? 100,
    regionalConnections: data.metrics.regionalConnections ?? 0,
    congestedStreets: data.metrics.congestedStreets ?? 0,
    crowdedStops: data.metrics.crowdedStops ?? 0,
    taxRates: { ...data.metrics.taxRates },
    wealthTaxRates: data.metrics.wealthTaxRates
      ? { ...data.metrics.wealthTaxRates }
      : { low: 8, mid: 8, high: 9 },
    wealthPop: data.metrics.wealthPop ? { ...data.metrics.wealthPop } : { low: 0, mid: 0, high: 0 },
    wealthJobs: data.metrics.wealthJobs ? { ...data.metrics.wealthJobs } : { low: 0, mid: 0, high: 0 },
    wealthDemand: data.metrics.wealthDemand ? { ...data.metrics.wealthDemand } : { low: 65, mid: 55, high: 30 },
    affordabilityScore: data.metrics.affordabilityScore ?? 82,
    rentPressure: data.metrics.rentPressure ?? 25,
    demand: { ...data.metrics.demand },
  };
  world.elevation.set(data.elevation);
  world.waterDepth.set(data.waterDepth);
  world.retentionFill.set(data.retentionFill);
  world.tiles = data.tiles.map((t, i) => {
    if (!t) {
      return createEmptyTile(i % data.size, Math.floor(i / data.size), data.seed);
    }
    return {
      ...t,
      wealth: t.wealth ?? (t.zone !== 'none' && t.tier > 0 ? (t.tier >= 3 ? 2 : 1) : undefined),
    };
  });
  world.history = (data.history ?? []).map((h) => ({ ...h }));
  world.districts = (data.districts ?? []).map((d) => ({ ...d }));

  // Seamless v1 -> v2 migration defaults
  world.ownedParcels = data.ownedParcels && data.ownedParcels.length === 9 ? [...data.ownedParcels] : Array(9).fill(true);
  world.sandboxMode = data.sandboxMode ?? (data.mapPreset === 'demo_city');
  world.difficulty = data.difficulty ?? 'standard';
  world.terraformMode = data.terraformMode ?? false;
  world.deficitStrikes = data.deficitStrikes ?? 0;
  world.fiscalStatus = data.fiscalStatus ?? 'healthy';
  world.milestoneTier = data.milestoneTier ?? (world.sandboxMode ? 5 : 1);
  world.unlockedLandmarks = data.unlockedLandmarks
    ? [...data.unlockedLandmarks]
    : world.sandboxMode
      ? ['mayors_hall', 'botanical_conservatory', 'grand_mobility_hub', 'offshore_tidal_array', 'eco_arcology']
      : [];
  if (world.metrics.arcologyUnlocked && !world.unlockedLandmarks.includes('eco_arcology')) {
    world.unlockedLandmarks.push('eco_arcology');
  }
  world.connectedNeighbors = data.connectedNeighbors
    ? { ...data.connectedNeighbors }
    : { north: false, east: false, south: false, west: false };
  world.tradeContracts = data.tradeContracts
    ? { ...world.tradeContracts, ...data.tradeContracts }
    : { power_export: false, rail_pact: false, flood_mutual_aid: false, eco_freight: false };
  world.activeDilemma = data.activeDilemma ? { ...data.activeDilemma } : null;
  world.dilemmaCooldownTicks = data.dilemmaCooldownTicks ?? 48;
  world.dilemmaHistory = data.dilemmaHistory ? [...data.dilemmaHistory] : [];
  world.activeChallenge = data.activeChallenge ? { ...data.activeChallenge } : null;
  world.completedChallenges = data.completedChallenges ? [...data.completedChallenges] : [];
  world.annualReports = (data.annualReports ?? []).map((r) => ({ ...r, activeNeighbors: [...r.activeNeighbors] }));
  world.unreadReport = data.unreadReport
    ? { ...data.unreadReport, activeNeighbors: [...data.unreadReport.activeNeighbors] }
    : null;
  world.annualStats = data.annualStats ? { ...data.annualStats } : undefined;
  world.scenario = data.scenario
    ? {
        ...data.scenario,
        holdTicks: data.scenario.holdTicks ?? 0,
        requiredHoldTicks: data.scenario.requiredHoldTicks ?? 36,
        objectives: data.scenario.objectives.map((o) => ({ ...o })),
      }
    : null;
  return world;
}

export function toggleTileAffordableLock(world: WorldState, x: number, y: number): boolean {
  if (!inBounds(x, y, world.size)) return false;
  const tile = world.tiles[idxOf(x, y, world.size)];
  if (tile.zone !== 'green_res' && tile.zone !== 'mixed_use') return false;
  tile.affordableLock = !tile.affordableLock;
  if (tile.affordableLock) {
    // Locking an Affordable Covenant designates the lot as § Working / Affordable housing
    tile.wealth = 1;
    tile.gentrifyProgress = 0;
    tile.dilapidated = false;
  }
  return true;
}

export function cloneWorld(world: WorldState): WorldState {
  const copy = deserializeWorld(serializeWorld(world));
  copy.heatOffset.set(world.heatOffset);
  copy.tileTemp.set(world.tileTemp);
  copy.thermalComfort.set(world.thermalComfort);
  copy.permeability.set(world.permeability);
  copy.flowDownIdx.set(world.flowDownIdx);
  copy.flowAccumulation.set(world.flowAccumulation);
  copy.walkScore.set(world.walkScore);
  copy.bikeScore.set(world.bikeScore);
  copy.transitScore.set(world.transitScore);
  copy.reach15Min.set(world.reach15Min);
  copy.customerAccess.set(world.customerAccess);
  copy.reachableShoppers.set(world.reachableShoppers);
  copy.jobAccess.set(world.jobAccess);
  copy.reachableJobs.set(world.reachableJobs);
  copy.serviceAccess.set(world.serviceAccess);
  copy.freightAccess.set(world.freightAccess);
  copy.workerAccess.set(world.workerAccess);
  copy.goodsAccess.set(world.goodsAccess);
  copy.clinicAccess.set(world.clinicAccess);
  copy.schoolAccess.set(world.schoolAccess);
  copy.depotAccess.set(world.depotAccess);
  copy.landValue.set(world.landValue);
  copy.gentrificationRisk.set(world.gentrificationRisk);
  copy.neighborWealthFriction.set(world.neighborWealthFriction);
  copy.streetTraffic.set(world.streetTraffic);
  copy.freightTraffic.set(world.freightTraffic);
  if (world.tramFreightLoad) {
    copy.tramFreightLoad.set(world.tramFreightLoad);
  }
  copy.stopRidership.set(world.stopRidership);
  copy.stopCapacity.set(world.stopCapacity);
  copy.corridors = world.corridors.map((c) => ({ ...c, path: [...c.path] }));
  copy.advisors = world.advisors.map((a) => ({ ...a }));
  copy.citizenFeed = world.citizenFeed.map((p) => ({ ...p }));
  copy.history = world.history.map((h) => ({ ...h }));
  return copy;
}
