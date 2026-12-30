import {
  DIFFICULTY_PROFILES,
  ORDINANCE_CATALOG,
  TOOL_CATALOG,
  TRADE_CONTRACTS,
  type WorldState,
} from '../types';
import { BRIDGE_UPKEEP_MULT, CARDINAL_DIRS, idxOf, inBounds } from '../world';
import { getTileWealth } from './mobility';

export function stepEconomy(world: WorldState, applyTreasuryDelta: boolean): void {
  const { tiles, metrics, ordinances, tradeContracts, connectedNeighbors } = world;
  const size = world.size;
  const count = size * size;
  const profile = DIFFICULTY_PROFILES[world.difficulty ?? 'standard'];

  // Evaluate active Ordinance + Infrastructure Synergies before calculating taxes & upkeep
  let bikeHubCount = 0;
  let spongeParkCount = 0;
  let conservatoryCount = 0;
  for (let i = 0; i < count; i++) {
    const inf = tiles[i].infra;
    if (inf === 'bike_hub') bikeHubCount++;
    else if (inf === 'sponge_park' || inf === 'wetland') spongeParkCount++;
    else if (inf === 'botanical_conservatory') conservatoryCount++;
  }
  const greenModePct = metrics.population + metrics.jobs > 0 ? 100 - metrics.carPct : 0;
  const activeSynergies: string[] = [];
  if (ordinances.bike_rebate && (ordinances.free_transit || bikeHubCount >= 2) && greenModePct >= 75) {
    activeSynergies.push('15-Minute Cyclist Boom');
  }
  if (ordinances.cool_roofs && ordinances.canopy_protection && (conservatoryCount >= 1 || spongeParkCount >= 4)) {
    activeSynergies.push('Urban Oasis Canopy');
  }
  if (ordinances.smart_microgrid && metrics.cleanEnergyPct >= 95 && metrics.gridChargePct >= 50) {
    activeSynergies.push('Zero-Carbon Microgrid');
  }
  if (ordinances.community_land_trust && ordinances.free_transit && (metrics.affordabilityScore ?? 80) >= 70) {
    activeSynergies.push('Inclusive 15-Minute City');
  }
  metrics.activeSynergies = activeSynergies;

  const cyclistTaxBonus = activeSynergies.includes('15-Minute Cyclist Boom') ? 1.12 : 1.0;
  const microgridUpkeepMult = activeSynergies.includes('Zero-Carbon Microgrid') ? 0.85 : 1.0;

  let resTax = 0;
  let mixedTax = 0;
  let commTax = 0;
  let indTax = 0;
  let lowClassTax = 0;
  let midClassTax = 0;
  let highClassTax = 0;
  let roadsUpkeep = 0;
  let transitUpkeep = 0;
  let civicUpkeep = 0;
  let climateUpkeep = 0;
  let energyUpkeep = 0;
  let floodedBuiltTiles = 0;
  let activeDepots = 0;

  const freightContractBonus =
    tradeContracts?.eco_freight && connectedNeighbors?.east ? 0.12 : 0;
  const exportBonus =
    1 + Math.min(4, metrics.regionalConnections ?? 0) * 0.06 + freightContractBonus;
  const transitFundingMult = (metrics.transitFunding ?? 100) / 100;
  const civicFundingMult = (metrics.civicFunding ?? 100) / 100;

  const freeTransitRetailBonus = ordinances.free_transit ? 1.06 : 1.0;
  const wealthTaxRates = metrics.wealthTaxRates ?? { low: 8, mid: 8, high: 9 };

  for (let i = 0; i < count; i++) {
    const t = tiles[i];

    if (t.zone !== 'none' && t.tier > 0) {
      const w = getTileWealth(t);
      const zoneRate = metrics.taxRates[t.zone] / 100;
      const wealthRate = (w === 1 ? wealthTaxRates.low : w === 2 ? wealthTaxRates.mid : wealthTaxRates.high) / 100;
      // Blend 50% zone rate + 50% wealth bracket rate so both Zone & Social Class tax sliders bite cleanly
      const rate = zoneRate * 0.5 + wealthRate * 0.5;
      const wealthYieldMult = t.dilapidated ? 0.68 : w === 1 ? 0.86 : w === 2 ? 1.04 : 1.38;
      const luxuryLevyMult = w === 3 && ordinances.luxury_levy ? 1.18 : 1.0;
      const schoolSkillBonus =
        (t.zone === 'commercial_hub' || t.zone === 'eco_industry') &&
        w >= 2 &&
        (world.schoolAccess[i] ?? 0) >= 25
          ? 1.08
          : 1.0;

      const cust = world.customerAccess[i] ?? 50;
      const jobsAcc = world.jobAccess[i] ?? 50;
      const servAcc = world.serviceAccess[i] ?? 50;
      const freightAcc = world.freightAccess[i] ?? 50;
      const workerAcc = world.workerAccess[i] ?? 50;
      const goodsAcc = world.goodsAccess[i] ?? 50;
      const goodsMult = 0.98 + (goodsAcc / 100) * 0.12;

      // Supply-driven economic yield: reachable Commercial earns more footfall + stocked goods tax;
      // employed & well-served Residential yields stronger household tax;
      // Eco-Industry yields full output only when freight corridors are clear AND workers can reach shifts!
      const supplyMult =
        t.zone === 'commercial_hub'
          ? (0.72 + (cust / 100) * 0.42) * goodsMult * freeTransitRetailBonus
          : t.zone === 'mixed_use'
            ? (0.78 + ((cust * 0.6 + jobsAcc * 0.4) / 100) * 0.34) *
              (0.99 + (goodsAcc / 100) * 0.06) *
              (ordinances.free_transit ? 1.04 : 1.0)
            : t.zone === 'green_res'
              ? 0.8 + ((jobsAcc * 0.55 + servAcc * 0.45) / 100) * 0.28
              : 0.76 + ((freightAcc * 0.55 + workerAcc * 0.45) / 100) * 0.38;

      const fledglingBoost = t.tier <= 2 && metrics.population < 450 ? 1.16 : 1.0;
      const baseValue =
        (t.zone === 'commercial_hub'
          ? 118 * t.tier * exportBonus * cyclistTaxBonus
          : t.zone === 'mixed_use'
            ? 86 * t.tier * cyclistTaxBonus
            : t.zone === 'eco_industry'
              ? 96 * t.tier * exportBonus
              : 62 * t.tier) * fledglingBoost;
      const landMult = 0.7 + (world.landValue[i] / 100) * 0.65;
      const opMult = t.flooded ? 0.15 : t.powered ? 1.0 : 0.25;
      const distressTaxMult = (t.distressTicks ?? 0) >= 6 ? 0.82 : 1.0;

      // Smooth street gridlock drag starting at traffic >= 50 (hits Commercial, Mixed-Use, AND Eco-Industry freight!)
      let jamTaxMult = 1.0;
      if (t.zone === 'commercial_hub' || t.zone === 'mixed_use' || t.zone === 'eco_industry') {
        const tx = i % size;
        const ty = Math.floor(i / size);
        let peakAdjTraffic = 0;
        for (const [dx, dy] of CARDINAL_DIRS) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (inBounds(nx, ny, size) && world.streetTraffic[idxOf(nx, ny, size)] > peakAdjTraffic) {
            peakAdjTraffic = world.streetTraffic[idxOf(nx, ny, size)];
          }
        }
        if (peakAdjTraffic >= 50) {
          const severity = Math.min(1, (peakAdjTraffic - 45) / 75);
          jamTaxMult = 1 - severity * (t.zone === 'eco_industry' ? 0.22 : 0.18);
        }
      }

      const rev =
        baseValue *
        rate *
        wealthYieldMult *
        luxuryLevyMult *
        schoolSkillBonus *
        landMult *
        supplyMult *
        opMult *
        distressTaxMult *
        jamTaxMult *
        profile.taxMult;
      if (t.zone === 'green_res') resTax += rev;
      else if (t.zone === 'mixed_use') mixedTax += rev;
      else if (t.zone === 'commercial_hub') commTax += rev;
      else indTax += rev;

      if (w === 1) lowClassTax += rev;
      else if (w === 2) midClassTax += rev;
      else highClassTax += rev;

      // High-density municipal utilities, waste, water & fire-safety scaling on Tier 3-4 towers
      if (t.tier >= 3) {
        const densityUpkeep = t.tier === 4 ? 10.0 : 2.5;
        civicUpkeep += densityUpkeep * civicFundingMult * profile.upkeepMult;
      }
    }

    if (t.infra !== 'none') {
      const cost = TOOL_CATALOG[t.infra].upkeep * profile.upkeepMult;
      if (t.infra === 'resilience_depot' && t.powered && !t.flooded) {
        activeDepots++;
      }
      if (
        t.infra === 'bus_stop' ||
        t.infra === 'tram_stop' ||
        t.infra === 'metro_station' ||
        t.infra === 'ferry_pier' ||
        t.infra === 'bike_hub' ||
        t.infra === 'grand_mobility_hub'
      ) {
        transitUpkeep += cost * transitFundingMult;
      } else if (
        t.infra === 'cooling_clinic' ||
        t.infra === 'civic_school' ||
        t.infra === 'resilience_depot' ||
        t.infra === 'mayors_hall'
      ) {
        civicUpkeep += cost * civicFundingMult;
      } else if (
        t.infra === 'solar_array' ||
        t.infra === 'wind_turbine' ||
        t.infra === 'battery_bank' ||
        t.infra === 'geothermal_plant' ||
        t.infra === 'district_cooling' ||
        t.infra === 'offshore_tidal_array'
      ) {
        energyUpkeep += cost * microgridUpkeepMult;
      } else {
        climateUpkeep += cost;
      }
      if (t.infra === 'eco_arcology') {
        const arcRev = 95 * profile.taxMult;
        mixedTax += arcRev;
        lowClassTax += arcRev * 0.3;
        midClassTax += arcRev * 0.45;
        highClassTax += arcRev * 0.25;
      }
    }
    if (t.network !== 'none') {
      const bridgeMult = world.elevation[i] === 0 ? BRIDGE_UPKEEP_MULT : 1.0;
      const cost = TOOL_CATALOG[t.network].upkeep * profile.upkeepMult * bridgeMult;
      if (t.network === 'tram_avenue') {
        transitUpkeep += cost * transitFundingMult;
      } else if (t.network === 'complete_street') {
        // Heavy car traffic wears down asphalt roads up to +85% maintenance cost!
        const wearMult = 1 + Math.min(0.85, Math.max(0, (world.streetTraffic[i] - 40) / 80) * 0.85);
        roadsUpkeep += cost * wearMult;
      } else {
        roadsUpkeep += cost;
      }
    }

    if (t.flooded && (t.tier > 0 || t.network !== 'none' || t.infra !== 'none')) {
      floodedBuiltTiles++;
    }
  }

  // Progressive Metropolis public-works scaling above 2,000 Pop (sanitation, water mains, emergency readiness)
  if (metrics.population > 2000) {
    civicUpkeep += (metrics.population - 2000) * 0.14 * civicFundingMult * profile.upkeepMult;
  }

  // Progressive transit fleet operations & maintenance scales with active ridership
  const transitRiders = (metrics.population * metrics.transitPct) / 100;
  transitUpkeep += transitRiders * 0.06 * transitFundingMult * profile.upkeepMult;

  // Realistic transit farebox recovery (~60-85% of transit upkeep); transit pays back via land value & commercial access!
  const fareIncome = ordinances.free_transit ? 0 : transitRiders * 0.24 * profile.taxMult;

  // Congestion pricing revenue scales with real street traffic & remaining car commuters (no free windfall on empty streets!)
  const carCommuters = (metrics.population * metrics.carPct) / 100;
  const congestionFactor = Math.min(1.6, 0.25 + (metrics.avgStreetTraffic ?? 0) / 40);
  const congestionIncome = ordinances.congestion_pricing
    ? Math.min(220, carCommuters * 0.36 * congestionFactor) * profile.taxMult
    : 0;

  // Named Neighbor Trade Contracts (Pinecrest power export + active contract costs)
  let tradeIncome = 0;
  let tradeCost = 0;
  if (tradeContracts?.power_export && connectedNeighbors?.north) {
    const surplusMW = Math.max(0, metrics.powerGenMW - metrics.powerDemandMW);
    if (surplusMW >= 15) {
      tradeIncome += Math.min(320, Math.round((45 + surplusMW * 1.4) * profile.taxMult));
    }
  }
  for (const c of TRADE_CONTRACTS) {
    if (tradeContracts?.[c.id] && connectedNeighbors?.[c.edge]) {
      tradeCost += c.monthlyCost * profile.upkeepMult;
    }
  }

  // Ordinance monthly costs
  let ordinanceCost = 0;
  for (const spec of ORDINANCE_CATALOG) {
    if (ordinances[spec.id]) {
      ordinanceCost += spec.monthlyCost * profile.upkeepMult;
    }
  }

  // Flooded built infrastructure incurs recurring storm drainage & repair costs (reduced by Depots & Pelagic Aid)
  let stormRepairCost = floodedBuiltTiles * profile.stormRepairPerTile;
  if (activeDepots > 0) stormRepairCost *= 0.72;
  if (tradeContracts?.flood_mutual_aid && connectedNeighbors?.south) stormRepairCost *= 0.65;
  stormRepairCost = Math.min(650, Math.round(stormRepairCost));

  // Green Bond repayment (low 4% climate-bond amortized payment)
  const bondPayment = metrics.bondDebt > 0 ? Math.min(metrics.bondDebt, Math.max(85, Math.round(metrics.bondDebt * 0.06))) : 0;

  // Tighter early-game economy: green grant only activates once town settles (Pop >= 30)
  // Zero-Carbon Microgrid synergy adds a +§80/mo Green Innovation Dividend!
  const synergyDividend = activeSynergies.includes('Zero-Carbon Microgrid')
    ? Math.round(80 * profile.grantMult)
    : 0;
  const greenGrant =
    (metrics.population >= 30
      ? Math.round((metrics.resilienceScore >= 70 ? 45 : 20) * profile.grantMult)
      : 0) + synergyDividend;

  const budgetLedger = {
    resTax: Math.round(resTax),
    mixedTax: Math.round(mixedTax),
    commTax: Math.round(commTax),
    indTax: Math.round(indTax),
    wealthTaxRev: {
      low: Math.round(lowClassTax),
      mid: Math.round(midClassTax),
      high: Math.round(highClassTax),
    },
    transitFares: Math.round(fareIncome),
    congestionPricing: Math.round(congestionIncome),
    powerExport: Math.round(tradeIncome),
    greenGrant: Math.round(greenGrant),
    roadsUpkeep: Math.round(roadsUpkeep),
    transitUpkeep: Math.round(transitUpkeep),
    civicUpkeep: Math.round(civicUpkeep),
    climateUpkeep: Math.round(climateUpkeep),
    energyUpkeep: Math.round(energyUpkeep),
    ordinancesCost: Math.round(ordinanceCost),
    tradeCost: Math.round(tradeCost),
    bondPayment: Math.round(bondPayment),
    stormRepairCost,
  };

  const monthlyIncome =
    budgetLedger.resTax +
    budgetLedger.mixedTax +
    budgetLedger.commTax +
    budgetLedger.indTax +
    budgetLedger.transitFares +
    budgetLedger.congestionPricing +
    budgetLedger.powerExport +
    budgetLedger.greenGrant;
  const monthlyUpkeep =
    budgetLedger.roadsUpkeep +
    budgetLedger.transitUpkeep +
    budgetLedger.civicUpkeep +
    budgetLedger.climateUpkeep +
    budgetLedger.energyUpkeep +
    budgetLedger.ordinancesCost +
    budgetLedger.tradeCost +
    budgetLedger.bondPayment +
    budgetLedger.stormRepairCost;
  const netCashflow = monthlyIncome - monthlyUpkeep;

  metrics.monthlyIncome = monthlyIncome;
  metrics.monthlyUpkeep = monthlyUpkeep;
  metrics.bondPayment = bondPayment;
  metrics.netCashflow = netCashflow;
  metrics.budgetLedger = budgetLedger;

  if (applyTreasuryDelta) {
    const bondDebtBeforePayday = metrics.bondDebt;
    metrics.treasury = Math.round(metrics.treasury + netCashflow);
    if (metrics.bondDebt > 0) {
      metrics.bondDebt = Math.max(0, metrics.bondDebt - Math.round(bondPayment * 0.85));
    }

    // Classic SimCity 2000 fiscal stakes: 2 consecutive paydays below -§500 triggers Municipal Receivership
    if (world.sandboxMode) {
      world.deficitStrikes = 0;
      world.fiscalStatus = 'healthy';
    } else if (metrics.treasury >= 0) {
      world.deficitStrikes = 0;
      world.fiscalStatus = 'healthy';
    } else if (metrics.treasury < -500) {
      const strikes = (world.deficitStrikes ?? 0) + 1;
      world.deficitStrikes = strikes;
      if (strikes === 1) {
        world.fiscalStatus = 'warning';
      } else {
        // Strike 2+: enter Municipal Receivership; auto-issue an Emergency Stabilization Bond only if within §10,000 debt cap
        world.fiscalStatus = 'receivership';
        if (bondDebtBeforePayday + 2500 <= 10000) {
          metrics.treasury += 2000;
          metrics.bondDebt += 2500;
          if (metrics.treasury >= 0) {
            // Forced bailout pulled city back above zero — stays on Warning until debt/surplus stabilizes
            world.fiscalStatus = 'warning';
            world.deficitStrikes = 1;
          }
        }
      }
    }
  } else if (metrics.treasury >= 0 && world.fiscalStatus === 'receivership') {
    world.deficitStrikes = 0;
    world.fiscalStatus = 'healthy';
  }
}

export function issueGreenBond(world: WorldState): { ok: boolean; reason?: string } {
  if (world.metrics.bondDebt >= 10000) {
    return { ok: false, reason: 'Maximum municipal green bond limit (§10,000) reached' };
  }
  world.metrics.treasury += 2500;
  world.metrics.bondDebt += 2750;
  return { ok: true };
}

export function repayGreenBond(world: WorldState): { ok: boolean; paid: number; reason?: string } {
  if (world.metrics.bondDebt <= 0) {
    return { ok: false, paid: 0, reason: 'No municipal green bond debt to repay' };
  }
  const amount = Math.min(2500, world.metrics.bondDebt);
  if (world.metrics.treasury < amount) {
    return { ok: false, paid: 0, reason: `Needs §${amount.toLocaleString()} in treasury to repay bond` };
  }
  world.metrics.treasury -= amount;
  world.metrics.bondDebt = Math.max(0, world.metrics.bondDebt - amount);
  return { ok: true, paid: amount };
}
