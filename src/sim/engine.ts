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
  stepMobility(world);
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
