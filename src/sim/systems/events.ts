import { createRng } from '../prng';
import {
  DIFFICULTY_PROFILES,
  type ClimateEventType,
  type Season,
  type WeatherForecast,
  type WorldState,
} from '../types';

const SEASON_ORDER: Season[] = ['spring', 'summer', 'autumn', 'winter'];

const EVENT_LABELS: Record<ClimateEventType, string> = {
  clear: 'Calm & Clear Skies',
  heatwave: 'Extreme Urban Heatwave',
  cloudburst: 'Cloudburst Monsoon',
  storm_surge: 'Coastal Storm Surge',
};

function pickNextForecast(world: WorldState): WeatherForecast {
  const rng = createRng(world.seed + world.clock.year * 97 + world.clock.day * 13 + world.clock.tick);
  const roll = rng();
  const season = world.clock.season;
  const isCoastal = world.mapPreset === 'coastal_bay' || world.mapPreset === 'demo_city';

  let event: ClimateEventType = 'heatwave';
  if (season === 'summer') {
    event = roll < 0.62 ? 'heatwave' : roll < 0.88 || !isCoastal ? 'cloudburst' : 'storm_surge';
  } else if (season === 'spring') {
    event = roll < 0.65 || !isCoastal ? 'cloudburst' : roll < 0.88 ? 'storm_surge' : 'heatwave';
  } else if (season === 'autumn') {
    event = isCoastal && roll < 0.45 ? 'storm_surge' : roll < 0.78 ? 'cloudburst' : 'heatwave';
  } else {
    // Winter: coastal storm surges or occasional cold-season rains (spaced wider on inland maps)
    event = isCoastal && roll < 0.55 ? 'storm_surge' : 'cloudburst';
  }

  const baseGap = season === 'winter' && !isCoastal ? 8 : 6;
  return {
    event,
    daysUntil: baseGap + Math.floor(rng() * 4),
    durationDays: 1,
    label: EVENT_LABELS[event],
  };
}

export function triggerClimateEvent(
  world: WorldState,
  event: ClimateEventType,
  durationHours: number = 24
): void {
  world.activeEvent = event;
  world.eventTicksRemaining = event === 'clear' ? 0 : durationHours;
  if (event === 'clear') {
    world.forecast = pickNextForecast(world);
  }
}

/**
 * Advances simulation clock by 2 in-game hours per tick so players feel
 * smooth diurnal solar/evening lighting and seasonal rhythm.
 * Returns { newDay, newMonth }.
 */
export function stepClockAndWeather(world: WorldState): {
  newDay: boolean;
  newMonth: boolean;
  newYear: boolean;
} {
  const clock = world.clock;
  clock.tick++;
  clock.hour += 2;

  let newDay = false;
  let newMonth = false;
  let newYear = false;

  if (clock.hour >= 24) {
    clock.hour = 0;
    clock.day++;
    newDay = true;

    // Trigger monthly fiscal settlement every 5 in-game days for responsive gameplay
    if (clock.day % 5 === 1) {
      newMonth = true;
    }

    if (clock.day > 15) {
      clock.day = 1;
      const nextSeasonIdx = (SEASON_ORDER.indexOf(clock.season) + 1) % SEASON_ORDER.length;
      clock.season = SEASON_ORDER[nextSeasonIdx];
      if (nextSeasonIdx === 0) {
        clock.year++;
        newYear = true;
      }
    }
  }

  // Active climate event countdown
  if (world.activeEvent !== 'clear') {
    world.eventTicksRemaining -= 2;
    if (world.eventTicksRemaining <= 0) {
      world.activeEvent = 'clear';
      world.eventTicksRemaining = 0;
      world.forecast = pickNextForecast(world);
    }
  } else if (newDay) {
    world.forecast.daysUntil--;
    if (world.forecast.daysUntil <= 0) {
      world.activeEvent = world.forecast.event;
      world.eventTicksRemaining = world.forecast.durationDays * 24;
    }
  }

  // Emergency dispatch cooldown & active cooling shelter / flood pump relief countdowns
  if ((world.emergencyCooldownHours ?? 0) > 0) {
    world.emergencyCooldownHours = Math.max(0, (world.emergencyCooldownHours ?? 0) - 2);
  }
  if ((world.coolingReliefHours ?? 0) > 0) {
    world.coolingReliefHours = Math.max(0, (world.coolingReliefHours ?? 0) - 2);
  }
  if ((world.floodPumpReliefHours ?? 0) > 0) {
    world.floodPumpReliefHours = Math.max(0, (world.floodPumpReliefHours ?? 0) - 2);
  }

  return { newDay, newMonth, newYear };
}

