import { describe, expect, it } from 'vitest';
import {
  applyToolToTile,
  createEmptyWorld,
  getToolTileCost,
  idxOf,
  isTileInOwnedParcel,
  validateToolPlacement,
} from '../world';
import { createWorldFromPreset } from '../terrainGen';
import { refreshDerivedSystems, stepSimulation } from '../engine';
import {
  computeFreightTimeGraph,
  computeMultimodalTimes,
  getStationInterchangePartners,
  getTileJobClassBreakdown,
  inspectCivicTile,
  isTileOnBusCorridor,
  queryTileRoutes,
  stepMobility,
} from '../systems/mobility';
import { isSunkenCanalTile, recomputeFlowGraph, stepHydrology } from '../systems/hydrology';
import { inspectEnergyTile, stepEnergy } from '../systems/energy';
import { computeCityDiagnostics } from '../systems/diagnostics';
import { dispatchEmergencyAction, triggerClimateEvent } from '../systems/events';
import { stepCivicChallenge } from '../systems/milestones';
import { DILEMMA_CATALOG, resolveDilemma, stepDilemmas } from '../systems/dilemmas';
import { stepGrowth } from '../systems/growth';
import { issueGreenBond, repayGreenBond, stepEconomy } from '../systems/economy';
import { DIFFICULTY_PROFILES, TOOL_CATALOG } from '../types';
import { selectDiscoveryTip, type DiscoveryTipId } from '../../ui/discoveryTips';

