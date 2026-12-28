import { CARDINAL_DIRS, coordsOf, idxOf, inBounds } from '../world';
import { DIFFICULTY_PROFILES, TOOL_CATALOG, type WorldState } from '../types';

export interface EnergyTileInfo {
  kind: 'solar_array' | 'wind_turbine' | 'battery_bank' | 'district_cooling' | 'offshore_tidal_array' | 'eco_arcology';
  statusLabel: string;
  operational: boolean;
  outputMW: number;
  peakMW: number;
  demandMW: number;
  cityGenSharePct: number;
  monthlyUpkeep: number;
  storageCapMWh?: number;
  bankStoredMWh?: number;
  gridChargePct?: number;
  gridNetMW?: number;
  coolingRadius?: number;
  coolingStrengthC?: number;
  acLoadCutPct?: number;
  cooledBlocks?: number;
  cooledPop?: number;
  factors: string[];
}

function computeSolarFactor(world: WorldState): { factor: number; factors: string[] } {
  const { clock, activeEvent } = world;
  const hour = clock.hour;
  const solarAngle = ((hour - 6) / 14) * Math.PI;
  let solarFactor = hour >= 6 && hour <= 20 ? Math.max(0, Math.sin(solarAngle)) : 0;
  const factors: string[] = [];

  if (solarFactor <= 0.01) {
    factors.push('Nighttime (0% solar output)');
  } else {
    factors.push(`Daylight curve (${Math.round(solarFactor * 100)}% sun angle)`);
  }

  if (activeEvent === 'cloudburst') {
    solarFactor *= 0.32;
    factors.push('Cloudburst cloud cover (-68%)');
  } else if (activeEvent === 'storm_surge') {
    solarFactor *= 0.48;
    factors.push('Storm surge overcast (-52%)');
  } else if (clock.season === 'winter') {
    solarFactor *= 0.72;
    factors.push('Winter low sun (-28%)');
  } else if (clock.season === 'summer') {
    solarFactor *= 1.08;
    factors.push('Summer peak sun (+8%)');
  }

  return { factor: solarFactor, factors };
}

function computeWindTurbineOutput(
  world: WorldState,
  idx: number
): { outputMW: number; coastal: boolean; elevMult: number; stormBoost: number } {
  const { size, elevation, activeEvent } = world;
  const elev = elevation[idx];
  const { x, y } = coordsOf(idx, size);
  let coastal = false;
  for (const [dx, dy] of CARDINAL_DIRS) {
    if (inBounds(x + dx, y + dy, size) && elevation[idxOf(x + dx, y + dy, size)] === 0) {
      coastal = true;
      break;
    }
  }
  const elevMult = 1 + (elev - 1) * 0.22 + (coastal ? 0.25 : 0);
  const stormBoost = activeEvent === 'storm_surge' || activeEvent === 'cloudburst' ? 1.25 : 1.0;
  return { outputMW: 22 * elevMult * stormBoost, coastal, elevMult, stormBoost };
}

