import { CARDINAL_DIRS, coordsOf, idxOf, inBounds } from '../world';
import type { WorldState } from '../types';

export function stepEnergy(world: WorldState, advanceStorage: boolean = true): void {
  const { size, tiles, elevation, tileTemp, ordinances, clock, metrics } = world;
  const count = size * size;

  const hour = clock.hour;
  // Solar daylight curve: peaks around 13:00, 0 at night (20:00..05:00)
  const solarAngle = ((hour - 6) / 14) * Math.PI;
  let solarFactor = hour >= 6 && hour <= 20 ? Math.max(0, Math.sin(solarAngle)) : 0;
  if (world.activeEvent === 'cloudburst') solarFactor *= 0.32;
  else if (world.activeEvent === 'storm_surge') solarFactor *= 0.48;
  else if (clock.season === 'winter') solarFactor *= 0.72;
  else if (clock.season === 'summer') solarFactor *= 1.08;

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
    const elev = elevation[i];

    // Generation (resilient to shallow surface puddles; only deep inundation trips breakers)
    const severelyFlooded = world.waterDepth[i] > 0.85;
    if (t.infra === 'solar_array' && !severelyFlooded) {
      solarGen += 38 * solarFactor;
    } else if (t.infra === 'wind_turbine' && !severelyFlooded) {
      // Wind loves higher elevation terraces and coastal adjacency
      const { x, y } = coordsOf(i, size);
      let coastal = false;
      for (const [dx, dy] of CARDINAL_DIRS) {
        if (inBounds(x + dx, y + dy, size) && elevation[idxOf(x + dx, y + dy, size)] === 0) {
          coastal = true;
          break;
        }
      }
      const elevMult = 1 + (elev - 1) * 0.22 + (coastal ? 0.25 : 0);
      const stormBoost = world.activeEvent === 'storm_surge' || world.activeEvent === 'cloudburst' ? 1.25 : 1.0;
      windGen += 22 * elevMult * stormBoost;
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