function makeFlatWorld(size: number = 22, seed: number = 1100, powered: boolean = true) {
  const w = createEmptyWorld('coastal_bay', seed, size);
  w.elevation.fill(2);
  w.terraformMode = false;
  if (powered) {
    applyToolToTile(w, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(w, 2, 1, 'battery_bank', { free: true });
    w.metrics.batteryStoredMWh = 220;
  }
  return w;
}

describe('Traffic & Mobility Corner Cases', () => {
  it('handles empty, bedroom-only, and job-only degenerate cities without NaN or conservation drift', () => {
    // 1. Completely empty city (0 pop, 0 jobs, 0 streets, 0 transit)
    const empty = makeFlatWorld(20, 1101, false);
    refreshDerivedSystems(empty, false);
    expect(Number.isFinite(empty.metrics.avgStreetTraffic)).toBe(true);
    expect(empty.metrics.avgStreetTraffic).toBe(0);
    expect(empty.metrics.congestedStreets).toBe(0);
    expect(empty.metrics.crowdedStops).toBe(0);
    expect(empty.metrics.parkRideTrips).toBe(0);
    expect(
      empty.metrics.walkPct +
        empty.metrics.bikePct +
        empty.metrics.transitPct +
        empty.metrics.carPct
    ).toBe(100);
    expect(empty.metrics.budgetLedger!.greenGrant).toBe(0);
    expect(empty.metrics.netCashflow).toBe(
      empty.metrics.monthlyIncome - empty.metrics.monthlyUpkeep
    );

    // 2. Bedroom-only city (population > 0, jobs === 0)
    const bedroom = makeFlatWorld(20, 1102, true);
    for (let x = 5; x <= 12; x++) applyToolToTile(bedroom, x, 10, 'complete_street', { free: true });
    for (let x = 5; x <= 10; x++) {
      applyToolToTile(bedroom, x, 9, 'green_res', { free: true });
      const idx = idxOf(x, 9, 20);
      bedroom.tiles[idx].tier = 2;
      bedroom.tiles[idx].population = 34;
      bedroom.tiles[idx].jobs = 0;
    }
    refreshDerivedSystems(bedroom, false);
    expect(
      bedroom.metrics.walkPct +
        bedroom.metrics.bikePct +
        bedroom.metrics.transitPct +
        bedroom.metrics.carPct
    ).toBe(100);
    for (let i = 0; i < bedroom.tiles.length; i++) {
      expect(Number.isFinite(bedroom.reachableShoppers[i])).toBe(true);
      expect(Number.isFinite(bedroom.reachableJobs[i])).toBe(true);
      expect(Number.isFinite(bedroom.streetTraffic[i])).toBe(true);
    }

    // 3. Job-only ghost town (population === 0, jobs > 0)
    const ghost = makeFlatWorld(20, 1103, true);
    for (let x = 5; x <= 12; x++) applyToolToTile(ghost, x, 10, 'complete_street', { free: true });
    for (let x = 5; x <= 10; x++) {
      applyToolToTile(ghost, x, 9, 'eco_industry', { free: true });
      const idx = idxOf(x, 9, 20);
      ghost.tiles[idx].tier = 2;
      ghost.tiles[idx].population = 0;
      ghost.tiles[idx].jobs = 40;
    }
    refreshDerivedSystems(ghost, false);
    expect(
      ghost.metrics.walkPct +
        ghost.metrics.bikePct +
        ghost.metrics.transitPct +
        ghost.metrics.carPct
    ).toBe(100);
    let totalGhostShoppers = 0;
    for (let i = 0; i < ghost.tiles.length; i++) totalGhostShoppers += ghost.reachableShoppers[i];
    expect(totalGhostShoppers).toBe(0);
  });

  it('shuts down unpowered transit stops (0 capacity, 0 ridership, 0 ferry boardings) and suspends flooded tiles cleanly', () => {
    const w = makeFlatWorld(22, 1104, false); // NO power plants at all!
    // Create bay along bottom edge for paired Ferry Piers
    for (let y = 17; y < 22; y++) {
      for (let x = 0; x < 22; x++) w.elevation[idxOf(x, y, 22)] = 0;
    }

    for (let x = 4; x <= 16; x++) {
      applyToolToTile(w, x, 10, 'complete_street', { free: true });
      applyToolToTile(w, x, 12, 'tram_avenue', { free: true });
    }
    applyToolToTile(w, 6, 10, 'bus_stop', { free: true });
    applyToolToTile(w, 14, 10, 'bus_stop', { free: true });
    applyToolToTile(w, 6, 12, 'tram_stop', { free: true });
    applyToolToTile(w, 14, 12, 'tram_stop', { free: true });
    applyToolToTile(w, 10, 8, 'metro_station', { free: true });
    applyToolToTile(w, 10, 14, 'grand_mobility_hub', { free: true });
    applyToolToTile(w, 6, 17, 'ferry_pier', { free: true });
    applyToolToTile(w, 14, 17, 'ferry_pier', { free: true });

    // Add residents & jobs near stops
    for (let x = 5; x <= 9; x++) {
      applyToolToTile(w, x, 9, 'green_res', { free: true });
      w.tiles[idxOf(x, 9, 22)].tier = 3;
      w.tiles[idxOf(x, 9, 22)].population = 64;
    }
    for (let x = 12; x <= 15; x++) {
      applyToolToTile(w, x, 9, 'commercial_hub', { free: true });
      w.tiles[idxOf(x, 9, 22)].tier = 3;
      w.tiles[idxOf(x, 9, 22)].jobs = 92;
      w.tiles[idxOf(x, 9, 22)].population = 10;
    }

    refreshDerivedSystems(w, false);

    // Under severe unpowered brownout, every stop that lost power MUST have 0 capacity & 0 ridership
    expect(w.metrics.brownoutRatio).toBeGreaterThan(0.8);
    const stopCoords = [
      [6, 10],
      [14, 10],
      [6, 12],
      [14, 12],
      [10, 8],
      [10, 14],
      [6, 17],
      [14, 17],
    ];
    let unpoweredCount = 0;
    for (const [x, y] of stopCoords) {
      const idx = idxOf(x, y, 22);
      if (!w.tiles[idx].powered) {
        unpoweredCount++;
        expect(w.stopCapacity[idx]).toBe(0);
        expect(w.stopRidership[idx]).toBe(0);
      }
    }
    expect(unpoweredCount).toBeGreaterThanOrEqual(5);

    // Total blackout (all stops explicitly unpowered): 0 capacity, 0 ridership, 0 ferry boardings, 0 transit score
    for (const [x, y] of stopCoords) w.tiles[idxOf(x, y, 22)].powered = false;
    stepMobility(w);
    for (const [x, y] of stopCoords) {
      const idx = idxOf(x, y, 22);
      expect(w.stopCapacity[idx]).toBe(0);
      expect(w.stopRidership[idx]).toBe(0);
    }
    expect(w.transitScore[idxOf(6, 9, 22)]).toBe(0);
    expect(isTileOnBusCorridor(w, idxOf(10, 10, 22))).toBe(false);

    // Power the grid with coastal tidal arrays -> Grand Mobility Hub & Ferry Piers immediately come online
    applyToolToTile(w, 2, 17, 'offshore_tidal_array', { free: true });
    applyToolToTile(w, 3, 17, 'offshore_tidal_array', { free: true });
    refreshDerivedSystems(w, false);
    expect(w.stopCapacity[idxOf(10, 14, 22)]).toBeGreaterThan(0);
    expect(w.stopRidership[idxOf(6, 17, 22)]).toBeGreaterThan(0);
    expect(w.transitScore[idxOf(10, 14, 22)]).toBeGreaterThan(80);
    expect(isTileOnBusCorridor(w, idxOf(10, 10, 22))).toBe(true);

    // Flood a station and a home -> flooded home emits 0 shoppers, flooded station drops to 0 cap, Route Query suspends
    const floodHomeIdx = idxOf(6, 9, 22);
    const floodHubIdx = idxOf(10, 14, 22);
    w.tiles[floodHomeIdx].flooded = true;
    w.tiles[floodHubIdx].flooded = true;
    stepMobility(w);
    expect(w.stopCapacity[floodHubIdx]).toBe(0);
    expect(w.stopRidership[floodHubIdx]).toBe(0);
    const qFlood = queryTileRoutes(w, floodHomeIdx);
    expect(qFlood.kind).toBe('empty');
    expect(qFlood.routes).toHaveLength(0);
    expect(qFlood.summary).toMatch(/flooded/i);
  });

  it('isolates disconnected islands completely and distinguishes inland-lake vs coastal Ferry Piers', () => {
    const w = makeFlatWorld(24, 1105, true);
    // Split map vertically with a 3-tile water channel (x=11..13) — NO bridges, NO ferries
    for (let y = 0; y < 24; y++) {
      for (let x = 11; x <= 13; x++) w.elevation[idxOf(x, y, 24)] = 0;
    }

    // West Island: only homes + street
    for (let x = 4; x <= 9; x++) applyToolToTile(w, x, 10, 'complete_street', { free: true });
    for (let x = 4; x <= 8; x++) {
      applyToolToTile(w, x, 9, 'green_res', { free: true });
      w.tiles[idxOf(x, 9, 24)].tier = 3;
      w.tiles[idxOf(x, 9, 24)].population = 64;
    }

    // East Island: only commercial + street
    for (let x = 15; x <= 20; x++) applyToolToTile(w, x, 10, 'complete_street', { free: true });
    for (let x = 15; x <= 19; x++) {
      applyToolToTile(w, x, 9, 'commercial_hub', { free: true });
      w.tiles[idxOf(x, 9, 24)].tier = 1; // Tier 1 commercial has 0 residential pop
      w.tiles[idxOf(x, 9, 24)].jobs = 16;
      w.tiles[idxOf(x, 9, 24)].population = 0;
    }

    refreshDerivedSystems(w, false);

    // Zero shoppers from West Island may leak across water to East Island!
    for (let x = 15; x <= 19; x++) {
      expect(w.reachableShoppers[idxOf(x, 9, 24)]).toBe(0);
    }
    // Route Query on West Island home must NOT cross water
    const qWest = queryTileRoutes(w, idxOf(6, 9, 24));
    for (const r of qWest.routes) {
      expect(r.toIdx % 24).toBeLessThan(11);
    }

    // Inland-lake Ferry Pier check: landlocked pond that NEVER touches southern edge y=23
    const pond = makeFlatWorld(20, 1106, true);
    for (let y = 8; y <= 12; y++) {
      for (let x = 8; x <= 12; x++) pond.elevation[idxOf(x, y, 20)] = 0;
    }
    applyToolToTile(pond, 8, 10, 'ferry_pier', { free: true });
    refreshDerivedSystems(pond, false);
    expect(pond.connectedNeighbors.south).toBe(false);
    expect(pond.stopRidership[idxOf(8, 10, 20)]).toBe(0); // single pier cannot run cross-bay trips

    // Carve water channel from pond to southern map edge (y=19) -> Pelagic Isles link activates!
    for (let y = 12; y < 20; y++) pond.elevation[idxOf(10, y, 20)] = 0;
    stepMobility(pond);
    expect(pond.connectedNeighbors.south).toBe(true);
  });

  it('requires connected >=2 stop pairs for Bus Corridors & Park-and-Ride, and activates Grand Hub rapid transit', () => {
    const w = makeFlatWorld(24, 1107, true);
    // Two DISCONNECTED road segments (gap at x=11) with 1 bus stop on each
    for (let x = 4; x <= 10; x++) applyToolToTile(w, x, 10, 'complete_street', { free: true });
    for (let x = 12; x <= 18; x++) applyToolToTile(w, x, 10, 'complete_street', { free: true });
    applyToolToTile(w, 6, 10, 'bus_stop', { free: true });
    applyToolToTile(w, 16, 10, 'bus_stop', { free: true });
    refreshDerivedSystems(w, false);

    // Must NOT form an active Bus Corridor across the gap!
    expect(isTileOnBusCorridor(w, idxOf(6, 10, 24))).toBe(false);
    expect(isTileOnBusCorridor(w, idxOf(16, 10, 24))).toBe(false);

    // Bridge the 1-tile gap at (11,10) -> corridor activates immediately
    applyToolToTile(w, 11, 10, 'complete_street', { free: true });
    refreshDerivedSystems(w, false);
    expect(isTileOnBusCorridor(w, idxOf(6, 10, 24))).toBe(true);
    expect(isTileOnBusCorridor(w, idxOf(11, 10, 24))).toBe(true);
    expect(isTileOnBusCorridor(w, idxOf(16, 10, 24))).toBe(true);

    // Single rapid stop (1 metro_station) must NOT trigger Park & Ride (needs >= 2 rapid stops)
    const pr = makeFlatWorld(32, 1108, true);
    for (let x = 2; x <= 28; x++) applyToolToTile(pr, x, 14, 'complete_street', { free: true });
    for (let x = 2; x <= 6; x++) {
      applyToolToTile(pr, x, 13, 'green_res', { free: true });
      pr.tiles[idxOf(x, 13, 32)].tier = 3;
      pr.tiles[idxOf(x, 13, 32)].population = 64;
    }
    for (let x = 24; x <= 28; x++) {
      applyToolToTile(pr, x, 13, 'commercial_hub', { free: true });
      pr.tiles[idxOf(x, 13, 32)].tier = 3;
      pr.tiles[idxOf(x, 13, 32)].jobs = 92;
      pr.tiles[idxOf(x, 13, 32)].population = 10;
    }
    applyToolToTile(pr, 10, 15, 'metro_station', { free: true }); // only 1 rapid stop!
    refreshDerivedSystems(pr, false);
    expect(pr.metrics.parkRideTrips).toBe(0);

    // Standalone powered Grand Mobility Hub radiates rapid transitScore and is queryable as a station
    const hubWorld = makeFlatWorld(20, 1109, true);
    for (let x = 5; x <= 14; x++) applyToolToTile(hubWorld, x, 10, 'complete_street', { free: true });
    applyToolToTile(hubWorld, 10, 9, 'grand_mobility_hub', { free: true });
    applyToolToTile(hubWorld, 7, 9, 'green_res', { free: true });
    hubWorld.tiles[idxOf(7, 9, 20)].tier = 3;
    hubWorld.tiles[idxOf(7, 9, 20)].population = 64;
    applyToolToTile(hubWorld, 13, 9, 'commercial_hub', { free: true });
    hubWorld.tiles[idxOf(13, 9, 20)].tier = 3;
    hubWorld.tiles[idxOf(13, 9, 20)].jobs = 92;
    refreshDerivedSystems(hubWorld, false);
    expect(hubWorld.transitScore[idxOf(10, 9, 20)]).toBeGreaterThan(90);
    expect(hubWorld.transitScore[idxOf(7, 9, 20)]).toBeGreaterThan(50);
    const qHub = queryTileRoutes(hubWorld, idxOf(10, 9, 20));
    expect(qHub.kind).toBe('station');
  });

  it('enforces exact e-cargo last-mile hop caps (4 tiles default, 6 tiles with Bike Hub) and blocks flooded links', () => {
    const w = makeFlatWorld(24, 1110, true);
    // Freight street anchor at (4, 10), followed by 8 consecutive bike_greenway tiles (x=5..12)
    applyToolToTile(w, 4, 10, 'complete_street', { free: true });
    for (let x = 5; x <= 12; x++) {
      applyToolToTile(w, x, 10, 'bike_greenway', { free: true });
    }
    const zeroTraffic = new Float32Array(24 * 24);
    const dNoHub = computeFreightTimeGraph(w, [idxOf(4, 10, 24)], zeroTraffic, 34);

    // Exact 4-tile off-road cap without Bike Hub: x=8 (4 hops) reachable, x=9 (5 hops) unreachable!
    expect(Number.isFinite(dNoHub[idxOf(8, 10, 24)])).toBe(true);
    expect(dNoHub[idxOf(8, 10, 24)]).toBeCloseTo(4 * 1.25, 2);
    expect(dNoHub[idxOf(9, 10, 24)]).toBe(Infinity);

    // Place a Bike Hub micro-depot at (6, 10) (2 hops from road): extends cap from 4 -> 6 hops!
    applyToolToTile(w, 6, 10, 'bike_hub', { free: true });
    const dWithHub = computeFreightTimeGraph(w, [idxOf(4, 10, 24)], zeroTraffic, 34);
    expect(Number.isFinite(dWithHub[idxOf(10, 10, 24)])).toBe(true); // 6 hops -> reachable!
    expect(dWithHub[idxOf(11, 10, 24)]).toBe(Infinity); // 7 hops -> unreachable!

    // Flooding tile (7, 10) cuts off everything beyond it
    w.tiles[idxOf(7, 10, 24)].flooded = true;
    const dFlooded = computeFreightTimeGraph(w, [idxOf(4, 10, 24)], zeroTraffic, 34);
    expect(Number.isFinite(dFlooded[idxOf(6, 10, 24)])).toBe(true);
    expect(dFlooded[idxOf(8, 10, 24)]).toBe(Infinity);
  });

  it('handles Route Query boundary inputs safely and never emits duplicate consecutive transfer legs like Bike -> Bike', () => {
    const demo = createWorldFromPreset('demo_city', 2042, 32);

    // Out-of-bounds indices return empty cleanly without throwing
    expect(queryTileRoutes(demo, -1).kind).toBe('empty');
    expect(queryTileRoutes(demo, demo.tiles.length).kind).toBe('empty');
    expect(queryTileRoutes(demo, 999999).kind).toBe('empty');

    // Empty grass & water tiles return empty cleanly
    const waterIdx = demo.elevation.findIndex((e) => e === 0);
    if (waterIdx >= 0 && demo.tiles[waterIdx].infra === 'none' && demo.tiles[waterIdx].network === 'none') {
      expect(queryTileRoutes(demo, waterIdx).kind).toBe('empty');
    }

    // Audit EVERY active tile on Veridia Bay: no self-loops and NO consecutive duplicate legs (e.g. Bike -> Bike)!
    let checkedRoutes = 0;
    for (let i = 0; i < demo.tiles.length; i++) {
      const t = demo.tiles[i];
      if (t.tier === 0 && t.infra === 'none' && t.network === 'none') continue;
      const res = queryTileRoutes(demo, i);
      for (const r of res.routes) {
        checkedRoutes++;
        expect(r.fromIdx).not.toBe(r.toIdx);
        expect(r.riders).toBeGreaterThan(0);
        if (r.legs) {
          for (let k = 1; k < r.legs.length; k++) {
            expect(r.legs[k]).not.toBe(r.legs[k - 1]);
          }
        }
      }
    }
    expect(checkedRoutes).toBeGreaterThan(20);

    // Explicit synthetic Bike -> Plaza (Walk) -> Bike corridor must collapse legs to ['Bike'], not ['Bike', 'Bike']
    const synth = makeFlatWorld(20, 1111, true);
    for (let x = 4; x <= 7; x++) applyToolToTile(synth, x, 10, 'bike_greenway', { free: true });
    applyToolToTile(synth, 8, 10, 'pedestrian_plaza', { free: true });
    for (let x = 9; x <= 13; x++) applyToolToTile(synth, x, 10, 'bike_greenway', { free: true });
    applyToolToTile(synth, 4, 9, 'green_res', { free: true });
    synth.tiles[idxOf(4, 9, 20)].tier = 3;
    synth.tiles[idxOf(4, 9, 20)].population = 64;
    applyToolToTile(synth, 13, 9, 'commercial_hub', { free: true });
    synth.tiles[idxOf(13, 9, 20)].tier = 3;
    synth.tiles[idxOf(13, 9, 20)].jobs = 92;
    refreshDerivedSystems(synth, false);
    const qSynth = queryTileRoutes(synth, idxOf(4, 9, 20));
    expect(qSynth.routes.length).toBeGreaterThan(0);
    for (const r of qSynth.routes) {
      if (r.legs) {
        for (let k = 1; k < r.legs.length; k++) {
          expect(r.legs[k]).not.toBe(r.legs[k - 1]);
        }
      }
    }
  });

  it('enforces social-class job mismatch (§§§ executives refuse § factory shifts) and capacity-capped Huff shopper spillover', () => {
    // 1. Class mismatch: §§§ affluent homes next to § Tier-1 Eco-Industry vs § working-class homes
    const buildClassWorld = (wealth: 1 | 3) => {
      const w = makeFlatWorld(20, 1112, true);
      for (let x = 4; x <= 14; x++) applyToolToTile(w, x, 10, 'complete_street', { free: true });
      for (let x = 4; x <= 7; x++) {
        applyToolToTile(w, x, 9, 'green_res', { free: true });
        const idx = idxOf(x, 9, 20);
        w.tiles[idx].tier = 3;
        w.tiles[idx].population = 64;
        w.tiles[idx].wealth = wealth;
      }
      for (let x = 10; x <= 13; x++) {
        applyToolToTile(w, x, 9, 'eco_industry', { free: true });
        const idx = idxOf(x, 9, 20);
        w.tiles[idx].tier = 1; // Tier 1 factory is overwhelmingly § working-class shifts
        w.tiles[idx].jobs = 18;
        w.tiles[idx].wealth = 1;
      }
      refreshDerivedSystems(w, false);
      return w;
    };

    const workingWorld = buildClassWorld(1);
    const affluentWorld = buildClassWorld(3);
    expect(workingWorld.workerAccess[idxOf(10, 9, 20)]).toBeGreaterThan(
      affluentWorld.workerAccess[idxOf(10, 9, 20)] + 25
    );

    // 2. Capacity-capped Huff IPF spillover: tiny Tier-1 shop right next to 640 residents must spill to farther Tier-3 shop
    const spill = makeFlatWorld(24, 1113, true);
    for (let x = 3; x <= 18; x++) applyToolToTile(spill, x, 10, 'bike_greenway', { free: true });
    for (let x = 3; x <= 7; x++) {
      for (const y of [9, 11]) {
        applyToolToTile(spill, x, y, 'green_res', { free: true });
        const idx = idxOf(x, y, 24);
        spill.tiles[idx].tier = 3;
        spill.tiles[idx].population = 64;
      }
    }
    // Near tiny Tier-1 commercial hub (cap = 45) vs far Tier-3 commercial hub (cap = 135)
    applyToolToTile(spill, 8, 9, 'commercial_hub', { free: true });
    spill.tiles[idxOf(8, 9, 24)].tier = 1;
    spill.tiles[idxOf(8, 9, 24)].jobs = 16;

    applyToolToTile(spill, 15, 9, 'commercial_hub', { free: true });
    spill.tiles[idxOf(15, 9, 24)].tier = 3;
    spill.tiles[idxOf(15, 9, 24)].jobs = 92;
    spill.tiles[idxOf(15, 9, 24)].population = 10;

    refreshDerivedSystems(spill, false);
    const nearShoppers = spill.reachableShoppers[idxOf(8, 9, 24)];
    const farShoppers = spill.reachableShoppers[idxOf(15, 9, 24)];
    const totalSupply = 10 * 64 + 10; // 650

    // Far larger Tier-3 shop must capture more shoppers than the tiny saturated Tier-1 shop, and total must conserve
    expect(farShoppers).toBeGreaterThan(nearShoppers);
    expect(nearShoppers + farShoppers).toBeLessThanOrEqual(totalSupply + 1);
  });
});

describe('Economy & Fiscal Corner Cases', () => {
  it('handles 0% tax rates, asymmetric zone/wealth blending, dilapidated 0.68x yield, and preview immutability', () => {
    const w = makeFlatWorld(20, 1201, true);
    for (let x = 4; x <= 13; x++) {
      applyToolToTile(w, x, 10, 'green_res', { free: true });
      const idx = idxOf(x, 10, 20);
      w.tiles[idx].tier = 3;
      w.tiles[idx].population = 64;
      w.tiles[idx].wealth = 3; // 1.38x normal yield
      w.tiles[idx].powered = true;
      w.landValue[idx] = 60;
      w.jobAccess[idx] = 60;
      w.serviceAccess[idx] = 60;
    }
    w.metrics.population = 640;

    // 0% zone + 0% wealth -> exact §0 tax (never negative)
    w.metrics.taxRates.green_res = 0;
    w.metrics.wealthTaxRates = { low: 0, mid: 0, high: 0 };
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.resTax).toBe(0);
    expect(w.metrics.budgetLedger!.wealthTaxRev!.high).toBe(0);

    // 0% zone + 20% wealth === 10% zone + 10% wealth (exact 50/50 blend!)
    w.metrics.wealthTaxRates = { low: 20, mid: 20, high: 20 };
    stepEconomy(w, false);
    const asymTax = w.metrics.budgetLedger!.resTax;
    expect(asymTax).toBeGreaterThan(0);

    w.metrics.taxRates.green_res = 10;
    w.metrics.wealthTaxRates = { low: 10, mid: 10, high: 10 };
    stepEconomy(w, false);
    const symTax = w.metrics.budgetLedger!.resTax;
    expect(asymTax).toBe(symTax);

    // Dilapidated buildings drop from 1.38x (§§§) to 0.68x yield -> exact 0.68 / 1.38 ratio
    for (let x = 4; x <= 13; x++) w.tiles[idxOf(x, 10, 20)].dilapidated = true;
    stepEconomy(w, false);
    const dilapTax = w.metrics.budgetLedger!.resTax;
    expect(dilapTax / symTax).toBeCloseTo(0.68 / 1.38, 1);

    // Preview stepEconomy(w, false) MUST NEVER mutate treasury, bondDebt, or deficitStrikes
    w.metrics.treasury = 1234;
    w.metrics.bondDebt = 2750;
    w.deficitStrikes = 0;
    stepEconomy(w, false);
    expect(w.metrics.treasury).toBe(1234);
    expect(w.metrics.bondDebt).toBe(2750);
    expect(w.deficitStrikes).toBe(0);
  });

  it('validates Green Bond cap, partial/insufficient repayment, tiny residual payoff, and Municipal Receivership state machine', () => {
    const w = makeFlatWorld(20, 1202, true);
    w.metrics.treasury = 500;
    w.metrics.bondDebt = 0;

    // Repay with 0 debt fails cleanly
    expect(repayGreenBond(w).ok).toBe(false);

    // Issue up to §10,000 debt cap: 4 bonds reach 11,000, 5th must fail cleanly
    for (let k = 0; k < 4; k++) expect(issueGreenBond(w).ok).toBe(true);
    expect(w.metrics.bondDebt).toBe(11000);
    expect(issueGreenBond(w).ok).toBe(false);
    expect(w.metrics.bondDebt).toBe(11000);

    // Partial repayment when debt < 2500 pays exact remaining debt; insufficient treasury fails cleanly
    w.metrics.bondDebt = 900;
    w.metrics.treasury = 400;
    expect(repayGreenBond(w).ok).toBe(false);
    expect(w.metrics.treasury).toBe(400);
    expect(w.metrics.bondDebt).toBe(900);

    w.metrics.treasury = 1000;
    const partial = repayGreenBond(w);
    expect(partial.ok).toBe(true);
    expect(partial.paid).toBe(900);
    expect(w.metrics.bondDebt).toBe(0);
    expect(w.metrics.treasury).toBe(100);

    // Tiny residual bond debt (e.g. §50) amortizes smoothly to exact §0 without sticking or going negative
    w.metrics.bondDebt = 50;
    w.metrics.treasury = 5000;
    for (let m = 0; m < 6 && w.metrics.bondDebt > 0; m++) {
      stepEconomy(w, true);
      expect(w.metrics.bondDebt).toBeGreaterThanOrEqual(0);
    }
    expect(w.metrics.bondDebt).toBe(0);

    // Municipal Receivership State Machine (Career mode: sandboxMode = false):
    // 1) Mild overdraft (-§300, above -§500 threshold) does NOT trigger Strike 1
    const r = makeFlatWorld(20, 1203, false);
    r.sandboxMode = false;
    r.metrics.treasury = -300;
    r.deficitStrikes = 0;
    r.fiscalStatus = 'healthy';
    stepEconomy(r, true);
    expect(r.deficitStrikes).toBe(0);
    expect(r.fiscalStatus).toBe('healthy');

    // 2) Strike 1 below -§500 -> 'warning', deficitStrikes = 1
    r.metrics.treasury = -700;
    stepEconomy(r, true);
    expect(r.deficitStrikes).toBe(1);
    expect(r.fiscalStatus).toBe('warning');

    // 3) Strike 2 below -§500 with bond headroom -> auto-bailout (+2000 treasury, +2500 debt), recovers to 'warning'
    r.metrics.treasury = -900;
    r.metrics.bondDebt = 0;
    stepEconomy(r, true);
    expect(r.metrics.bondDebt).toBe(2500);
    expect(r.metrics.treasury).toBeGreaterThan(0);
    expect(r.fiscalStatus).toBe('warning');
    expect(r.deficitStrikes).toBe(1);

    // 4) Strike 2 when already above bailout headroom (bondDebt = 9000 -> 9000+2500 > 10000) -> stays 'receivership', no bailout
    r.metrics.treasury = -900;
    r.metrics.bondDebt = 9000;
    r.deficitStrikes = 1;
    stepEconomy(r, true);
    expect(r.fiscalStatus).toBe('receivership');
    expect(r.deficitStrikes).toBe(2);
    expect(r.metrics.bondDebt).toBeLessThan(9000); // only amortized, NO +2500 bailout added!

    // 5) Sandbox Mode never triggers warning/receivership regardless of negative treasury
    r.sandboxMode = true;
    r.metrics.treasury = -5000;
    stepEconomy(r, true);
    expect(r.fiscalStatus).toBe('healthy');
    expect(r.deficitStrikes).toBe(0);
  });

  it('withholds all trade costs and bonuses when border edges are unconnected, and validates exact traffic-economy step thresholds', () => {
    const w = makeFlatWorld(20, 1204, true);
    for (let x = 4; x <= 13; x++) {
      applyToolToTile(w, x, 10, 'complete_street', { free: true });
      applyToolToTile(w, x, 9, 'commercial_hub', { free: true });
      const idx = idxOf(x, 9, 20);
      w.tiles[idx].tier = 3;
      w.tiles[idx].jobs = 92;
      w.tiles[idx].powered = true;
      w.tiles[idx].wealth = 2;
      w.landValue[idx] = 60;
      w.customerAccess[idx] = 70;
      w.goodsAccess[idx] = 70;
    }
    w.metrics.population = 1000;
    w.metrics.powerGenMW = 300;
    w.metrics.powerDemandMW = 50; // huge surplus, but north edge disconnected!
    w.connectedNeighbors = { north: false, east: false, south: false, west: false };

    // Enable ALL 4 trade contracts while disconnected -> ZERO trade cost, ZERO power export, ZERO bonuses
    w.tradeContracts = {
      power_export: true,
      eco_freight: true,
      flood_mutual_aid: true,
      rail_pact: true,
    };
    // Flood 5 built tiles and 10 empty grass tiles -> ONLY built tiles count toward storm repair!
    for (let x = 4; x <= 8; x++) w.tiles[idxOf(x, 10, 20)].flooded = true;
    for (let x = 4; x <= 13; x++) w.tiles[idxOf(x, 15, 20)].flooded = true; // empty grass!
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.tradeCost).toBe(0);
    expect(w.metrics.budgetLedger!.powerExport).toBe(0);
    // Unconnected flood_mutual_aid must NOT discount the 5 flooded built tiles (5 * 12 = 60)
    expect(w.metrics.budgetLedger!.stormRepairCost).toBe(5 * DIFFICULTY_PROFILES.standard.stormRepairPerTile);

    // Clear floods and check exact traffic threshold edges:
    for (let i = 0; i < w.tiles.length; i++) w.tiles[i].flooded = false;
    const baseRoadCost = 10 * TOOL_CATALOG.complete_street.upkeep;

    // Road wear threshold: traffic = 40 -> 0% wear; traffic = 41 -> >0% wear; traffic = 120 -> exact +85% cap; traffic = 160 -> still +85%
    for (let x = 4; x <= 13; x++) w.streetTraffic[idxOf(x, 10, 20)] = 40;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.roadsUpkeep).toBe(baseRoadCost);

    for (let x = 4; x <= 13; x++) w.streetTraffic[idxOf(x, 10, 20)] = 49;
    stepEconomy(w, false);
    const commAt49 = w.metrics.budgetLedger!.commTax;
    expect(w.metrics.budgetLedger!.roadsUpkeep).toBeGreaterThan(baseRoadCost);

    // Gridlock tax drag edge: traffic = 49 -> 0% drag; traffic = 50 -> drag engages!
    for (let x = 4; x <= 13; x++) w.streetTraffic[idxOf(x, 10, 20)] = 50;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.commTax).toBeLessThan(commAt49);

    // Saturation check at 120 vs 160: both road wear (+85%) and commercial tax drag (-18%) saturate at 120
    for (let x = 4; x <= 13; x++) w.streetTraffic[idxOf(x, 10, 20)] = 120;
    stepEconomy(w, false);
    const roadAt120 = w.metrics.budgetLedger!.roadsUpkeep;
    const commAt120 = w.metrics.budgetLedger!.commTax;
    expect(roadAt120).toBe(Math.round(baseRoadCost * 1.85));

    for (let x = 4; x <= 13; x++) w.streetTraffic[idxOf(x, 10, 20)] = 160;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.roadsUpkeep).toBe(roadAt120);
    expect(w.metrics.budgetLedger!.commTax).toBe(commAt120);

    // Free Transit zeroes fares while transit fleet ops upkeep STILL scales with ridership
    w.metrics.transitPct = 40;
    w.metrics.transitFunding = 100;
    w.ordinances.free_transit = false;
    stepEconomy(w, false);
    const normalFares = w.metrics.budgetLedger!.transitFares;
    const normalTransitUpkeep = w.metrics.budgetLedger!.transitUpkeep;
    expect(normalFares).toBe(Math.round(400 * 0.24));
    expect(normalTransitUpkeep).toBe(Math.round(400 * 0.06));

    w.ordinances.free_transit = true;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.transitFares).toBe(0);
    expect(w.metrics.budgetLedger!.transitUpkeep).toBe(normalTransitUpkeep);
  });

  it('keeps multimodal Dijkstra strictly deterministic across repeated runs and respects brownout transit drag', () => {
    const w = makeFlatWorld(22, 1205, true);
    for (let x = 4; x <= 16; x++) applyToolToTile(w, x, 10, 'tram_avenue', { free: true });
    applyToolToTile(w, 4, 10, 'tram_stop', { free: true });
    applyToolToTile(w, 16, 10, 'tram_stop', { free: true });
    w.tileTemp.fill(26);
    w.metrics.transitFunding = 100;
    w.metrics.brownoutRatio = 0;

    const clear1 = computeMultimodalTimes(w, [idxOf(4, 10, 22)], 20);
    const clear2 = computeMultimodalTimes(w, [idxOf(4, 10, 22)], 20);
    expect(clear1[idxOf(16, 10, 22)]).toBe(clear2[idxOf(16, 10, 22)]);

    // Severe rolling brownout (50% > 25% threshold) slows electric Tram headways deterministically
    w.metrics.brownoutRatio = 0.5;
    const brownout = computeMultimodalTimes(w, [idxOf(4, 10, 22)], 20);
    // Expected brownoutTransitDrag = 1 + min(0.45, (0.5 - 0.2) * 0.9) = 1.27
    expect(brownout[idxOf(16, 10, 22)]).toBeCloseTo(clear1[idxOf(16, 10, 22)] * 1.27, 2);
  });

  it('computes conserved per-tile job class breakdowns and accurate users served across all civic buildings & landmarks', () => {
    const w = makeFlatWorld(22, 1206, true);
    for (let x = 4; x <= 16; x++) applyToolToTile(w, x, 10, 'complete_street', { free: true });

    // Workplace tiles covering every job-class profile
    applyToolToTile(w, 5, 9, 'eco_industry', { free: true });
    w.tiles[idxOf(5, 9, 22)].tier = 1;
    w.tiles[idxOf(5, 9, 22)].jobs = 18;

    applyToolToTile(w, 7, 9, 'commercial_hub', { free: true });
    w.tiles[idxOf(7, 9, 22)].tier = 3;
    w.tiles[idxOf(7, 9, 22)].wealth = 3;
    w.tiles[idxOf(7, 9, 22)].population = 10;
    w.tiles[idxOf(7, 9, 22)].jobs = 92;

    applyToolToTile(w, 9, 9, 'mixed_use', { free: true });
    w.tiles[idxOf(9, 9, 22)].tier = 2;
    w.tiles[idxOf(9, 9, 22)].wealth = 2;
    w.tiles[idxOf(9, 9, 22)].population = 32;
    w.tiles[idxOf(9, 9, 22)].jobs = 22;

    applyToolToTile(w, 11, 9, 'green_res', { free: true });
    w.tiles[idxOf(11, 9, 22)].tier = 3;
    w.tiles[idxOf(11, 9, 22)].wealth = 1;
    w.tiles[idxOf(11, 9, 22)].population = 64;
    w.tiles[idxOf(11, 9, 22)].jobs = 6;

    applyToolToTile(w, 13, 9, 'eco_arcology', { free: true });

    // Civic buildings & landmarks
    applyToolToTile(w, 8, 11, 'cooling_clinic', { free: true });
    applyToolToTile(w, 10, 11, 'civic_school', { free: true });
    applyToolToTile(w, 12, 11, 'mayors_hall', { free: true });
    applyToolToTile(w, 14, 11, 'botanical_conservatory', { free: true });

    refreshDerivedSystems(w, false);

    // Job class breakdowns must strictly conserve integer counts and percentage sums (100%)
    const indMix = getTileJobClassBreakdown(w.tiles[idxOf(5, 9, 22)])!;
    expect(indMix.total).toBe(18);
    expect(indMix.low + indMix.mid + indMix.high).toBe(18);
    expect(indMix.pctLow + indMix.pctMid + indMix.pctHigh).toBe(100);
    expect(indMix.pctLow).toBe(75);
    expect(indMix.pctHigh).toBe(0);

    const commMix = getTileJobClassBreakdown(w.tiles[idxOf(7, 9, 22)])!;
    expect(commMix.total).toBe(92);
    expect(commMix.low + commMix.mid + commMix.high).toBe(92);
    expect(commMix.pctLow).toBe(20);
    expect(commMix.pctMid).toBe(45);
    expect(commMix.pctHigh).toBe(35);

    const arcMix = getTileJobClassBreakdown(w.tiles[idxOf(13, 9, 22)])!;
    expect(arcMix.total).toBe(220);
    expect(arcMix.low + arcMix.mid + arcMix.high).toBe(220);
    expect(arcMix.pctLow).toBe(30);
    expect(arcMix.pctMid).toBe(45);
    expect(arcMix.pctHigh).toBe(25);

    // Empty grass returns null job class breakdown
    expect(getTileJobClassBreakdown(w.tiles[idxOf(19, 19, 22)])).toBeNull();

    // Civic buildings report exact Users Served = servedPop + servedJobs (including Eco-Arcology!)
    const totalExpectedUsers = 18 + (10 + 92) + (32 + 22) + (64 + 6) + (360 + 220); // 824
    const clinic = inspectCivicTile(w, idxOf(8, 11, 22))!;
    expect(clinic.servedUsers).toBe(clinic.servedPop + clinic.servedJobs);
    expect(clinic.servedUsers).toBe(totalExpectedUsers);
    expect(clinic.servedCityUsersPct).toBe(100);
    expect(clinic.servedUsersByClass.low + clinic.servedUsersByClass.mid + clinic.servedUsersByClass.high).toBe(
      clinic.servedPop
    );

    const hall = inspectCivicTile(w, idxOf(12, 11, 22))!;
    expect(hall.kind).toBe('mayors_hall');
    expect(hall.auraRadius).toBe(7);
    expect(hall.servedUsers).toBeGreaterThan(0);
    expect(hall.servedUsers).toBe(hall.servedPop + hall.servedJobs);

    const cons = inspectCivicTile(w, idxOf(14, 11, 22))!;
    expect(cons.kind).toBe('botanical_conservatory');
    expect(cons.auraRadius).toBe(8);
    expect(cons.servedUsers).toBeGreaterThan(0);
    expect(cons.servedUsers).toBe(cons.servedPop + cons.servedJobs);

    // Offline civic building serves exactly 0 users
    w.tiles[idxOf(10, 11, 22)].powered = false;
    const offlineSchool = inspectCivicTile(w, idxOf(10, 11, 22))!;
    expect(offlineSchool.operational).toBe(false);
    expect(offlineSchool.servedUsers).toBe(0);
    expect(offlineSchool.servedBlocks).toBe(0);
  });

  it('validates River Delta starting land depth, seasonal dilemma gating, Makerspace trade-off, Veridia Bay covenants, Dilapidated distress copy, and E-Cargo non-ping-pong', () => {
    // 1. River Delta 64x64 starting parcel has >= 70% buildable land while keeping scenic riverfront (>= 10% water)
    const rd = createWorldFromPreset('river_delta', 2026, 64);
    let ownedTiles = 0;
    let ownedLand = 0;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        if (!isTileInOwnedParcel(rd, x, y)) continue;
        ownedTiles++;
        if (rd.elevation[idxOf(x, y, 64)] > 0) ownedLand++;
      }
    }
    const landRatio = ownedLand / ownedTiles;
    expect(landRatio).toBeGreaterThanOrEqual(0.7);
    expect(landRatio).toBeLessThanOrEqual(0.92);

    // 2. Summer Heatwave Readiness Pact does NOT fire during Autumn or Winter
    const dWorld = makeFlatWorld(20, 1207, true);
    dWorld.metrics.population = 120;
    for (const season of ['autumn', 'winter'] as const) {
      dWorld.clock.season = season;
      dWorld.dilemmaHistory = [];
      for (let k = 0; k < 20; k++) {
        dWorld.activeDilemma = null;
        dWorld.dilemmaCooldownTicks = 0;
        dWorld.clock.day = (k % 15) + 1;
        stepDilemmas(dWorld);
        const queued = (dWorld as { activeDilemma: { id: string } | null }).activeDilemma;
        if (queued) {
          expect(queued.id).not.toBe('cool_roof_alliance');
          dWorld.dilemmaHistory.push(queued.id);
        }
      }
    }

    // 3. Clean-Tech Makerspace Bid Option 1 trades +§450 for -8 demand (not free resilience)
    const makerspace = DILEMMA_CATALOG.find((d) => d.id === 'regional_tech_campus')!;
    dWorld.activeDilemma = makerspace;
    dWorld.metrics.demand.eco_industry = 20;
    const treasBefore = dWorld.metrics.treasury;
    resolveDilemma(dWorld, 1);
    expect(dWorld.metrics.treasury).toBe(treasBefore + 450);
    expect(dWorld.metrics.demand.eco_industry).toBe(12);

    // 4. Veridia Bay starts with protected Affordable (§) Covenant cottages and keeps strong § workforce after 24 ticks
    const demo = createWorldFromPreset('demo_city', 2042, 32);
    const lockedCount = demo.tiles.filter((t) => t.affordableLock).length;
    expect(lockedCount).toBeGreaterThanOrEqual(10);
    for (let k = 0; k < 24; k++) stepSimulation(demo);
    expect(demo.metrics.wealthPop?.low ?? 0).toBeGreaterThanOrEqual(250);

    // 5. Dilapidated building under sustained outage/flood distress reports distress copy (not slipped Land Value!)
    const dil = makeFlatWorld(18, 1208, true);
    for (let x = 5; x <= 11; x++) applyToolToTile(dil, x, 9, 'complete_street', { free: true });
    applyToolToTile(dil, 8, 8, 'commercial_hub', { free: true });
    const dIdx = idxOf(8, 8, 18);
    dil.tiles[dIdx].tier = 2;
    dil.tiles[dIdx].jobs = 42;
    dil.tiles[dIdx].dilapidated = true;
    dil.tiles[dIdx].distressTicks = 10;
    dil.tiles[dIdx].powered = false;
    dil.landValue[dIdx] = 78;
    stepGrowth(dil);
    expect(dil.tiles[dIdx].bottlenecks?.some((b) => b.includes('power, flood, or heat distress'))).toBe(true);
    expect(dil.tiles[dIdx].bottlenecks?.some((b) => b.includes('property values slipped'))).toBe(false);

    // 6. Clear-street freight route does NOT ping-pong Truck -> E-Cargo -> Truck across an adjacent plaza/bikeway
    const fr = makeFlatWorld(20, 1209, true);
    for (let x = 4; x <= 14; x++) applyToolToTile(fr, x, 10, 'complete_street', { free: true });
    // Parallel bikeway right beside street (y=9, x=6..12)
    for (let x = 6; x <= 12; x++) applyToolToTile(fr, x, 9, 'bike_greenway', { free: true });
    applyToolToTile(fr, 4, 11, 'eco_industry', { free: true });
    fr.tiles[idxOf(4, 11, 20)].tier = 2;
    fr.tiles[idxOf(4, 11, 20)].jobs = 40;
    applyToolToTile(fr, 14, 11, 'commercial_hub', { free: true });
    fr.tiles[idxOf(14, 11, 20)].tier = 2;
    fr.tiles[idxOf(14, 11, 20)].jobs = 42;
    refreshDerivedSystems(fr, false);
    const qInd = queryTileRoutes(fr, idxOf(4, 11, 20));
    const freightRoutes = qInd.routes.filter((r) => r.purpose === 'freight');
    expect(freightRoutes.length).toBeGreaterThan(0);
    for (const r of freightRoutes) {
      expect(r.legs?.join(' -> ')).not.toBe('Truck -> E-Cargo -> Truck');
    }
  }, 15000);

  it('traces street Car, Bus, and Freight routes strictly end-to-end without U-turns and surfaces matching Car origins on clicked buildings', () => {
    const w = makeFlatWorld(26, 1210, true);
    // Horizontal Complete Street Bus Corridor from x=4..22, y=12
    for (let x = 4; x <= 22; x++) applyToolToTile(w, x, 12, 'complete_street', { free: true });
    applyToolToTile(w, 7, 12, 'bus_stop', { free: true });
    applyToolToTile(w, 19, 12, 'bus_stop', { free: true });

    // West cluster (x=4..6): Mixed-Use + Eco-Industry
    for (let x = 4; x <= 5; x++) {
      applyToolToTile(w, x, 11, 'eco_industry', { free: true });
      w.tiles[idxOf(x, 11, 26)].tier = 3;
      w.tiles[idxOf(x, 11, 26)].jobs = 74;
    }
    applyToolToTile(w, 6, 11, 'mixed_use', { free: true });
    w.tiles[idxOf(6, 11, 26)].tier = 2;
    w.tiles[idxOf(6, 11, 26)].population = 32;
    w.tiles[idxOf(6, 11, 26)].jobs = 22;

    // East cluster (x=18..22): Commercial frontage + 2-deep Green Residential behind it
    for (let x = 18; x <= 20; x++) {
      applyToolToTile(w, x, 11, 'commercial_hub', { free: true });
      w.tiles[idxOf(x, 11, 26)].tier = 3;
      w.tiles[idxOf(x, 11, 26)].jobs = 92;
      w.tiles[idxOf(x, 11, 26)].population = 10;
    }
    for (let x = 18; x <= 21; x++) {
      applyToolToTile(w, x, 10, 'green_res', { free: true }); // 2-deep lot!
      w.tiles[idxOf(x, 10, 26)].tier = 3;
      w.tiles[idxOf(x, 10, 26)].population = 64;
      w.tiles[idxOf(x, 10, 26)].jobs = 6;
    }
    for (let x = 21; x <= 22; x++) {
      applyToolToTile(w, x, 11, 'green_res', { free: true });
      w.tiles[idxOf(x, 11, 26)].tier = 3;
      w.tiles[idxOf(x, 11, 26)].population = 64;
      w.tiles[idxOf(x, 11, 26)].jobs = 6;
    }

    refreshDerivedSystems(w, false);

    // Query middle street tile (12, 12) between the West and East districts
    const midRoadIdx = idxOf(12, 12, 26);
    expect(w.streetTraffic[midRoadIdx]).toBeGreaterThanOrEqual(4);
    const roadQ = queryTileRoutes(w, midRoadIdx);
    const carRoute = roadQ.routes.find((r) => r.mode === 'car');
    expect(carRoute).toBeDefined();

    // Every route on the through-street MUST be a simple path (zero repeated tiles -> zero U-turns at midRoadIdx!)
    for (const r of roadQ.routes) {
      expect(r.path).toContain(midRoadIdx);
      expect(new Set(r.path).size).toBe(r.path.length);
      const midPos = r.path.indexOf(midRoadIdx);
      expect(midPos).toBeGreaterThan(0);
      expect(midPos).toBeLessThan(r.path.length - 1);
      // Enters and exits from opposite sides of midRoadIdx
      expect(r.path[midPos - 1]).not.toBe(r.path[midPos + 1]);
    }

    // Clicking the Car route's origin building, destination building, AND a 2-deep Residential home all show Car flows!
    const originQ = queryTileRoutes(w, carRoute!.fromIdx);
    expect(originQ.byMode.car).toBeGreaterThan(0);

    const destQ = queryTileRoutes(w, carRoute!.toIdx);
    expect(destQ.byMode.car).toBeGreaterThan(0);

    const twoDeepHomeQ = queryTileRoutes(w, idxOf(19, 10, 26));
    expect(twoDeepHomeQ.byMode.car).toBeGreaterThan(0);
  });

  it('separates freightTraffic from passenger cars on industrial-residential streets and suppresses phantom cars on pure-freight spurs', () => {
    const w = makeFlatWorld(28);
    // East-west street corridor (x=4..22, y=12) + empty dead-end spur south (x=14, y=13..22)
    for (let x = 4; x <= 22; x++) {
      applyToolToTile(w, x, 12, 'complete_street', { free: true });
    }
    for (let y = 13; y <= 22; y++) {
      applyToolToTile(w, 14, y, 'complete_street', { free: true });
    }
    applyToolToTile(w, 10, 14, 'wind_turbine', { free: true });

    // West Eco-Industry cluster (x=4..6, y=11 & y=13)
    for (const y of [11, 13]) {
      for (let x = 4; x <= 6; x++) {
        applyToolToTile(w, x, y, 'eco_industry', { free: true });
        w.tiles[idxOf(x, y, 28)].tier = 3;
        w.tiles[idxOf(x, y, 28)].jobs = 74;
      }
    }
    // Mid Residential cluster (x=12..13, y=11)
    for (let x = 12; x <= 13; x++) {
      applyToolToTile(w, x, 11, 'green_res', { free: true });
      w.tiles[idxOf(x, 11, 28)].tier = 3;
      w.tiles[idxOf(x, 11, 28)].population = 72;
      w.tiles[idxOf(x, 11, 28)].jobs = 6;
    }
    // East Commercial Hub cluster (x=18..20, y=11)
    for (let x = 18; x <= 20; x++) {
      applyToolToTile(w, x, 11, 'commercial_hub', { free: true });
      w.tiles[idxOf(x, 11, 28)].tier = 3;
      w.tiles[idxOf(x, 11, 28)].jobs = 92;
      w.tiles[idxOf(x, 11, 28)].population = 10;
    }

    refreshDerivedSystems(w, false);

    // 1. Stretch between Eco-Industry (x=6) and Residential (x=12) carries mostly freight trucks + some passenger cars
    const betweenIdx = idxOf(9, 12, 28);
    expect(w.streetTraffic[betweenIdx]).toBeGreaterThan(20);
    expect(w.freightTraffic[betweenIdx]).toBeGreaterThan(15);
    expect(w.freightTraffic[betweenIdx]).toBeLessThanOrEqual(w.streetTraffic[betweenIdx]);

    const betweenQ = queryTileRoutes(w, betweenIdx);
    const freightRoute = betweenQ.routes.find((r) => r.mode === 'freight');
    const carRoute = betweenQ.routes.find((r) => r.mode === 'car');
    expect(freightRoute).toBeDefined();
    expect(freightRoute!.riders).toBe(Math.round(w.freightTraffic[betweenIdx]));
    // Car riders must NEVER double-count freight trucks (strictly <= total - freight)
    if (carRoute) {
      expect(carRoute.riders).toBe(
        Math.max(0, Math.round(w.streetTraffic[betweenIdx] - w.freightTraffic[betweenIdx]))
      );
      expect(carRoute.riders).toBeLessThan(w.streetTraffic[betweenIdx]);
    }

    // 2. Pure-freight street (freight === total, passenger cars < 4) emits Freight and ZERO Car routes
    w.freightTraffic[betweenIdx] = w.streetTraffic[betweenIdx];
    const pureFreightQ = queryTileRoutes(w, betweenIdx);
    expect(pureFreightQ.byMode.freight).toBeGreaterThan(0);
    expect(pureFreightQ.byMode.car).toBe(0);

    // 3. Empty dead-end street spur with zero traffic emits zero U-turn routes
    const deadEndIdx = idxOf(14, 20, 28);
    expect(w.streetTraffic[deadEndIdx]).toBe(0);
    const deadEndQ = queryTileRoutes(w, deadEndIdx);
    expect(deadEndQ.routes.length).toBe(0);
  });

  it('supports symmetric Manhattan distance <= 2 interchanges across passable links while blocking water/cliff ghost interchanges and unpowered partners', () => {
    const w = makeFlatWorld(28, 1205, true);
    w.metrics.transitFunding = 100;

    // 1. Across-the-street (dist = 2 straight) Metro (5,4) <-> Plaza (5,5) <-> Tram Stop (5,6)
    applyToolToTile(w, 5, 4, 'metro_station', { free: true });
    applyToolToTile(w, 5, 5, 'pedestrian_plaza', { free: true });
    applyToolToTile(w, 5, 6, 'tram_avenue', { free: true });
    applyToolToTile(w, 5, 6, 'tram_stop', { free: true });

    // 2. Diagonal corner (dist = 2 diagonal) Bike Hub (11,3) <-> Street corner (10,3)/(11,4) <-> Bus Stop (10,4)
    applyToolToTile(w, 10, 4, 'complete_street', { free: true });
    applyToolToTile(w, 11, 4, 'complete_street', { free: true });
    applyToolToTile(w, 10, 4, 'bus_stop', { free: true });
    applyToolToTile(w, 11, 3, 'bike_hub', { free: true });

    // 3. Waterfront hub (dist = 2 straight): Ferry Pier on shore water (16,4) <-> Street (16,5) <-> Metro (16,6)
    w.elevation[idxOf(16, 4, 28)] = 0;
    w.elevation[idxOf(16, 5, 28)] = 1;
    w.elevation[idxOf(16, 6, 28)] = 1;
    applyToolToTile(w, 16, 4, 'ferry_pier', { free: true });
    applyToolToTile(w, 16, 5, 'complete_street', { free: true });
    applyToolToTile(w, 16, 6, 'metro_station', { free: true });

    // 4. Ghost interchange across open water (dist = 2): Ferry Pier (22,4) <- open water (22,5) -> Bus Stop (22,6)
    w.elevation[idxOf(22, 4, 28)] = 0;
    w.elevation[idxOf(22, 5, 28)] = 0;
    w.elevation[idxOf(22, 6, 28)] = 1;
    applyToolToTile(w, 22, 4, 'ferry_pier', { free: true });
    applyToolToTile(w, 22, 6, 'complete_street', { free: true });
    applyToolToTile(w, 22, 6, 'bus_stop', { free: true });

    // 5. Same-mode pair at dist = 1 (two Bus Stops at (4,14) and (5,14)) must NOT trigger interchange
    applyToolToTile(w, 4, 14, 'complete_street', { free: true });
    applyToolToTile(w, 5, 14, 'complete_street', { free: true });
    applyToolToTile(w, 4, 14, 'bus_stop', { free: true });
    applyToolToTile(w, 5, 14, 'bus_stop', { free: true });

    // 6. Sheer cliff (Δelev >= 2) at dist = 1 blocks interchange between Tram (10,14, elev 1) and Metro (11,14, elev 3)
    w.elevation[idxOf(10, 14, 28)] = 1;
    w.elevation[idxOf(11, 14, 28)] = 3;
    applyToolToTile(w, 10, 14, 'tram_avenue', { free: true });
    applyToolToTile(w, 10, 14, 'tram_stop', { free: true });
    applyToolToTile(w, 11, 14, 'metro_station', { free: true });

    refreshDerivedSystems(w, false);

    // Across-the-street Metro <-> Tram mutually receive +130
    expect(getStationInterchangePartners(w, idxOf(5, 4, 28)).map((p) => p.infra)).toContain('tram_stop');
    expect(getStationInterchangePartners(w, idxOf(5, 6, 28)).map((p) => p.infra)).toContain('metro_station');
    expect(w.stopCapacity[idxOf(5, 4, 28)]).toBe(780 + 130);
    expect(w.stopCapacity[idxOf(5, 6, 28)]).toBe(360 + 130);

    // Diagonal corner Bike Hub <-> Bus Stop links mutually and grants +130
    expect(getStationInterchangePartners(w, idxOf(10, 4, 28)).map((p) => p.infra)).toContain('bike_hub');
    expect(getStationInterchangePartners(w, idxOf(11, 3, 28)).map((p) => p.infra)).toContain('bus_stop');
    expect(w.stopCapacity[idxOf(10, 4, 28)]).toBe(190 + 130);

    // Waterfront Ferry Pier <-> Metro mutually receive +130 (previously asymmetric!)
    expect(w.stopCapacity[idxOf(16, 4, 28)]).toBe(320 + 130);
    expect(w.stopCapacity[idxOf(16, 6, 28)]).toBe(780 + 130);

    // Open-water ghost interchange is BLOCKED
    expect(getStationInterchangePartners(w, idxOf(22, 4, 28))).toEqual([]);
    expect(getStationInterchangePartners(w, idxOf(22, 6, 28))).toEqual([]);
    expect(w.stopCapacity[idxOf(22, 4, 28)]).toBe(320);
    expect(w.stopCapacity[idxOf(22, 6, 28)]).toBe(190);

    // Same-mode Bus Stops do NOT trigger interchange
    expect(w.stopCapacity[idxOf(4, 14, 28)]).toBe(190);
    expect(w.stopCapacity[idxOf(5, 14, 28)]).toBe(190);

    // Sheer cliff blocks interchange
    expect(getStationInterchangePartners(w, idxOf(10, 14, 28))).toEqual([]);
    expect(w.stopCapacity[idxOf(10, 14, 28)]).toBe(360);
    expect(w.stopCapacity[idxOf(11, 14, 28)]).toBe(780);

    // Unpowered partner revokes interchange bonus
    w.tiles[idxOf(11, 3, 28)].powered = false;
    stepMobility(w);
    expect(getStationInterchangePartners(w, idxOf(10, 4, 28))).toEqual([]);
    expect(w.stopCapacity[idxOf(10, 4, 28)]).toBe(190);

    // Distance-2 diagonal Bike Hub extends e-cargo last-mile reach from 4 -> 6 tiles across a passable street corner
    const ec = makeFlatWorld(24, 1206, true);
    applyToolToTile(ec, 4, 10, 'complete_street', { free: true });
    for (let x = 5; x <= 11; x++) applyToolToTile(ec, x, 10, 'bike_greenway', { free: true });
    const zeroTraffic = new Float32Array(24 * 24);
    expect(computeFreightTimeGraph(ec, [idxOf(4, 10, 24)], zeroTraffic, 34)[idxOf(10, 10, 24)]).toBe(Infinity);
    // Place Bike Hub at (5, 9) -> Manhattan dist 2 diagonal from street (4,10) via bikeway (5,10)
    applyToolToTile(ec, 5, 9, 'bike_hub', { free: true });
    expect(Number.isFinite(computeFreightTimeGraph(ec, [idxOf(4, 10, 24)], zeroTraffic, 34)[idxOf(10, 10, 24)])).toBe(true);
  });

  it('models hydraulic-head gravity runoff (dry highlands, pooling valleys) and Sunken Cloudburst Canals draining to water without oscillation', () => {
    const makeHillside = () => {
      const w = makeFlatWorld(20, 1210, true);
      // Terraced north-to-south slope: E4 (y=0..3) -> E3 (y=4..7) -> E2 (y=8..11) -> E1 (y=12..15) -> river E0 (y=16..19)
      for (let y = 0; y < 20; y++) {
        const elev = y <= 3 ? 4 : y <= 7 ? 3 : y <= 11 ? 2 : y <= 15 ? 1 : 0;
        for (let x = 0; x < 20; x++) {
          w.elevation[idxOf(x, y, 20)] = elev;
        }
      }
      // Paved street + commercial strip descending from highland E3 down into lowland E1
      for (let y = 4; y <= 14; y++) {
        applyToolToTile(w, 8, y, 'complete_street', { free: true });
        applyToolToTile(w, 9, y, 'commercial_hub', { free: true });
        w.tiles[idxOf(9, y, 20)].tier = 3;
      }
      // Enclosed lowland depression (bowl at (15, 6) elev=2 surrounded by elev=3 on all sides)
      w.elevation[idxOf(15, 6, 20)] = 2;
      applyToolToTile(w, 15, 6, 'complete_street', { free: true });
      applyToolToTile(w, 15, 5, 'commercial_hub', { free: true });
      w.tiles[idxOf(15, 5, 20)].tier = 3;
      recomputeFlowGraph(w);
      w.activeEvent = 'cloudburst';
      w.eventTicksRemaining = 24;
      return w;
    };

    const bare = makeHillside();
    const withCanal = makeHillside();

    // Carve a lowered Bikeway Cloudburst Canal along x=7 (recessed 1 terrace below x=8 street) straight into river y=16!
    for (let y = 4; y <= 15; y++) {
      const i = idxOf(7, y, 20);
      if (withCanal.elevation[i] >= 2) withCanal.elevation[i] -= 1;
      applyToolToTile(withCanal, 7, y, 'bike_greenway', { free: true });
    }
    expect(isSunkenCanalTile(withCanal, idxOf(7, 8, 20))).toBe(true);
    expect(isSunkenCanalTile(bare, idxOf(8, 8, 20))).toBe(false);
    recomputeFlowGraph(withCanal);

    for (let t = 0; t < 10; t++) {
      stepHydrology(bare);
      stepHydrology(withCanal);
    }

    // 1. Highland (E4 & top of E3) drains cleanly under gravity while enclosed valley bowl (15,6) pools & floods!
    expect(bare.waterDepth[idxOf(8, 4, 20)]).toBeLessThan(0.42);
    expect(bare.tiles[idxOf(8, 4, 20)].flooded).toBe(false);
    expect(bare.tiles[idxOf(15, 6, 20)].flooded).toBe(true);
    expect(bare.waterDepth[idxOf(15, 6, 20)]).toBeGreaterThan(bare.waterDepth[idxOf(8, 4, 20)]);

    // 2. Sunken Bikeway Canal dramatically cuts water depth on adjacent street & commercial tiles and drains cleanly (zero canal flood)
    const bareMidDepth = bare.waterDepth[idxOf(8, 10, 20)] + bare.waterDepth[idxOf(8, 13, 20)];
    const canalMidDepth = withCanal.waterDepth[idxOf(8, 10, 20)] + withCanal.waterDepth[idxOf(8, 13, 20)];
    expect(canalMidDepth).toBeLessThan(bareMidDepth);

    for (let y = 4; y <= 15; y++) {
      const idx = idxOf(7, y, 20);
      expect(Number.isFinite(withCanal.waterDepth[idx])).toBe(true);
      expect(withCanal.tiles[idx].flooded).toBe(false);
    }

    // 3. Same-elevation Retention Basin (3 ponds at E1) actively drains a Sunken Bikeway Canal,
    // whereas an identical dead-end canal without ponds backs up and floods!
    const makePondCanal = (withBasin: boolean) => {
      const pw = makeFlatWorld(18, 1211, true);
      pw.elevation.fill(2);
      for (let x = 5; x <= 11; x++) {
        applyToolToTile(pw, x, 8, 'complete_street', { free: true });
        applyToolToTile(pw, x, 10, 'complete_street', { free: true });
        pw.elevation[idxOf(x, 9, 18)] = 1;
        applyToolToTile(pw, x, 9, 'bike_greenway', { free: true });
      }
      if (withBasin) {
        for (const y of [8, 9, 10]) {
          pw.elevation[idxOf(4, y, 18)] = 1;
          applyToolToTile(pw, 4, y, 'retention_pond', { free: true });
        }
      }
      recomputeFlowGraph(pw);
      pw.activeEvent = 'cloudburst';
      pw.eventTicksRemaining = 24;
      for (let t = 0; t < 8; t++) stepHydrology(pw);
      return pw;
    };
    const deadEndCanal = makePondCanal(false);
    const basinCanal = makePondCanal(true);
    expect(basinCanal.waterDepth[idxOf(8, 9, 18)]).toBeLessThan(deadEndCanal.waterDepth[idxOf(8, 9, 18)]);
    expect(basinCanal.tiles[idxOf(8, 9, 18)].flooded).toBe(false);
    expect(deadEndCanal.tiles[idxOf(8, 9, 18)].flooded).toBe(true);

    // 4. Long river-connected E1 Sunken Bikeway must NOT back-spill mid-tick onto an adjacent E2 district:
    // a 2-block-deep T3 Commercial + Complete Street corridor on both sides stays completely dry (0 flooded).
    const rw = makeFlatWorld(24, 1212, true);
    rw.clock.year = 2027;
    for (let y = 0; y < 24; y++) {
      for (let x = 0; x < 24; x++) {
        rw.elevation[idxOf(x, y, 24)] = x <= 1 ? 0 : 2;
      }
    }
    for (let x = 2; x <= 20; x++) {
      rw.elevation[idxOf(x, 12, 24)] = 1;
      applyToolToTile(rw, x, 12, 'bike_greenway', { free: true });
    }
    for (let x = 6; x <= 18; x++) {
      for (const y of [11, 13]) {
        applyToolToTile(rw, x, y, 'commercial_hub', { free: true });
        rw.tiles[idxOf(x, y, 24)].tier = 3;
      }
      for (const y of [10, 14]) {
        applyToolToTile(rw, x, y, 'complete_street', { free: true });
      }
    }
    recomputeFlowGraph(rw);
    rw.activeEvent = 'cloudburst';
    rw.eventTicksRemaining = 24;
    for (let t = 0; t < 12; t++) {
      stepHydrology(rw);
      for (let x = 6; x <= 18; x++) {
        expect(rw.tiles[idxOf(x, 12, 24)].flooded).toBe(false);
        expect(rw.tiles[idxOf(x, 11, 24)].flooded).toBe(false);
        expect(rw.tiles[idxOf(x, 13, 24)].flooded).toBe(false);
        expect(rw.tiles[idxOf(x, 10, 24)].flooded).toBe(false);
        expect(rw.tiles[idxOf(x, 14, 24)].flooded).toBe(false);
        expect(rw.waterDepth[idxOf(x, 11, 24)]).toBeLessThan(0.25);
      }
    }
  });

  it('counts only built tiles in floodedTiles, sustains Flood Pumps for 12h with instant bottleneck clearing, preserves storm_surge backpressure, and resets storm challenge streaks on floods', () => {
    const w = makeFlatWorld(20, 1215, true);
    w.metrics.treasury = 2000;
    // Flat E1 shoreline along y=14 facing coastal bay water y=15..19
    for (let y = 0; y < 20; y++) {
      const e = y >= 15 ? 0 : 1;
      for (let x = 0; x < 20; x++) {
        w.elevation[idxOf(x, y, 20)] = e;
      }
    }
    // 1. Empty meadow puddle must NOT inflate metrics.floodedTiles, whereas built tiles DO
    w.waterDepth[idxOf(4, 4, 20)] = 0.9; // empty wilderness meadow
    applyToolToTile(w, 8, 14, 'complete_street', { free: true });
    w.waterDepth[idxOf(8, 14, 20)] = 0.7;
    stepHydrology(w);
    expect(w.metrics.floodedTiles).toBe(0); // dry-weather drained (8,14), empty meadow never counted

    // Trigger storm_surge on unprotected shoreline street (8,14) -> tide backpressure keeps it flooded!
    triggerClimateEvent(w, 'storm_surge', 24);
    w.tiles[idxOf(8, 14, 20)].bottlenecks = ['Flooded! Add uphill Sponge Parks or Retention Basins', 'Busy road'];
    w.tiles[idxOf(8, 14, 20)].bottleneck = 'Flooded! Add uphill Sponge Parks or Retention Basins';
    applyToolToTile(w, 12, 13, 'retention_pond', { free: true });
    w.retentionFill[idxOf(12, 13, 20)] = 4.0;
    stepHydrology(w);
    expect(w.tiles[idxOf(8, 14, 20)].flooded).toBe(true);
    expect(w.metrics.floodedTiles).toBe(1); // Only the 1 built shoreline street counts (not empty shoreline meadows!)

    // 2. Flood Pumps clears Flooded! bottleneck immediately, restores 30% retention headroom, and activates 12h sustained pumping
    const prePumpFill = w.retentionFill[idxOf(12, 13, 20)];
    const pumpRes = dispatchEmergencyAction(w, 'flood_pumps');
    expect(pumpRes.ok).toBe(true);
    expect(w.floodPumpReliefHours).toBe(12);
    expect(w.tiles[idxOf(8, 14, 20)].flooded).toBe(false);
    expect(w.tiles[idxOf(8, 14, 20)].bottlenecks?.some((b) => b.startsWith('Flooded!'))).toBe(false);
    expect(w.retentionFill[idxOf(12, 13, 20)]).toBeCloseTo(prePumpFill * 0.7, 2);

    // 3. Sponge City Stress Test challenge resets progressTicks to 0 if built-tile flooding spikes > 2 during storm
    w.activeChallenge = {
      id: 'zero_flood_storm',
      title: 'Sponge City Stress Test',
      partner: 'Watershed Council',
      description: 'Keep flooded tiles <= 2 during a storm',
      metric: 'zero_flood_storm',
      targetLabel: '<= 2 Flooded in Storm (12h)',
      progressTicks: 4,
      requiredTicks: 6,
      rewardFunds: 550,
      yearIssued: 2026,
      completed: false,
    };
    w.metrics.floodedTiles = 5;
    stepCivicChallenge(w, true);
    expect(w.activeChallenge?.progressTicks).toBe(0);
  });

  it('rebalances clean power density (~2x), supports Offshore Wind on water, unlocks Geothermal Plant at Tier 2 with highland baseload bonus, and scales Smart Microgrid rooftop solar by tier', () => {
    const w = makeFlatWorld(20, 1220, false);
    w.metrics.treasury = 5000;
    w.clock.season = 'spring';
    w.clock.hour = 13; // exact solar noon: sin((13-6)/14 * pi) === 1.0
    w.elevation.fill(1);
    w.elevation[idxOf(2, 2, 20)] = 0; // open water for Offshore Wind
    w.elevation[idxOf(6, 6, 20)] = 3; // L3 highland ridge for Geothermal Plant

    // 1. Offshore Wind allowed on water (elev=0) at §280 marine foundation cost vs §220 land
    expect(getToolTileCost(w, 2, 2, 'wind_turbine')).toBe(280);
    expect(getToolTileCost(w, 5, 5, 'wind_turbine')).toBe(220);
    const offshoreCheck = validateToolPlacement(w, 2, 2, 'wind_turbine');
    expect(offshoreCheck.valid).toBe(true);
    expect(offshoreCheck.cost).toBe(280);
    applyToolToTile(w, 2, 2, 'wind_turbine');
    stepEnergy(w, false);
    // 45 MW base * 1.35 offshore sea breeze = 60.75 MW -> 60.8 MW
    expect(w.metrics.windGenMW).toBeCloseTo(60.8, 1);
    const offshoreInfo = inspectEnergyTile(w, idxOf(2, 2, 20));
    expect(offshoreInfo?.statusLabel).toBe('Offshore 24/7');
    expect(offshoreInfo?.outputMW).toBeCloseTo(60.8, 1);

    // 2. Geothermal Plant is locked at Tier 1 and unlocks at Tier 2 (Eco-Town)
    w.sandboxMode = false;
    w.milestoneTier = 1;
    const lockedGeo = validateToolPlacement(w, 6, 6, 'geothermal_plant');
    expect(lockedGeo.valid).toBe(false);
    expect(lockedGeo.reason).toContain('Tier 2');

    w.milestoneTier = 2;
    const unlockedGeo = validateToolPlacement(w, 6, 6, 'geothermal_plant');
    expect(unlockedGeo.valid).toBe(true);
    applyToolToTile(w, 6, 6, 'geothermal_plant');

    // Also add 1 Solar Array (75 MW peak) + 1 Battery Bank (450 MWh)
    applyToolToTile(w, 8, 8, 'solar_array');
    applyToolToTile(w, 9, 8, 'battery_bank');

    // Add 1 Tier 2 and 1 Tier 4 building with Smart Microgrid enabled to test tier-scaled rooftop solar
    w.ordinances.smart_microgrid = true;
    applyToolToTile(w, 10, 10, 'mixed_use', { free: true });
    w.tiles[idxOf(10, 10, 20)].tier = 2; // 0.8 + 2*1.1 = 3.0 MW peak
    applyToolToTile(w, 11, 10, 'commercial_hub', { free: true });
    w.tiles[idxOf(11, 10, 20)].tier = 4; // 0.8 + 4*1.1 = 5.2 MW peak

    stepEnergy(w, false);
    // Solar: 75 MW, Rooftop: 3.0 + 5.2 = 8.2 MW, Geothermal L3: 110 * 1.30 = 143 MW, Offshore Wind: 60.75 MW
    expect(w.metrics.solarGenMW).toBeCloseTo(75, 1);
    expect(w.metrics.rooftopSolarMW).toBeCloseTo(8.2, 1);
    expect(w.metrics.batteryCapMWh).toBe(450);
    const geoInfo = inspectEnergyTile(w, idxOf(6, 6, 20));
    expect(geoInfo?.kind).toBe('geothermal_plant');
    expect(geoInfo?.statusLabel).toBe('Baseload 24/7');
    expect(geoInfo?.outputMW).toBeCloseTo(143, 1);

    // Diagnostics separates Geothermal baseload cleanly from windGenMW
    const diag = computeCityDiagnostics(w);
    expect(diag.baseloadGenMW).toBe(143);

    // Nighttime + cloudburst: Geothermal & Offshore Wind stay rock-solid 24/7
    w.clock.hour = 2;
    w.activeEvent = 'cloudburst';
    stepEnergy(w, false);
    expect(w.metrics.solarGenMW).toBe(0);
    expect(w.metrics.rooftopSolarMW).toBe(0);
    expect(w.metrics.powerGenMW).toBeGreaterThan(215); // 143 Geo + ~75.9 storm-boosted Offshore Wind
  });

  it('breaks mutual-dilapidation 2x2 cluster deadlocks on recovery and gives 64x64 Coastal Bay live starting-parcel coastline', () => {
    // 1. A 2x2 cluster of dilapidated § Working (wealth=1) homes with zero distress & healthy LV must rehabilitate
    const w = makeFlatWorld(18, 1230, true);
    for (let x = 5; x <= 11; x++) applyToolToTile(w, x, 10, 'complete_street', { free: true });
    for (const [x, y] of [[7, 8], [8, 8], [7, 9], [8, 9]]) {
      applyToolToTile(w, x, y, 'green_res', { free: true });
      const t = w.tiles[idxOf(x, y, 18)];
      t.tier = 3;
      t.wealth = 1;
      t.dilapidated = true;
      t.distressTicks = 0;
    }
    refreshDerivedSystems(w, false);
    stepGrowth(w);
    for (const [x, y] of [[7, 8], [8, 8], [7, 9], [8, 9]]) {
      expect(w.tiles[idxOf(x, y, 18)].dilapidated).toBe(false);
    }

    // 2. Coastal Bay 64x64 starting center parcel includes live bay coastline (water + land) from Day 1
    const cb = createWorldFromPreset('coastal_bay', 2026, 64, { allParcelsOpen: false, sandboxMode: false });
    let ownedLand = 0;
    let ownedWater = 0;
    for (let y = 0; y < cb.size; y++) {
      for (let x = 0; x < cb.size; x++) {
        if (!isTileInOwnedParcel(cb, x, y)) continue;
        if (cb.elevation[idxOf(x, y, cb.size)] === 0) ownedWater++;
        else ownedLand++;
      }
    }
    expect(ownedLand).toBeGreaterThanOrEqual(200);
    expect(ownedWater).toBeGreaterThanOrEqual(40);
    // Starter wind turbine & battery bank still spawn on dry owned land inside the starting parcel
    expect(cb.tiles.some((t, i) => t.infra === 'wind_turbine' && cb.elevation[i] > 0)).toBe(true);
    expect(cb.tiles.some((t, i) => t.infra === 'battery_bank' && cb.elevation[i] > 0)).toBe(true);
  });

  it('surfaces contextual one-time discovery tips for Sunken Canals, Offshore Wind, Cargo Tramways, and Interchanges/Bike Hubs', () => {
    const w = makeFlatWorld(20, 1240, true);
    w.milestoneTier = 1;
    w.sandboxMode = false;
    const seen = new Set<DiscoveryTipId>();

    // 0. Suppressed during Pre-Founding Terraform mode
    w.terraformMode = true;
    w.activeEvent = 'cloudburst';
    expect(selectDiscoveryTip(w, { activeCategory: 'tools', activeTool: 'lower_terrain', seenIds: seen })).toBeNull();
    w.terraformMode = false;

    // 1. Sunken Cloudburst Canal tip triggers during active storm or Lower Terrace selection
    expect(selectDiscoveryTip(w, { activeCategory: 'tools', activeTool: 'inspect', seenIds: seen })?.id).toBe(
      'sunken_canal'
    );
    w.activeEvent = 'clear';
    // A bikeway along a single natural hillside step (only 1 higher neighbor) should NOT suppress the tip
    w.elevation[idxOf(10, 9, 20)] = 3;
    applyToolToTile(w, 10, 10, 'bike_greenway', { free: true });
    expect(selectDiscoveryTip(w, { activeCategory: 'tools', activeTool: 'lower_terrain', seenIds: seen })?.id).toBe(
      'sunken_canal'
    );
    w.elevation[idxOf(10, 9, 20)] = 2;
    // Once a real carved sunken canal trench (2+ higher walls) is built, tip auto-suppresses without even dismissing
    w.elevation[idxOf(10, 10, 20)] = 1;
    expect(isSunkenCanalTile(w, idxOf(10, 10, 20))).toBe(true);
    expect(selectDiscoveryTip(w, { activeCategory: 'tools', activeTool: 'lower_terrain', seenIds: seen })).toBeNull();

    // 2. Offshore Wind tip requires owned water and triggers on Energy tab / Wind tool; suppresses once built offshore
    expect(selectDiscoveryTip(w, { activeCategory: 'energy', activeTool: 'wind_turbine', seenIds: seen })).toBeNull();
    w.elevation[idxOf(15, 15, 20)] = 0;
    expect(selectDiscoveryTip(w, { activeCategory: 'energy', activeTool: 'wind_turbine', seenIds: seen })?.id).toBe(
      'offshore_wind'
    );
    applyToolToTile(w, 15, 15, 'wind_turbine', { free: true });
    expect(selectDiscoveryTip(w, { activeCategory: 'energy', activeTool: 'wind_turbine', seenIds: seen })).toBeNull();

    // 3. Cargo Tramway tip waits until Tier 2 unlocks Tramways and Eco-Industry exists, then suppresses once built or seen
    applyToolToTile(w, 5, 10, 'complete_street', { free: true });
    applyToolToTile(w, 5, 9, 'eco_industry', { free: true });
    expect(selectDiscoveryTip(w, { activeCategory: 'zones', activeTool: 'eco_industry', seenIds: seen })).toBeNull();
    w.milestoneTier = 2;
    expect(selectDiscoveryTip(w, { activeCategory: 'zones', activeTool: 'eco_industry', seenIds: seen })?.id).toBe(
      'cargo_tramway'
    );
    seen.add('cargo_tramway');
    expect(selectDiscoveryTip(w, { activeCategory: 'zones', activeTool: 'eco_industry', seenIds: seen })).toBeNull();

    // 4. Transit Interchange & Bike Hub tip triggers with 2+ transit stops & pop >= 100, and suppresses once Bike Hub placed
    w.metrics.population = 140;
    applyToolToTile(w, 6, 10, 'complete_street', { free: true });
    applyToolToTile(w, 7, 10, 'complete_street', { free: true });
    applyToolToTile(w, 5, 10, 'bus_stop', { free: true });
    applyToolToTile(w, 7, 10, 'bus_stop', { free: true });
    expect(selectDiscoveryTip(w, { activeCategory: 'mobility', activeTool: 'bus_stop', seenIds: seen })?.id).toBe(
      'station_interchange'
    );
    applyToolToTile(w, 6, 11, 'bike_hub', { free: true });
    expect(selectDiscoveryTip(w, { activeCategory: 'mobility', activeTool: 'bus_stop', seenIds: seen })).toBeNull();
  });
});





