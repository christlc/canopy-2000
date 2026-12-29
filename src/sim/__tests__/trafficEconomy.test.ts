import { describe, expect, it } from 'vitest';
import {
  applyToolToTile,
  BRIDGE_UPKEEP_MULT,
  createEmptyWorld,
  idxOf,
} from '../world';
import { createWorldFromPreset } from '../terrainGen';
import { refreshDerivedSystems, stepSimulation } from '../engine';
import {
  computeFreightTimeGraph,
  computeMultimodalTimes,
  stepMobility,
} from '../systems/mobility';
import { issueGreenBond, repayGreenBond, stepEconomy } from '../systems/economy';
import { DIFFICULTY_PROFILES, TOOL_CATALOG, type FiscalDifficulty } from '../types';

function makeFlatPoweredWorld(size: number = 24, seed: number = 900) {
  const w = createEmptyWorld('coastal_bay', seed, size);
  w.elevation.fill(2);
  w.terraformMode = false;
  applyToolToTile(w, 1, 1, 'wind_turbine', { free: true });
  applyToolToTile(w, 2, 1, 'battery_bank', { free: true });
  w.metrics.batteryStoredMWh = 220;
  return w;
}

describe('Traffic & Mobility Quantitative Invariants', () => {
  it('conserves modal split (walk + bike + transit + car === 100) and keeps all spatial fields strictly bounded', () => {
    const scenarios = [
      createWorldFromPreset('demo_city', 2042, 32),
      createWorldFromPreset('coastal_bay', 2026, 64, { allParcelsOpen: true }),
    ];

    // Add a mid-size town on the 64x64 map so activity > 0
    const big = scenarios[1];
    big.terraformMode = false;
    for (let x = 22; x <= 40; x++) applyToolToTile(big, x, 30, 'complete_street', { free: true });
    for (let x = 22; x <= 28; x++) {
      applyToolToTile(big, x, 29, 'green_res', { free: true });
      big.tiles[idxOf(x, 29, 64)].tier = 3;
      big.tiles[idxOf(x, 29, 64)].population = 64;
      big.tiles[idxOf(x, 29, 64)].jobs = 6;
    }
    for (let x = 32; x <= 38; x++) {
      applyToolToTile(big, x, 29, 'commercial_hub', { free: true });
      big.tiles[idxOf(x, 29, 64)].tier = 3;
      big.tiles[idxOf(x, 29, 64)].population = 10;
      big.tiles[idxOf(x, 29, 64)].jobs = 92;
    }
    applyToolToTile(big, 24, 30, 'bus_stop', { free: true });
    applyToolToTile(big, 36, 30, 'bus_stop', { free: true });
    refreshDerivedSystems(big, false);

    for (const w of scenarios) {
      const m = w.metrics;
      expect(m.walkPct + m.bikePct + m.transitPct + m.carPct).toBe(100);
      for (const pct of [m.walkPct, m.bikePct, m.transitPct, m.carPct]) {
        expect(pct).toBeGreaterThanOrEqual(0);
        expect(pct).toBeLessThanOrEqual(100);
      }

      // Verify exact avgStreetTraffic and congestedStreets against per-tile streetTraffic array
      let drivableCount = 0;
      let trafficSum = 0;
      let congestedCount = 0;
      let totalPop = 0;
      let totalJobs = 0;
      let allocatedShoppers = 0;
      let allocatedJobs = 0;

      for (let i = 0; i < w.tiles.length; i++) {
        const t = w.tiles[i];
        const tr = w.streetTraffic[i];
        expect(tr).toBeGreaterThanOrEqual(0);
        expect(tr).toBeLessThanOrEqual(160);

        if (t.network === 'complete_street' || t.sharedStreet) {
          drivableCount++;
          trafficSum += tr;
          if (tr >= 75) congestedCount++;
        }

        for (const arr of [
          w.walkScore,
          w.bikeScore,
          w.transitScore,
          w.reach15Min,
          w.customerAccess,
          w.jobAccess,
          w.workerAccess,
          w.freightAccess,
          w.goodsAccess,
          w.serviceAccess,
        ]) {
          expect(arr[i]).toBeGreaterThanOrEqual(0);
          expect(arr[i]).toBeLessThanOrEqual(100.001);
        }

        const effPop = t.population > 0 ? t.population : t.infra === 'eco_arcology' ? 360 : 0;
        const effJobs = t.jobs > 0 ? t.jobs : t.infra === 'eco_arcology' ? 220 : 0;
        totalPop += effPop;
        totalJobs += effJobs;
        if ((t.zone === 'commercial_hub' || t.zone === 'mixed_use') && t.tier > 0) {
          allocatedShoppers += w.reachableShoppers[i];
        }
        if ((t.zone === 'green_res' || t.zone === 'mixed_use') && t.tier > 0) {
          allocatedJobs += w.reachableJobs[i];
        }
      }

      const expectedAvg = drivableCount > 0 ? Math.round(trafficSum / drivableCount) : 0;
      expect(m.avgStreetTraffic).toBe(expectedAvg);
      expect(m.congestedStreets).toBe(congestedCount);

      // Strictly conserved Huff allocation never fabricates shoppers or jobs beyond supply
      expect(allocatedShoppers).toBeLessThanOrEqual(totalPop + 1);
      expect(allocatedJobs).toBeLessThanOrEqual(totalJobs + 1);
    }
  });

  it('validates exact transit stop base capacities, interchange bonuses, funding sliders, landmark/trade multipliers, and bus bunching decay', () => {
    const w = makeFlatPoweredWorld(28, 901);
    // Give water edge for ferry pier at (24, 24)
    w.elevation[idxOf(24, 24, 28)] = 0;

    // Place standalone stops far apart (no interchanges)
    applyToolToTile(w, 4, 4, 'complete_street', { free: true });
    applyToolToTile(w, 4, 4, 'bus_stop', { free: true });

    applyToolToTile(w, 10, 4, 'tram_avenue', { free: true });
    applyToolToTile(w, 10, 4, 'tram_stop', { free: true });

    applyToolToTile(w, 16, 4, 'metro_station', { free: true });
    applyToolToTile(w, 24, 24, 'ferry_pier', { free: true });

    // Base capacities at 100% funding
    w.metrics.transitFunding = 100;
    refreshDerivedSystems(w, false);
    expect(w.stopCapacity[idxOf(4, 4, 28)]).toBe(190);
    expect(w.stopCapacity[idxOf(10, 4, 28)]).toBe(360);
    expect(w.stopCapacity[idxOf(16, 4, 28)]).toBe(780);
    expect(w.stopCapacity[idxOf(24, 24, 28)]).toBe(320);

    // Transit funding slider scaling: 50% -> 0.5x, 120% -> 1.2x
    w.metrics.transitFunding = 50;
    stepMobility(w);
    expect(w.stopCapacity[idxOf(4, 4, 28)]).toBe(95);
    expect(w.stopCapacity[idxOf(10, 4, 28)]).toBe(180);
    expect(w.stopCapacity[idxOf(16, 4, 28)]).toBe(390);
    expect(w.stopCapacity[idxOf(24, 24, 28)]).toBe(160);

    w.metrics.transitFunding = 120;
    stepMobility(w);
    expect(w.stopCapacity[idxOf(4, 4, 28)]).toBe(Math.round(190 * 1.2));
    expect(w.stopCapacity[idxOf(10, 4, 28)]).toBe(Math.round(360 * 1.2));
    expect(w.stopCapacity[idxOf(16, 4, 28)]).toBe(Math.round(780 * 1.2));
    expect(w.stopCapacity[idxOf(24, 24, 28)]).toBe(Math.round(320 * 1.2));

    // Reset to 100% and verify +130 adjacent interchange bonus (Bike Hub beside Bus & Tram, Tram beside Metro)
    w.metrics.transitFunding = 100;
    applyToolToTile(w, 5, 4, 'bike_hub', { free: true });
    applyToolToTile(w, 11, 4, 'bike_hub', { free: true });
    applyToolToTile(w, 17, 4, 'tram_avenue', { free: true });
    applyToolToTile(w, 17, 4, 'tram_stop', { free: true });
    refreshDerivedSystems(w, false);
    expect(w.stopCapacity[idxOf(4, 4, 28)]).toBe(190 + 130); // 320
    expect(w.stopCapacity[idxOf(10, 4, 28)]).toBe(360 + 130); // 490
    expect(w.stopCapacity[idxOf(16, 4, 28)]).toBe(780 + 130); // 910

    // Grand Mobility Hub (+20% citywide + 1,200 own capacity) & Regional Rail Pact (+12% with West border link)
    applyToolToTile(w, 20, 12, 'grand_mobility_hub', { free: true });
    applyToolToTile(w, 0, 12, 'tram_avenue', { free: true }); // west edge neighbor link
    w.tradeContracts.rail_pact = true;
    refreshDerivedSystems(w, false);
    expect(w.connectedNeighbors.west).toBe(true);
    expect(w.stopCapacity[idxOf(20, 12, 28)]).toBe(Math.round(1200 * 1.2 * 1.12)); // 1613
    expect(w.stopCapacity[idxOf(16, 4, 28)]).toBe(Math.round(910 * 1.2 * 1.12)); // 1223

    // Bus bunching under heavy street gridlock (>= 55 cars/hr -> up to -45% cap at >= 130 cars/hr)
    w.streetTraffic[idxOf(4, 4, 28)] = 135;
    stepMobility(w);
    const expectedJammedBusCap = Math.round(320 * 1.2 * 1.12 * 0.55);
    expect(w.stopCapacity[idxOf(4, 4, 28)]).toBe(expectedJammedBusCap);
    expect(w.metrics.busDelayPct).toBe(100);
  });

  it('validates exact multimodal step costs (Street 1.45, Plaza 1.25, Bike 0.90, Bus 0.82, Tram 0.52) and freight jam/e-cargo rules', () => {
    const w = makeFlatPoweredWorld(26, 902);
    // Neutral temperate weather (26°C -> heatPenalty = 1.0, shadeBonus = 1.0)
    w.tileTemp.fill(26);
    w.metrics.transitFunding = 100;

    // 5 parallel 8-tile test corridors from x=4..12
    for (let x = 4; x <= 12; x++) {
      applyToolToTile(w, x, 6, 'complete_street', { free: true });
      applyToolToTile(w, x, 9, 'pedestrian_plaza', { free: true });
      applyToolToTile(w, x, 12, 'bike_greenway', { free: true });
      applyToolToTile(w, x, 15, 'complete_street', { free: true });
      applyToolToTile(w, x, 18, 'tram_avenue', { free: true });
    }
    // Activate Bus Corridor on y=15 with 2 powered bus stops
    applyToolToTile(w, 4, 15, 'bus_stop', { free: true });
    applyToolToTile(w, 12, 15, 'bus_stop', { free: true });
    w.tiles[idxOf(4, 15, 26)].powered = true;
    w.tiles[idxOf(12, 15, 26)].powered = true;

    const steps = 8;
    const tStreet = computeMultimodalTimes(w, [idxOf(4, 6, 26)], 24)[idxOf(12, 6, 26)];
    const tPlaza = computeMultimodalTimes(w, [idxOf(4, 9, 26)], 24)[idxOf(12, 9, 26)];
    const tBike = computeMultimodalTimes(w, [idxOf(4, 12, 26)], 24)[idxOf(12, 12, 26)];
    const tBus = computeMultimodalTimes(w, [idxOf(4, 15, 26)], 24)[idxOf(12, 15, 26)];
    const tTram = computeMultimodalTimes(w, [idxOf(4, 18, 26)], 24)[idxOf(12, 18, 26)];

    expect(tStreet).toBeCloseTo(steps * 1.45, 2);
    expect(tPlaza).toBeCloseTo(steps * 1.25, 2);
    expect(tBike).toBeCloseTo(steps * 0.9, 2);
    expect(tBus).toBeCloseTo(steps * 0.82, 2);
    expect(tTram).toBeCloseTo(steps * 0.52, 2);

    // Ordering invariant: Tram < Bus < Bike < Plaza < Street
    expect(tTram).toBeLessThan(tBus);
    expect(tBus).toBeLessThan(tBike);
    expect(tBike).toBeLessThan(tPlaza);
    expect(tPlaza).toBeLessThan(tStreet);

    // Freight corridor costs: clear street = 1.0/tile, Cargo Tram = 0.78/tile, heavy jam slows street up to 3.6x
    const clearTraffic = new Float32Array(26 * 26);
    const jammedTraffic = new Float32Array(26 * 26);
    for (let x = 4; x <= 12; x++) jammedTraffic[idxOf(x, 6, 26)] = 120;

    const fStreetClear = computeFreightTimeGraph(w, [idxOf(4, 6, 26)], clearTraffic, 40)[idxOf(12, 6, 26)];
    const fStreetJammed = computeFreightTimeGraph(w, [idxOf(4, 6, 26)], jammedTraffic, 40)[idxOf(12, 6, 26)];
    const fTram = computeFreightTimeGraph(w, [idxOf(4, 18, 26)], jammedTraffic, 40)[idxOf(12, 18, 26)];

    expect(fStreetClear).toBeCloseTo(steps * 1.0, 2);
    expect(fTram).toBeCloseTo(steps * 0.78, 2);
    // At traffic=120: jamTimeMult = 1 + min(2.6, (90/55)*1.8) = 3.6
    expect(fStreetJammed).toBeCloseTo(steps * 3.6, 1);
  });
});

