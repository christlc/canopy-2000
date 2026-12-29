import type { WorldState } from './types';
import { stepMicroclimate } from './systems/microclimate';
import { recomputeFlowGraph, stepHydrology } from './systems/hydrology';
import { stepMobility } from './systems/mobility';
import { stepEnergy } from './systems/energy';
import { refreshLandValue, stepGrowth } from './systems/growth';
import { stepEconomy } from './systems/economy';
import { stepClockAndWeather } from './systems/events';
import { stepAdvisorsAndFeed } from './systems/advisors';
import { recordAnnualReport, recordAnnualSample, stepCivicChallenge, stepMilestones } from './systems/milestones';
import { stepDilemmas } from './systems/dilemmas';
import { stepScenario } from './systems/scenarios';

function recordHistorySnapshot(world: WorldState): void {
  const { clock, metrics } = world;
  const seasonShort = clock.season.slice(0, 2).toUpperCase();
  const label = `${seasonShort} D${clock.day}`;
  const wp = metrics.wealthPop ?? { low: 0, mid: 0, high: 0 };
  const point = {
    label,
    population: metrics.population,
    jobs: metrics.jobs,
    treasury: metrics.treasury,
    avgTempC: Math.round(metrics.avgCityTempC * 10) / 10,
    greenModePct: metrics.population + metrics.jobs > 0 ? 100 - metrics.carPct : 0,
    resilienceScore: metrics.resilienceScore,
    cleanEnergyPct: metrics.cleanEnergyPct,
    gridChargePct: metrics.gridChargePct,
    monthlyIncome: metrics.monthlyIncome,
    monthlyUpkeep: metrics.monthlyUpkeep,
    netCashflow: metrics.netCashflow,
    happinessScore: metrics.happinessScore,
    wealthLowPop: wp.low,
    wealthMidPop: wp.mid,
    wealthHighPop: wp.high,
    affordabilityScore: metrics.affordabilityScore ?? 70,
    rentPressure: metrics.rentPressure ?? 0,
    avgReach15Min: Math.round(metrics.avgReach15Min),
    carPct: metrics.carPct,
    avgStreetTraffic: Math.round(metrics.avgStreetTraffic ?? 0),
    powerGenMW: Math.round(metrics.powerGenMW),
    powerDemandMW: Math.round(metrics.powerDemandMW),
    spongeCapacityPct: metrics.spongeCapacityPct,
    floodedTiles: metrics.floodedTiles,
  };
  if (world.history.length > 0 && world.history[world.history.length - 1].label === label) {
    world.history[world.history.length - 1] = point;
  } else {
    world.history.push(point);
    if (world.history.length > 60) {
      world.history.shift();
    }
  }
}

const mobilityCache = new WeakMap<WorldState, { sig: string; settling: boolean }>();

function computeMobilitySignature(world: WorldState): string {
  const { tiles, metrics, ordinances, tradeContracts } = world;
  let hash = 2166136261 >>> 0;
  let floodedCount = 0;
  let poweredCount = 0;
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (t.flooded) floodedCount++;
    if (t.powered) poweredCount++;
    if (t.network !== 'none' || t.infra !== 'none' || t.zone !== 'none') {
      // Structural mix covering network/infra/zone/tier/wealth/shared flags
      const code =
        (t.network.charCodeAt(0) * 31 +
          t.infra.charCodeAt(0) * 17 +
          t.zone.charCodeAt(0) * 13 +
          t.tier * 7 +
          (t.wealth ?? 0) * 3 +
          (t.sharedBike ? 128 : 0) +
          (t.sharedStreet ? 256 : 0)) ^
        (i + 1);
      hash = Math.imul(hash ^ code, 16777619) >>> 0;
    }
  }
  const brownoutBucket = Math.round((metrics.brownoutRatio ?? 0) * 10);
  const synergyBit = metrics.activeSynergies?.includes('Inclusive 15-Minute City') ? 1 : 0;
  return `${world.size}|${hash}|${floodedCount}|${poweredCount}|${metrics.transitFunding}|${metrics.civicFunding}|${ordinances.bike_rebate ? 1 : 0}|${ordinances.free_transit ? 1 : 0}|${tradeContracts.rail_pact ? 1 : 0}|${tradeContracts.eco_freight ? 1 : 0}|${brownoutBucket}|${synergyBit}`;
}

/**
 * Recomputes all spatial fields without advancing time, growth, or battery storage.
 * Ideal right after player builds/bulldozes, undoes, or loads a saved map.
 */
export function refreshDerivedSystems(world: WorldState, terrainDirty: boolean = false): void {
  if (terrainDirty) {
    recomputeFlowGraph(world);
  }
  stepMicroclimate(world);
  stepEnergy(world, false);
  stepMobility(world);
  mobilityCache.set(world, { sig: computeMobilitySignature(world), settling: false });
  refreshLandValue(world);
  stepEconomy(world, false);
  stepMilestones(world);
  stepCivicChallenge(world, false);
  stepScenario(world, false);
  stepAdvisorsAndFeed(world);
  if (world.history.length === 0) {
    recordHistorySnapshot(world);
  }
}

/**
 * Advances the simulation by one deterministic fixed tick (2 in-game hours).
 */
export function stepSimulation(world: WorldState): void {
  const prevYear = world.clock.year;
  const { newMonth, newYear } = stepClockAndWeather(world);
  stepMicroclimate(world);
  stepHydrology(world);
  stepEnergy(world, true);

  // Recompute full multimodal mobility every 4 ticks (8 in-game hrs), or immediately whenever
  // city roads, zones, tiers, flooding, brownouts, funding, or ordinances changed.
  const prevCache = mobilityCache.get(world);
  const sig = computeMobilitySignature(world);
  const periodicRefresh = world.clock.tick % 4 === 0;
  const structuralChange = !prevCache || prevCache.sig !== sig;
  if (structuralChange || prevCache.settling || periodicRefresh) {
    const prevTraffic = world.metrics.avgStreetTraffic ?? 0;
    const prevCongested = world.metrics.congestedStreets ?? 0;
    stepMobility(world);
    const trafficShifted =
      Math.abs((world.metrics.avgStreetTraffic ?? 0) - prevTraffic) > 2 ||
      (world.metrics.congestedStreets ?? 0) !== prevCongested;
    mobilityCache.set(world, {
      sig,
      settling: structuralChange && trafficShifted,
    });
  }

  stepGrowth(world);
  stepEconomy(world, newMonth);
  stepMilestones(world);
  stepCivicChallenge(world, true);
  stepDilemmas(world);
  stepScenario(world, true);
  stepAdvisorsAndFeed(world);
  recordAnnualSample(world);
  if (newYear) {
    recordAnnualReport(world, prevYear);
  }
  if (world.clock.hour === 12 || world.history.length === 0) {
    recordHistorySnapshot(world);
  }
}