export function getEmergencyActionCost(
  world: WorldState,
  kind: 'cooling_shelters' | 'flood_pumps' | 'battery_boost'
): number {
  const base = kind === 'cooling_shelters' ? 120 : kind === 'flood_pumps' ? 150 : 140;
  const popScale = Math.min(260, Math.round(world.metrics.population * 0.06));
  const mult = DIFFICULTY_PROFILES[world.difficulty ?? 'standard'].emergencyMult;
  return Math.round(((base + popScale) * mult) / 10) * 10;
}

export function dispatchEmergencyAction(
  world: WorldState,
  kind: 'cooling_shelters' | 'flood_pumps' | 'battery_boost'
): { ok: boolean; message: string } {
  if ((world.emergencyCooldownHours ?? 0) > 0) {
    return {
      ok: false,
      message: `Emergency crews recharging (${world.emergencyCooldownHours}h cooldown remaining)`,
    };
  }

  const cost = getEmergencyActionCost(world, kind);

  if (kind === 'cooling_shelters') {
    if (world.metrics.treasury < cost) {
      return { ok: false, message: `Needs §${cost} to open Emergency Cooling Shelters` };
    }
    world.metrics.treasury -= cost;
    world.eventTicksRemaining = Math.max(2, world.eventTicksRemaining - 8);
    world.coolingReliefHours = 12;
    world.emergencyCooldownHours = 12;
    world.metrics.happinessScore = Math.min(100, world.metrics.happinessScore + 8);
    world.metrics.resilienceScore = Math.min(100, world.metrics.resilienceScore + 6);
    for (let i = 0; i < world.tileTemp.length; i++) {
      world.tileTemp[i] = Math.max(18, world.tileTemp[i] - 2.2);
    }
    return { ok: true, message: `Opened Civic Cooling Shelters (-§${cost}) — -2.2°C relief for 12h & +8 Happiness!` };
  }

  if (kind === 'flood_pumps') {
    if (world.metrics.treasury < cost) {
      return { ok: false, message: `Needs §${cost} to deploy Emergency Flood Pumps` };
    }
    world.metrics.treasury -= cost;
    world.floodPumpReliefHours = 12;
    world.emergencyCooldownHours = 12;
    let drained = 0;
    let remainingBuiltFlooded = 0;
    for (let i = 0; i < world.waterDepth.length; i++) {
      const t = world.tiles[i];
      const isBuilt = t.zone !== 'none' || t.network !== 'none' || t.infra !== 'none';
      // Clear 30% of sponge storage fill so Retention Ponds & Sponge Parks immediately regain headroom
      if (world.retentionFill[i] > 0) {
        world.retentionFill[i] = Math.max(0, world.retentionFill[i] * 0.7);
      }
      if (world.waterDepth[i] > 0.05) {
        world.waterDepth[i] = Math.max(0, world.waterDepth[i] - 0.48);
        if (world.waterDepth[i] < 0.45 && t.flooded) {
          t.flooded = false;
          t.floodedTicks = 0;
          // Clear stale Flooded! banner immediately so Tile Inspector updates even while paused
          if (t.bottlenecks && t.bottlenecks.length > 0) {
            t.bottlenecks = t.bottlenecks.filter((b) => !b.startsWith('Flooded!'));
            t.bottleneck = t.bottlenecks[0] ?? '';
          } else if (t.bottleneck.startsWith('Flooded!')) {
            t.bottleneck = '';
          }
          if (isBuilt) drained++;
        }
      }
      if (t.flooded && isBuilt) {
        remainingBuiltFlooded++;
      }
    }
    world.metrics.floodedTiles = remainingBuiltFlooded;
    world.metrics.resilienceScore = Math.min(100, world.metrics.resilienceScore + 6);
    return {
      ok: true,
      message: `Deployed Mobile Flood Pumps (-§${cost}) — drained ${drained > 0 ? `${drained} flooded tiles` : 'standing water'} + 12h active pumping!`,
    };
  }

  if (world.metrics.treasury < cost) {
    return { ok: false, message: `Needs §${cost} for Emergency Grid Reserve import` };
  }
  world.metrics.treasury -= cost;
  world.emergencyCooldownHours = 12;
  world.metrics.batteryCapMWh = Math.max(world.metrics.batteryCapMWh, 350);
  world.metrics.batteryStoredMWh = Math.min(
    world.metrics.batteryCapMWh,
    world.metrics.batteryStoredMWh + 350
  );
  world.metrics.brownoutRatio = 0;
  for (let i = 0; i < world.tiles.length; i++) {
    world.tiles[i].powered = true;
  }
  return { ok: true, message: `Imported Emergency Grid Reserve (-§${cost}) — +350 MWh charged & brownouts cleared!` };
}