describe('Economy & Traffic-Economy Coupling Quantitative Invariants', () => {
  it('reconciles BudgetLedger totals exactly across Cozy, Standard, and Veteran difficulties with zero rounding drift', () => {
    const diffs: FiscalDifficulty[] = ['cozy', 'standard', 'veteran'];
    for (const difficulty of diffs) {
      const w = createWorldFromPreset('demo_city', 2042, 32, { difficulty });
      stepEconomy(w, false);
      const l = w.metrics.budgetLedger!;
      expect(l).toBeDefined();

      const sumIncome =
        l.resTax +
        l.mixedTax +
        l.commTax +
        l.indTax +
        l.transitFares +
        l.congestionPricing +
        l.powerExport +
        l.greenGrant;
      const sumUpkeep =
        l.roadsUpkeep +
        l.transitUpkeep +
        l.civicUpkeep +
        l.climateUpkeep +
        l.energyUpkeep +
        l.ordinancesCost +
        l.tradeCost +
        l.bondPayment +
        (l.stormRepairCost ?? 0);

      expect(w.metrics.monthlyIncome).toBe(sumIncome);
      expect(w.metrics.monthlyUpkeep).toBe(sumUpkeep);
      expect(w.metrics.netCashflow).toBe(sumIncome - sumUpkeep);

      // Zone tax sum must match Wealth Class tax sum within independent rounding tolerance (<= 3)
      const zoneTaxSum = l.resTax + l.mixedTax + l.commTax + l.indTax;
      expect(l.wealthTaxRev).toBeDefined();
      const wealthTaxSum = l.wealthTaxRev!.low + l.wealthTaxRev!.mid + l.wealthTaxRev!.high;
      expect(Math.abs(zoneTaxSum - wealthTaxSum)).toBeLessThanOrEqual(3);
    }
  });

  it('scales Complete Street maintenance up to exact +85% road wear under heavy car traffic and 1.75x on water bridges', () => {
    const w = makeFlatPoweredWorld(20, 903);
    // 10 land Complete Streets (x=4..13, y=10)
    for (let x = 4; x <= 13; x++) {
      applyToolToTile(w, x, 10, 'complete_street', { free: true });
    }
    const baseUpkeep = TOOL_CATALOG.complete_street.upkeep; // 3

    // 0 traffic -> 10 * 3 = 30
    w.streetTraffic.fill(0);
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.roadsUpkeep).toBe(10 * baseUpkeep);

    // Traffic = 40 -> wearMult = 1.0 (threshold starts strictly above 40)
    for (let x = 4; x <= 13; x++) w.streetTraffic[idxOf(x, 10, 20)] = 40;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.roadsUpkeep).toBe(10 * baseUpkeep);

    // Traffic = 80 -> wearMult = 1 + (40/80)*0.85 = 1.425 -> 10 * 3 * 1.425 = 42.75 -> 43
    for (let x = 4; x <= 13; x++) w.streetTraffic[idxOf(x, 10, 20)] = 80;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.roadsUpkeep).toBe(Math.round(10 * baseUpkeep * 1.425));

    // Traffic = 140 (capped at +85%) -> 10 * 3 * 1.85 = 55.5 -> 56
    for (let x = 4; x <= 13; x++) w.streetTraffic[idxOf(x, 10, 20)] = 140;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.roadsUpkeep).toBe(Math.round(10 * baseUpkeep * 1.85));

    // Convert 4 of those street tiles into water bridges -> 4 * 3 * 1.75 * 1.85 + 6 * 3 * 1.85
    for (let x = 4; x <= 7; x++) w.elevation[idxOf(x, 10, 20)] = 0;
    stepEconomy(w, false);
    const expectedBridgeWear = Math.round(
      4 * baseUpkeep * BRIDGE_UPKEEP_MULT * 1.85 + 6 * baseUpkeep * 1.85
    );
    expect(w.metrics.budgetLedger!.roadsUpkeep).toBe(expectedBridgeWear);
  });

  it('applies exact street-gridlock tax drag (-18% Commercial, -22% Eco-Industry at traffic >= 120; 0% below 50)', () => {
    const w = makeFlatPoweredWorld(20, 904);
    applyToolToTile(w, 10, 10, 'complete_street', { free: true });
    applyToolToTile(w, 10, 9, 'commercial_hub', { free: true });
    applyToolToTile(w, 10, 11, 'eco_industry', { free: true });

    const commIdx = idxOf(10, 9, 20);
    const indIdx = idxOf(10, 11, 20);
    w.tiles[commIdx].tier = 3;
    w.tiles[commIdx].wealth = 2;
    w.tiles[commIdx].powered = true;
    w.tiles[indIdx].tier = 3;
    w.tiles[indIdx].wealth = 2;
    w.tiles[indIdx].powered = true;
    w.landValue.fill(60);
    w.customerAccess.fill(60);
    w.goodsAccess.fill(60);
    w.freightAccess.fill(60);
    w.workerAccess.fill(60);
    w.metrics.population = 600; // avoid fledglingBoost

    // Baseline: traffic = 0 vs traffic = 49 (must be identical — drag starts at >= 50)
    w.streetTraffic[idxOf(10, 10, 20)] = 0;
    stepEconomy(w, false);
    const baseComm = w.metrics.budgetLedger!.commTax;
    const baseInd = w.metrics.budgetLedger!.indTax;
    expect(baseComm).toBeGreaterThan(20);
    expect(baseInd).toBeGreaterThan(20);

    w.streetTraffic[idxOf(10, 10, 20)] = 49;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.commTax).toBe(baseComm);
    expect(w.metrics.budgetLedger!.indTax).toBe(baseInd);

    // Full gridlock: traffic = 120 -> exact -18% on Commercial (0.82x), -22% on Eco-Industry (0.78x)
    w.streetTraffic[idxOf(10, 10, 20)] = 120;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.commTax).toBeGreaterThanOrEqual(Math.floor(baseComm * 0.82) - 1);
    expect(w.metrics.budgetLedger!.commTax).toBeLessThanOrEqual(Math.ceil(baseComm * 0.82) + 1);
    expect(w.metrics.budgetLedger!.indTax).toBeGreaterThanOrEqual(Math.floor(baseInd * 0.78) - 1);
    expect(w.metrics.budgetLedger!.indTax).toBeLessThanOrEqual(Math.ceil(baseInd * 0.78) + 1);
  });

  it('validates exact transit farebox, fleet ops upkeep, Free Transit trade-off, and Congestion Pricing toll formula', () => {
    const w = makeFlatPoweredWorld(20, 905);
    w.metrics.population = 1000;
    w.metrics.transitPct = 40; // 400 transit riders
    w.metrics.carPct = 30; // 300 car commuters
    w.metrics.transitFunding = 100;
    w.metrics.avgStreetTraffic = 40; // congestionFactor = 0.25 + 40/40 = 1.25

    // Standard difficulty: taxMult = 1.0, upkeepMult = 1.0
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.transitFares).toBe(Math.round(400 * 0.24)); // 96
    expect(w.metrics.budgetLedger!.transitUpkeep).toBe(Math.round(400 * 0.06)); // 24
    expect(w.metrics.budgetLedger!.congestionPricing).toBe(0);

    // Enabling Free Transit zeroes farebox income cleanly
    w.ordinances.free_transit = true;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.transitFares).toBe(0);

    // Congestion pricing formula: min(220, carCommuters * 0.36 * (0.25 + avgStreetTraffic / 40)) * taxMult
    w.ordinances.congestion_pricing = true;
    stepEconomy(w, false);
    const expectedTollAt40 = Math.round(Math.min(220, 300 * 0.36 * 1.25)); // 135
    expect(w.metrics.budgetLedger!.congestionPricing).toBe(expectedTollAt40);

    // Empty streets (avgStreetTraffic = 0) drop congestion factor to 0.25 -> 300 * 0.36 * 0.25 = 27
    w.metrics.avgStreetTraffic = 0;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.congestionPricing).toBe(Math.round(300 * 0.36 * 0.25)); // 27

    // Extreme car sprawl caps toll cleanly at §220 (Standard) / §220 * taxMult (Veteran)
    w.metrics.population = 5000;
    w.metrics.carPct = 60;
    w.metrics.avgStreetTraffic = 80;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.congestionPricing).toBe(220);

    w.difficulty = 'veteran';
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.congestionPricing).toBe(
      Math.round(220 * DIFFICULTY_PROFILES.veteran.taxMult)
    );
  });

  it('validates 50/50 zone-wealth tax blending, Luxury Levy (+18% on §§§ only), blackout/flood yield penalties, and density upkeep', () => {
    const w = makeFlatPoweredWorld(20, 906);
    w.landValue.fill(50);
    w.jobAccess.fill(50);
    w.serviceAccess.fill(50);
    w.metrics.population = 600; // avoid fledglingBoost

    // Place 10 identical T3 green_res lots of §§§ Affluent class and 10 of § Working class
    for (let x = 4; x <= 13; x++) {
      applyToolToTile(w, x, 8, 'green_res', { free: true });
      const hi = w.tiles[idxOf(x, 8, 20)];
      hi.tier = 3;
      hi.wealth = 3;
      hi.powered = true;

      applyToolToTile(w, x, 10, 'green_res', { free: true });
      const lo = w.tiles[idxOf(x, 10, 20)];
      lo.tier = 3;
      lo.wealth = 1;
      lo.powered = true;
    }

    w.metrics.taxRates.green_res = 10;
    w.metrics.wealthTaxRates = { low: 10, mid: 10, high: 10 };
    w.metrics.civicFunding = 100;
    stepEconomy(w, false);
    const lowBase = w.metrics.budgetLedger!.wealthTaxRev!.low;
    const highBase = w.metrics.budgetLedger!.wealthTaxRev!.high;
    // 20 Tier-3 lots -> exact 20 * 2.5 = 50 civic density upkeep
    expect(w.metrics.budgetLedger!.civicUpkeep).toBe(50);
    // Affluent yields 1.38 / 0.86 = 1.6047x working-class yield at identical tax rate
    expect(highBase / lowBase).toBeCloseTo(1.38 / 0.86, 1);

    // 50/50 tax blending: doubling green_res zone rate (10 -> 20) while keeping wealth rate 10 -> blended rate 15 (+50%!)
    w.metrics.taxRates.green_res = 20;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.wealthTaxRev!.low).toBeGreaterThanOrEqual(Math.floor(lowBase * 1.5) - 1);
    expect(w.metrics.budgetLedger!.wealthTaxRev!.low).toBeLessThanOrEqual(Math.ceil(lowBase * 1.5) + 1);

    // Reset to 10% and test Luxury Levy: exact +18% on §§§, 0% change on §
    w.metrics.taxRates.green_res = 10;
    w.ordinances.luxury_levy = true;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.wealthTaxRev!.low).toBe(lowBase);
    expect(w.metrics.budgetLedger!.wealthTaxRev!.high).toBeGreaterThanOrEqual(Math.floor(highBase * 1.18) - 1);
    expect(w.metrics.budgetLedger!.wealthTaxRev!.high).toBeLessThanOrEqual(Math.ceil(highBase * 1.18) + 1);

    // Blackout (0.25x) and Flood (0.15x) tax yield penalties
    w.ordinances.luxury_levy = false;
    for (let x = 4; x <= 13; x++) w.tiles[idxOf(x, 10, 20)].powered = false;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.wealthTaxRev!.low).toBeGreaterThanOrEqual(Math.floor(lowBase * 0.25) - 1);
    expect(w.metrics.budgetLedger!.wealthTaxRev!.low).toBeLessThanOrEqual(Math.ceil(lowBase * 0.25) + 1);

    for (let x = 4; x <= 13; x++) w.tiles[idxOf(x, 10, 20)].flooded = true;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.wealthTaxRev!.low).toBeGreaterThanOrEqual(Math.floor(lowBase * 0.15) - 1);
    expect(w.metrics.budgetLedger!.wealthTaxRev!.low).toBeLessThanOrEqual(Math.ceil(lowBase * 0.15) + 1);

    // Upgrading 5 lots to Tier 4 raises density upkeep from 2.5 -> 10.0 (+7.5 each = +37.5 -> 88 total)
    for (let x = 4; x <= 8; x++) w.tiles[idxOf(x, 8, 20)].tier = 4;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.civicUpkeep).toBe(Math.round(15 * 2.5 + 5 * 10.0)); // 88

    // Progressive metropolis upkeep above 2,000 pop: (3000 - 2000) * 0.14 = +140
    w.metrics.population = 3000;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.civicUpkeep).toBe(Math.round(15 * 2.5 + 5 * 10.0 + 140)); // 228
  });

  it('validates Green Bond debt math, storm repair multipliers/caps, Power Export surplus formula, and exact payday treasury updates', () => {
    const w = makeFlatPoweredWorld(20, 907);
    w.metrics.treasury = 1000;
    w.metrics.bondDebt = 0;

    // Issue Green Bond: +2500 treasury, +2750 debt
    expect(issueGreenBond(w).ok).toBe(true);
    expect(w.metrics.treasury).toBe(3500);
    expect(w.metrics.bondDebt).toBe(2750);

    // Monthly bond payment = max(85, round(2750 * 0.06)) = 165; principal reduction = round(165 * 0.85) = 140
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.bondPayment).toBe(165);
    const expectedNet = w.metrics.netCashflow;
    const treasuryBefore = w.metrics.treasury;

    stepEconomy(w, true);
    expect(w.metrics.treasury).toBe(treasuryBefore + expectedNet);
    expect(w.metrics.bondDebt).toBe(2750 - Math.round(165 * 0.85));

    // Manual bond repayment pays up to 2500 cleanly
    w.metrics.treasury = 5000;
    const repay = repayGreenBond(w);
    expect(repay.ok).toBe(true);
    expect(repay.paid).toBe(2500);
    expect(w.metrics.bondDebt).toBe(2750 - Math.round(165 * 0.85) - 2500);

    // Storm repair cost: Standard profile = §12/flooded built tile -> 10 tiles = §120; Depot -> *0.72 = §86; Pelagic Aid -> *0.65 = §56
    const baseRepair = 10 * DIFFICULTY_PROFILES.standard.stormRepairPerTile;
    expect(DIFFICULTY_PROFILES.standard.stormRepairPerTile).toBe(12);
    for (let x = 4; x <= 13; x++) {
      applyToolToTile(w, x, 10, 'complete_street', { free: true });
      w.tiles[idxOf(x, 10, 20)].flooded = true;
    }
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.stormRepairCost).toBe(baseRepair);

    applyToolToTile(w, 4, 6, 'resilience_depot', { free: true });
    w.tiles[idxOf(4, 6, 20)].powered = true;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.stormRepairCost).toBe(Math.round(baseRepair * 0.72));

    w.connectedNeighbors.south = true;
    w.tradeContracts.flood_mutual_aid = true;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.stormRepairCost).toBe(Math.round(baseRepair * 0.72 * 0.65));

    // Storm repair cap at §650 even if 60 built tiles flood (60 * 12 = 720 -> capped at 650)
    w.tradeContracts.flood_mutual_aid = false;
    w.tiles[idxOf(4, 6, 20)].powered = false;
    for (let y = 11; y <= 15; y++) {
      for (let x = 4; x <= 13; x++) {
        applyToolToTile(w, x, y, 'complete_street', { free: true });
        w.tiles[idxOf(x, y, 20)].flooded = true;
      }
    }
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.stormRepairCost).toBe(650);

    // Power Export trade contract: north border link + surplusMW >= 15 -> min(320, round((45 + surplus * 1.4) * taxMult))
    w.connectedNeighbors.north = true;
    w.tradeContracts.power_export = true;
    w.metrics.powerGenMW = 100;
    w.metrics.powerDemandMW = 90; // surplus = 10 < 15 -> 0
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.powerExport).toBe(0);

    w.metrics.powerGenMW = 150;
    w.metrics.powerDemandMW = 90; // surplus = 60 -> 45 + 60*1.4 = 129
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.powerExport).toBe(Math.round(45 + 60 * 1.4));

    w.metrics.powerGenMW = 500; // surplus = 410 -> capped at 320
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.powerExport).toBe(320);

    // Verify full simulation ticks advance treasury cleanly on month boundary without NaN
    const sim = createWorldFromPreset('demo_city', 2042, 32);
    for (let t = 0; t < 15; t++) stepSimulation(sim);
    expect(Number.isFinite(sim.metrics.treasury)).toBe(true);
    expect(Number.isFinite(sim.metrics.netCashflow)).toBe(true);
    expect(sim.metrics.walkPct + sim.metrics.bikePct + sim.metrics.transitPct + sim.metrics.carPct).toBe(100);
  });

  it('validates policy synergies (15-Minute Cyclist Boom +12% retail tax, Zero-Carbon Microgrid -15% energy upkeep) and immediate East Eco-Freight activation', () => {
    const w = makeFlatPoweredWorld(22, 908);
    // Add 4 extra wind turbines so energy upkeep is large enough to verify exact 0.85x scaling
    for (let x = 3; x <= 6; x++) applyToolToTile(w, x, 1, 'wind_turbine', { free: true });

    // Place 6 commercial hubs + 4 eco-industry blocks on clear streets
    for (let x = 6; x <= 21; x++) applyToolToTile(w, x, 10, 'complete_street', { free: true });
    for (let x = 6; x <= 11; x++) {
      applyToolToTile(w, x, 9, 'commercial_hub', { free: true });
      const idx = idxOf(x, 9, 22);
      w.tiles[idx].tier = 3;
      w.tiles[idx].population = 10;
      w.tiles[idx].jobs = 92;
      w.tiles[idx].powered = true;
      w.tiles[idx].wealth = 2;
      w.landValue[idx] = 60;
      w.customerAccess[idx] = 70;
      w.goodsAccess[idx] = 80;
    }
    for (let x = 13; x <= 16; x++) {
      applyToolToTile(w, x, 9, 'eco_industry', { free: true });
      const idx = idxOf(x, 9, 22);
      w.tiles[idx].tier = 3;
      w.tiles[idx].jobs = 74;
      w.tiles[idx].powered = true;
      w.tiles[idx].wealth = 2;
      w.landValue[idx] = 50;
      w.freightAccess[idx] = 70;
      w.workerAccess[idx] = 70;
    }

    w.metrics.population = 1000; // disable fledglingBoost
    w.metrics.jobs = 800;
    w.metrics.carPct = 15; // greenModePct = 85% >= 75%
    w.metrics.cleanEnergyPct = 100;
    w.metrics.gridChargePct = 80;
    w.metrics.regionalConnections = 1;
    w.connectedNeighbors = { north: false, east: true, south: false, west: false };

    stepEconomy(w, false);
    const baseCommTax = w.metrics.budgetLedger!.commTax;
    const baseIndTax = w.metrics.budgetLedger!.indTax;
    const baseEnergyUpkeep = w.metrics.budgetLedger!.energyUpkeep;
    expect(w.metrics.activeSynergies).toEqual([]);

    // Activate 15-Minute Cyclist Boom (+12% Commercial/Mixed tax) + Zero-Carbon Microgrid (0.85x Energy upkeep)
    w.ordinances.bike_rebate = true;
    applyToolToTile(w, 6, 12, 'bike_hub', { free: true });
    applyToolToTile(w, 8, 12, 'bike_hub', { free: true });
    w.ordinances.smart_microgrid = true;
    stepEconomy(w, false);
    expect(w.metrics.activeSynergies).toContain('15-Minute Cyclist Boom');
    expect(w.metrics.activeSynergies).toContain('Zero-Carbon Microgrid');
    expect(w.metrics.budgetLedger!.commTax).toBeCloseTo(baseCommTax * 1.12, 0);
    expect(w.metrics.budgetLedger!.energyUpkeep).toBe(Math.round(baseEnergyUpkeep * 0.85));

    // Activate Eco-Freight Corridor on connected East border: exportBonus jumps from 1.06 -> 1.18 (+0.12)
    w.tradeContracts.eco_freight = true;
    stepEconomy(w, false);
    expect(w.metrics.budgetLedger!.indTax).toBeCloseTo(baseIndTax * (1.18 / 1.06), 0);

    // Also verify stepMobility activates East border connection & Eco-Freight +10 freightAccess on the VERY FIRST call
    const wFresh = makeFlatPoweredWorld(22, 909);
    for (let x = 12; x <= 21; x++) applyToolToTile(wFresh, x, 10, 'complete_street', { free: true });
    applyToolToTile(wFresh, 14, 9, 'eco_industry', { free: true });
    wFresh.tiles[idxOf(14, 9, 22)].tier = 2;
    wFresh.tiles[idxOf(14, 9, 22)].jobs = 40;
    wFresh.connectedNeighbors = { north: false, east: false, south: false, west: false };
    stepMobility(wFresh);
    const freightWithoutContract = wFresh.freightAccess[idxOf(14, 9, 22)];
    expect(wFresh.connectedNeighbors.east).toBe(true);

    // Reset connectedNeighbors to stale false, enable eco_freight, run ONE stepMobility -> must apply immediately
    wFresh.connectedNeighbors = { north: false, east: false, south: false, west: false };
    wFresh.tradeContracts.eco_freight = true;
    stepMobility(wFresh);
    expect(wFresh.connectedNeighbors.east).toBe(true);
    expect(wFresh.freightAccess[idxOf(14, 9, 22)]).toBeGreaterThanOrEqual(
      Math.min(100, freightWithoutContract + 9.5)
    );
  });

  it('tracks overcrowded transit stops accurately and spills excess ridership into adjacent street car traffic', () => {
    const w = makeFlatPoweredWorld(22, 910);
    // Power the dense Tier-4 metropolis cleanly so the Tram Stops stay 100% powered (brownoutRatio === 0)
    for (let x = 0; x < 10; x++) {
      w.elevation[idxOf(x, 0, 22)] = 0;
      applyToolToTile(w, x, 0, 'offshore_tidal_array', { free: true });
    }
    // Parallel Tram Avenue (y=10) + adjacent Complete Street (y=11) to observe spillover cleanly
    for (let x = 4; x <= 18; x++) {
      applyToolToTile(w, x, 10, 'tram_avenue', { free: true });
      applyToolToTile(w, x, 11, 'complete_street', { free: true });
    }
    applyToolToTile(w, 6, 10, 'tram_stop', { free: true });
    applyToolToTile(w, 16, 10, 'tram_stop', { free: true });
    w.ordinances.free_transit = true;

    // 4 Tier-4 Mixed-Use towers around west tram stop (6,10): ~320-380 riders -> fits under 120% cap (432) but overflows 50% cap (180)
    for (let x = 5; x <= 8; x++) {
      applyToolToTile(w, x, 9, 'mixed_use', { free: true });
      const idx = idxOf(x, 9, 22);
      w.tiles[idx].tier = 4;
      w.tiles[idx].population = 118;
      w.tiles[idx].jobs = 72;
    }
    for (let x = 14; x <= 17; x++) {
      applyToolToTile(w, x, 9, 'commercial_hub', { free: true });
      const idx = idxOf(x, 9, 22);
      w.tiles[idx].tier = 4;
      w.tiles[idx].population = 18;
      w.tiles[idx].jobs = 165;
    }

    const stopIdx = idxOf(6, 10, 22);
    const adjStreetIdx = idxOf(6, 11, 22);

    // At 120% funding -> capacity = 432 (not overcrowded); at 50% funding -> capacity = 180 (overcrowded -> spills cars!)
    w.metrics.transitFunding = 120;
    refreshDerivedSystems(w, false);
    const capHigh = w.stopCapacity[stopIdx];
    const trafficHighFunding = w.streetTraffic[adjStreetIdx];
    expect(w.stopRidership[stopIdx]).toBeLessThanOrEqual(capHigh);

    w.metrics.transitFunding = 50;
    stepMobility(w);
    const capLow = w.stopCapacity[stopIdx];
    const ridersLow = w.stopRidership[stopIdx];
    expect(capHigh).toBe(Math.round(360 * 1.2));
    expect(capLow).toBe(180);
    expect(ridersLow).toBeGreaterThan(capLow);
    expect(w.metrics.crowdedStops).toBeGreaterThanOrEqual(1);
    expect(w.streetTraffic[adjStreetIdx]).toBeGreaterThan(trafficHighFunding);
    expect(w.metrics.walkPct + w.metrics.bikePct + w.metrics.transitPct + w.metrics.carPct).toBe(100);
  });
});