export function stepEnergy(world: WorldState, advanceStorage: boolean = true): void {
  const { size, tiles, tileTemp, ordinances, clock, metrics } = world;
  const count = size * size;

  const hour = clock.hour;
  const { factor: solarFactor } = computeSolarFactor(world);

  // Diurnal demand curves: commercial peaks midday, residential peaks evening
  const commercialCurve = hour >= 8 && hour <= 18 ? 1.25 : 0.45;
  const residentialCurve = hour >= 17 && hour <= 22 ? 1.38 : hour >= 6 && hour <= 9 ? 1.05 : 0.65;

  // Collect district cooling coverage to reduce AC load
  const cooled = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    if (tiles[i].infra === 'district_cooling' && !tiles[i].flooded) {
      const { x, y } = coordsOf(i, size);
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          if (Math.hypot(dx, dy) <= 4 && inBounds(x + dx, y + dy, size)) {
            cooled[idxOf(x + dx, y + dy, size)] = 1;
          }
        }
      }
    }
  }

  let solarGen = 0;
  let windGen = 0;
  let rooftopSolar = 0;
  let batteryCap = 0;
  let totalDemand = 0;

  for (let i = 0; i < count; i++) {
    const t = tiles[i];

    // Generation (resilient to shallow surface puddles; only deep inundation trips breakers)
    const severelyFlooded = world.waterDepth[i] > 0.85;
    if (t.infra === 'solar_array' && !severelyFlooded) {
      solarGen += 38 * solarFactor;
    } else if (t.infra === 'wind_turbine' && !severelyFlooded) {
      // Wind loves higher elevation terraces and coastal adjacency
      windGen += computeWindTurbineOutput(world, i).outputMW;
    } else if (t.infra === 'battery_bank' && !severelyFlooded) {
      batteryCap += 220;
    } else if (t.infra === 'offshore_tidal_array') {
      // Constant 24/7 coastal hydro-tidal clean baseload power (never drops at night!)
      windGen += 120;
    } else if (t.infra === 'eco_arcology') {
      // Arcology has integrated wind/solar skin
      solarGen += 16 * solarFactor;
      windGen += 12;
      totalDemand += 18;
    }

    // Demand
    let tileDemand = 0;
    if (t.zone !== 'none' && t.tier > 0) {
      if (t.zone === 'green_res') {
        tileDemand = (1.6 + t.tier * 1.4) * residentialCurve;
      } else if (t.zone === 'mixed_use') {
        tileDemand = (2.2 + t.tier * 2.1) * ((residentialCurve + commercialCurve) * 0.5);
      } else if (t.zone === 'commercial_hub') {
        tileDemand = (3.4 + t.tier * 3.2) * commercialCurve;
      } else if (t.zone === 'eco_industry') {
        tileDemand = (3.0 + t.tier * 2.6) * (0.75 + commercialCurve * 0.35);
      }

      // AC cooling load spikes sharply above 26°C
      const excessHeat = Math.max(0, tileTemp[i] - 26);
      let acMult = 1 + excessHeat * 0.085;
      if (cooled[i]) acMult = 1 + (acMult - 1) * 0.65;
      if (ordinances.cool_roofs) acMult = 1 + (acMult - 1) * 0.88;
      tileDemand *= acMult;

      // Smart Microgrid rooftop solar
      if (ordinances.smart_microgrid && t.tier >= 2) {
        rooftopSolar += 2.6 * solarFactor;
      }
    } else if (t.infra === 'metro_station') {
      tileDemand = 8.5;
    } else if (t.infra === 'tram_stop') {
      tileDemand = 2.5;
    } else if (t.infra === 'district_cooling') {
      tileDemand = 7.0;
    } else if (t.network === 'tram_avenue') {
      tileDemand = 0.6;
    }

    totalDemand += tileDemand;
  }

  const totalCleanGen = solarGen + windGen + rooftopSolar;

  // Battery charge/discharge balance (only mutate stored MWh during real simulation ticks,
  // not during UI build/undo/refresh recalculations so editing at night never drains batteries!)
  let stored = Math.min(metrics.batteryStoredMWh, batteryCap);
  const net = totalCleanGen - totalDemand;
  let supplied = totalCleanGen;

  if (net >= 0) {
    if (advanceStorage) {
      // Charge batteries with surplus (92% round-trip efficiency)
      const charge = Math.min(net * 0.92, Math.max(0, batteryCap - stored));
      stored += charge;
    }
  } else {
    // Discharge batteries to cover deficit
    const deficit = -net;
    const discharge = Math.min(deficit, stored);
    if (advanceStorage) {
      stored -= discharge;
    }
    supplied += discharge;
  }

  // Regional clean backup import covers minor transient dips up to 8 MW before brownout
  const effectiveSupply = supplied + 6;
  const brownoutRatio =
    totalDemand > 0 ? Math.max(0, Math.min(1, (totalDemand - effectiveSupply) / totalDemand)) : 0;

  // Mark tile powered state
  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    if (brownoutRatio <= 0.05) {
      t.powered = true;
    } else {
      // Deterministic rolling brownout on outer tiles proportional to brownoutRatio
      t.powered = ((i * 2654435761) >>> 0) / 4294967296 >= brownoutRatio;
    }
  }

  metrics.solarGenMW = Math.round(solarGen * 10) / 10;
  metrics.windGenMW = Math.round(windGen * 10) / 10;
  metrics.rooftopSolarMW = Math.round(rooftopSolar * 10) / 10;
  metrics.powerGenMW = Math.round(totalCleanGen * 10) / 10;
  metrics.powerDemandMW = Math.round(totalDemand * 10) / 10;
  metrics.batteryStoredMWh = Math.round(stored * 10) / 10;
  metrics.batteryCapMWh = batteryCap;
  metrics.gridChargePct =
    batteryCap > 0
      ? Math.round((stored / batteryCap) * 100)
      : brownoutRatio === 0
        ? 100
        : Math.round((1 - brownoutRatio) * 100);
  metrics.cleanEnergyPct =
    totalDemand > 0 ? Math.min(100, Math.round((supplied / Math.max(1, totalDemand)) * 100)) : 100;
  metrics.brownoutRatio = Math.round(brownoutRatio * 100) / 100;
}

