import { describe, expect, it } from 'vitest';
import {
  applyToolToTile,
  buyParcel,
  createEmptyWorld,
  deserializeWorld,
  getToolLockReason,
  getToolTileCost,
  idxOf,
  isTileInOwnedParcel,
  serializeWorld,
  toggleTileAffordableLock,
  validateToolPlacement,
} from '../world';
import { createWorldFromPreset } from '../terrainGen';
import { refreshDerivedSystems, stepSimulation } from '../engine';
import { stepMicroclimate } from '../systems/microclimate';
import { recomputeFlowGraph, stepHydrology } from '../systems/hydrology';
import {
  computeIsochrone,
  getTramFreightHeadwayMult,
  inspectCivicTile,
  queryTileRoutes,
  stepMobility,
} from '../systems/mobility';
import { inspectEnergyTile, stepEnergy } from '../systems/energy';
import { stepGrowth } from '../systems/growth';
import { dispatchEmergencyAction, getEmergencyActionCost, triggerClimateEvent } from '../systems/events';
import { issueGreenBond, repayGreenBond, stepEconomy } from '../systems/economy';
import { recordAnnualReport, stepCivicChallenge, stepMilestones } from '../systems/milestones';
import { stepAdvisorsAndFeed } from '../systems/advisors';
import { DILEMMA_CATALOG, resolveDilemma, stepDilemmas } from '../systems/dilemmas';
import { computeCityDiagnostics } from '../systems/diagnostics';
import { createScenarioWorld, stepScenario } from '../systems/scenarios';
import { useGameStore } from '../../state/gameStore';

describe('Microclimate & Urban Heat Island', () => {
  it('warms asphalt/commercial clusters and cools tiles adjacent to sponge parks', () => {
    const world = createEmptyWorld('river_delta', 42, 16);
    world.elevation.fill(2);
    world.clock.season = 'summer';
    world.clock.hour = 14;

    // Hot cluster on the west
    applyToolToTile(world, 4, 8, 'complete_street', { free: true });
    applyToolToTile(world, 5, 8, 'commercial_hub', { free: true });
    world.tiles[idxOf(5, 8, 16)].tier = 3;

    // Cool sponge forest cluster on the east
    applyToolToTile(world, 11, 8, 'sponge_park', { free: true });
    applyToolToTile(world, 12, 8, 'sponge_park', { free: true });

    stepMicroclimate(world);

    const hotTileTemp = world.tileTemp[idxOf(5, 8, 16)];
    const coolNeighborTemp = world.tileTemp[idxOf(10, 8, 16)];
    const parkTemp = world.tileTemp[idxOf(11, 8, 16)];

    expect(hotTileTemp).toBeGreaterThan(coolNeighborTemp + 1.5);
    expect(parkTemp).toBeLessThan(coolNeighborTemp);

    // Heatwave raises temperatures and cuts comfort
    triggerClimateEvent(world, 'heatwave', 24);
    stepMicroclimate(world);
    expect(world.tileTemp[idxOf(5, 8, 16)]).toBeGreaterThan(hotTileTemp + 7);
    expect(world.thermalComfort[idxOf(5, 8, 16)]).toBeLessThan(0.5);
  });
});

describe('Sponge City Hydrology & Storm Surge', () => {
  it('routes rainfall downhill and reduces valley flooding when retention ponds sit uphill', () => {
    const makeSlope = () => {
      const w = createEmptyWorld('twin_ridge', 7, 12);
      for (let y = 0; y < 12; y++) {
        for (let x = 0; x < 12; x++) {
          // West-to-east descending terraces into a valley at x=8
          w.elevation[idxOf(x, y, 12)] = x <= 3 ? 4 : x <= 5 ? 3 : x <= 7 ? 2 : 1;
        }
      }
      // Impervious concrete upstream
      for (let x = 2; x <= 6; x++) {
        applyToolToTile(w, x, 6, 'complete_street', { free: true });
      }
      recomputeFlowGraph(w);
      triggerClimateEvent(w, 'cloudburst', 24);
      return w;
    };

    const bare = makeSlope();
    const sponged = makeSlope();

    // Place retention pond + sponge park right uphill of the valley at x=6..7
    applyToolToTile(sponged, 6, 6, 'retention_pond', { free: true });
    applyToolToTile(sponged, 7, 6, 'sponge_park', { free: true });

    for (let t = 0; t < 4; t++) {
      stepHydrology(bare);
      stepHydrology(sponged);
    }

    const bareValleyDepth = bare.waterDepth[idxOf(8, 6, 12)];
    const spongedValleyDepth = sponged.waterDepth[idxOf(8, 6, 12)];
    expect(spongedValleyDepth).toBeLessThan(bareValleyDepth);
    expect(sponged.retentionFill[idxOf(6, 6, 12)]).toBeGreaterThan(0.5);
  });

  it('attenuates coastal storm surge with living wetlands', () => {
    const world = createEmptyWorld('coastal_bay', 11, 10);
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        world.elevation[idxOf(x, y, 10)] = y >= 7 ? 0 : 1;
      }
    }
    // Protect x=2 shoreline with wetland; leave x=7 unprotected
    applyToolToTile(world, 2, 7, 'wetland', { free: true });
    recomputeFlowGraph(world);

    triggerClimateEvent(world, 'storm_surge', 24);
    stepHydrology(world);

    expect(world.waterDepth[idxOf(2, 6, 10)]).toBeLessThan(world.waterDepth[idxOf(7, 6, 10)]);
  });

  it('keeps Complete Streets passable near Sponge Parks (r=2) and Basins (r=3) during Cloudbursts while unbuffered downhill zones still flood', () => {
    const w = createEmptyWorld('coastal_bay', 19, 16);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        // Gentle north-to-south slope draining toward southern bay
        w.elevation[idxOf(x, y, 16)] = y >= 14 ? 0 : y >= 10 ? 1 : y >= 5 ? 2 : 3;
      }
    }
    // Buffered east-west street on west half (x=2..6, y=8) with Sponge Park 2 tiles away & Basin 3 tiles away
    for (let x = 2; x <= 6; x++) {
      applyToolToTile(w, x, 8, 'complete_street', { free: true });
    }
    applyToolToTile(w, 2, 6, 'sponge_park', { free: true }); // distance 2 from (2,8)
    applyToolToTile(w, 6, 5, 'retention_pond', { free: true }); // distance 3 from (6,8)

    // Unbuffered concrete commercial corridor uphill on east half draining into lowland (x=12, y=10)
    for (let y = 4; y <= 10; y++) {
      applyToolToTile(w, 12, y, 'commercial_hub', { free: true });
      w.tiles[idxOf(12, y, 16)].tier = 3;
    }

    recomputeFlowGraph(w);
    triggerClimateEvent(w, 'cloudburst', 24);
    for (let t = 0; t < 8; t++) {
      stepHydrology(w);
    }

    expect(w.tiles[idxOf(2, 8, 16)].flooded).toBe(false);
    expect(w.tiles[idxOf(6, 8, 16)].flooded).toBe(false);
    expect(w.tiles[idxOf(12, 10, 16)].flooded).toBe(true);
  });
});

describe('15-Minute Multimodal Mobility & Last-Mile Bike Hubs', () => {
  it('expands station catchment when a Last-Mile Bike Hub sits beside a Tram Stop', () => {
    const buildCorridor = (withBikeHub: boolean) => {
      const w = createEmptyWorld('river_delta', 9, 16);
      w.elevation.fill(2);
      // Tram stop at (2, 8) feeding a protected bikeway east to (11, 8)
      applyToolToTile(w, 2, 8, 'tram_stop', { free: true });
      for (let x = 3; x <= 11; x++) {
        applyToolToTile(w, x, 8, 'bike_greenway', { free: true });
      }
      if (withBikeHub) {
        applyToolToTile(w, 2, 7, 'bike_hub', { free: true });
      }
      refreshDerivedSystems(w, true);
      return w;
    };

    const withoutHub = buildCorridor(false);
    const withHub = buildCorridor(true);

    const isoWithout = computeIsochrone(withoutHub, idxOf(2, 8, 16));
    const isoWith = computeIsochrone(withHub, idxOf(2, 8, 16));

    // Distant tile at (9, 8) should be reached significantly faster with the bike hub
    expect(isoWith[idxOf(9, 8, 16)]).toBeLessThan(isoWithout[idxOf(9, 8, 16)]);
  });

  it('shifts modal split away from cars when shaded greenways replace hot bare streets', () => {
    const world = createEmptyWorld('river_delta', 19, 14);
    world.elevation.fill(2);
    world.clock.season = 'summer';
    world.clock.hour = 14;

    // Bare street linking res to commercial
    for (let x = 3; x <= 9; x++) {
      applyToolToTile(world, x, 7, 'complete_street', { free: true });
    }
    applyToolToTile(world, 3, 6, 'green_res', { free: true });
    world.tiles[idxOf(3, 6, 14)].tier = 2;
    world.tiles[idxOf(3, 6, 14)].population = 34;

    applyToolToTile(world, 9, 6, 'commercial_hub', { free: true });
    world.tiles[idxOf(9, 6, 14)].tier = 2;
    world.tiles[idxOf(9, 6, 14)].jobs = 42;

    stepMicroclimate(world);
    stepMobility(world);
    const carShareBefore = world.metrics.carPct;

    // Upgrade corridor to bike greenway + sponge parks + tram stop
    for (let x = 3; x <= 9; x++) {
      applyToolToTile(world, x, 7, 'bike_greenway', { free: true });
    }
    applyToolToTile(world, 5, 6, 'sponge_park', { free: true });
    applyToolToTile(world, 7, 6, 'sponge_park', { free: true });
    world.ordinances.bike_rebate = true;

    stepMicroclimate(world);
    stepMobility(world);
    expect(world.metrics.carPct).toBeLessThan(carShareBefore);
  });
});

describe('Clean Energy Grid & Organic Transit-Oriented Growth', () => {
  it('charges batteries with midday solar surplus and discharges overnight', () => {
    const world = createEmptyWorld('river_delta', 31, 12);
    world.elevation.fill(2);

    applyToolToTile(world, 2, 2, 'solar_array', { free: true });
    applyToolToTile(world, 3, 2, 'battery_bank', { free: true });
    applyToolToTile(world, 5, 5, 'green_res', { free: true });
    world.tiles[idxOf(5, 5, 12)].tier = 2;
    world.metrics.batteryStoredMWh = 0;

    // Midday sun charges battery
    world.clock.hour = 13;
    stepEnergy(world);
    expect(world.metrics.solarGenMW).toBeGreaterThan(25);
    expect(world.metrics.batteryStoredMWh).toBeGreaterThan(15);

    const charged = world.metrics.batteryStoredMWh;

    // Nighttime draws from battery with zero brownout
    world.clock.hour = 22;
    stepEnergy(world);
    expect(world.metrics.solarGenMW).toBe(0);
    expect(world.metrics.batteryStoredMWh).toBeLessThan(charged);
    expect(world.metrics.brownoutRatio).toBe(0);
  });

  it('strictly enforces player Height Caps while allowing uncapped neighbors to grow', () => {
    const world = createEmptyWorld('river_delta', 55, 14);
    world.elevation.fill(2);
    applyToolToTile(world, 2, 2, 'wind_turbine', { free: true });
    applyToolToTile(world, 3, 2, 'battery_bank', { free: true });
    world.metrics.batteryStoredMWh = 100;

    // Tram spine + stops + plazas + parks
    for (let x = 4; x <= 10; x++) {
      applyToolToTile(world, x, 7, 'tram_avenue', { free: true });
    }
    applyToolToTile(world, 6, 7, 'tram_stop', { free: true });
    applyToolToTile(world, 8, 7, 'tram_stop', { free: true });
    applyToolToTile(world, 7, 8, 'sponge_park', { free: true });

    // Two identical mixed-use tiles: one height-capped at Tier 1, one uncapped (Tier 4), plus Eco-Industry on the Cargo Tramway for goods supply
    applyToolToTile(world, 6, 6, 'mixed_use', { free: true });
    applyToolToTile(world, 8, 6, 'mixed_use', { free: true });
    applyToolToTile(world, 10, 6, 'eco_industry', { free: true });
    applyToolToTile(world, 6, 6, 'height_cap', { heightCapValue: 1 });

    recomputeFlowGraph(world);
    for (let k = 0; k < 42; k++) {
      stepSimulation(world);
    }

    expect(world.tiles[idxOf(6, 6, 14)].tier).toBe(1);
    expect(world.tiles[idxOf(8, 6, 14)].tier).toBeGreaterThanOrEqual(2);
  });
});

describe('Presets & Serialization Persistence', () => {
  it('generates a healthy Veridia Bay showcase city and round-trips cleanly via JSON', () => {
    const demo = createWorldFromPreset('demo_city', 2042);
    expect(demo.metrics.population).toBeGreaterThan(500);
    expect(demo.metrics.walkPct + demo.metrics.bikePct + demo.metrics.transitPct).toBeGreaterThan(60);
    expect(demo.corridors.length).toBeGreaterThan(3);

    const json = JSON.stringify(serializeWorld(demo));
    const restored = deserializeWorld(JSON.parse(json));
    refreshDerivedSystems(restored, true);

    expect(restored.cityName).toBe(demo.cityName);
    expect(restored.size).toBe(demo.size);
    expect(restored.metrics.population).toBe(demo.metrics.population);
    expect(restored.elevation[idxOf(15, 15, demo.size)]).toBe(demo.elevation[idxOf(15, 15, demo.size)]);
  });

  it('merges Bikeways crossing Complete Streets without severing freight continuity', () => {
    const world = createEmptyWorld('river_delta', 17, 12);
    world.elevation.fill(2);
    applyToolToTile(world, 5, 5, 'complete_street', { free: true });
    applyToolToTile(world, 5, 5, 'bike_greenway', { free: true });

    const cross = world.tiles[idxOf(5, 5, 12)];
    expect(cross.network).toBe('complete_street');
    expect(cross.sharedBike).toBe(true);

    // Tramway crossed by Complete Street preserves tram and marks sharedStreet
    applyToolToTile(world, 7, 5, 'tram_avenue', { free: true });
    applyToolToTile(world, 7, 5, 'complete_street', { free: true });
    const tramCross = world.tiles[idxOf(7, 5, 12)];
    expect(tramCross.network).toBe('tram_avenue');
    expect(tramCross.sharedStreet).toBe(true);
  });

  it('keeps Veridia Bay resilient through a 24h Cloudburst instead of collapsing', () => {
    const demo = createWorldFromPreset('demo_city', 2042);
    const startPop = demo.metrics.population;
    triggerClimateEvent(demo, 'cloudburst', 24);
    for (let t = 0; t < 12; t++) {
      stepSimulation(demo);
    }
    // Showcase sponge city should bend under heavy rain without catastrophic population collapse
    expect(demo.metrics.population).toBeGreaterThan(startPop * 0.75);
    expect(demo.metrics.resilienceScore).toBeGreaterThanOrEqual(40);
  });

  it('places starter power visibly near map center and gates Citizen Pulse on fresh maps', () => {
    const fresh = createWorldFromPreset('river_delta', 1088);
    expect(fresh.cityName).toBe('River Delta Valley');

    // Find starter wind turbine and confirm it sits within visible central region (not corner 0,0)
    const windIdx = fresh.tiles.findIndex((t) => t.infra === 'wind_turbine');
    expect(windIdx).toBeGreaterThan(-1);
    const wx = windIdx % fresh.size;
    const wy = Math.floor(windIdx / fresh.size);
    expect(Math.hypot(wx - fresh.size / 2, wy - fresh.size / 2)).toBeLessThanOrEqual(10);

    // 0-pop map should show surveyor guidance, not phantom tram commuters
    expect(fresh.citizenFeed[0]?.handle).toBe('@city_surveyor');
  });

  it('surfaces multiple simultaneous blockers in priority order in Tile Inspector data', () => {
    const world = createEmptyWorld('river_delta', 99, 10);
    world.elevation.fill(1);
    applyToolToTile(world, 5, 5, 'commercial_hub', { free: true });
    // Force active flood on a tile that ALSO lacks road access
    triggerClimateEvent(world, 'cloudburst', 24);
    world.waterDepth[idxOf(5, 5, 10)] = 1.6;
    stepSimulation(world);

    const tile = world.tiles[idxOf(5, 5, 10)];
    expect(tile.bottlenecks?.length).toBeGreaterThanOrEqual(2);
    expect(tile.bottlenecks?.[0]).toContain('Flooded');
    expect(tile.bottlenecks?.some((b) => b.includes('Needs adjacent'))).toBe(true);
  });

  it('computes Route Query commute flows for buildings and transit stations and scales capacity with Transit Funding', () => {
    const demo = createWorldFromPreset('demo_city', 2042);

    // Query a Mixed-Use building (10, 14) -> should produce concrete outbound commute paths
    const resQuery = queryTileRoutes(demo, idxOf(10, 14, demo.size));
    expect(resQuery.kind).toBe('building');
    expect(resQuery.totalTrips).toBeGreaterThan(0);
    expect(resQuery.routes.length).toBeGreaterThan(0);
    expect(resQuery.routes[0].path.length).toBeGreaterThanOrEqual(2);

    // Query a Tram Stop (15, 15) -> should track ridership and both feeder/trunk flows
    const stopIdx = idxOf(15, 15, demo.size);
    const stopQuery = queryTileRoutes(demo, stopIdx);
    expect(stopQuery.kind).toBe('station');
    expect(stopQuery.routes.length).toBeGreaterThan(0);
    expect(demo.stopRidership[stopIdx]).toBeGreaterThan(0);
    const cap100 = demo.stopCapacity[stopIdx];
    expect(cap100).toBeGreaterThan(0);

    // Cutting Transit Funding to 60% shrinks station capacity and lowers monthly upkeep
    const upkeep100 = demo.metrics.monthlyUpkeep;
    demo.metrics.transitFunding = 60;
    refreshDerivedSystems(demo, false);
    expect(demo.stopCapacity[stopIdx]).toBeLessThan(cap100);
    expect(demo.metrics.monthlyUpkeep).toBeLessThan(upkeep100);
  });
});

