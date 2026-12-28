import { CARDINAL_DIRS, idxOf, inBounds } from '../world';
import { TOOL_CATALOG, type Season, type WorldState } from '../types';

const SEASON_BASE_TEMP: Record<Season, number> = {
  spring: 21.5,
  summer: 28.5,
  autumn: 19.5,
  winter: 11.5,
};

export function computeAmbientTemp(world: WorldState): number {
  const base = SEASON_BASE_TEMP[world.clock.season];
  // Diurnal curve: coolest around 05:00, warmest around 15:00
  const rad = ((world.clock.hour - 9) / 24) * Math.PI * 2;
  const diurnal = Math.sin(rad) * 4.2;

  const yearOffset = Math.min(4, Math.max(0, world.clock.year - 2026));
  let eventDelta = 0;
  if (world.activeEvent === 'heatwave') eventDelta = 8.5 + yearOffset * 0.5;
  else if (world.activeEvent === 'cloudburst') eventDelta = -3.0;
  else if (world.activeEvent === 'storm_surge') eventDelta = -1.8;

  return base + diurnal + eventDelta;
}

export function stepMicroclimate(world: WorldState): void {
  const { size, tiles, elevation, heatOffset, tileTemp, thermalComfort, ordinances } = world;
  const count = size * size;
  const ambient = computeAmbientTemp(world);
  world.metrics.ambientTempC = ambient;

  const canopyMult = ordinances.canopy_protection ? 1.25 : 1.0;
  const coolRoofDelta = ordinances.cool_roofs ? -0.9 : 0;
  const carHeatFactor = world.metrics.carPct / 100;
  const civicMult = (world.metrics.civicFunding ?? 100) / 100;
  const clinicRadius = Math.max(3, Math.round(6 * Math.sqrt(civicMult)));
  const oasisCooling = world.metrics.activeSynergies?.includes('Urban Oasis Canopy') ? -1.5 : 0;
  const shelterReliefDelta = ((world.coolingReliefHours ?? 0) > 0 ? -2.2 : 0) + oasisCooling;

  // Collect active district cooling hubs & community cooling clinics
  const coolingHubs: Array<{ x: number; y: number; r: number; strength: number }> = [];

  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    const elev = elevation[i];
    let delta = 0;

    if (elev === 0) {
      delta = -2.4;
      if (t.infra === 'wetland') delta = -3.1;
      else if (t.infra === 'seawall') delta = 0.8;
    } else {
      // Elevation lapse rate: higher terraces are slightly breezier/cooler
      delta -= (elev - 1) * 0.45;

      if (t.infra !== 'none') {
        const spec = TOOL_CATALOG[t.infra];
        delta += spec.heatDelta < 0 ? spec.heatDelta * canopyMult : spec.heatDelta;
        if (t.infra === 'district_cooling' && t.powered && !t.flooded) {
          coolingHubs.push({ x: i % size, y: Math.floor(i / size), r: 4, strength: 2.8 });
        } else if (t.infra === 'cooling_clinic' && t.powered && !t.flooded) {
          coolingHubs.push({ x: i % size, y: Math.floor(i / size), r: clinicRadius, strength: 1.5 * civicMult });
        } else if (t.infra === 'botanical_conservatory' && !t.flooded) {
          coolingHubs.push({ x: i % size, y: Math.floor(i / size), r: 8, strength: 3.2 });
        }
      } else if (t.network !== 'none') {
        const spec = TOOL_CATALOG[t.network];
        let netHeat = spec.heatDelta;
        if (t.network === 'complete_street') {
          // Higher car share + per-tile street traffic congestion intensifies local street heat
          const localJam = Math.min(2.6, (world.streetTraffic[i] / 75) * 1.9);
          netHeat += carHeatFactor * 1.6 + localJam;
        }
        delta += netHeat < 0 ? netHeat * canopyMult : netHeat;
      } else if (t.zone !== 'none') {
        const spec = TOOL_CATALOG[t.zone];
        const tierFactor = t.tier > 0 ? 0.65 + t.tier * 0.35 : 0.25;
        let zoneHeat = spec.heatDelta * tierFactor;
        if (zoneHeat < 0) zoneHeat *= canopyMult;
        if (t.tier > 0) zoneHeat += coolRoofDelta;
        delta += zoneHeat;
      } else {
        // Natural undeveloped meadow/woodland slightly cools
        delta += -0.6 * canopyMult;
      }
    }

    heatOffset[i] = delta;
  }

  // Apply District Cooling Hub & Cooling Clinic radius cooling
  for (const hub of coolingHubs) {
    const r = hub.r;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const nx = hub.x + dx;
        const ny = hub.y + dy;
        if (!inBounds(nx, ny, size)) continue;
        const dist = Math.hypot(dx, dy);
        if (dist <= r) {
          const falloff = 1 - dist / (r + 0.5);
          heatOffset[idxOf(nx, ny, size)] -= hub.strength * falloff;
        }
      }
    }
  }

  // 2-pass spatial diffusion (urban heat island bleed & urban canopy cooling plume)
  const buf = new Float32Array(count);
  const src = new Float32Array(heatOffset);

  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = idxOf(x, y, size);
        let sum = src[idx] * 0.56;
        let weightSum = 0.56;

        for (const [dx, dy] of CARDINAL_DIRS) {
          const nx = x + dx;
          const ny = y + dy;
          if (!inBounds(nx, ny, size)) continue;
          // Subtle prevailing westerly breeze (west neighbor influences east slightly more)
          const w = dx === -1 ? 0.14 : 0.1;
          sum += src[idxOf(nx, ny, size)] * w;
          weightSum += w;
        }
        buf[idx] = sum / weightSum;
      }
    }
    src.set(buf);
  }

  let urbanSum = 0;
  let urbanCount = 0;
  let maxTemp = -99;

  for (let i = 0; i < count; i++) {
    const clinicTransitRelief =
      elevation[i] > 0 && world.clinicAccess[i] >= 35
        ? -((world.clinicAccess[i] / 100) * 1.1 * civicMult)
        : 0;
    const temp = Math.max(
      10,
      ambient + src[i] + (elevation[i] > 0 ? shelterReliefDelta : 0) + clinicTransitRelief
    );
    tileTemp[i] = temp;

    // Thermal comfort: 1.0 up to 25°C, falls smoothly to 0.12 at 41°C
    let comfort = 1.0;
    if (temp > 25) {
      comfort = Math.max(0.12, 1.0 - ((temp - 25) / 16) * 0.88);
    } else if (temp < 10) {
      comfort = Math.max(0.55, 1.0 - ((10 - temp) / 15) * 0.45);
    }
    thermalComfort[i] = comfort;

    const t = tiles[i];
    if (elevation[i] > 0 && (t.zone !== 'none' || t.network !== 'none' || t.infra !== 'none')) {
      urbanSum += temp;
      urbanCount++;
      if (temp > maxTemp) maxTemp = temp;
    }
  }

  world.metrics.avgCityTempC = urbanCount > 0 ? urbanSum / urbanCount : ambient;
  world.metrics.maxCityTempC = urbanCount > 0 ? maxTemp : ambient;
}