/**
 * Computes live per-tile generation, storage, cooling, and upkeep telemetry for any
 * Clean Energy facility (Solar Array, Wind Turbine, Battery Bank, District Cooling,
 * Offshore Tidal Array, or Canopy Arcology).
 */
export function inspectEnergyTile(world: WorldState, idx: number): EnergyTileInfo | null {
  if (idx < 0 || idx >= world.tiles.length) return null;
  const tile = world.tiles[idx];
  if (
    tile.infra !== 'solar_array' &&
    tile.infra !== 'wind_turbine' &&
    tile.infra !== 'battery_bank' &&
    tile.infra !== 'district_cooling' &&
    tile.infra !== 'offshore_tidal_array' &&
    tile.infra !== 'eco_arcology'
  ) {
    return null;
  }

  const { size, tiles, elevation, metrics } = world;
  const profile = DIFFICULTY_PROFILES[world.difficulty ?? 'standard'];
  const hasMicrogridSynergy = Boolean(metrics.activeSynergies?.includes('Zero-Carbon Microgrid'));
  const upkeepMult = profile.upkeepMult * (hasMicrogridSynergy ? 0.85 : 1.0);
  const monthlyUpkeep = Math.round(TOOL_CATALOG[tile.infra].upkeep * upkeepMult);
  const severelyFlooded = world.waterDepth[idx] > 0.85;
  const cityGen = Math.max(0, metrics.powerGenMW);
  const gridNetMW = Math.round((metrics.powerGenMW - metrics.powerDemandMW) * 10) / 10;

  if (tile.infra === 'solar_array') {
    const { factor, factors } = computeSolarFactor(world);
    const operational = !severelyFlooded;
    const outputMW = operational ? Math.round(38 * factor * 10) / 10 : 0;
    const peakMW = Math.round(38 * (world.clock.season === 'summer' ? 1.08 : 1.0) * 10) / 10;
    if (severelyFlooded) {
      factors.unshift('Deep flood (>0.85m) tripped breakers');
    }
    if (hasMicrogridSynergy) {
      factors.push('Zero-Carbon Microgrid (-15% upkeep)');
    }
    return {
      kind: 'solar_array',
      statusLabel: !operational ? 'Tripped (Flooded)' : outputMW > 0.5 ? 'Generating' : 'Night Idle',
      operational,
      outputMW,
      peakMW,
      demandMW: 0,
      cityGenSharePct: cityGen > 0 ? Math.min(100, Math.round((outputMW / cityGen) * 100)) : 0,
      monthlyUpkeep,
      factors,
    };
  }

  if (tile.infra === 'wind_turbine') {
    const operational = !severelyFlooded;
    const { outputMW: rawMW, coastal, stormBoost } = computeWindTurbineOutput(world, idx);
    const outputMW = operational ? Math.round(rawMW * 10) / 10 : 0;
    const elev = elevation[idx];
    const elevBonusPct = Math.round((elev - 1) * 22);
    const factors: string[] = [];
    if (severelyFlooded) {
      factors.push('Deep flood (>0.85m) tripped breakers');
    }
    factors.push(elev > 1 ? `Terrace L${elev} elevation bonus (+${elevBonusPct}%)` : 'Terrace L1 base wind (raise ridge for +22%/level)');
    if (coastal) factors.push('Coastal breeze bonus (+25%)');
    if (stormBoost > 1) factors.push('Storm wind gust (+25%)');
    if (hasMicrogridSynergy) factors.push('Zero-Carbon Microgrid (-15% upkeep)');
    return {
      kind: 'wind_turbine',
      statusLabel: operational ? 'Generating 24/7' : 'Tripped (Flooded)',
      operational,
      outputMW,
      peakMW: Math.round(22 * (1 + (elev - 1) * 0.22 + (coastal ? 0.25 : 0)) * 1.25 * 10) / 10,
      demandMW: 0,
      cityGenSharePct: cityGen > 0 ? Math.min(100, Math.round((outputMW / cityGen) * 100)) : 0,
      monthlyUpkeep,
      factors,
    };
  }

  if (tile.infra === 'battery_bank') {
    const operational = !severelyFlooded;
    const storageCapMWh = 220;
    const bankCount = Math.max(
      1,
      tiles.filter((t, i) => t.infra === 'battery_bank' && world.waterDepth[i] <= 0.85).length
    );
    const bankStoredMWh = operational
      ? Math.round(Math.min(storageCapMWh, metrics.batteryStoredMWh / bankCount) * 10) / 10
      : 0;
    const statusLabel = !operational
      ? 'Tripped (Flooded)'
      : gridNetMW > 0.5
        ? metrics.batteryStoredMWh >= metrics.batteryCapMWh - 0.5
          ? 'Full Standby'
          : 'Charging'
        : gridNetMW < -0.5
          ? bankStoredMWh > 0
            ? 'Discharging'
            : 'Depleted'
          : 'Balanced';
    const factors: string[] = [];
    if (severelyFlooded) {
      factors.push('Deep flood (>0.85m) disconnected bank');
    } else if (gridNetMW > 0.5) {
      factors.push(`City grid +${gridNetMW} MW surplus (92% charge efficiency)`);
    } else if (gridNetMW < -0.5) {
      factors.push(`Covering ${Math.abs(gridNetMW)} MW city deficit to prevent brownouts`);
    } else {
      factors.push('City generation & demand currently balanced');
    }
    factors.push(`City storage: ${Math.round(metrics.batteryStoredMWh)} / ${Math.round(metrics.batteryCapMWh)} MWh across ${bankCount} bank${bankCount === 1 ? '' : 's'}`);
    if (hasMicrogridSynergy) factors.push('Zero-Carbon Microgrid (-15% upkeep)');
    return {
      kind: 'battery_bank',
      statusLabel,
      operational,
      outputMW: 0,
      peakMW: 0,
      demandMW: 0,
      cityGenSharePct: 0,
      monthlyUpkeep,
      storageCapMWh,
      bankStoredMWh,
      gridChargePct: metrics.gridChargePct,
      gridNetMW,
      factors,
    };
  }

  if (tile.infra === 'district_cooling') {
    const operational = tile.powered && !tile.flooded;
    const { x, y } = coordsOf(idx, size);
    let cooledBlocks = 0;
    let cooledPop = 0;
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        if (Math.hypot(dx, dy) > 4 || !inBounds(x + dx, y + dy, size)) continue;
        const nt = tiles[idxOf(x + dx, y + dy, size)];
        if (nt.zone !== 'none' && nt.tier > 0) {
          cooledBlocks++;
          cooledPop += nt.population;
        }
      }
    }
    const factors: string[] = [
      '-2.8°C peak chilled-water cooling within 4 tiles',
      `Cuts AC electricity load by 35% across ${cooledBlocks} built block${cooledBlocks === 1 ? '' : 's'}`,
      'Draws 7.0 MW grid power when active',
    ];
    if (hasMicrogridSynergy) factors.push('Zero-Carbon Microgrid (-15% upkeep)');
    return {
      kind: 'district_cooling',
      statusLabel: tile.flooded ? 'Flooded' : !tile.powered ? 'Offline (Brownout)' : 'Cooling Active',
      operational,
      outputMW: 0,
      peakMW: 0,
      demandMW: 7,
      cityGenSharePct: 0,
      monthlyUpkeep,
      coolingRadius: 4,
      coolingStrengthC: 2.8,
      acLoadCutPct: 35,
      cooledBlocks,
      cooledPop,
      factors,
    };
  }

  if (tile.infra === 'offshore_tidal_array') {
    const outputMW = 120;
    const factors = [
      'Constant 24/7 hydro-tidal baseload (immune to night & cloudbursts)',
      'Storm-resilient offshore turbines',
    ];
    if (hasMicrogridSynergy) factors.push('Zero-Carbon Microgrid (-15% upkeep)');
    return {
      kind: 'offshore_tidal_array',
      statusLabel: 'Baseload 24/7',
      operational: true,
      outputMW,
      peakMW: 120,
      demandMW: 0,
      cityGenSharePct: cityGen > 0 ? Math.min(100, Math.round((outputMW / cityGen) * 100)) : 0,
      monthlyUpkeep,
      factors,
    };
  }

  // eco_arcology integrated solar + wind skin
  const { factor } = computeSolarFactor(world);
  const solarPart = Math.round(16 * factor * 10) / 10;
  const outputMW = Math.round((12 + solarPart) * 10) / 10;
  return {
    kind: 'eco_arcology',
    statusLabel: 'Integrated Grid',
    operational: true,
    outputMW,
    peakMW: 28,
    demandMW: 18,
    cityGenSharePct: cityGen > 0 ? Math.min(100, Math.round((outputMW / cityGen) * 100)) : 0,
    monthlyUpkeep,
    factors: [
      `Integrated skin: 12 MW wind + ${solarPart} MW solar (net ${outputMW >= 18 ? '+' : ''}${Math.round((outputMW - 18) * 10) / 10} MW)`,
      'Self-cooling vertical biome (-2.5°C)',
    ],
  };
}