describe('Veteran SimCity Expansion: Validation, Civic Services, Transit Ladder & History', () => {
  it('validates shoreline requirements for wetlands and ferry piers with clear reasons', () => {
    const world = createEmptyWorld('coastal_bay', 21, 12);
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 12; x++) {
        world.elevation[idxOf(x, y, 12)] = y >= 9 ? 0 : 1;
      }
    }
    // Inland tile (5, 3) cannot hold a wetland or ferry pier
    const badWetland = validateToolPlacement(world, 5, 3, 'wetland');
    expect(badWetland.valid).toBe(false);
    expect(badWetland.reason).toBeTruthy();

    const badFerry = validateToolPlacement(world, 5, 3, 'ferry_pier');
    expect(badFerry.valid).toBe(false);
    expect(badFerry.reason).toBeTruthy();

    // Shoreline tile (5, 8) adjacent to water at y=9 is valid for ferry_pier
    const goodFerry = validateToolPlacement(world, 5, 8, 'ferry_pier');
    expect(goodFerry.valid).toBe(true);
  });

  it('connects Ferry Piers across water, boosts catchment with Bus Stops, and counts map-edge Regional Connections', () => {
    const world = createEmptyWorld('coastal_bay', 33, 14);
    for (let y = 0; y < 14; y++) {
      for (let x = 0; x < 14; x++) {
        // Water channel splits north (y<=5) and south (y>=9) shores
        world.elevation[idxOf(x, y, 14)] = y >= 6 && y <= 8 ? 0 : 1;
      }
    }
    // North shore Ferry Pier at (6, 5), South shore Ferry Pier at (6, 9)
    applyToolToTile(world, 6, 5, 'ferry_pier', { free: true });
    applyToolToTile(world, 6, 9, 'ferry_pier', { free: true });
    // Connect east map edge with a tram_avenue for a regional connection
    applyToolToTile(world, 13, 4, 'tram_avenue', { free: true });
    // Place a bus stop on a street on north shore
    applyToolToTile(world, 4, 5, 'bus_stop', { free: true });

    refreshDerivedSystems(world, true);

    const iso = computeIsochrone(world, idxOf(6, 5, 14));
    expect(iso[idxOf(6, 9, 14)]).toBeLessThan(15);
    expect(world.transitScore[idxOf(4, 5, 14)]).toBeGreaterThan(20);
    expect(world.metrics.regionalConnections).toBeGreaterThanOrEqual(1);
  });

  it('applies Cooling Clinic microclimate relief, Eco-School land value & Tier 4 gating, and construction scaffolding on upgrade', () => {
    const world = createEmptyWorld('river_delta', 44, 14);
    world.elevation.fill(2);
    world.clock.season = 'summer';
    world.clock.hour = 14;

    applyToolToTile(world, 6, 6, 'commercial_hub', { free: true });
    world.tiles[idxOf(6, 6, 14)].tier = 2;
    stepMicroclimate(world);
    const tempBeforeClinic = world.tileTemp[idxOf(6, 6, 14)];

    applyToolToTile(world, 7, 6, 'cooling_clinic', { free: true });
    stepMicroclimate(world);
    expect(world.tileTemp[idxOf(6, 6, 14)]).toBeLessThan(tempBeforeClinic);

    // Check Veridia Bay has active civic services, ferry piers, regional link, and no contradictory Tier 3 warning on Tier 3+ tiles
    const demo = createWorldFromPreset('demo_city', 2042);
    expect(demo.metrics.regionalConnections).toBeGreaterThanOrEqual(1);
    expect(demo.tiles.filter((t) => t.infra === 'ferry_pier').length).toBe(2);
    expect(demo.tiles.filter((t) => t.infra === 'cooling_clinic').length).toBe(1);
    expect(demo.tiles.filter((t) => t.infra === 'civic_school').length).toBe(1);
    expect(demo.tiles.filter((t) => t.infra === 'resilience_depot').length).toBe(1);
    const tier3Tiles = demo.tiles.filter((t) => t.zone !== 'none' && t.tier >= 3);
    expect(tier3Tiles.length).toBeGreaterThan(0);
    for (const t of tier3Tiles) {
      expect(t.bottleneck).not.toContain('for Tier 3');
    }

    // Triggering growth upgrade sets constructionTicks > 0
    const growWorld = createEmptyWorld('river_delta', 52, 12);
    growWorld.elevation.fill(2);
    applyToolToTile(growWorld, 2, 2, 'wind_turbine', { free: true });
    applyToolToTile(growWorld, 3, 2, 'battery_bank', { free: true });
    growWorld.metrics.batteryStoredMWh = 100;
    applyToolToTile(growWorld, 5, 6, 'complete_street', { free: true });
    applyToolToTile(growWorld, 5, 5, 'green_res', { free: true });
    growWorld.tiles[idxOf(5, 5, 12)].growthProgress = 99;
    stepSimulation(growWorld);
    expect(growWorld.tiles[idxOf(5, 5, 12)].tier).toBe(1);
    expect(growWorld.tiles[idxOf(5, 5, 12)].constructionTicks).toBeGreaterThan(0);
  });

  it('withholds municipal green grant at 0 population and persists daily history through JSON serialization', () => {
    const fresh = createWorldFromPreset('river_delta', 1088);
    expect(fresh.metrics.population).toBe(0);
    expect(fresh.metrics.monthlyIncome).toBe(0);

    const demo = createWorldFromPreset('demo_city', 2042);
    const initialHistoryLen = demo.history.length;
    // Advance 25 hourly ticks so at least 1 new daily history point is recorded
    for (let i = 0; i < 25; i++) {
      stepSimulation(demo);
    }
    expect(demo.history.length).toBeGreaterThan(initialHistoryLen);

    const restored = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(demo))));
    expect(restored.history.length).toBe(demo.history.length);
    expect(restored.history[0].population).toBe(demo.history[0].population);
  });

  it('protects existing streets and civic buildings when zoning over them', () => {
    const world = createEmptyWorld('coastal_bay', 77, 12);
    world.elevation.fill(2);
    applyToolToTile(world, 5, 5, 'complete_street', { free: true });
    applyToolToTile(world, 6, 5, 'civic_school', { free: true });

    const streetCheck = validateToolPlacement(world, 5, 5, 'mixed_use', { free: true });
    expect(streetCheck.valid).toBe(false);
    expect(streetCheck.reason).toContain('Street');

    const civicCheck = validateToolPlacement(world, 6, 5, 'green_res', { free: true });
    expect(civicCheck.valid).toBe(false);
    expect(civicCheck.reason).toContain('Civic');

    const res = applyToolToTile(world, 5, 5, 'mixed_use', { free: true });
    expect(res.changed).toBe(false);
    expect(world.tiles[idxOf(5, 5, 12)].network).toBe('complete_street');
  });

  it('generates real Ferry Pier ridership and ferry Route Query flows on Veridia Bay, starts on SU D1, and survives clear nights without brownouts', () => {
    const demo = createWorldFromPreset('demo_city', 2042);

    // Chart season label must match Summer D1
    expect(demo.history[0]?.label).toBe('SU D1');
    expect(demo.history[0]?.cleanEnergyPct).toBeGreaterThanOrEqual(95);

    // Both Ferry Piers carry real riders and return ferry-mode Route Query flows
    const pierIdx = demo.tiles.findIndex((t) => t.infra === 'ferry_pier');
    expect(pierIdx).toBeGreaterThan(-1);
    expect(demo.stopRidership[pierIdx]).toBeGreaterThan(0);
    const pierQuery = queryTileRoutes(demo, pierIdx);
    expect(pierQuery.byMode.ferry).toBeGreaterThan(0);

    // Full 24h cycle (12 ticks) in clear weather should not trigger rolling brownouts
    demo.activeEvent = 'clear';
    demo.forecast.daysUntil = 10;
    let maxBrownout = 0;
    for (let t = 0; t < 12; t++) {
      stepSimulation(demo);
      maxBrownout = Math.max(maxBrownout, demo.metrics.brownoutRatio);
    }
    expect(maxBrownout).toBeLessThanOrEqual(0.05);

    // Fresh coastal map starts in crisp morning daylight
    const coastal = createWorldFromPreset('coastal_bay', 2099);
    expect(coastal.clock.hour).toBe(9);
    expect(coastal.history[0]?.label).toBe('SP D1');
  });
});

describe('Pass B Deep Loop: Parcels, Milestones, Landmarks, Trade, Dilemmas, Scenarios & v2 Saves', () => {
  it('generates 48x48 maps with center-owned 3x3 expansion parcels and allows buying outer parcels', () => {
    const big = createWorldFromPreset('coastal_bay', 5150, 48, { allParcelsOpen: false, sandboxMode: false });
    expect(big.size).toBe(48);
    expect(big.ownedParcels.filter(Boolean).length).toBe(1);
    expect(isTileInOwnedParcel(big, 24, 24)).toBe(true);
    expect(isTileInOwnedParcel(big, 4, 4)).toBe(false);

    // Building outside owned parcel is blocked
    const blocked = validateToolPlacement(big, 4, 4, 'green_res', { free: true });
    expect(blocked.valid).toBe(false);
    expect(blocked.reason).toContain('parcel');

    // Buying NW parcel (0, 0) deducts §1,500 and unlocks tiles inside it
    const treasuryBefore = big.metrics.treasury;
    const buyRes = buyParcel(big, 0, 0);
    expect(buyRes.bought).toBe(true);
    expect(buyRes.cost).toBe(1500);
    expect(big.metrics.treasury).toBe(treasuryBefore - 1500);
    expect(isTileInOwnedParcel(big, 4, 4)).toBe(true);
  });

  it('enforces 5-Tier Milestone progression, unlocks landmarks & core tools, and bypasses locks in Sandbox', () => {
    const career = createWorldFromPreset('river_delta', 2222, 32, { sandboxMode: false });
    expect(career.sandboxMode).toBe(false);
    expect(career.milestoneTier).toBe(1);
    expect(getToolLockReason(career, 'tram_avenue')).toContain('Tier 2');
    expect(getToolLockReason(career, 'metro_station')).toContain('Tier 3');
    expect(getToolLockReason(career, 'mayors_hall')).toContain('Tier 1');

    // Reaching Pop 130 unlocks Tier 1 (80+ pop) but stays below Tier 2 (250+ pop)
    const treasuryBefore = career.metrics.treasury;
    career.clock.tick = 10;
    career.metrics.population = 130;
    stepMilestones(career);
    expect(career.milestoneTier).toBe(1);
    expect(career.unlockedLandmarks).toContain('mayors_hall');
    expect(getToolLockReason(career, 'tram_avenue')).toContain('Tier 2');

    // Reaching Pop 260 unlocks Tier 2 (250+ pop) tools, Botanical Conservatory, and grant
    career.metrics.population = 260;
    stepMilestones(career);
    expect(career.milestoneTier).toBeGreaterThanOrEqual(2);
    expect(career.unlockedLandmarks).toContain('botanical_conservatory');
    expect(getToolLockReason(career, 'tram_avenue')).toBeNull();
    expect(getToolLockReason(career, 'metro_station')).toContain('Tier 3');
    expect(career.metrics.treasury).toBeGreaterThan(treasuryBefore);

    // Sandbox toggle unlocks Tier 3 tools & all landmarks immediately
    career.sandboxMode = true;
    expect(getToolLockReason(career, 'metro_station')).toBeNull();
    expect(getToolLockReason(career, 'eco_arcology')).toBeNull();
  });

  it('applies unique mechanics for all 4 new reward landmarks (Tidal Array, Conservatory, Mayor Hall, Grand Hub)', () => {
    const world = createEmptyWorld('coastal_bay', 606, 16);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        world.elevation[idxOf(x, y, 16)] = y >= 13 ? 0 : 2;
      }
    }
    world.clock.hour = 2; // Nighttime — zero solar!
    world.clock.season = 'summer';

    // Offshore Tidal Array works 24/7 on coastal water/shoreline and outputs 120 MW
    const tidalRes = applyToolToTile(world, 6, 13, 'offshore_tidal_array', { free: true });
    expect(tidalRes.changed).toBe(true);
    stepEnergy(world);
    expect(world.metrics.powerGenMW).toBeGreaterThanOrEqual(115);

    // Botanical Conservatory cools nearby hot blocks strongly
    applyToolToTile(world, 8, 8, 'commercial_hub', { free: true });
    world.tiles[idxOf(8, 8, 16)].tier = 2;
    stepMicroclimate(world);
    const tempBefore = world.tileTemp[idxOf(8, 8, 16)];
    applyToolToTile(world, 9, 8, 'botanical_conservatory', { free: true });
    stepMicroclimate(world);
    expect(world.tileTemp[idxOf(8, 8, 16)]).toBeLessThan(tempBefore - 1.0);

    // Mayor's Hall boosts surrounding Land Value and Grand Central Hub boosts station capacity
    applyToolToTile(world, 4, 5, 'tram_avenue', { free: true });
    applyToolToTile(world, 4, 5, 'tram_stop', { free: true });
    stepSimulation(world);
    const lvBefore = world.landValue[idxOf(6, 5, 16)];
    const capBefore = world.stopCapacity[idxOf(4, 5, 16)];

    applyToolToTile(world, 5, 5, 'mayors_hall', { free: true });
    applyToolToTile(world, 4, 6, 'grand_mobility_hub', { free: true });
    stepSimulation(world);
    expect(world.landValue[idxOf(6, 5, 16)]).toBeGreaterThan(lvBefore);
    expect(world.stopCapacity[idxOf(4, 5, 16)]).toBeGreaterThan(capBefore);
  });

  it('tracks Named Neighbor connections, pays surplus Power Export & Eco-Freight trade contracts, and resolves Dilemmas & Annual Reports', () => {
    const demo = createWorldFromPreset('demo_city', 2042);
    // Veridia Bay links east (Solara Port) via tramway and south (Pelagic Isles) via ferry piers
    expect(demo.connectedNeighbors.east).toBe(true);
    expect(demo.connectedNeighbors.south).toBe(true);

    const incomeBase = demo.metrics.monthlyIncome;
    demo.tradeContracts.eco_freight = true;
    demo.tradeContracts.flood_mutual_aid = true;
    refreshDerivedSystems(demo, false);
    expect(demo.metrics.monthlyIncome).toBeGreaterThan(incomeBase);

    // Active trade contracts must persist through JSON save/load round-trips
    const reloadedTrade = deserializeWorld(serializeWorld(demo));
    expect(reloadedTrade.tradeContracts.eco_freight).toBe(true);
    expect(reloadedTrade.tradeContracts.flood_mutual_aid).toBe(true);
    expect(reloadedTrade.tradeContracts.power_export).toBe(false);

    // Dilemma resolution updates treasury/ordinance and clears activeDilemma
    demo.activeDilemma = DILEMMA_CATALOG[0]; // wetland_resort
    const tBefore = demo.metrics.treasury;
    const summary = resolveDilemma(demo, 0);
    expect(summary).toContain('Waterfront Resort');
    expect(demo.activeDilemma).toBeNull();
    expect(demo.metrics.treasury).toBe(tBefore + 1800);

    // Year-end Annual Climate Report Card grades the city cleanly
    recordAnnualReport(demo, 2026);
    expect(demo.unreadReport).not.toBeNull();
    expect(demo.unreadReport?.year).toBe(2026);
    expect(['A+', 'A', 'B+', 'B', 'C', 'D']).toContain(demo.unreadReport?.grade);
    expect(demo.unreadReport?.activeNeighbors.length).toBeGreaterThanOrEqual(1);
  });

  it('initializes all 3 Challenge Scenarios, prevents auto-win without action, and awards medals after sustained mastery', () => {
    const surge = createScenarioWorld('harbor_surge');
    expect(surge.scenario?.status).toBe('active');
    expect(surge.metrics.floodedTiles).toBeGreaterThan(0);
    const wetObjStart = surge.scenario?.objectives.find((o) => o.id === 'wetlands');
    expect(wetObjStart).toBeDefined();
    expect(wetObjStart?.met).toBe(false);

    // Waiting 3 full days (36 ticks) untouched MUST NOT auto-win Harbor After the Surge!
    for (let t = 0; t < 36; t++) {
      stepSimulation(surge);
    }
    expect(surge.scenario?.status).toBe('active');
    expect(surge.scenario?.holdTicks).toBe(0);

    const heat = createScenarioWorld('heat_dome');
    expect(heat.scenario?.status).toBe('active');
    expect(heat.activeEvent).toBe('heatwave');
    expect(100 - heat.metrics.carPct).toBeLessThan(70); // Genuinely car-heavy at start

    // Running 2 full days (24 ticks) without player action MUST NOT auto-win Heat Dome!
    for (let t = 0; t < 24; t++) {
      stepSimulation(heat);
    }
    expect(heat.scenario?.status).toBe('active');

    const miracle = createScenarioWorld('transit_miracle');
    expect(miracle.size).toBe(48);
    expect(miracle.scenario?.status).toBe('active');

    // Fulfilling Harbor Surge targets (including 6 Coastal Wetlands) requires sustained holdTicks before awarding medal
    let placedWetlands = 0;
    for (let i = 0; i < surge.tiles.length && placedWetlands < 6; i++) {
      if (surge.elevation[i] === 1 && surge.tiles[i].zone === 'none' && surge.tiles[i].network === 'none') {
        surge.tiles[i].infra = 'wetland';
        placedWetlands++;
      }
    }
    expect(placedWetlands).toBe(6);

    surge.metrics.population = 950;
    surge.metrics.resilienceScore = 82;
    surge.metrics.floodedTiles = 0;
    surge.clock.year = surge.scenario!.deadlineYear - 1;
    stepScenario(surge, true);
    expect(surge.scenario?.status).toBe('active');
    expect(surge.scenario?.holdTicks).toBe(1);

    // Completing the full requiredHoldTicks wins and awards a medal
    for (let t = 1; t < surge.scenario!.requiredHoldTicks; t++) {
      stepScenario(surge, true);
    }
    expect(surge.scenario?.status).toBe('won');
    expect(['gold', 'silver', 'bronze']).toContain(surge.scenario?.medal);
  }, 15000);

  it('migrates legacy version 1 saves seamlessly into v2 WorldState defaults', () => {
    const demo = createWorldFromPreset('demo_city', 2042);
    const v2Json = JSON.parse(JSON.stringify(serializeWorld(demo)));
    expect(v2Json.version).toBe(2);

    // Simulate a legacy v1 payload lacking all Pass B fields
    const legacyV1 = { ...v2Json, version: 1 };
    delete legacyV1.ownedParcels;
    delete legacyV1.sandboxMode;
    delete legacyV1.milestoneTier;
    delete legacyV1.unlockedLandmarks;
    delete legacyV1.tradeContracts;
    delete legacyV1.annualReports;

    const restored = deserializeWorld(legacyV1);
    expect(restored.ownedParcels).toHaveLength(9);
    expect(restored.ownedParcels.every(Boolean)).toBe(true);
    expect(restored.sandboxMode).toBe(true);
    expect(restored.milestoneTier).toBe(5);
    expect(restored.tradeContracts.eco_freight).toBe(false);
    expect(restored.cityName).toBe('Veridia Bay');
  });

  it('locks building tier with Make Historical and persists custom District Signs across serialization', () => {
    const world = createEmptyWorld('river_delta', 808, 12);
    world.elevation.fill(2);
    applyToolToTile(world, 2, 2, 'wind_turbine', { free: true });
    applyToolToTile(world, 3, 2, 'battery_bank', { free: true });
    world.metrics.batteryStoredMWh = 200;
    applyToolToTile(world, 5, 6, 'tram_avenue', { free: true });
    applyToolToTile(world, 5, 6, 'tram_stop', { free: true });
    applyToolToTile(world, 5, 5, 'mixed_use', { free: true });

    const tile = world.tiles[idxOf(5, 5, 12)];
    tile.tier = 1;
    tile.historical = true;
    tile.growthProgress = 100;
    for (let i = 0; i < 6; i++) {
      stepSimulation(world);
    }
    expect(tile.tier).toBe(1);
    expect(tile.bottleneck).toContain('Preserved Historical');

    world.districts.push({ id: 'd_test', x: 5, y: 5, name: 'Old Quarter' });
    const roundTrip = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(world))));
    expect(roundTrip.districts).toHaveLength(1);
    expect(roundTrip.districts[0].name).toBe('Old Quarter');
    expect(roundTrip.tiles[idxOf(5, 5, 12)].historical).toBe(true);
  });

  it('populates line-item BudgetLedger, scales Civic Services upkeep, and supports Green Bond issue + repayment', () => {
    const demo = createWorldFromPreset('demo_city', 2042);
    const ledger = demo.metrics.budgetLedger;
    expect(ledger).toBeDefined();
    expect((ledger?.resTax ?? 0) + (ledger?.mixedTax ?? 0) + (ledger?.commTax ?? 0)).toBeGreaterThan(0);
    expect(ledger?.civicUpkeep).toBeGreaterThan(0);

    const civic100 = ledger!.civicUpkeep;
    demo.metrics.civicFunding = 60;
    refreshDerivedSystems(demo, false);
    expect(demo.metrics.budgetLedger!.civicUpkeep).toBeLessThan(civic100);

    // Issue and then repay a Green Bond cleanly
    const t0 = demo.metrics.treasury;
    expect(issueGreenBond(demo).ok).toBe(true);
    expect(demo.metrics.bondDebt).toBe(2750);
    expect(demo.metrics.treasury).toBe(t0 + 2500);

    const repay = repayGreenBond(demo);
    expect(repay.ok).toBe(true);
    expect(repay.paid).toBe(2500);
    expect(demo.metrics.bondDebt).toBe(250);
  });

  it('executes active Emergency Dispatch actions with 12h cooldown and sustained cooling relief', () => {
    const demo = createWorldFromPreset('demo_city', 2042);

    // 1. Cooling shelters during heatwave: sustained -2.2°C survives refreshDerivedSystems + triggers 12h cooldown
    triggerClimateEvent(demo, 'heatwave', 24);
    refreshDerivedSystems(demo, false);
    const heatBefore = demo.metrics.avgCityTempC;
    const coolRes = dispatchEmergencyAction(demo, 'cooling_shelters');
    expect(coolRes.ok).toBe(true);
    expect(demo.emergencyCooldownHours).toBe(12);
    expect(demo.coolingReliefHours).toBe(12);
    refreshDerivedSystems(demo, false);
    expect(demo.metrics.avgCityTempC).toBeLessThan(heatBefore - 1.5);
    expect(demo.eventTicksRemaining).toBeLessThan(24);

    // Immediate spam click is blocked by cooldown
    const blocked = dispatchEmergencyAction(demo, 'cooling_shelters');
    expect(blocked.ok).toBe(false);
    expect(blocked.message).toContain('cooldown');

    // 2. Flood pumps drain inundated tiles after cooldown clears
    demo.emergencyCooldownHours = 0;
    const floodIdx = idxOf(15, 22, demo.size);
    demo.waterDepth[floodIdx] = 0.85;
    demo.tiles[floodIdx].flooded = true;
    demo.metrics.floodedTiles = 1;
    const pumpRes = dispatchEmergencyAction(demo, 'flood_pumps');
    expect(pumpRes.ok).toBe(true);
    expect(demo.waterDepth[floodIdx]).toBeLessThan(0.45);
    expect(demo.tiles[floodIdx].flooded).toBe(false);

    // 3. Emergency Grid Reserve clears brownouts & restores battery charge
    demo.emergencyCooldownHours = 0;
    demo.metrics.batteryStoredMWh = 0;
    demo.metrics.brownoutRatio = 0.5;
    demo.tiles[floodIdx].powered = false;
    const gridRes = dispatchEmergencyAction(demo, 'battery_boost');
    expect(gridRes.ok).toBe(true);
    expect(demo.metrics.batteryStoredMWh).toBeGreaterThanOrEqual(350);
    expect(demo.metrics.brownoutRatio).toBe(0);
    expect(demo.tiles[floodIdx].powered).toBe(true);
  });

  it('scales happiness & advisors with Eco-Civic funding, aligns Arcology to 360/220, fixes Chronicle Year-1 delta, and sets scenario districts', () => {
    const demo = createWorldFromPreset('demo_city', 2042);
    const happy100 = demo.metrics.happinessScore;
    demo.metrics.civicFunding = 55;
    stepSimulation(demo);
    expect(demo.metrics.happinessScore).toBeLessThan(happy100);
    expect(demo.advisors.some((a) => a.id === 'adv-civic-cut')).toBe(true);

    // Year-1 Chronicle popDelta compares against initial history snapshot rather than 0
    const report = recordAnnualReport(demo, 2026);
    expect(report.popDelta).toBe(demo.metrics.population - demo.history[0].population);
    expect(report.popDelta).toBeLessThan(1000);

    // Canopy Arcology provides 360 Pop / 220 Jobs matching TileInspector
    const arcologyTile = demo.tiles[idxOf(8, 8, demo.size)];
    arcologyTile.zone = 'none';
    arcologyTile.network = 'none';
    arcologyTile.infra = 'eco_arcology';
    stepSimulation(demo);
    expect(arcologyTile.population).toBe(360);
    expect(arcologyTile.jobs).toBe(220);

    // Challenge scenarios carry their own thematic district plaques
    const surge = createScenarioWorld('harbor_surge');
    expect(surge.districts.some((d) => d.name === 'Harbor Core')).toBe(true);
    expect(surge.districts.some((d) => d.name === 'Veridia Core')).toBe(false);

    const heat = createScenarioWorld('heat_dome');
    expect(heat.districts.some((d) => d.name === 'Sunbelt Core')).toBe(true);
    expect(heat.districts.some((d) => d.name === 'Veridia Core')).toBe(false);
  });

  it('allows single-terrace hillside roads (Δelev = 1) while blocking sheer 2+ terrace cliffs', () => {
    const world = createEmptyWorld('twin_ridge', 99, 12);
    world.elevation.fill(1);
    world.elevation[idxOf(5, 5, 12)] = 1;
    world.elevation[idxOf(6, 5, 12)] = 2; // gentle Δelev = 1 terrace step
    world.elevation[idxOf(5, 6, 12)] = 3; // sheer Δelev = 2 cliff

    // Base street at L1
    expect(applyToolToTile(world, 5, 5, 'complete_street', { free: true }).changed).toBe(true);

    // Adjacent L2 tile (Δelev = 1) is allowed and auto-ramps cleanly
    const gentleCheck = validateToolPlacement(world, 6, 5, 'complete_street', { free: true });
    expect(gentleCheck.valid).toBe(true);
    expect(applyToolToTile(world, 6, 5, 'complete_street', { free: true }).changed).toBe(true);

    // Adjacent L3 tile (Δelev = 2 from L1 street) is rejected with clear slope guidance
    const steepCheck = validateToolPlacement(world, 5, 6, 'complete_street', { free: true });
    expect(steepCheck.valid).toBe(false);
    expect(steepCheck.reason).toContain('Slope too steep');

    const steepTram = validateToolPlacement(world, 5, 6, 'tram_avenue', { free: true });
    expect(steepTram.valid).toBe(false);
    expect(steepTram.reason).toContain('Slope too steep');
  });

  it('scales cashflow, starting treasury, storm repairs, tax penalties, and emergency costs across Cozy/Standard/Veteran', () => {
    const cozyFresh = createWorldFromPreset('river_delta', 101, 32, { difficulty: 'cozy' });
    const stdFresh = createWorldFromPreset('river_delta', 101, 32, { difficulty: 'standard' });
    const vetFresh = createWorldFromPreset('river_delta', 101, 32, { difficulty: 'veteran' });
    expect(cozyFresh.metrics.treasury).toBe(6500);
    expect(stdFresh.metrics.treasury).toBe(3400);
    expect(vetFresh.metrics.treasury).toBe(2200);

    const cozyDemo = createWorldFromPreset('demo_city', 2042, 32, { difficulty: 'cozy' });
    const stdDemo = createWorldFromPreset('demo_city', 2042, 32, { difficulty: 'standard' });
    const vetDemo = createWorldFromPreset('demo_city', 2042, 32, { difficulty: 'veteran' });
    expect(cozyDemo.metrics.netCashflow).toBeGreaterThan(stdDemo.metrics.netCashflow);
    expect(stdDemo.metrics.netCashflow).toBeGreaterThan(vetDemo.metrics.netCashflow);
    expect(stdDemo.metrics.netCashflow).toBeGreaterThan(200);
    expect(stdDemo.metrics.netCashflow).toBeLessThan(1100);
    expect(vetDemo.metrics.netCashflow).toBeGreaterThan(0);

    // Emergency dispatch costs scale up with population and Veteran difficulty
    expect(getEmergencyActionCost(stdDemo, 'cooling_shelters')).toBeGreaterThan(
      getEmergencyActionCost(stdFresh, 'cooling_shelters')
    );
    expect(getEmergencyActionCost(vetDemo, 'cooling_shelters')).toBeGreaterThan(
      getEmergencyActionCost(cozyDemo, 'cooling_shelters')
    );

    // Harbor After the Surge incurs immediate Storm Repairs expense for flooded infrastructure
    const surge = createScenarioWorld('harbor_surge');
    expect(surge.metrics.budgetLedger?.stormRepairCost ?? 0).toBeGreaterThan(0);

    // Steep nonlinear tax penalty above 8% hits both demand and citywide happiness
    const happyBefore = stdDemo.metrics.happinessScore;
    const demBefore = stdDemo.metrics.demand.commercial_hub;
    stdDemo.metrics.taxRates.green_res = 12;
    stdDemo.metrics.taxRates.mixed_use = 12;
    stdDemo.metrics.taxRates.commercial_hub = 12;
    stdDemo.metrics.taxRates.eco_industry = 12;
    stepSimulation(stdDemo);
    expect(stdDemo.metrics.demand.commercial_hub).toBeLessThan(demBefore - 40);
    expect(stdDemo.metrics.happinessScore).toBeLessThan(happyBefore);

    // Difficulty persists across JSON save/load and defaults to standard on older saves
    const saved = serializeWorld(vetDemo);
    const restored = deserializeWorld(JSON.parse(JSON.stringify(saved)));
    expect(restored.difficulty).toBe('veteran');
    const legacy = JSON.parse(JSON.stringify(saved));
    delete legacy.difficulty;
    expect(deserializeWorld(legacy).difficulty).toBe('standard');
  });

  it('penalizes blackout/flood tax revenue, separates Bus feeder vs Rapid transit scores, and reports accurate Arcology hints', () => {
    // 1. Fresh Spring map has seasonal Spring forecast (not Summer Heatwave)
    const springWorld = createWorldFromPreset('river_delta', 1088, 32);
    expect(springWorld.clock.season).toBe('spring');
    expect(springWorld.forecast.label).toContain('Spring');

    // 2. Bus Stop caps transitScore <= 48 while Tram/Metro unlocks rapid > 55
    const transitWorld = createEmptyWorld('river_delta', 505, 14);
    transitWorld.elevation.fill(2);
    applyToolToTile(transitWorld, 2, 2, 'wind_turbine', { free: true });
    for (let x = 4; x <= 10; x++) {
      applyToolToTile(transitWorld, x, 6, 'complete_street', { free: true });
    }
    applyToolToTile(transitWorld, 6, 6, 'bus_stop', { free: true });
    applyToolToTile(transitWorld, 6, 5, 'mixed_use', { free: true });
    refreshDerivedSystems(transitWorld, true);
    const busScore = transitWorld.transitScore[idxOf(6, 5, 14)];
    expect(busScore).toBeGreaterThan(20);
    expect(busScore).toBeLessThanOrEqual(48);

    // Adding rapid Metro Station unlocks high rapid transitScore (> 55)
    applyToolToTile(transitWorld, 7, 6, 'metro_station', { free: true });
    refreshDerivedSystems(transitWorld, false);
    expect(transitWorld.transitScore[idxOf(6, 5, 14)]).toBeGreaterThan(55);

    // 3. Blacked-out and flooded buildings suffer major tax revenue loss
    const taxWorld = createWorldFromPreset('demo_city', 2042);
    const healthyIncome = taxWorld.metrics.monthlyIncome;
    for (const t of taxWorld.tiles) {
      if (t.zone !== 'none' && t.tier > 0) t.powered = false;
    }
    refreshDerivedSystems(taxWorld, false);
    // Keep all buildings unpowered to check stepEconomy directly via tick
    const demo2 = createWorldFromPreset('demo_city', 2042);
    for (const t of demo2.tiles) {
      if (t.infra === 'wind_turbine' || t.infra === 'solar_array' || t.infra === 'battery_bank') {
        t.infra = 'none';
      }
    }
    demo2.metrics.batteryStoredMWh = 0;
    refreshDerivedSystems(demo2, false);
    expect(demo2.metrics.monthlyIncome).toBeLessThan(healthyIncome * 0.55);

    // 4. Arthur reports accurate remaining Arcology gates (including 2,200 pop)
    demo2.metrics.population = 2300;
    stepAdvisorsAndFeed(demo2);
    const arthur = demo2.advisors.find((a) => a.advisor === 'treasurer');
    if (arthur && arthur.id === 'adv-budget-ok') {
      expect(arthur.text).not.toContain('2,200 pop');
      expect(arthur.text).toContain('clean grid');
    }
  });

  it('enforces 2-strike Municipal Receivership, Emergency Stabilization Bond, construction freeze, Grade F report, and recovery', () => {
    const city = createWorldFromPreset('river_delta', 404, 32, { sandboxMode: false, difficulty: 'standard' });
    city.metrics.treasury = -900;
    city.metrics.bondDebt = 10000; // At max debt cap -> no auto-bond bailout

    // Strike 1 on payday -> warning + Arthur critical alert, paid construction still allowed
    stepEconomy(city, true);
    expect(city.deficitStrikes).toBe(1);
    expect(city.fiscalStatus).toBe('warning');
    stepAdvisorsAndFeed(city);
    expect(city.advisors.some((a) => a.id === 'adv-fiscal-warn')).toBe(true);

    // Strike 2 on next payday while still < -§500 and at max bond cap -> Municipal Receivership!
    city.metrics.treasury = -950;
    city.metrics.bondDebt = 10500;
    stepEconomy(city, true);
    expect(city.deficitStrikes).toBe(2);
    expect(city.fiscalStatus).toBe('receivership');
    stepAdvisorsAndFeed(city);
    expect(city.advisors.some((a) => a.id === 'adv-receivership')).toBe(true);

    // Paid construction is frozen during receivership
    let landX = 16;
    let landY = 16;
    for (let y = 10; y < 22; y++) {
      for (let x = 10; x < 22; x++) {
        if (city.elevation[idxOf(x, y, 32)] >= 1) {
          landX = x;
          landY = y;
          break;
        }
      }
    }
    const frozen = validateToolPlacement(city, landX, landY, 'complete_street');
    expect(frozen.valid).toBe(false);
    expect(frozen.reason).toContain('Municipal Receivership');

    // Year-end Chronicle report issues Grade F during receivership
    const report = recordAnnualReport(city, 2027);
    expect(report.grade).toBe('F');
    expect(report.highlight).toContain('RECEIVERSHIP');

    // Recovering treasury back to >= §0 after payday clears receivership and lifts the freeze
    city.metrics.treasury = 2500;
    stepEconomy(city, true);
    expect(city.deficitStrikes).toBe(0);
    expect(city.fiscalStatus).toBe('healthy');
    expect(validateToolPlacement(city, landX, landY, 'complete_street').valid).toBe(true);

    // Auto-issued Emergency Stabilization Bond triggers on Strike 2 when below debt cap
    const city2 = createWorldFromPreset('river_delta', 405, 32, { sandboxMode: false });
    city2.metrics.bondDebt = 0;
    city2.metrics.treasury = -700;
    stepEconomy(city2, true); // Strike 1
    city2.metrics.treasury = -700;
    stepEconomy(city2, true); // Strike 2 -> +§2,000 cash & +§2,500 bondDebt (pulls above §0 -> warning)
    expect(city2.metrics.bondDebt).toBe(2500);
    expect(city2.metrics.treasury).toBeGreaterThan(500);
    expect(city2.fiscalStatus).toBe('warning');
  });

  it('supports free map-wide Pre-Founding Terrain Sculptor mode (even on unowned 48x48 parcels) and auto-exits on build', () => {
    const sculpt = createWorldFromPreset('coastal_bay', 818, 48, {
      allParcelsOpen: false,
      sandboxMode: false,
      terraformMode: true,
    });
    expect(sculpt.terraformMode).toBe(true);
    expect(isTileInOwnedParcel(sculpt, 3, 3)).toBe(false);

    // Raise & lower terrain work anywhere on the map for §0 while terraformMode is active
    const treasuryBefore = sculpt.metrics.treasury;
    const elev0 = sculpt.elevation[idxOf(3, 3, 48)];
    const checkOuter = validateToolPlacement(sculpt, 3, 3, 'raise_terrain');
    expect(checkOuter.valid).toBe(true);
    expect(checkOuter.cost).toBe(0);
    const raiseRes = applyToolToTile(sculpt, 3, 3, 'raise_terrain');
    expect(raiseRes.changed).toBe(true);
    expect(raiseRes.cost).toBe(0);
    expect(sculpt.metrics.treasury).toBe(treasuryBefore);
    expect(sculpt.elevation[idxOf(3, 3, 48)]).toBe(Math.min(5, elev0 + 1));

    // Persists across JSON save/load
    const restored = deserializeWorld(JSON.parse(JSON.stringify(serializeWorld(sculpt))));
    expect(restored.terraformMode).toBe(true);

    // Placing any regular structure inside the owned center parcel auto-exits terraformMode
    let cx = 24;
    let cy = 24;
    for (let y = 18; y < 30; y++) {
      for (let x = 18; x < 30; x++) {
        if (validateToolPlacement(sculpt, x, y, 'complete_street').valid) {
          cx = x;
          cy = y;
          break;
        }
      }
    }
    const buildRes = applyToolToTile(sculpt, cx, cy, 'complete_street');
    expect(buildRes.changed).toBe(true);
    expect(sculpt.terraformMode).toBe(false);

    // Once exited, outer parcel terraforming is locked again
    const afterExit = validateToolPlacement(sculpt, 3, 3, 'raise_terrain');
    expect(afterExit.valid).toBe(false);
    expect(afterExit.reason).toContain('parcel');
  });

  it('gates Tier 3 on Civic or Rapid Transit, downgrades buildings under sustained blackout distress, and escalates climate across years', () => {
    // 1. Tier 3 requires Cooling Clinic / Eco-School OR Rapid Transit (Bus Stop alone caps at Tier 2!)
    const w = createEmptyWorld('river_delta', 313, 14);
    w.elevation.fill(2);
    applyToolToTile(w, 2, 2, 'wind_turbine', { free: true });
    applyToolToTile(w, 3, 2, 'battery_bank', { free: true });
    w.metrics.batteryStoredMWh = 200;
    for (let x = 4; x <= 10; x++) {
      applyToolToTile(w, x, 7, 'complete_street', { free: true });
    }
    applyToolToTile(w, 5, 7, 'bus_stop', { free: true });
    applyToolToTile(w, 9, 7, 'bus_stop', { free: true });
    applyToolToTile(w, 6, 8, 'sponge_park', { free: true });
    applyToolToTile(w, 6, 6, 'mixed_use', { free: true });
    applyToolToTile(w, 7, 6, 'mixed_use', { free: true });
    applyToolToTile(w, 10, 6, 'eco_industry', { free: true });
    w.tiles[idxOf(10, 6, 14)].tier = 1;
    w.tiles[idxOf(6, 6, 14)].tier = 2;
    w.tiles[idxOf(7, 6, 14)].tier = 2;
    w.tiles[idxOf(6, 6, 14)].growthProgress = 99;
    recomputeFlowGraph(w);
    stepSimulation(w);
    expect(w.tiles[idxOf(6, 6, 14)].tier).toBe(2);
    expect(w.tiles[idxOf(6, 6, 14)].bottlenecks?.some((b) => b.includes('Cooling Clinic / Eco-School'))).toBe(true);

    // Adding a Cooling Clinic unlocks Tier 3 growth!
    applyToolToTile(w, 8, 8, 'cooling_clinic', { free: true });
    w.tiles[idxOf(6, 6, 14)].growthProgress = 99;
    stepSimulation(w);
    expect(w.tiles[idxOf(6, 6, 14)].tier).toBe(3);

    // 2. Sustained blackout distress sheds occupancy and downgrades Tier 3 -> Tier 2
    applyToolToTile(w, 2, 2, 'bulldoze', { free: true });
    applyToolToTile(w, 3, 2, 'bulldoze', { free: true });
    applyToolToTile(w, 8, 6, 'commercial_hub', { free: true });
    applyToolToTile(w, 9, 6, 'commercial_hub', { free: true });
    w.tiles[idxOf(8, 6, 14)].tier = 3;
    w.tiles[idxOf(9, 6, 14)].tier = 3;
    w.metrics.batteryStoredMWh = 0;
    const t66 = w.tiles[idxOf(6, 6, 14)];
    t66.tier = 3;
    t66.distressTicks = 0;
    for (let k = 0; k < 22; k++) {
      stepSimulation(w);
    }
    expect(t66.tier).toBe(2);

    // 3. Multi-year climate escalation makes Year 2029 Heatwaves warmer & Cloudbursts heavier than Year 2026
    const clim = createEmptyWorld('river_delta', 717, 12);
    clim.elevation.fill(2);
    clim.clock.season = 'summer';
    clim.clock.hour = 14;
    clim.activeEvent = 'heatwave';
    clim.clock.year = 2026;
    stepMicroclimate(clim);
    const heat2026 = clim.metrics.ambientTempC;
    clim.clock.year = 2029;
    stepMicroclimate(clim);
    expect(clim.metrics.ambientTempC).toBeGreaterThan(heat2026 + 1.0);

    clim.activeEvent = 'cloudburst';
    clim.clock.year = 2026;
    stepHydrology(clim);
    const rain2026 = clim.metrics.rainfallMmHr;
    clim.clock.year = 2029;
    stepHydrology(clim);
    expect(clim.metrics.rainfallMmHr).toBeGreaterThan(rain2026);
  });

  it('enforces open-water edge checks for Pelagic Ferry links, triggers District Synergies, and pays out Civic Challenges', () => {
    // 1. Landlocked pond Ferry Pier does NOT connect to Pelagic Isles (south border)
    const inland = createEmptyWorld('river_delta', 919, 14);
    inland.elevation.fill(2);
    inland.elevation[idxOf(6, 6, 14)] = 0;
    inland.elevation[idxOf(7, 6, 14)] = 0;
    applyToolToTile(inland, 6, 6, 'ferry_pier', { free: true });
    stepMobility(inland);
    expect(inland.connectedNeighbors.south).toBe(false);

    // Connecting that waterway to the southern border opens Pelagic Isles!
    for (let y = 7; y < 14; y++) {
      inland.elevation[idxOf(6, y, 14)] = 0;
    }
    stepMobility(inland);
    expect(inland.connectedNeighbors.south).toBe(true);

    // 2. Ordinance + Infrastructure Synergies activate cleanly on Veridia Bay
    const demo = createWorldFromPreset('demo_city', 2042);
    demo.ordinances.cool_roofs = true;
    demo.ordinances.canopy_protection = true;
    demo.ordinances.smart_microgrid = true;
    demo.ordinances.bike_rebate = true;
    demo.ordinances.free_transit = true;
    refreshDerivedSystems(demo, false);
    expect(demo.metrics.activeSynergies).toContain('Urban Oasis Canopy');
    expect(demo.metrics.activeSynergies).toContain('Zero-Carbon Microgrid');
    expect(demo.metrics.activeSynergies).toContain('15-Minute Cyclist Boom');

    // 3. Rotating Regional Civic Challenge advances and awards treasury grant upon completion
    demo.activeChallenge = {
      id: 'clean_grid_sprint',
      title: 'Clean Grid Sprint',
      partner: 'Veridia Climate Council',
      description: 'Keep clean grid >= 95%',
      metric: 'clean_grid_streak',
      targetLabel: 'Grid >= 95%',
      progressTicks: 35,
      requiredTicks: 36,
      rewardFunds: 600,
      yearIssued: 2026,
      completed: false,
    };
    demo.metrics.cleanEnergyPct = 100;
    demo.metrics.brownoutRatio = 0;
    const tBefore = demo.metrics.treasury;
    const res = stepCivicChallenge(demo, true);
    expect(res.completedTitle).toContain('Clean Grid Sprint');
    expect(demo.activeChallenge.completed).toBe(true);
    expect(demo.completedChallenges).toContain('clean_grid_sprint');
    expect(demo.metrics.treasury).toBe(tBefore + 600);
  });

  it('enforces spatial Commercial/Residential supply-demand, Bus gridlock demand drag, and Transit-driven Civic Reach', () => {
    // 1. Transit-driven Civic Reach: Eco-School reaches 10 tiles away ONLY when connected by rapid transit (not disconnected grass)
    const civic = createEmptyWorld('river_delta', 501, 16);
    civic.elevation.fill(2);
    applyToolToTile(civic, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(civic, 2, 1, 'battery_bank', { free: true });
    civic.metrics.batteryStoredMWh = 200;
    applyToolToTile(civic, 2, 6, 'civic_school', { free: true });
    refreshDerivedSystems(civic, true);
    expect(civic.schoolAccess[idxOf(12, 6, 16)]).toBe(0);

    // Connect a Grass-Track Tramway from (2,7) to (12,7): Eco-School now reaches (12,6) 10 tiles away via transit!
    for (let x = 2; x <= 12; x++) {
      applyToolToTile(civic, x, 7, 'tram_avenue', { free: true });
    }
    refreshDerivedSystems(civic, false);
    expect(civic.schoolAccess[idxOf(12, 6, 16)]).toBeGreaterThanOrEqual(25);

    // 2. Spatial Supply & Demand: isolated Commercial stalls at Tier 1 (low shopper access); connected Commercial upgrades!
    const market = createEmptyWorld('river_delta', 502, 18);
    market.elevation.fill(2);
    applyToolToTile(market, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(market, 2, 1, 'battery_bank', { free: true });
    market.metrics.batteryStoredMWh = 200;

    // Isolated Commercial strip on far east edge (x=15, no housing connected)
    applyToolToTile(market, 15, 14, 'complete_street', { free: true });
    applyToolToTile(market, 15, 13, 'commercial_hub', { free: true });
    market.tiles[idxOf(15, 13, 18)].tier = 1;
    market.tiles[idxOf(15, 13, 18)].growthProgress = 99;

    // Connected Commercial beside housing + tramway on west side (x=4..8, y=5)
    for (let x = 3; x <= 9; x++) {
      applyToolToTile(market, x, 6, 'tram_avenue', { free: true });
    }
    applyToolToTile(market, 4, 6, 'tram_stop', { free: true });
    applyToolToTile(market, 8, 6, 'tram_stop', { free: true });
    applyToolToTile(market, 3, 5, 'eco_industry', { free: true });
    applyToolToTile(market, 4, 5, 'green_res', { free: true });
    applyToolToTile(market, 5, 5, 'green_res', { free: true });
    applyToolToTile(market, 6, 5, 'mixed_use', { free: true });
    applyToolToTile(market, 7, 5, 'commercial_hub', { free: true });
    applyToolToTile(market, 6, 7, 'sponge_park', { free: true });
    market.tiles[idxOf(3, 5, 18)].tier = 1;
    market.tiles[idxOf(4, 5, 18)].tier = 2;
    market.tiles[idxOf(5, 5, 18)].tier = 2;
    market.tiles[idxOf(6, 5, 18)].tier = 2;
    market.tiles[idxOf(7, 5, 18)].tier = 1;
    market.tiles[idxOf(7, 5, 18)].growthProgress = 99;

    recomputeFlowGraph(market);
    stepSimulation(market);
    expect(market.customerAccess[idxOf(7, 5, 18)]).toBeGreaterThan(market.customerAccess[idxOf(15, 13, 18)] + 25);
    expect(market.tiles[idxOf(15, 13, 18)].tier).toBe(1);
    expect(market.tiles[idxOf(15, 13, 18)].bottlenecks?.some((b) => b.includes('Low shopper access'))).toBe(true);
    expect(market.tiles[idxOf(7, 5, 18)].tier).toBeGreaterThanOrEqual(2);

    // 3. Isolated Residential without reachable Jobs stalls at Tier 1
    applyToolToTile(market, 2, 15, 'bike_greenway', { free: true });
    applyToolToTile(market, 2, 14, 'green_res', { free: true });
    market.tiles[idxOf(2, 14, 18)].tier = 1;
    market.tiles[idxOf(2, 14, 18)].growthProgress = 99;
    stepSimulation(market);
    expect(market.tiles[idxOf(2, 14, 18)].tier).toBe(1);
    expect(market.tiles[idxOf(2, 14, 18)].bottlenecks?.some((b) => b.includes('Job access'))).toBe(true);

    // 4. Street gridlock harms Bus Stops (busDelayPct, lower capacity & transitScore), increases road wear, and drags demand
    const jam = createEmptyWorld('river_delta', 503, 14);
    jam.elevation.fill(2);
    applyToolToTile(jam, 1, 1, 'wind_turbine', { free: true });
    for (let x = 3; x <= 10; x++) {
      applyToolToTile(jam, x, 7, 'complete_street', { free: true });
    }
    applyToolToTile(jam, 5, 7, 'bus_stop', { free: true });
    applyToolToTile(jam, 9, 7, 'bus_stop', { free: true });
    applyToolToTile(jam, 6, 6, 'eco_industry', { free: true });
    jam.tiles[idxOf(6, 6, 14)].tier = 2;
    refreshDerivedSystems(jam, true);
    const clearBusCap = jam.stopCapacity[idxOf(5, 7, 14)];
    const clearIndTax = jam.metrics.budgetLedger!.indTax;
    const clearRoadUpkeep = jam.metrics.budgetLedger!.roadsUpkeep;

    // Simulate heavy arterial gridlock (traffic = 115)
    for (let x = 3; x <= 10; x++) {
      jam.streetTraffic[idxOf(x, 7, 14)] = 115;
    }
    stepMobility(jam);
    expect(jam.metrics.busDelayPct).toBe(100);
    expect(jam.stopCapacity[idxOf(5, 7, 14)]).toBeLessThan(clearBusCap);

    // Re-apply traffic for economy check (since tiny test city has low generated car load)
    for (let x = 3; x <= 10; x++) {
      jam.streetTraffic[idxOf(x, 7, 14)] = 115;
    }
    stepEconomy(jam, false);
    expect(jam.metrics.budgetLedger!.indTax).toBeLessThan(clearIndTax);
    expect(jam.metrics.budgetLedger!.roadsUpkeep).toBeGreaterThan(clearRoadUpkeep);
  });

  it('routes car traffic along shortest-time road paths across bridges, dynamically reroutes around gridlock, speeds up clear Bus Corridors, and caps report grades during brownouts', () => {
    // 1. Shortest-time bridge traffic + dynamic rerouting around gridlock onto a clear parallel bypass
    const bridge = createEmptyWorld('river_delta', 601, 24);
    bridge.elevation.fill(2);
    applyToolToTile(bridge, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(bridge, 2, 1, 'battery_bank', { free: true });
    bridge.metrics.batteryStoredMWh = 200;

    // West residential hub (x=5..6, y=10..14) + feeder street at x=7
    for (let y = 10; y <= 14; y++) {
      applyToolToTile(bridge, 7, y, 'complete_street', { free: true });
      for (let x = 5; x <= 6; x++) {
        applyToolToTile(bridge, x, y, 'green_res', { free: true });
        bridge.tiles[idxOf(x, y, 24)].tier = 3;
        bridge.tiles[idxOf(x, y, 24)].population = 85;
      }
    }
    // East job hub (x=16..17, y=10..14) + feeder street at x=15
    for (let y = 10; y <= 14; y++) {
      applyToolToTile(bridge, 15, y, 'complete_street', { free: true });
      for (let x = 16; x <= 17; x++) {
        applyToolToTile(bridge, x, y, 'commercial_hub', { free: true });
        bridge.tiles[idxOf(x, y, 24)].tier = 3;
        bridge.tiles[idxOf(x, y, 24)].jobs = 95;
      }
    }
    // Single 7-tile arterial bridge along y=12 (x=8..14)
    for (let x = 8; x <= 14; x++) {
      applyToolToTile(bridge, x, 12, 'complete_street', { free: true });
    }
    stepMobility(bridge);
    const bridgeMidTraffic = bridge.streetTraffic[idxOf(11, 12, 24)];
    expect(bridgeMidTraffic).toBeGreaterThanOrEqual(60);

    // Build a longer parallel bypass 3 tiles north (y=9, x=7..15) while the main bridge is jammed (140)
    for (let y = 9; y <= 10; y++) {
      applyToolToTile(bridge, 7, y, 'complete_street', { free: true });
      applyToolToTile(bridge, 15, y, 'complete_street', { free: true });
    }
    for (let x = 7; x <= 15; x++) {
      applyToolToTile(bridge, x, 9, 'complete_street', { free: true });
    }
    for (let x = 8; x <= 14; x++) {
      bridge.streetTraffic[idxOf(x, 12, 24)] = 140;
    }
    stepMobility(bridge);
    // Cars dynamically reroute onto the faster clear north bypass instead of sitting in 140 gridlock!
    expect(bridge.streetTraffic[idxOf(11, 9, 24)]).toBeGreaterThanOrEqual(40);

    // 2. Active Bus Corridor (>= 2 operational Bus Stops) accelerates Civic Reach on clear streets & contracts in gridlock
    const busWorld = createEmptyWorld('river_delta', 602, 22);
    busWorld.elevation.fill(2);
    applyToolToTile(busWorld, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(busWorld, 2, 1, 'battery_bank', { free: true });
    busWorld.metrics.batteryStoredMWh = 200;
    for (let x = 3; x <= 16; x++) {
      applyToolToTile(busWorld, x, 10, 'complete_street', { free: true });
    }
    applyToolToTile(busWorld, 3, 9, 'civic_school', { free: true });
    refreshDerivedSystems(busWorld, true);
    // 11 tiles away along a plain Complete Street (walking/unboosted): school cannot reach within 14.5 min
    const walkSchoolAccess = busWorld.schoolAccess[idxOf(14, 9, 22)];

    // Add 2 powered Bus Stops to activate a real Bus Corridor (0.82 min/tile on clear streets)
    applyToolToTile(busWorld, 4, 10, 'bus_stop', { free: true });
    applyToolToTile(busWorld, 15, 10, 'bus_stop', { free: true });
    refreshDerivedSystems(busWorld, false);
    const clearBusSchoolAccess = busWorld.schoolAccess[idxOf(14, 9, 22)];
    expect(clearBusSchoolAccess).toBeGreaterThan(walkSchoolAccess + 20);

    // Gridlock the Bus Corridor -> bus travel time slows sharply and distant Civic Reach collapses!
    for (let x = 3; x <= 16; x++) {
      busWorld.streetTraffic[idxOf(x, 10, 22)] = 125;
    }
    stepMobility(busWorld);
    expect(busWorld.schoolAccess[idxOf(14, 9, 22)]).toBeLessThan(clearBusSchoolAccess - 15);

    // 3. Annual Climate Report Card caps grades during active grid brownouts
    const brown = createWorldFromPreset('demo_city', 2042);
    brown.metrics.carPct = 10;
    brown.metrics.resilienceScore = 92;
    brown.metrics.netCashflow = 250;
    brown.metrics.cleanEnergyPct = 55;
    brown.metrics.brownoutRatio = 0.3;
    const severeReport = recordAnnualReport(brown, 2027);
    expect(severeReport.grade).toBe('C');
    expect(severeReport.highlight).toContain('Rolling grid brownouts');

    brown.metrics.cleanEnergyPct = 74;
    brown.metrics.brownoutRatio = 0.14;
    const modReport = recordAnnualReport(brown, 2028);
    expect(modReport.grade).toBe('B');
    expect(modReport.highlight).toContain('Intermittent power shortages');
  });

  it('scales Shopper Access with actual reachable residents, penalizes over-zoned retail competition, and feeds shops via transit', () => {
    // 1. Single Tier-1 cottage (14 residents) next to 1 Commercial Hub cannot sustain Tier 2
    const w = createEmptyWorld('river_delta', 603, 22);
    w.elevation.fill(2);
    applyToolToTile(w, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(w, 2, 1, 'battery_bank', { free: true });
    w.metrics.batteryStoredMWh = 200;

    for (let x = 3; x <= 14; x++) {
      applyToolToTile(w, x, 10, 'complete_street', { free: true });
    }
    applyToolToTile(w, 6, 9, 'commercial_hub', { free: true });
    w.tiles[idxOf(6, 9, 22)].tier = 1;
    applyToolToTile(w, 5, 9, 'green_res', { free: true });
    w.tiles[idxOf(5, 9, 22)].tier = 1;
    w.tiles[idxOf(5, 9, 22)].population = 14;
    refreshDerivedSystems(w, true);

    const oneHouseCust = w.customerAccess[idxOf(6, 9, 22)];
    const oneHouseShoppers = w.reachableShoppers[idxOf(6, 9, 22)];
    expect(oneHouseShoppers).toBeGreaterThan(5);
    expect(oneHouseShoppers).toBeLessThan(20);
    expect(oneHouseCust).toBeLessThan(25); // 1 tiny house cannot upgrade Commercial to Tier 2 (>= 36)!

    // 2. Adding a dense residential block (320 residents) raises reachableShoppers & customerAccess sharply
    for (let x = 3; x <= 5; x++) {
      applyToolToTile(w, x, 9, 'green_res', { free: true });
      w.tiles[idxOf(x, 9, 22)].tier = 3;
      w.tiles[idxOf(x, 9, 22)].population = 64;
      applyToolToTile(w, x, 11, 'green_res', { free: true });
      w.tiles[idxOf(x, 11, 22)].tier = 3;
      w.tiles[idxOf(x, 11, 22)].population = 64;
    }
    refreshDerivedSystems(w, false);
    const denseCust = w.customerAccess[idxOf(6, 9, 22)];
    const denseShoppers = w.reachableShoppers[idxOf(6, 9, 22)];
    expect(denseShoppers).toBeGreaterThan(220);
    expect(denseCust).toBeGreaterThan(oneHouseCust + 35);

    // 3. Over-zoning 10 competing Commercial Hubs beside that same neighborhood cannibalizes per-shop customerAccess!
    for (let x = 7; x <= 11; x++) {
      applyToolToTile(w, x, 9, 'commercial_hub', { free: true });
      w.tiles[idxOf(x, 9, 22)].tier = 2;
      applyToolToTile(w, x, 11, 'commercial_hub', { free: true });
      w.tiles[idxOf(x, 11, 22)].tier = 2;
    }
    refreshDerivedSystems(w, false);
    const overzonedCust = w.customerAccess[idxOf(6, 9, 22)];
    expect(overzonedCust).toBeLessThan(denseCust - 12);

    // 4. Strictly conserved Huff allocation: total shoppers allocated across all 11 shops NEVER exceeds total residents (384 + 40 T2 comm penthouses = 424)!
    let totalAllocatedShoppers = 0;
    for (let i = 0; i < w.tiles.length; i++) {
      if (w.tiles[i].zone === 'commercial_hub' && w.tiles[i].tier > 0) {
        totalAllocatedShoppers += w.reachableShoppers[i];
      }
    }
    expect(totalAllocatedShoppers).toBeGreaterThan(200);
    expect(totalAllocatedShoppers).toBeLessThanOrEqual(424);
  });

  it('balances parallel bridges via two-pass Wardrop traffic, ties Congestion Pricing to real traffic, floors blocker text, and penalizes severe brownouts', () => {
    // 1. Two-pass Wardrop equilibrium balances load across two parallel bridges instead of all-or-nothing swinging
    const twin = createEmptyWorld('river_delta', 604, 24);
    twin.elevation.fill(2);
    applyToolToTile(twin, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(twin, 2, 1, 'battery_bank', { free: true });
    twin.metrics.batteryStoredMWh = 200;
    for (let y = 9; y <= 15; y++) {
      applyToolToTile(twin, 7, y, 'complete_street', { free: true });
      applyToolToTile(twin, 15, y, 'complete_street', { free: true });
      for (let x = 5; x <= 6; x++) {
        applyToolToTile(twin, x, y, 'green_res', { free: true });
        twin.tiles[idxOf(x, y, 24)].tier = 3;
        twin.tiles[idxOf(x, y, 24)].population = 64;
      }
      for (let x = 16; x <= 17; x++) {
        applyToolToTile(twin, x, y, 'commercial_hub', { free: true });
        twin.tiles[idxOf(x, y, 24)].tier = 3;
        twin.tiles[idxOf(x, y, 24)].jobs = 92;
      }
    }
    // Two parallel equal-length bridges at y=10 and y=14
    for (let x = 8; x <= 14; x++) {
      applyToolToTile(twin, x, 10, 'complete_street', { free: true });
      applyToolToTile(twin, x, 14, 'complete_street', { free: true });
    }
    // Pre-jam south bridge so Pass 1 picks north bridge and Pass 2 splits load back onto south bridge!
    for (let x = 8; x <= 14; x++) {
      twin.streetTraffic[idxOf(x, 14, 24)] = 130;
    }
    for (let k = 0; k < 4; k++) stepMobility(twin);
    expect(twin.streetTraffic[idxOf(11, 10, 24)]).toBeGreaterThanOrEqual(55);
    expect(twin.streetTraffic[idxOf(11, 14, 24)]).toBeGreaterThanOrEqual(55);

    // 2. Congestion Pricing on calm Veridia Bay yields modest toll revenue (no free §178 windfall) & lowers happiness unless paired with Free Transit
    const vBase = createWorldFromPreset('demo_city', 2042);
    const vToll = createWorldFromPreset('demo_city', 2042);
    vToll.ordinances.congestion_pricing = true;
    const vCombo = createWorldFromPreset('demo_city', 2042);
    vCombo.ordinances.congestion_pricing = true;
    vCombo.ordinances.free_transit = true;
    refreshDerivedSystems(vBase, false);
    refreshDerivedSystems(vToll, false);
    refreshDerivedSystems(vCombo, false);
    stepGrowth(vBase);
    stepGrowth(vToll);
    stepGrowth(vCombo);
    expect(vToll.metrics.budgetLedger!.congestionPricing).toBeLessThan(90);
    expect(vToll.metrics.happinessScore).toBeLessThan(vBase.metrics.happinessScore);
    expect(vCombo.metrics.happinessScore).toBeGreaterThan(vToll.metrics.happinessScore);

    // 3. Blocker rounding uses Math.floor so 53.8 < 54 never prints "(54/54)"
    const fl = createEmptyWorld('river_delta', 605, 14);
    fl.elevation.fill(2);
    applyToolToTile(fl, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(fl, 2, 1, 'battery_bank', { free: true });
    fl.metrics.batteryStoredMWh = 200;
    applyToolToTile(fl, 5, 7, 'complete_street', { free: true });
    applyToolToTile(fl, 5, 6, 'commercial_hub', { free: true });
    fl.tiles[idxOf(5, 6, 14)].tier = 2;
    fl.tiles[idxOf(5, 6, 14)].powered = true;
    fl.customerAccess[idxOf(5, 6, 14)] = 53.8;
    fl.reach15Min[idxOf(5, 6, 14)] = 70;
    fl.transitScore[idxOf(5, 6, 14)] = 50;
    fl.thermalComfort[idxOf(5, 6, 14)] = 0.8;
    stepGrowth(fl);
    expect(fl.tiles[idxOf(5, 6, 14)].bottlenecks?.some((b) => b.includes('(53/54)'))).toBe(true);
    expect(fl.tiles[idxOf(5, 6, 14)].bottlenecks?.some((b) => b.includes('(54/54)'))).toBe(false);

    // 4. Severe rolling brownouts (>25%) cut citywide happiness significantly
    const happyClean = createWorldFromPreset('demo_city', 2042);
    happyClean.metrics.brownoutRatio = 0;
    stepGrowth(happyClean);
    const cleanHappy = happyClean.metrics.happinessScore;
    happyClean.metrics.brownoutRatio = 0.6;
    stepGrowth(happyClean);
    expect(happyClean.metrics.happinessScore).toBeLessThan(cleanHappy - 8);
  });

  it('connects Eco-Industry to corridor freightAccess (choked by downstream jams, rescued by Cargo Tramway), conserved workerAccess, and Commercial goodsAccess', () => {
    const w = createEmptyWorld('river_delta', 606, 22);
    w.elevation.fill(2);
    applyToolToTile(w, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(w, 2, 1, 'battery_bank', { free: true });
    w.metrics.batteryStoredMWh = 200;

    // West Eco-Industry at (3,9) connected via 12-tile Complete Street (x=3..15, y=10) to East Commercial at (15,9)
    for (let x = 3; x <= 15; x++) {
      applyToolToTile(w, x, 10, 'complete_street', { free: true });
    }
    applyToolToTile(w, 3, 9, 'eco_industry', { free: true });
    w.tiles[idxOf(3, 9, 22)].tier = 1;
    applyToolToTile(w, 15, 9, 'commercial_hub', { free: true });
    w.tiles[idxOf(15, 9, 22)].tier = 2;

    // 1. No housing -> workerAccess is 0, factory stalls at Tier 1 with Worker shortage blocker!
    refreshDerivedSystems(w, true);
    w.tiles[idxOf(3, 9, 22)].growthProgress = 99;
    stepGrowth(w);
    expect(w.workerAccess[idxOf(3, 9, 22)]).toBe(0);
    expect(w.tiles[idxOf(3, 9, 22)].tier).toBe(1);
    expect(w.tiles[idxOf(3, 9, 22)].bottlenecks?.some((b) => b.includes('Worker shortage'))).toBe(true);

    // Clear freight corridor reaches Commercial -> high freightAccess & high Commercial goodsAccess!
    const clearFreight = w.freightAccess[idxOf(3, 9, 22)];
    const clearGoods = w.goodsAccess[idxOf(15, 9, 22)];
    expect(clearFreight).toBeGreaterThan(40);
    expect(clearGoods).toBeGreaterThan(40);

    // Add housing near West factory -> workerAccess jumps and factory can now staff Tier 2!
    for (let x = 3; x <= 5; x++) {
      applyToolToTile(w, x, 11, 'green_res', { free: true });
      w.tiles[idxOf(x, 11, 22)].tier = 2;
      w.tiles[idxOf(x, 11, 22)].population = 34;
    }
    w.tiles[idxOf(3, 9, 22)].tier = 2;
    refreshDerivedSystems(w, false);
    expect(w.workerAccess[idxOf(3, 9, 22)]).toBeGreaterThan(35);
    const clearIndTax = w.metrics.budgetLedger!.indTax;

    // 2. Jam ONLY the downstream bridge segment (x=7..12, y=10) — doorstep (3,10) stays 0!
    for (let x = 7; x <= 12; x++) {
      w.streetTraffic[idxOf(x, 10, 22)] = 135;
    }
    stepMobility(w);
    stepEconomy(w, false);
    const jammedFreight = w.freightAccess[idxOf(3, 9, 22)];
    expect(jammedFreight).toBeLessThan(clearFreight - 25);
    expect(w.metrics.budgetLedger!.indTax).toBeLessThan(clearIndTax);

    // 3. Build a dedicated Cargo Tramway bypass one tile south (y=12, connecting at x=3 and x=15) -> rescues freightAccess!
    applyToolToTile(w, 3, 12, 'tram_avenue', { free: true });
    for (let x = 3; x <= 15; x++) {
      applyToolToTile(w, x, 12, 'tram_avenue', { free: true });
    }
    applyToolToTile(w, 15, 11, 'tram_avenue', { free: true });
    applyToolToTile(w, 3, 10, 'tram_avenue', { free: true });
    applyToolToTile(w, 3, 11, 'tram_avenue', { free: true });
    for (let x = 7; x <= 12; x++) {
      w.streetTraffic[idxOf(x, 10, 22)] = 135;
    }
    stepMobility(w);
    expect(w.freightAccess[idxOf(3, 9, 22)]).toBeGreaterThan(jammedFreight + 25);

    // 4. Route Query reflects Conserved Huff shopper/worker allocation & Freight corridor arrows!
    const indRoute = queryTileRoutes(w, idxOf(3, 9, 22));
    expect(indRoute.byMode.freight).toBeGreaterThan(0);
    expect(indRoute.summary).toContain('freight');
    expect(indRoute.summary).toContain('workers');
    expect(indRoute.routes.some((r) => r.mode === 'freight' && r.fromIdx === idxOf(3, 9, 22))).toBe(true);

    // Commercial Hub on Veridia Bay shows incoming conserved shoppers + staffed workers + freight (not 10 outbound penthouse trips!)
    const demo = createWorldFromPreset('demo_city', 2042);
    const commRoute = queryTileRoutes(demo, idxOf(16, 18, 32));
    expect(commRoute.totalTrips).toBeGreaterThan(50);
    expect(commRoute.byMode.freight).toBeGreaterThan(0);
    expect(commRoute.summary).toContain('shoppers');
    expect(commRoute.summary).toContain('workers');
    expect(commRoute.routes.every((r) => r.toIdx === idxOf(16, 18, 32))).toBe(true);
  });

  it('prevents mixed-use commute self-absorption, pairs downtown street routes, and reconciles budget ledger rounding', () => {
    // 1. Gentler work-commute decay + minimum distance floor keeps suburban green_res employable alongside downtown mixed_use
    const w = createEmptyWorld('river_delta', 42, 32);
    w.elevation.fill(1);
    for (let x = 10; x <= 20; x++) applyToolToTile(w, x, 14, 'complete_street', { free: true });
    applyToolToTile(w, 12, 13, 'mixed_use', { free: true });
    applyToolToTile(w, 13, 13, 'mixed_use', { free: true });
    applyToolToTile(w, 12, 15, 'commercial_hub', { free: true });
    applyToolToTile(w, 17, 13, 'green_res', { free: true });
    applyToolToTile(w, 18, 13, 'green_res', { free: true });
    applyToolToTile(w, 11, 15, 'solar_array', { free: true });
    applyToolToTile(w, 15, 15, 'sponge_park', { free: true });

    w.tiles[idxOf(12, 13, 32)].tier = 3;
    w.tiles[idxOf(12, 13, 32)].population = 105;
    w.tiles[idxOf(12, 13, 32)].jobs = 55;
    w.tiles[idxOf(13, 13, 32)].tier = 3;
    w.tiles[idxOf(13, 13, 32)].population = 105;
    w.tiles[idxOf(13, 13, 32)].jobs = 55;
    w.tiles[idxOf(12, 15, 32)].tier = 2;
    w.tiles[idxOf(12, 15, 32)].jobs = 70;
    w.tiles[idxOf(17, 13, 32)].tier = 1;
    w.tiles[idxOf(17, 13, 32)].population = 24;
    w.tiles[idxOf(18, 13, 32)].tier = 1;
    w.tiles[idxOf(18, 13, 32)].population = 24;
    refreshDerivedSystems(w, false);

    expect(w.jobAccess[idxOf(17, 13, 32)]).toBeGreaterThanOrEqual(36);
    expect(w.jobAccess[idxOf(12, 13, 32)]).toBeGreaterThan(w.jobAccess[idxOf(17, 13, 32)]);

    // 2. Veridia Bay Makers Quarter Eco-Industry receives healthy worker staffing (>= 40)
    const demo = createWorldFromPreset('demo_city', 32);
    expect(demo.workerAccess[idxOf(24, 18, 32)]).toBeGreaterThanOrEqual(40);

    // 3. Downtown mixed-use Complete Street (12, 12) Route Query pairs distinct homes -> jobs & freight (no 0-trip skip!)
    const streetRoute = queryTileRoutes(demo, idxOf(12, 12, 32));
    expect(streetRoute.kind).toBe('street');
    expect(streetRoute.totalTrips).toBeGreaterThan(20);
    expect(streetRoute.routes.length).toBeGreaterThanOrEqual(2);
    expect(streetRoute.routes.every((r) => r.fromIdx !== r.toIdx)).toBe(true);
    expect(streetRoute.byMode.freight).toBeGreaterThan(0);

    // 4. Budget Ledger line items sum strictly to monthlyIncome, monthlyUpkeep, and netCashflow
    for (const diff of ['standard', 'veteran'] as const) {
      const city = createWorldFromPreset('demo_city', 32);
      city.difficulty = diff;
      stepEconomy(city, false);
      const l = city.metrics.budgetLedger!;
      const revSum =
        l.resTax +
        l.mixedTax +
        l.commTax +
        l.indTax +
        l.transitFares +
        l.congestionPricing +
        l.powerExport +
        l.greenGrant;
      const upkSum =
        l.roadsUpkeep +
        l.transitUpkeep +
        l.civicUpkeep +
        l.climateUpkeep +
        l.energyUpkeep +
        l.ordinancesCost +
        l.tradeCost +
        l.bondPayment +
        (l.stormRepairCost ?? 0);
      expect(city.metrics.monthlyIncome).toBe(revSum);
      expect(city.metrics.monthlyUpkeep).toBe(upkSum);
      expect(city.metrics.netCashflow).toBe(revSum - upkSum);
    }
  });

  it('supports 2-deep block growth, keeps refreshDerivedSystems battery-neutral, grades annual reports on full-year history, and skips active-ordinance dilemmas', () => {
    // 1. Veridia Bay interior 2-deep blocks (previously 16 frozen tiles!) are all unlocked with 0 disconnected zones
    const demo = createWorldFromPreset('demo_city', 2026);
    stepGrowth(demo);
    const disconnected = demo.tiles.filter(
      (t) => t.zone !== 'none' && t.bottleneck.includes('Needs adjacent')
    );
    expect(disconnected.length).toBe(0);

    // Custom 3-deep block check: row 1 (direct) & row 2 (2-deep) have access; row 3 (3-deep) still needs road access
    const blk = createEmptyWorld('river_delta', 77, 16);
    blk.elevation.fill(1);
    applyToolToTile(blk, 1, 1, 'wind_turbine', { free: true });
    for (let x = 4; x <= 7; x++) applyToolToTile(blk, x, 5, 'complete_street', { free: true });
    applyToolToTile(blk, 5, 6, 'green_res', { free: true });
    applyToolToTile(blk, 5, 7, 'green_res', { free: true });
    applyToolToTile(blk, 5, 8, 'green_res', { free: true });
    refreshDerivedSystems(blk, false);
    stepGrowth(blk);
    expect(blk.tiles[idxOf(5, 6, 16)].bottleneck).not.toContain('Needs adjacent');
    expect(blk.tiles[idxOf(5, 7, 16)].bottleneck).not.toContain('Needs adjacent');
    expect(blk.tiles[idxOf(5, 8, 16)].bottleneck).toContain('Needs adjacent');

    // 2. Nighttime build/undo refreshes do NOT drain batteryStoredMWh or cause artificial cashflow crashes
    demo.clock.hour = 22;
    demo.metrics.batteryStoredMWh = 320;
    const beforeBat = demo.metrics.batteryStoredMWh;
    refreshDerivedSystems(demo, false);
    refreshDerivedSystems(demo, false);
    refreshDerivedSystems(demo, false);
    expect(demo.metrics.batteryStoredMWh).toBe(beforeBat);

    // 3. Annual Climate Report grades year-round brownout history even if year-end tick is sunny daytime
    const repWorld = createWorldFromPreset('demo_city', 2026);
    repWorld.annualStats = {
      ticks: 100,
      cleanEnergySum: 8800,
      resilienceSum: 9200,
      greenModeSum: 8600,
      brownoutTicks: 20,
      severeBrownoutTicks: 14, // 14% of the year in >25% nighttime blackouts
      maxBrownoutRatio: 0.45,
      peakFloodedTiles: 2,
    };
    repWorld.metrics.cleanEnergyPct = 100;
    repWorld.metrics.brownoutRatio = 0;
    const report = recordAnnualReport(repWorld, 2026);
    expect(report.grade).toBe('C');
    expect(report.highlight).toContain('brownouts');

    // 4. Mayor's Desk skips dilemmas whose ordinance is already active
    const dilWorld = createWorldFromPreset('demo_city', 2026);
    dilWorld.ordinances.cool_roofs = true;
    dilWorld.ordinances.canopy_protection = true;
    dilWorld.ordinances.smart_microgrid = true;
    dilWorld.ordinances.bike_rebate = true;
    dilWorld.ordinances.free_transit = true;
    dilWorld.activeDilemma = null;
    dilWorld.dilemmaCooldownTicks = 0;
    dilWorld.dilemmaHistory = [];
    const readDilemma = (): (typeof DILEMMA_CATALOG)[number] | null => dilWorld.activeDilemma;
    for (let k = 0; k < 10; k++) {
      dilWorld.activeDilemma = null;
      dilWorld.dilemmaCooldownTicks = 0;
      stepSimulation(dilWorld);
      const picked = readDilemma();
      if (picked) {
        const activatesExisting = picked.options.some(
          (o) => o.enableOrdinance && dilWorld.ordinances[o.enableOrdinance]
        );
        expect(activatesExisting).toBe(false);
      }
    }
  });

  it('matches workforce by social class (§/§§/§§§) in conserved Huff allocation and differentiates car vs transit/bike modal split', () => {
    const buildLayout = (resWealth: 1 | 3) => {
      const w = createEmptyWorld('river_delta', 701, 20);
      w.elevation.fill(2);
      applyToolToTile(w, 1, 1, 'wind_turbine', { free: true });
      applyToolToTile(w, 2, 1, 'battery_bank', { free: true });
      w.metrics.batteryStoredMWh = 200;
      for (let x = 4; x <= 14; x++) {
        applyToolToTile(w, x, 10, 'complete_street', { free: true });
      }
      // 3 Residential lots on West, 1 Tier-1 Eco-Industry (needs 75% § + 25% §§ workers) on East
      for (let x = 4; x <= 6; x++) {
        applyToolToTile(w, x, 9, 'green_res', { free: true });
        const t = w.tiles[idxOf(x, 9, 20)];
        t.tier = 2;
        t.wealth = resWealth;
        t.population = 34;
        t.powered = true;
      }
      applyToolToTile(w, 10, 9, 'eco_industry', { free: true });
      const ind = w.tiles[idxOf(10, 9, 20)];
      ind.tier = 1;
      ind.jobs = 18;
      ind.powered = true;
      stepMobility(w);
      return w;
    };

    const allAffluent = buildLayout(3);
    const allWorking = buildLayout(1);

    // 1. All-§§§ city starves § shifts at Eco-Industry (executives don't take § shifts!); § workforce staffs it cleanly
    expect(allWorking.workerAccess[idxOf(10, 9, 20)]).toBeGreaterThan(
      allAffluent.workerAccess[idxOf(10, 9, 20)] + 30
    );

    // 2. Class-differentiated modal split: §§§ residents drive more than § residents on identical bare streets
    expect(allAffluent.metrics.carPct).toBeGreaterThan(allWorking.metrics.carPct);
  });

  it('applies Neighbor Wealth Friction (dislike poor neighbor) to affluent §§§ blocks, triggers dilapidation, and relieves friction with Parks or CLT', () => {
    const w = createEmptyWorld('river_delta', 702, 18);
    w.elevation.fill(2);
    applyToolToTile(w, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(w, 2, 1, 'battery_bank', { free: true });
    w.metrics.batteryStoredMWh = 200;
    for (let x = 5; x <= 12; x++) {
      applyToolToTile(w, x, 10, 'complete_street', { free: true });
    }
    applyToolToTile(w, 8, 11, 'civic_school', { free: true });
    applyToolToTile(w, 9, 11, 'cooling_clinic', { free: true });

    // Affluent §§§ mansion at (8,9)
    applyToolToTile(w, 8, 9, 'green_res', { free: true });
    const mansionIdx = idxOf(8, 9, 18);
    w.tiles[mansionIdx].tier = 2;
    w.tiles[mansionIdx].wealth = 3;
    w.tiles[mansionIdx].powered = true;
    refreshDerivedSystems(w, false);
    const calmLV = w.landValue[mansionIdx];
    expect(w.neighborWealthFriction[mansionIdx]).toBe(0);

    // Place 2 touching § working-class lots immediately left (7,9) and right (9,9) -> triggers NIMBY clash!
    for (const nx of [7, 9]) {
      applyToolToTile(w, nx, 9, 'green_res', { free: true });
      const nt = w.tiles[idxOf(nx, 9, 18)];
      nt.tier = 1;
      nt.wealth = 1;
      nt.affordableLock = true;
      nt.powered = true;
    }
    refreshDerivedSystems(w, false);
    const clashFriction = w.neighborWealthFriction[mansionIdx];
    expect(clashFriction).toBeGreaterThanOrEqual(45);
    expect(w.landValue[mansionIdx]).toBeLessThan(calmLV - 5);

    stepGrowth(w);
    expect(w.tiles[mansionIdx].bottlenecks?.some((b) => b.includes('Affluent block unhappy'))).toBe(true);

    // Community Land Trust halves neighbor wealth friction, and adding a Sponge Park behind (8,8) cushions it further!
    w.ordinances.community_land_trust = true;
    refreshDerivedSystems(w, false);
    expect(w.neighborWealthFriction[mansionIdx]).toBeLessThan(clashFriction);

    w.ordinances.community_land_trust = false;
    applyToolToTile(w, 8, 8, 'sponge_park', { free: true });
    refreshDerivedSystems(w, false);
    expect(w.neighborWealthFriction[mansionIdx]).toBeLessThan(clashFriction);

    // Remove park buffer and advance ticks -> sustained NIMBY clash dilapidates §§§ mansion down to §§ dilapidated!
    applyToolToTile(w, 8, 8, 'bulldoze', { free: true });
    refreshDerivedSystems(w, false);
    for (let k = 0; k < 10; k++) {
      stepGrowth(w);
    }
    expect(w.tiles[mansionIdx].wealth).toBeLessThan(3);
    expect(w.tiles[mansionIdx].dilapidated).toBe(true);
  });

  it('steers affordability with Affordable Covenants, Rent Stabilization, Luxury Levy, Wealth Tax Brackets, and Inclusive 15-Minute City synergy', () => {
    const w = createEmptyWorld('river_delta', 703, 18);
    w.elevation.fill(2);
    applyToolToTile(w, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(w, 2, 1, 'battery_bank', { free: true });
    w.metrics.batteryStoredMWh = 200;
    for (let x = 4; x <= 14; x++) {
      applyToolToTile(w, x, 10, 'pedestrian_plaza', { free: true });
    }
    applyToolToTile(w, 6, 11, 'sponge_park', { free: true });
    applyToolToTile(w, 12, 11, 'sponge_park', { free: true });
    applyToolToTile(w, 9, 11, 'civic_school', { free: true });

    // Twin high-LV § lots at (6,9) [locked] and (12,9) [unlocked]
    applyToolToTile(w, 6, 9, 'mixed_use', { free: true });
    applyToolToTile(w, 12, 9, 'mixed_use', { free: true });
    const lockedIdx = idxOf(6, 9, 18);
    const freeIdx = idxOf(12, 9, 18);
    for (const idx of [lockedIdx, freeIdx]) {
      w.tiles[idx].tier = 2;
      w.tiles[idx].wealth = 1;
      w.tiles[idx].powered = true;
    }
    expect(toggleTileAffordableLock(w, 6, 9)).toBe(true);
    refreshDerivedSystems(w, false);

    // Tick forward 4 in-game days (48 ticks): unlocked lot gentrifies upward to §§ while Affordable Covenant lot stays permanently §!
    for (let k = 0; k < 48; k++) {
      stepGrowth(w);
    }
    expect(w.tiles[lockedIdx].wealth).toBe(1);
    expect(w.tiles[lockedIdx].affordableLock).toBe(true);
    expect(w.tiles[freeIdx].wealth).toBeGreaterThanOrEqual(2);

    // Rent Stabilization freezes upward wealth drift & slows private Tier 3+ growth pace by -25%
    const paceBase = createEmptyWorld('river_delta', 704, 16);
    paceBase.elevation.fill(2);
    applyToolToTile(paceBase, 1, 1, 'wind_turbine', { free: true });
    for (let x = 4; x <= 10; x++) applyToolToTile(paceBase, x, 8, 'tram_avenue', { free: true });
    applyToolToTile(paceBase, 5, 8, 'tram_stop', { free: true });
    applyToolToTile(paceBase, 9, 8, 'tram_stop', { free: true });
    applyToolToTile(paceBase, 7, 7, 'mixed_use', { free: true });
    const pIdx = idxOf(7, 7, 16);
    paceBase.tiles[pIdx].tier = 2;
    paceBase.tiles[pIdx].wealth = 1;
    paceBase.tiles[pIdx].powered = true;
    paceBase.reach15Min[pIdx] = 80;
    paceBase.transitScore[pIdx] = 65;
    paceBase.customerAccess[pIdx] = 75;
    paceBase.jobAccess[pIdx] = 75;
    paceBase.goodsAccess[pIdx] = 60;
    paceBase.thermalComfort[pIdx] = 0.8;
    const paceStab = deserializeWorld(serializeWorld(paceBase));
    paceStab.reach15Min[pIdx] = 80;
    paceStab.transitScore[pIdx] = 65;
    paceStab.customerAccess[pIdx] = 75;
    paceStab.jobAccess[pIdx] = 75;
    paceStab.goodsAccess[pIdx] = 60;
    paceStab.thermalComfort[pIdx] = 0.8;
    paceStab.ordinances.rent_stabilization = true;
    stepGrowth(paceBase);
    stepGrowth(paceStab);
    expect(paceStab.tiles[pIdx].growthProgress).toBeLessThan(paceBase.tiles[pIdx].growthProgress);
    expect(paceStab.tiles[pIdx].gentrifyProgress ?? 0).toBe(0);

    // Luxury Levy + Wealth Tax Brackets + Inclusive 15-Minute City synergy on Veridia Bay
    const demo = createWorldFromPreset('demo_city', 2042);
    const baseIncome = demo.metrics.monthlyIncome;
    demo.ordinances.luxury_levy = true;
    stepEconomy(demo, false);
    expect(demo.metrics.monthlyIncome).toBeGreaterThan(baseIncome);

    demo.ordinances.community_land_trust = true;
    demo.ordinances.free_transit = true;
    stepGrowth(demo);
    stepEconomy(demo, false);
    expect(demo.metrics.affordabilityScore).toBeGreaterThanOrEqual(70);
    expect(demo.metrics.activeSynergies).toContain('Inclusive 15-Minute City');
    expect(demo.metrics.budgetLedger?.wealthTaxRev).toBeDefined();
    expect((demo.metrics.budgetLedger?.wealthTaxRev?.low ?? 0) + (demo.metrics.budgetLedger?.wealthTaxRev?.mid ?? 0) + (demo.metrics.budgetLedger?.wealthTaxRev?.high ?? 0)).toBeGreaterThan(0);
  });

  it('spawns § Working starter cottages on fresh meadows, rehabilitates dilapidated blocks on recovery, and supports drag-paint Affordable Covenant brush', () => {
    // 1. Fresh River Delta starter block spawns § Working homes with healthy affordability
    const fresh = createEmptyWorld('river_delta', 2026, 16);
    fresh.elevation.fill(2);
    applyToolToTile(fresh, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(fresh, 2, 1, 'battery_bank', { free: true });
    fresh.metrics.batteryStoredMWh = 200;
    for (let x = 4; x <= 11; x++) applyToolToTile(fresh, x, 8, 'complete_street', { free: true });
    applyToolToTile(fresh, 5, 7, 'green_res', { free: true });
    applyToolToTile(fresh, 6, 7, 'green_res', { free: true });
    applyToolToTile(fresh, 7, 7, 'mixed_use', { free: true });
    applyToolToTile(fresh, 9, 7, 'commercial_hub', { free: true });
    applyToolToTile(fresh, 10, 7, 'eco_industry', { free: true });
    refreshDerivedSystems(fresh, true);
    for (let k = 0; k < 24; k++) stepSimulation(fresh);
    expect(fresh.metrics.wealthPop?.low ?? 0).toBeGreaterThan(0);
    expect(fresh.metrics.affordabilityScore ?? 0).toBeGreaterThanOrEqual(55);

    // 2. Dilapidated building loses dilapidated=true once distress & friction clear, even when LV rebounds high (targetWealth > curWealth)
    applyToolToTile(fresh, 7, 9, 'sponge_park', { free: true });
    applyToolToTile(fresh, 8, 9, 'civic_school', { free: true });
    applyToolToTile(fresh, 6, 9, 'sponge_park', { free: true });
    const rehabIdx = idxOf(7, 7, 16);
    fresh.tiles[rehabIdx].tier = 2;
    fresh.tiles[rehabIdx].wealth = 2;
    fresh.tiles[rehabIdx].dilapidated = true;
    fresh.tiles[rehabIdx].distressTicks = 0;
    fresh.tiles[rehabIdx].powered = true;
    refreshDerivedSystems(fresh, false);
    stepGrowth(fresh);
    expect(fresh.tiles[rehabIdx].dilapidated).toBe(false);

    // 3. Affordable Covenant brush locks & unlocks residential/mixed-use lots and rejects non-housing tiles
    const invalidCom = validateToolPlacement(fresh, 9, 7, 'affordable_covenant');
    expect(invalidCom.valid).toBe(false);
    const lockRes = applyToolToTile(fresh, 7, 7, 'affordable_covenant', { affordableLockValue: true });
    expect(lockRes.changed).toBe(true);
    expect(fresh.tiles[rehabIdx].affordableLock).toBe(true);
    expect(fresh.tiles[rehabIdx].wealth).toBe(1);
    const unlockRes = applyToolToTile(fresh, 7, 7, 'affordable_covenant', { affordableLockValue: false });
    expect(unlockRes.changed).toBe(true);
    expect(fresh.tiles[rehabIdx].affordableLock).toBe(false);
  });

  it('records expanded HistoryPoint telemetry across days and preserves all fields through JSON round-trip', () => {
    const demo = createWorldFromPreset('demo_city', 2042);
    for (let k = 0; k < 14; k++) stepSimulation(demo);
    expect(demo.history.length).toBeGreaterThanOrEqual(2);
    const latest = demo.history[demo.history.length - 1];
    expect(latest.monthlyIncome).toBeGreaterThan(0);
    expect(latest.monthlyUpkeep).toBeGreaterThan(0);
    expect(typeof latest.netCashflow).toBe('number');
    expect((latest.wealthLowPop ?? 0) + (latest.wealthMidPop ?? 0) + (latest.wealthHighPop ?? 0)).toBeGreaterThan(0);
    expect(latest.affordabilityScore).toBeGreaterThan(0);
    expect(latest.powerGenMW).toBeGreaterThan(0);
    expect(latest.powerDemandMW).toBeGreaterThan(0);
    expect(latest.spongeCapacityPct).toBeGreaterThan(0);

    const reloaded = deserializeWorld(serializeWorld(demo));
    refreshDerivedSystems(reloaded, true);
    const reLatest = reloaded.history[reloaded.history.length - 1];
    expect(reLatest.monthlyIncome).toBe(latest.monthlyIncome);
    expect(reLatest.wealthHighPop).toBe(latest.wealthHighPop);
    expect(reLatest.powerGenMW).toBe(latest.powerGenMW);

    const diag = computeCityDiagnostics(reloaded);
    expect(diag.totalBuiltLots).toBeGreaterThan(20);
    expect(diag.avgLandValue).toBeGreaterThan(40);
    expect(diag.avgPermeabilityPct).toBeGreaterThan(30);
    expect(diag.avgShopperAccess).toBeGreaterThan(0);
    expect(diag.avgJobAccess).toBeGreaterThan(0);
    expect(diag.clinicCoveragePct).toBeGreaterThan(0);
    expect(diag.schoolCoveragePct).toBeGreaterThan(0);
    expect(diag.totalTransitRidership).toBeGreaterThan(0);
  });

  it('always spawns starter Wind Turbine and Battery Bank inside owned center parcel even when allParcelsOpen is false', () => {
    for (const preset of ['river_delta', 'coastal_bay', 'twin_ridge'] as const) {
      for (const size of [32, 48] as const) {
        const w = createWorldFromPreset(preset, 2026, size, { allParcelsOpen: false, difficulty: 'standard' });
        const hasWind = w.tiles.some((t) => t.infra === 'wind_turbine');
        const hasBat = w.tiles.some((t) => t.infra === 'battery_bank');
        expect(hasWind).toBe(true);
        expect(hasBat).toBe(true);
        expect(w.metrics.powerGenMW).toBeGreaterThan(0);
        expect(w.metrics.batteryCapMWh).toBeGreaterThan(0);
      }
    }
  });

  it('requires goodsAccess >= 20 for Tier 2-4 commercial_hub and mixed_use upgrades, unblocking via Street, Cargo Tramway, or Plaza-off-freight', () => {
    const w = createEmptyWorld('river_delta', 808, 18);
    w.elevation.fill(2);
    applyToolToTile(w, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(w, 2, 1, 'battery_bank', { free: true });
    w.metrics.batteryStoredMWh = 200;

    // Pure-bikeway core with abundant shoppers, Metro, Eco-School, and parks — zero freight access!
    for (let x = 4; x <= 11; x++) {
      applyToolToTile(w, x, 8, 'bike_greenway', { free: true });
    }
    applyToolToTile(w, 7, 9, 'metro_station', { free: true });
    applyToolToTile(w, 8, 9, 'civic_school', { free: true });
    applyToolToTile(w, 9, 9, 'sponge_park', { free: true });
    applyToolToTile(w, 6, 9, 'sponge_park', { free: true });
    for (let x = 4; x <= 6; x++) {
      applyToolToTile(w, x, 7, 'green_res', { free: true });
      w.tiles[idxOf(x, 7, 18)].tier = 3;
      w.tiles[idxOf(x, 7, 18)].population = 64;
    }
    for (let x = 9; x <= 11; x++) {
      applyToolToTile(w, x, 7, 'green_res', { free: true });
      w.tiles[idxOf(x, 7, 18)].tier = 3;
      w.tiles[idxOf(x, 7, 18)].population = 64;
    }

    const commIdx = idxOf(8, 7, 18);
    applyToolToTile(w, 8, 7, 'commercial_hub', { free: true });
    w.tiles[commIdx].tier = 1;
    w.tiles[commIdx].growthProgress = 99;
    const mixedIdx = idxOf(7, 7, 18);
    applyToolToTile(w, 7, 7, 'mixed_use', { free: true });
    w.tiles[mixedIdx].tier = 1;
    w.tiles[mixedIdx].growthProgress = 99;
    refreshDerivedSystems(w, true);
    stepGrowth(w);

    // Both Commercial AND Mixed-Use Tier 1->2 are blocked by missing goods delivery when goodsAccess < 20
    expect(w.goodsAccess[commIdx]).toBe(0);
    expect(w.goodsAccess[mixedIdx]).toBe(0);
    expect(w.customerAccess[commIdx]).toBeGreaterThanOrEqual(36);
    expect(w.tiles[commIdx].tier).toBe(1);
    expect(w.tiles[commIdx].bottlenecks?.some((b) => b.includes('Needs goods delivery'))).toBe(true);
    expect(w.tiles[mixedIdx].tier).toBe(1);
    expect(w.tiles[mixedIdx].bottlenecks?.some((b) => b.includes('Needs goods delivery'))).toBe(true);

    // Mixed-Use Tier 2->3 and Commercial Tier 2->3 & 3->4 are also blocked when goodsAccess < 20
    w.tiles[mixedIdx].tier = 2;
    w.tiles[mixedIdx].growthProgress = 99;
    w.tiles[commIdx].tier = 2;
    w.tiles[commIdx].growthProgress = 99;
    stepGrowth(w);
    expect(w.tiles[mixedIdx].tier).toBe(2);
    expect(w.tiles[mixedIdx].bottlenecks?.some((b) => b.includes('Needs goods delivery') && b.includes('Tier 3'))).toBe(true);
    expect(w.tiles[commIdx].tier).toBe(2);
    expect(w.tiles[commIdx].bottlenecks?.some((b) => b.includes('Needs goods delivery') && b.includes('Tier 3'))).toBe(true);

    w.tiles[mixedIdx].tier = 3;
    w.tiles[mixedIdx].growthProgress = 99;
    w.tiles[commIdx].tier = 3;
    w.tiles[commIdx].growthProgress = 99;
    stepGrowth(w);
    expect(w.tiles[mixedIdx].tier).toBe(3);
    expect(w.tiles[mixedIdx].bottlenecks?.some((b) => b.includes('Needs goods delivery') && b.includes('Tier 4'))).toBe(true);
    expect(w.tiles[commIdx].tier).toBe(3);
    expect(w.tiles[commIdx].bottlenecks?.some((b) => b.includes('Needs goods delivery') && b.includes('Tier 4'))).toBe(true);

    // Connect Pedestrian Plazas at (7,8)-(8,8) off a Complete Street freight corridor linked to Eco-Industry -> unblocks!
    applyToolToTile(w, 7, 8, 'pedestrian_plaza', { free: true });
    applyToolToTile(w, 8, 8, 'pedestrian_plaza', { free: true });
    for (let x = 9; x <= 14; x++) {
      applyToolToTile(w, x, 8, 'complete_street', { free: true });
    }
    applyToolToTile(w, 13, 7, 'eco_industry', { free: true });
    w.tiles[idxOf(13, 7, 18)].tier = 1;

    w.tiles[commIdx].tier = 1;
    w.tiles[commIdx].growthProgress = 99;
    w.tiles[mixedIdx].tier = 1;
    w.tiles[mixedIdx].growthProgress = 99;
    refreshDerivedSystems(w, false);
    stepGrowth(w);
    expect(w.goodsAccess[commIdx]).toBeGreaterThanOrEqual(20);
    expect(w.goodsAccess[mixedIdx]).toBeGreaterThanOrEqual(20);
    expect(w.tiles[commIdx].tier).toBe(2);
    expect(w.tiles[mixedIdx].tier).toBe(2);

    // Clicking Mixed-Use in Route Query traces incoming freight/e-cargo deliveries from Eco-Industry!
    const mixedQuery = queryTileRoutes(w, mixedIdx);
    expect(mixedQuery.byMode.freight).toBeGreaterThan(0);
    expect(mixedQuery.routes.some((r) => r.purpose === 'freight' && r.toIdx === mixedIdx)).toBe(true);

    // Also unblocks Mixed-Use Tier 2 -> Tier 3 once supplied
    w.tiles[mixedIdx].growthProgress = 99;
    stepGrowth(w);
    expect(w.tiles[mixedIdx].tier).toBe(3);

    // Also unblocks Tier 3 -> Tier 4 when Plaza-off-freight delivers goods
    applyToolToTile(w, 5, 9, 'mixed_use', { free: true });
    w.tiles[idxOf(5, 9, 18)].tier = 3;
    w.tiles[idxOf(5, 9, 18)].population = 68;
    w.tiles[idxOf(5, 9, 18)].jobs = 44;
    applyToolToTile(w, 10, 9, 'mixed_use', { free: true });
    w.tiles[idxOf(10, 9, 18)].tier = 3;
    w.tiles[idxOf(10, 9, 18)].population = 68;
    w.tiles[idxOf(10, 9, 18)].jobs = 44;

    w.tiles[commIdx].tier = 3;
    w.tiles[commIdx].growthProgress = 99;
    refreshDerivedSystems(w, false);
    stepGrowth(w);
    stepGrowth(w);
    expect(w.tiles[commIdx].tier).toBe(4);
  });

  it('applies water-bridge build cost multipliers (2.0x-3.2x) and 1.75x bridge upkeep vs land roads', () => {
    const w = createEmptyWorld('river_delta', 809, 16);
    w.elevation.fill(2);
    w.milestoneTier = 3; // unlock tram_avenue
    w.metrics.treasury = 5000;

    // Carve a water row at y=8
    for (let x = 2; x <= 12; x++) {
      w.elevation[idxOf(x, 8, 16)] = 0;
    }

    // Check exact land vs bridge costs via getToolTileCost & validateToolPlacement
    expect(getToolTileCost(w, 4, 5, 'pedestrian_plaza')).toBe(25);
    expect(getToolTileCost(w, 4, 8, 'pedestrian_plaza')).toBe(50); // 2.0x
    expect(getToolTileCost(w, 5, 5, 'bike_greenway')).toBe(20);
    expect(getToolTileCost(w, 5, 8, 'bike_greenway')).toBe(44); // 2.2x
    expect(getToolTileCost(w, 6, 5, 'complete_street')).toBe(30);
    expect(getToolTileCost(w, 6, 8, 'complete_street')).toBe(90); // 3.0x
    expect(getToolTileCost(w, 7, 5, 'tram_avenue')).toBe(55);
    expect(getToolTileCost(w, 7, 8, 'tram_avenue')).toBe(176); // 3.2x

    const startTreasury = w.metrics.treasury;
    const bridgeStreetRes = applyToolToTile(w, 6, 8, 'complete_street');
    const bridgeTramRes = applyToolToTile(w, 7, 8, 'tram_avenue');
    expect(bridgeStreetRes.cost).toBe(90);
    expect(bridgeTramRes.cost).toBe(176);
    expect(w.metrics.treasury).toBe(startTreasury - 90 - 176);

    // Compare monthly upkeep: 10 land tiles vs 10 bridge tiles (Standard difficulty, 100% transit funding)
    const landWorld = createEmptyWorld('river_delta', 810, 16);
    landWorld.elevation.fill(2);
    landWorld.milestoneTier = 3;
    const bridgeWorld = createEmptyWorld('river_delta', 811, 16);
    bridgeWorld.elevation.fill(2);
    bridgeWorld.milestoneTier = 3;
    for (let x = 2; x <= 11; x++) {
      bridgeWorld.elevation[idxOf(x, 8, 16)] = 0;
      applyToolToTile(landWorld, x, 8, 'complete_street', { free: true });
      applyToolToTile(bridgeWorld, x, 8, 'complete_street', { free: true });
      applyToolToTile(landWorld, x, 6, 'tram_avenue', { free: true });
      bridgeWorld.elevation[idxOf(x, 6, 16)] = 0;
      applyToolToTile(bridgeWorld, x, 6, 'tram_avenue', { free: true });
    }
    stepEconomy(landWorld, false);
    stepEconomy(bridgeWorld, false);

    // 10 streets: §30 land -> §53 bridge (1.75x = 52.5 rounded to 53); 10 trams: §50 land -> §88 bridge (87.5 rounded to 88)
    expect(landWorld.metrics.budgetLedger!.roadsUpkeep).toBe(30);
    expect(bridgeWorld.metrics.budgetLedger!.roadsUpkeep).toBe(53);
    expect(landWorld.metrics.budgetLedger!.transitUpkeep).toBe(50);
    expect(bridgeWorld.metrics.budgetLedger!.transitUpkeep).toBe(88);
  });

  it('auto-unpauses the simulation when building exits Pre-Founding Terraform Mode, protects utility infra from road overwrites, and reports immediate/low-demand blockers', () => {
    // 1. Auto-unpause when placing a road exits terraformMode without clicking Found City
    const store = useGameStore.getState();
    store.loadPreset('coastal_bay', 777, 32, { terraformMode: true });
    expect(useGameStore.getState().world.terraformMode).toBe(true);
    expect(useGameStore.getState().speed).toBe(0);

    // Find a clear land tile inside the owned map
    const w0 = useGameStore.getState().world;
    let rx = -1;
    let ry = -1;
    for (let y = 10; y < 22 && rx < 0; y++) {
      for (let x = 10; x < 22 && rx < 0; x++) {
        const idx = idxOf(x, y, w0.size);
        if (w0.elevation[idx] > 0 && w0.tiles[idx].infra === 'none') {
          rx = x;
          ry = y;
        }
      }
    }
    expect(rx).toBeGreaterThanOrEqual(0);

    useGameStore.getState().setTool('complete_street');
    useGameStore.getState().handleTilePathAction([{ x: rx, y: ry }]);
    expect(useGameStore.getState().world.terraformMode).toBe(false);
    expect(useGameStore.getState().speed).toBe(1);

    // 2. Road placement protects existing utility infrastructure (Wind Turbine / Battery Bank)
    const fresh = createEmptyWorld('coastal_bay', 812, 16);
    fresh.elevation.fill(2);
    fresh.metrics.treasury = 5000;
    applyToolToTile(fresh, 6, 6, 'wind_turbine');
    applyToolToTile(fresh, 7, 6, 'complete_street');
    applyToolToTile(fresh, 7, 6, 'bus_stop');
    const overwriteWind = validateToolPlacement(fresh, 6, 6, 'complete_street');
    expect(overwriteWind.valid).toBe(false);
    expect(overwriteWind.reason).toContain('Wind Turbine');
    // Crossing a Bus Stop with a Bikeway remains valid
    const crossBus = validateToolPlacement(fresh, 7, 6, 'bike_greenway');
    expect(crossBus.valid).toBe(true);

    // 3. Immediate undeveloped lot blockers & low-demand reporting
    applyToolToTile(fresh, 3, 10, 'bike_greenway');
    applyToolToTile(fresh, 4, 10, 'bike_greenway');
    applyToolToTile(fresh, 3, 9, 'eco_industry');
    refreshDerivedSystems(fresh, false);
    expect(fresh.tiles[idxOf(3, 9, 16)].bottleneck).toContain('Needs adjacent Complete Street or Tramway for freight');

    // Connect street + mixed_use + eco_industry and verify responsive Tier 1 development within 8 ticks
    applyToolToTile(fresh, 8, 10, 'complete_street');
    applyToolToTile(fresh, 9, 10, 'complete_street');
    applyToolToTile(fresh, 10, 10, 'complete_street');
    applyToolToTile(fresh, 8, 9, 'mixed_use');
    applyToolToTile(fresh, 9, 9, 'eco_industry');
    for (let k = 0; k < 8; k++) {
      stepSimulation(fresh);
    }
    expect(fresh.tiles[idxOf(8, 9, 16)].tier).toBeGreaterThanOrEqual(1);
    expect(fresh.tiles[idxOf(9, 9, 16)].tier).toBeGreaterThanOrEqual(1);

    // Verify low demand reports an explicit blocker instead of "Growing organically"
    applyToolToTile(fresh, 10, 9, 'eco_industry');
    fresh.metrics.taxRates.eco_industry = 15; // forces strong negative demand (<= -15)
    stepSimulation(fresh);
    expect(fresh.metrics.demand.eco_industry).toBeLessThanOrEqual(-15);
    expect(fresh.tiles[idxOf(10, 9, 16)].tier).toBe(0);
    expect(fresh.tiles[idxOf(10, 9, 16)].bottleneck).toContain('Low Eco-Industry demand');
  });

  it('reports bus usage in Route Query for bus stops, corridors, and riders, and provides live civic and energy facility telemetry', () => {
    const w = createEmptyWorld('coastal_bay', 888, 22);
    w.elevation.fill(2);
    // Coastal row along y=0 so wind turbine gets coastal bonus when adjacent
    for (let x = 0; x < 22; x++) {
      w.elevation[idxOf(x, 0, 22)] = 0;
    }
    w.elevation[idxOf(5, 1, 22)] = 3; // Terrace L3 bordering water at (5,0)

    // Energy facilities
    applyToolToTile(w, 5, 1, 'wind_turbine', { free: true });
    applyToolToTile(w, 6, 2, 'solar_array', { free: true });
    applyToolToTile(w, 7, 2, 'battery_bank', { free: true });
    applyToolToTile(w, 12, 11, 'district_cooling', { free: true });
    w.metrics.batteryStoredMWh = 110;

    // Street corridor with 1 bus stop initially
    for (let x = 3; x <= 16; x++) {
      applyToolToTile(w, x, 10, 'complete_street', { free: true });
    }
    applyToolToTile(w, 5, 10, 'bus_stop', { free: true });

    // Residential hub on west & jobs on east
    applyToolToTile(w, 4, 9, 'green_res', { free: true });
    w.tiles[idxOf(4, 9, 22)].tier = 3;
    w.tiles[idxOf(4, 9, 22)].population = 64;
    applyToolToTile(w, 14, 9, 'commercial_hub', { free: true });
    w.tiles[idxOf(14, 9, 22)].tier = 3;
    w.tiles[idxOf(14, 9, 22)].jobs = 92;

    // Civic buildings
    applyToolToTile(w, 6, 9, 'cooling_clinic', { free: true });
    applyToolToTile(w, 7, 9, 'civic_school', { free: true });
    applyToolToTile(w, 8, 9, 'resilience_depot', { free: true });

    w.clock.hour = 13;
    w.clock.season = 'summer';
    refreshDerivedSystems(w, true);

    // Single bus stop warns that a 2nd stop is needed
    const singleStopQuery = queryTileRoutes(w, idxOf(5, 10, 22));
    expect(singleStopQuery.summary).toContain('2nd Bus Stop');

    // Add 2nd Bus Stop to activate electric bus corridor
    applyToolToTile(w, 14, 10, 'bus_stop', { free: true });
    refreshDerivedSystems(w, false);

    const stopQuery = queryTileRoutes(w, idxOf(5, 10, 22));
    expect(stopQuery.byMode.bus).toBeGreaterThan(0);
    expect(stopQuery.summary).toContain('Active');

    const streetQuery = queryTileRoutes(w, idxOf(9, 10, 22));
    expect(streetQuery.byMode.bus).toBeGreaterThan(0);
    expect(streetQuery.summary).toContain('Bus corridor');

    const homeQuery = queryTileRoutes(w, idxOf(4, 9, 22));
    expect(homeQuery.byMode.bus).toBeGreaterThan(0);

    // Civic building telemetry
    const clinicInfo = inspectCivicTile(w, idxOf(6, 9, 22));
    expect(clinicInfo).not.toBeNull();
    expect(clinicInfo!.operational).toBe(true);
    expect(clinicInfo!.networkConnected).toBe(true);
    expect(clinicInfo!.servedBlocks).toBeGreaterThanOrEqual(2);
    expect(clinicInfo!.servedPop).toBeGreaterThanOrEqual(64);
    expect(clinicInfo!.coolingRadius).toBe(6);

    const schoolInfo = inspectCivicTile(w, idxOf(7, 9, 22));
    expect(schoolInfo!.reachMinutes).toBeCloseTo(14.5, 1);
    expect(schoolInfo!.monthlyUpkeep).toBeGreaterThan(0);

    const depotInfo = inspectCivicTile(w, idxOf(8, 9, 22));
    expect(depotInfo!.reachMinutes).toBeCloseTo(16.5, 1);

    // Energy building telemetry
    const windInfo = inspectEnergyTile(w, idxOf(5, 1, 22));
    expect(windInfo).not.toBeNull();
    // L3 (+44%) + coastal (+25%) => 45 * 1.69 = 76.1 MW
    expect(windInfo!.outputMW).toBeCloseTo(76.1, 1);
    expect(windInfo!.factors.some((f) => f.includes('Coastal breeze'))).toBe(true);

    const solarDay = inspectEnergyTile(w, idxOf(6, 2, 22));
    expect(solarDay!.outputMW).toBeGreaterThan(70);
    expect(solarDay!.statusLabel).toBe('Generating');

    w.clock.hour = 23;
    stepEnergy(w, false);
    const solarNight = inspectEnergyTile(w, idxOf(6, 2, 22));
    expect(solarNight!.outputMW).toBe(0);
    expect(solarNight!.statusLabel).toBe('Night Idle');

    const battInfo = inspectEnergyTile(w, idxOf(7, 2, 22));
    expect(battInfo!.storageCapMWh).toBe(450);
    expect(battInfo!.bankStoredMWh).toBeCloseTo(110, 1);

    const coolingInfo = inspectEnergyTile(w, idxOf(12, 11, 22));
    expect(coolingInfo!.demandMW).toBe(7);
    expect(coolingInfo!.cooledBlocks).toBeGreaterThanOrEqual(1);
    expect(coolingInfo!.acLoadCutPct).toBe(35);
  });

  it('protects streets from building overwrites, validates Bus/Tram Stop placement and cliffs, gates late-game dilemmas, and syncs BuildDock category with active tool', () => {
    const w = createEmptyWorld('coastal_bay', 991, 16);
    w.elevation.fill(2);
    w.milestoneTier = 3;
    w.metrics.treasury = 5000;

    // 1. Standalone buildings/parks cannot silently overwrite existing Complete Streets
    applyToolToTile(w, 5, 8, 'complete_street');
    const overwriteRoadWithPark = validateToolPlacement(w, 5, 8, 'sponge_park');
    expect(overwriteRoadWithPark.valid).toBe(false);
    expect(overwriteRoadWithPark.reason).toContain('Street or transit line');
    const overwriteRoadWithClinic = validateToolPlacement(w, 5, 8, 'cooling_clinic');
    expect(overwriteRoadWithClinic.valid).toBe(false);

    // 2. Bus Stops require Complete Streets & steep slopes (Δelev >= 2) are blocked
    const offStreetBus = validateToolPlacement(w, 9, 8, 'bus_stop');
    expect(offStreetBus.valid).toBe(false);
    expect(offStreetBus.reason).toContain('Complete Street');

    const onStreetBus = validateToolPlacement(w, 5, 8, 'bus_stop');
    expect(onStreetBus.valid).toBe(true);
    applyToolToTile(w, 5, 8, 'bus_stop');

    // Upgrading an existing Bus Stop to a Tram Stop remains valid; off-tramway Tram Stop is blocked
    expect(validateToolPlacement(w, 5, 8, 'tram_stop').valid).toBe(true);
    expect(validateToolPlacement(w, 9, 8, 'tram_stop').valid).toBe(false);

    // Steep cliff beside a street blocks Bus Stop placement even if tile has street
    w.elevation[idxOf(6, 8, 16)] = 4; // Δelev = 2 from (5,8) L2
    w.tiles[idxOf(6, 8, 16)].network = 'complete_street';
    const cliffBus = validateToolPlacement(w, 6, 8, 'bus_stop');
    expect(cliffBus.valid).toBe(false);
    expect(cliffBus.reason).toContain('Slope too steep');

    // 3. Late-game dilemmas do not fire in a small 120-pop starter town with 0 affluent residents
    const starter = createEmptyWorld('river_delta', 992, 16);
    starter.metrics.population = 120;
    starter.metrics.rentPressure = 42;
    starter.metrics.affordabilityScore = 82;
    starter.metrics.wealthPop = { low: 100, mid: 20, high: 0 };
    const seen = new Set<string>();
    for (let k = 0; k < 20; k++) {
      starter.dilemmaCooldownTicks = 0;
      starter.activeDilemma = null;
      starter.clock.day = (k % 15) + 1;
      stepDilemmas(starter);
      const picked = starter.activeDilemma as { id: string } | null;
      if (picked) {
        seen.add(picked.id);
        starter.dilemmaHistory.push(picked.id);
      }
    }
    expect(seen.has('luxury_speculation_boom')).toBe(false);
    expect(seen.has('tenant_land_trust')).toBe(false);
    expect(seen.has('fare_free_trial')).toBe(false);

    // 4. BuildDock activeCategory stays aligned with activeTool on loadPreset, setTool, and launchScenario
    useGameStore.getState().loadPreset('coastal_bay', 701, 32, { terraformMode: false });
    expect(useGameStore.getState().activeTool).toBe('inspect');
    expect(useGameStore.getState().activeCategory).toBe('tools');
    useGameStore.getState().setTool('mixed_use');
    expect(useGameStore.getState().activeCategory).toBe('zones');
    useGameStore.getState().launchScenario('harbor_surge');
    expect(useGameStore.getState().activeTool).toBe('inspect');
    expect(useGameStore.getState().activeCategory).toBe('tools');
  });

  it('defaults fresh presets to 64x64 Region size with compact serialization and responsive mobility caching', () => {
    useGameStore.getState().loadPreset('coastal_bay', 2026);
    const w = useGameStore.getState().world;
    expect(w.size).toBe(64);
    expect(w.tiles).toHaveLength(64 * 64);
    expect(w.ownedParcels.filter(Boolean)).toHaveLength(1);
    expect(w.ownedParcels[4]).toBe(true);

    // Starter wind turbine and battery bank should be placed inside the central parcel
    const hasTurbine = w.tiles.some((t) => t.infra === 'wind_turbine');
    const hasBattery = w.tiles.some((t) => t.infra === 'battery_bank');
    expect(hasTurbine).toBe(true);
    expect(hasBattery).toBe(true);

    // Compact serialization omits untouched empty tiles and restores them losslessly
    const serialized = serializeWorld(w);
    const nullTiles = serialized.tiles.filter((t) => t === null).length;
    expect(nullTiles).toBeGreaterThan(3900);
    const jsonSizeKB = JSON.stringify(serialized).length / 1024;
    expect(jsonSizeKB).toBeLessThan(120);
    const restored = deserializeWorld(JSON.parse(JSON.stringify(serialized)));
    expect(restored.size).toBe(64);
    expect(restored.tiles).toHaveLength(64 * 64);
    expect(restored.tiles.some((t) => t.infra === 'wind_turbine')).toBe(true);

    // Advance 6 ticks and verify mobility & simulation run cleanly
    for (let i = 0; i < 6; i++) {
      stepSimulation(restored);
    }
    expect(restored.clock.tick).toBe(6);
  });

  it('caps saturated Huff destinations to spill jobs/workers and aligns road traffic with Huff O-D hubs (including mixed_use)', () => {
    // 1. Capacity-capped Huff spillover: tiny home right next to massive job hub cannot hoard hundreds of jobs
    const capWorld = createEmptyWorld('coastal_bay', 808, 32);
    capWorld.elevation.fill(1);
    applyToolToTile(capWorld, 2, 2, 'wind_turbine', { free: true });
    applyToolToTile(capWorld, 3, 2, 'battery_bank', { free: true });
    capWorld.metrics.batteryStoredMWh = 200;
    for (let x = 6; x <= 20; x++) {
      applyToolToTile(capWorld, x, 14, 'complete_street', { free: true });
    }
    // Job hub at x=8..9 (2 T3 offices = 184 jobs)
    for (const [cx, cy] of [[8, 13], [9, 13]]) {
      applyToolToTile(capWorld, cx, cy, 'commercial_hub', { free: true });
      const ct = capWorld.tiles[idxOf(cx, cy, 32)];
      ct.tier = 3;
      ct.jobs = 92;
      ct.wealth = 2;
    }
    // Tiny T1 cottage right next door (pop = 14, workforce cap ~12 jobs)
    applyToolToTile(capWorld, 10, 13, 'green_res', { free: true });
    const tiny = capWorld.tiles[idxOf(10, 13, 32)];
    tiny.tier = 1;
    tiny.population = 14;
    tiny.wealth = 2;
    // Larger unsaturated suburb 6-7 tiles away (4 T3 homes = 256 pop, cap ~218 jobs > 184 total jobs)
    for (const [rx, ry] of [[16, 13], [17, 13], [16, 15], [17, 15]]) {
      applyToolToTile(capWorld, rx, ry, 'green_res', { free: true });
      const sub = capWorld.tiles[idxOf(rx, ry, 32)];
      sub.tier = 3;
      sub.population = 64;
      sub.wealth = 2;
    }

    refreshDerivedSystems(capWorld, false);

    // Tiny adjacent home is capped near its workforce capacity (~12 jobs) instead of hoarding excess
    expect(capWorld.reachableJobs[idxOf(10, 13, 32)]).toBeLessThan(18);
    // Spillover jobs reach the farther suburb strongly
    expect(capWorld.reachableJobs[idxOf(16, 13, 32)]).toBeGreaterThan(35);
    expect(capWorld.jobAccess[idxOf(16, 13, 32)]).toBeGreaterThanOrEqual(45);

    // 2. Huff-aligned road traffic: West homes + mixed_use drive PAST a tiny nearby T1 shop to reach major East downtown
    const odWorld = createEmptyWorld('coastal_bay', 809, 32);
    odWorld.elevation.fill(1);
    applyToolToTile(odWorld, 2, 2, 'wind_turbine', { free: true });
    applyToolToTile(odWorld, 3, 2, 'battery_bank', { free: true });
    odWorld.metrics.batteryStoredMWh = 200;
    for (let x = 4; x <= 22; x++) {
      applyToolToTile(odWorld, x, 14, 'complete_street', { free: true });
    }
    // West residential + mixed_use neighborhood (x = 4..6)
    for (let x = 4; x <= 6; x++) {
      applyToolToTile(odWorld, x, 13, 'green_res', { free: true });
      const r = odWorld.tiles[idxOf(x, 13, 32)];
      r.tier = 3;
      r.population = 64;
      r.wealth = 2;
      applyToolToTile(odWorld, x, 15, 'mixed_use', { free: true });
      const m = odWorld.tiles[idxOf(x, 15, 32)];
      m.tier = 3;
      m.population = 68;
      m.jobs = 16;
      m.wealth = 2;
    }
    // Tiny nearby T1 shop at x=8 (would have absorbed 100% of nearest-only car traffic previously!)
    applyToolToTile(odWorld, 8, 13, 'commercial_hub', { free: true });
    const tinyShop = odWorld.tiles[idxOf(8, 13, 32)];
    tinyShop.tier = 1;
    tinyShop.jobs = 16;
    tinyShop.wealth = 1;

    // Major East Downtown job center at x=14..16 (6 T3 commercial hubs = 552 jobs, ~15m away on clear road)
    for (let x = 14; x <= 16; x++) {
      for (const y of [13, 15]) {
        applyToolToTile(odWorld, x, y, 'commercial_hub', { free: true });
        const c = odWorld.tiles[idxOf(x, y, 32)];
        c.tier = 3;
        c.jobs = 92;
        c.wealth = 2;
      }
    }
    for (let k = 0; k < 3; k++) stepMobility(odWorld);

    // Mid-corridor road at x=11 (well past the tiny x=8 shop) must carry real commuter flow to East Downtown
    expect(odWorld.streetTraffic[idxOf(11, 14, 32)]).toBeGreaterThanOrEqual(20);
  });

  it('supports capped Bike/Plaza e-cargo last-mile freight bypass, Bike Hub range boost, Park & Ride interception, and multi-leg transfer chains', () => {
    // 1. E-Cargo last-mile freight on Bike Greenway: 4-tile default cap, 6-tile cap with Bike Hub micro-depot
    const cargo = createEmptyWorld('coastal_bay', 810, 26);
    cargo.elevation.fill(2);
    applyToolToTile(cargo, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(cargo, 2, 1, 'battery_bank', { free: true });
    cargo.metrics.batteryStoredMWh = 200;

    // Street freight trunk from Factory (x=4) to handoff (x=10)
    for (let x = 4; x <= 10; x++) {
      applyToolToTile(cargo, x, 12, 'complete_street', { free: true });
    }
    applyToolToTile(cargo, 4, 11, 'eco_industry', { free: true });
    cargo.tiles[idxOf(4, 11, 26)].tier = 2;
    cargo.tiles[idxOf(4, 11, 26)].jobs = 40;

    // 5-tile Bike Greenway extension (x=11..15)
    for (let x = 11; x <= 15; x++) {
      applyToolToTile(cargo, x, 12, 'bike_greenway', { free: true });
    }
    // Shop A at 3rd bike tile (x=13, within 4-tile cap); Shop B at 5th bike tile (x=15, beyond 4-tile cap!)
    applyToolToTile(cargo, 13, 11, 'commercial_hub', { free: true });
    cargo.tiles[idxOf(13, 11, 26)].tier = 2;
    cargo.tiles[idxOf(13, 11, 26)].jobs = 42;
    applyToolToTile(cargo, 15, 11, 'commercial_hub', { free: true });
    cargo.tiles[idxOf(15, 11, 26)].tier = 2;
    cargo.tiles[idxOf(15, 11, 26)].jobs = 42;

    refreshDerivedSystems(cargo, false);
    expect(cargo.goodsAccess[idxOf(13, 11, 26)]).toBeGreaterThanOrEqual(20);
    expect(cargo.goodsAccess[idxOf(15, 11, 26)]).toBe(0);

    // Route Query on Shop A shows Truck -> E-Cargo multimodal freight chain
    const shopARoute = queryTileRoutes(cargo, idxOf(13, 11, 26));
    const freightLeg = shopARoute.routes.find((r) => r.purpose === 'freight');
    expect(freightLeg?.legs).toEqual(['Truck', 'E-Cargo']);

    // Adding a Bike Hub micro-depot at the street/bikeway handoff (10, 11) extends e-cargo reach to 6 tiles -> Shop B unblocks!
    applyToolToTile(cargo, 10, 11, 'bike_hub', { free: true });
    refreshDerivedSystems(cargo, false);
    expect(cargo.goodsAccess[idxOf(15, 11, 26)]).toBeGreaterThanOrEqual(20);

    // 2. Park & Ride car-to-transit interception: edge Metro Station cuts downtown corridor traffic & adds station riders
    const prBase = createEmptyWorld('coastal_bay', 811, 32);
    prBase.elevation.fill(2);
    applyToolToTile(prBase, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(prBase, 2, 1, 'battery_bank', { free: true });
    prBase.metrics.batteryStoredMWh = 200;
    for (let x = 4; x <= 24; x++) {
      applyToolToTile(prBase, x, 14, 'complete_street', { free: true });
    }
    // Outer West suburb (x=4..6)
    for (let x = 4; x <= 6; x++) {
      for (const y of [13, 15]) {
        applyToolToTile(prBase, x, y, 'green_res', { free: true });
        const rt = prBase.tiles[idxOf(x, y, 32)];
        rt.tier = 3;
        rt.population = 64;
        rt.wealth = 2;
      }
    }
    // Far East Downtown (x=21..23)
    for (let x = 21; x <= 23; x++) {
      for (const y of [13, 15]) {
        applyToolToTile(prBase, x, y, 'commercial_hub', { free: true });
        const ct = prBase.tiles[idxOf(x, y, 32)];
        ct.tier = 3;
        ct.jobs = 92;
        ct.wealth = 2;
      }
    }
    for (let k = 0; k < 3; k++) stepMobility(prBase);
    const downtownTrafficBefore = prBase.streetTraffic[idxOf(18, 14, 32)];
    expect(downtownTrafficBefore).toBeGreaterThan(15);

    // Add paired edge Park & Ride Metro Station (x=9, y=13) + Downtown Metro Station (x=22, y=12)
    applyToolToTile(prBase, 9, 13, 'metro_station', { free: true });
    applyToolToTile(prBase, 22, 12, 'metro_station', { free: true });
    // Connect downtown metro to street
    applyToolToTile(prBase, 23, 12, 'bike_greenway', { free: true });
    applyToolToTile(prBase, 24, 12, 'complete_street', { free: true });
    applyToolToTile(prBase, 24, 13, 'complete_street', { free: true });
    for (let k = 0; k < 3; k++) stepMobility(prBase);

    const downtownTrafficAfter = prBase.streetTraffic[idxOf(18, 14, 32)];
    expect(prBase.metrics.parkRideTrips ?? 0).toBeGreaterThan(0);
    expect(downtownTrafficAfter).toBeLessThan(downtownTrafficBefore);
    expect(prBase.stopRidership[idxOf(9, 13, 32)]).toBeGreaterThan(0);

    // 3. Multi-leg commuter transfer chain in Route Query (Bike -> Metro)
    applyToolToTile(prBase, 7, 13, 'bike_greenway', { free: true });
    applyToolToTile(prBase, 8, 13, 'bike_greenway', { free: true });
    const homeRoute = queryTileRoutes(prBase, idxOf(6, 13, 32));
    const multiLeg = homeRoute.routes.find((r) => r.legs && r.legs.length >= 2 && r.legs.includes('Metro'));
    expect(multiLeg).toBeDefined();
  });

  it('surfaces Car trips in Route Query for Complete Streets (including moderate traffic & long corridors) and car-driving homes', () => {
    const w = createEmptyWorld('coastal_bay', 812, 48);
    w.elevation.fill(2);
    applyToolToTile(w, 2, 2, 'wind_turbine', { free: true });
    applyToolToTile(w, 3, 2, 'battery_bank', { free: true });
    w.metrics.batteryStoredMWh = 200;

    // 24-tile arterial Complete Street connecting West homes (x=6..8) and East offices (x=28..30)
    for (let x = 6; x <= 30; x++) {
      applyToolToTile(w, x, 20, 'complete_street', { free: true });
    }
    for (let x = 6; x <= 8; x++) {
      applyToolToTile(w, x, 19, 'green_res', { free: true });
      w.tiles[idxOf(x, 19, 48)].tier = 2;
      w.tiles[idxOf(x, 19, 48)].population = 34;
    }
    for (let x = 28; x <= 30; x++) {
      applyToolToTile(w, x, 19, 'commercial_hub', { free: true });
      w.tiles[idxOf(x, 19, 48)].tier = 2;
      w.tiles[idxOf(x, 19, 48)].jobs = 42;
    }
    for (let k = 0; k < 3; k++) stepMobility(w);

    const midStreetIdx = idxOf(18, 20, 48);
    expect(w.streetTraffic[midStreetIdx]).toBeGreaterThanOrEqual(4);

    // Mid-corridor arterial tile (>10 tiles from both ends, moderate <40 traffic) must report Car trips!
    const midQuery = queryTileRoutes(w, midStreetIdx);
    expect(midQuery.byMode.car).toBeGreaterThan(0);

    // Residential building driving onto the road must also report Car trips!
    const homeQuery = queryTileRoutes(w, idxOf(7, 19, 48));
    expect(homeQuery.byMode.car).toBeGreaterThan(0);

    // Even after adding a Bus corridor along the street, BOTH Bus and Car appear on the street
    applyToolToTile(w, 8, 20, 'bus_stop', { free: true });
    applyToolToTile(w, 28, 20, 'bus_stop', { free: true });
    stepMobility(w);
    const busStreetQuery = queryTileRoutes(w, idxOf(10, 20, 48));
    expect(busStreetQuery.byMode.car).toBeGreaterThan(0);
    expect(busStreetQuery.byMode.bus).toBeGreaterThan(0);
  });

  it('tracks Cargo Tramway freight load, applies a headway congestion soft-cap above 60 units/hr, and splits load across a parallel bypass', () => {
    // 1. Exact headway multiplier curve: 1.0x up to 60, 1.4x at 100, capped at 1.8x at >= 140
    expect(getTramFreightHeadwayMult(0)).toBe(1.0);
    expect(getTramFreightHeadwayMult(60)).toBe(1.0);
    expect(getTramFreightHeadwayMult(100)).toBeCloseTo(1.4, 5);
    expect(getTramFreightHeadwayMult(140)).toBeCloseTo(1.8, 5);
    expect(getTramFreightHeadwayMult(160)).toBeCloseTo(1.8, 5);

    const w = createEmptyWorld('river_delta', 912, 24);
    w.elevation.fill(2);
    applyToolToTile(w, 1, 1, 'wind_turbine', { free: true });
    applyToolToTile(w, 2, 1, 'battery_bank', { free: true });
    w.metrics.batteryStoredMWh = 200;

    // Single 14-tile Cargo Tramway spine from West Industrial cluster (x=3..5) to East Commercial (x=19)
    for (let x = 3; x <= 19; x++) {
      applyToolToTile(w, x, 10, 'tram_avenue', { free: true });
    }
    applyToolToTile(w, 19, 9, 'commercial_hub', { free: true });
    w.tiles[idxOf(19, 9, 24)].tier = 2;

    // Light load: 2 Tier-3 factories (48 units/hr <= 60 cap -> unpenalized 1.0x headway)
    for (const [fx, fy] of [
      [3, 9],
      [4, 9],
    ] as const) {
      applyToolToTile(w, fx, fy, 'eco_industry', { free: true });
      w.tiles[idxOf(fx, fy, 24)].tier = 3;
    }
    stepMobility(w);
    const trunkIdx = idxOf(11, 10, 24);
    const sampleFactoryIdx = idxOf(3, 9, 24);
    const commIdx = idxOf(19, 9, 24);
    const lightLoad = w.tramFreightLoad[trunkIdx];
    const lightFreightAcc = w.freightAccess[sampleFactoryIdx];
    const lightGoodsAcc = w.goodsAccess[commIdx];
    expect(lightLoad).toBe(48);
    expect(lightFreightAcc).toBeGreaterThan(45);

    // Cram 5 more Tier-3 factories onto the same single tram spine (total 7 * 24 = 168 -> clamped 160)
    for (const [fx, fy] of [
      [5, 9],
      [3, 11],
      [4, 11],
      [5, 11],
      [6, 9],
    ] as const) {
      applyToolToTile(w, fx, fy, 'eco_industry', { free: true });
      w.tiles[idxOf(fx, fy, 24)].tier = 3;
    }
    for (let k = 0; k < 4; k++) stepMobility(w);
    const saturatedLoad = w.tramFreightLoad[trunkIdx];
    const saturatedFreightAcc = w.freightAccess[sampleFactoryIdx];
    const saturatedGoodsAcc = w.goodsAccess[commIdx];
    expect(saturatedLoad).toBeGreaterThanOrEqual(140);
    expect(saturatedFreightAcc).toBeLessThan(lightFreightAcc - 15);
    expect(saturatedGoodsAcc).toBeLessThan(lightGoodsAcc - 15);

    // Build a parallel Cargo Tramway bypass 2 tiles south (y=12, x=6..19) -> splits load & relieves congestion!
    applyToolToTile(w, 6, 11, 'tram_avenue', { free: true });
    for (let x = 6; x <= 19; x++) {
      applyToolToTile(w, x, 12, 'tram_avenue', { free: true });
    }
    applyToolToTile(w, 19, 11, 'tram_avenue', { free: true });
    for (let k = 0; k < 5; k++) stepMobility(w);
    const bypassIdx = idxOf(11, 12, 24);
    expect(w.tramFreightLoad[bypassIdx]).toBeGreaterThan(30);
    expect(w.tramFreightLoad[trunkIdx]).toBeLessThan(saturatedLoad - 30);
    expect(w.freightAccess[sampleFactoryIdx]).toBeGreaterThan(saturatedFreightAcc + 8);
  });
});





