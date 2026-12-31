import { CARDINAL_DIRS, coordsOf, idxOf, inBounds } from '../world';
import { ZONE_MAX_TIER, type WealthTier, type WorldState, type ZoneType } from '../types';
import { getTileJobClassSplit, getTileWealth } from './mobility';

const POP_BY_TIER: Record<Exclude<ZoneType, 'none'>, number[]> = {
  green_res: [0, 14, 34, 64, 64],
  mixed_use: [0, 12, 32, 68, 118],
  commercial_hub: [0, 0, 4, 10, 18],
  eco_industry: [0, 0, 0, 0, 0],
};

const JOBS_BY_TIER: Record<Exclude<ZoneType, 'none'>, number[]> = {
  green_res: [0, 2, 4, 6, 6],
  mixed_use: [0, 8, 22, 44, 72],
  commercial_hub: [0, 16, 42, 92, 165],
  eco_industry: [0, 18, 40, 74, 74],
};

function hasDirectNetwork(
  world: WorldState,
  x: number,
  y: number,
  requireFreight: boolean
): boolean {
  for (const [dx, dy] of CARDINAL_DIRS) {
    const nx = x + dx;
    const ny = y + dy;
    if (!inBounds(nx, ny, world.size)) continue;
    const nt = world.tiles[idxOf(nx, ny, world.size)];
    if (requireFreight) {
      if (nt.network === 'complete_street' || nt.network === 'tram_avenue' || nt.sharedStreet) {
        return true;
      }
    } else if (
      nt.network !== 'none' ||
      nt.infra === 'metro_station' ||
      nt.infra === 'bike_hub'
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a zoned lot has mobility/freight frontage — either directly on a street/transit tile
 * OR 2-tiles deep inside a city block via an adjacent zoned lot on a compatible terrace (matching mobility.ts).
 */
function hasAdjacentNetwork(
  world: WorldState,
  x: number,
  y: number,
  requireFreight: boolean
): boolean {
  if (hasDirectNetwork(world, x, y, requireFreight)) return true;

  const baseElev = world.elevation[idxOf(x, y, world.size)];
  for (const [dx, dy] of CARDINAL_DIRS) {
    const nx = x + dx;
    const ny = y + dy;
    if (!inBounds(nx, ny, world.size)) continue;
    const nIdx = idxOf(nx, ny, world.size);
    const nElev = world.elevation[nIdx];
    if (nElev === 0 || Math.abs(nElev - baseElev) > 1) continue;
    const nt = world.tiles[nIdx];
    const validBridge = requireFreight
      ? nt.zone !== 'none'
      : nt.zone !== 'none' || nt.infra !== 'none';
    if (!validBridge || nt.flooded) continue;
    if (hasDirectNetwork(world, nx, ny, requireFreight)) return true;
  }
  return false;
}

/**
 * Computes Eco-Civic coverage masks, Neighbor Wealth Friction ("dislike poor neighbor"),
 * and per-tile Land Value without advancing building growth.
 * Safe to invoke inside refreshDerivedSystems right after loading a save or placing a park/landmark.
 */
export function refreshLandValue(world: WorldState): {
  clinicCov: Uint8Array;
  schoolCov: Uint8Array;
  depotCov: Uint8Array;
  hallCov: Uint8Array;
  conservatoryCov: Uint8Array;
  civicMult: number;
  civicHappyDelta: number;
} {
  const {
    size,
    tiles,
    elevation,
    thermalComfort,
    reach15Min,
    transitScore,
    clinicAccess,
    schoolAccess,
    depotAccess,
    streetTraffic,
    landValue,
    neighborWealthFriction,
    metrics,
  } = world;
  const count = size * size;

  const clinicCov = new Uint8Array(count);
  const schoolCov = new Uint8Array(count);
  const depotCov = new Uint8Array(count);
  const hallCov = new Uint8Array(count);
  const conservatoryCov = new Uint8Array(count);

  const paintCov = (cx: number, cy: number, radius: number, mask: Uint8Array) => {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.hypot(dx, dy) > radius) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (inBounds(nx, ny, size)) mask[idxOf(nx, ny, size)] = 1;
      }
    }
  };

  const civicMult = (metrics.civicFunding ?? 100) / 100;
  const civicHappyDelta = Math.round((civicMult - 1) * 14);
  const cltFrictionMult = world.ordinances.community_land_trust ? 0.5 : 1.0;

  // Civic coverage now comes from the multimodal road & transit network (stepMobility)!
  for (let i = 0; i < count; i++) {
    if (clinicAccess[i] >= 25) clinicCov[i] = 1;
    if (schoolAccess[i] >= 25) schoolCov[i] = 1;
    if (depotAccess[i] >= 25) depotCov[i] = 1;

    const t = tiles[i];
    if (!t.powered || t.flooded) continue;
    const { x, y } = coordsOf(i, size);
    if (t.infra === 'mayors_hall') paintCov(x, y, 7, hallCov);
    else if (t.infra === 'botanical_conservatory') paintCov(x, y, 8, conservatoryCov);
  }

  for (let i = 0; i < count; i++) {
    if (elevation[i] === 0) {
      landValue[i] = 0;
      neighborWealthFriction[i] = 0;
      continue;
    }
    const { x, y } = coordsOf(i, size);
    const selfTile = tiles[i];
    let val = 28 + elevation[i] * 3;
    let scenicBonus = 0;
    let pathBonus = 0;
    let waterBonus = 0;
    let nuisance = 0;
    let adjTraffic = streetTraffic[i] ?? 0;
    let rawWealthFriction = 0;
    let poorNeighborFriction = 0;
    let greenBuffer = 0;

    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(nx, ny, size)) continue;
        const nIdx = idxOf(nx, ny, size);
        const nt = tiles[nIdx];
        const manhattan = Math.abs(dx) + Math.abs(dy);
        if (elevation[nIdx] === 0) waterBonus += 3;
        if (nt.infra === 'sponge_park' || nt.infra === 'wetland' || nt.infra === 'botanical_conservatory') {
          scenicBonus += 8;
          if (manhattan > 0 && manhattan <= 2) greenBuffer += 14;
        }
        if (nt.infra === 'retention_pond' || nt.infra === 'civic_school' || nt.infra === 'mayors_hall') scenicBonus += 6;
        if (nt.network === 'pedestrian_plaza' || nt.network === 'bike_greenway') {
          pathBonus += 2.5;
          if (nt.network === 'pedestrian_plaza' && manhattan > 0 && manhattan <= 2) greenBuffer += 10;
        }
        if (nt.infra === 'seawall') nuisance += 5;
        if (nt.zone === 'eco_industry' && nt.tier > 0) nuisance += 4;
        if (manhattan <= 1 && streetTraffic[nIdx] > adjTraffic) {
          adjTraffic = streetTraffic[nIdx];
        }
        // Neighbor Wealth Friction ("dislike poor neighbor"): affluent §§§ blocks react negatively to adjacent § / dilapidated lots
        if (manhattan > 0 && manhattan <= 2 && nt.zone !== 'none' && nt.tier > 0) {
          if (nt.dilapidated) {
            rawWealthFriction += manhattan === 1 ? 34 : 20;
            if (getTileWealth(nt) === 1) {
              poorNeighborFriction += manhattan === 1 ? 24 : 12;
            }
          } else if (getTileWealth(nt) === 1) {
            const w = manhattan === 1 ? 24 : 12;
            rawWealthFriction += w;
            poorNeighborFriction += w;
          }
        }
      }
    }

    const totalScenic = Math.min(26, scenicBonus + Math.min(8, pathBonus) + Math.min(10, waterBonus));
    const trafficNoisePenalty = adjTraffic >= 55 ? Math.min(12, ((adjTraffic - 50) / 70) * 12) : 0;
    val += totalScenic - Math.min(18, nuisance) - trafficNoisePenalty;
    val += reach15Min[i] * 0.16 + transitScore[i] * 0.12;
    val += (thermalComfort[i] - 0.5) * 16;
    if (schoolCov[i]) val += (6 + (schoolAccess[i] / 100) * 4) * civicMult;
    if (clinicCov[i]) val += (3.5 + (clinicAccess[i] / 100) * 2.5) * civicMult;
    if (hallCov[i]) val += 14;
    if (conservatoryCov[i]) val += 10;
    if (selfTile.flooded) val -= 25;
    if (world.ordinances.canopy_protection) val += 4;
    if (metrics.activeSynergies?.includes('15-Minute Cyclist Boom')) val += 8;

    const frictionScore = Math.max(
      0,
      Math.min(100, Math.round((rawWealthFriction - greenBuffer) * cltFrictionMult))
    );
    const rehabFrictionScore = Math.max(
      0,
      Math.min(100, Math.round((poorNeighborFriction - greenBuffer) * cltFrictionMult))
    );
    const isAffluentBuilt = selfTile.zone !== 'none' && selfTile.tier > 0 && getTileWealth(selfTile) === 3;
    const isDilapidatedMidHigh =
      selfTile.zone !== 'none' && selfTile.tier > 0 && Boolean(selfTile.dilapidated) && getTileWealth(selfTile) >= 2;
    const isLuxuryUndeveloped = selfTile.zone !== 'none' && selfTile.tier === 0 && !selfTile.affordableLock && val >= 72;
    if (isAffluentBuilt) {
      neighborWealthFriction[i] = frictionScore;
      val -= Math.min(18, frictionScore * 0.22);
    } else if (isDilapidatedMidHigh) {
      // Only count true § NIMBY clash (not mutual dilapidation with fellow §§/§§§ neighbors) to prevent recovery deadlocks
      neighborWealthFriction[i] = rehabFrictionScore;
      val -= Math.min(8, rehabFrictionScore * 0.1);
    } else if (isLuxuryUndeveloped) {
      neighborWealthFriction[i] = frictionScore;
      val -= Math.min(14, frictionScore * 0.18);
    } else {
      neighborWealthFriction[i] = 0;
    }

    landValue[i] = Math.max(10, Math.min(100, val));
  }

  // Keep citywide social-class populations, jobs, rent pressure & affordability fresh even on non-growth refreshes
  let totalPop = 0;
  let totalJobs = 0;
  let wLowPop = 0;
  let wMidPop = 0;
  let wHighPop = 0;
  let wLowJobs = 0;
  let wMidJobs = 0;
  let wHighJobs = 0;
  let resCount = 0;
  let resLVSum = 0;
  let resCapSum = 0;
  let hiDensityCount = 0;
  let lockedCount = 0;

  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    totalPop += t.population;
    totalJobs += t.jobs;
    if (t.infra === 'eco_arcology') {
      wLowPop += Math.round(t.population * 0.3);
      wMidPop += Math.round(t.population * 0.45);
      wHighPop += Math.round(t.population * 0.25);
      wLowJobs += Math.round(t.jobs * 0.3);
      wMidJobs += Math.round(t.jobs * 0.45);
      wHighJobs += Math.round(t.jobs * 0.25);
    } else if (t.zone !== 'none' && t.tier > 0) {
      const w = getTileWealth(t);
      if (w === 1) wLowPop += t.population;
      else if (w === 2) wMidPop += t.population;
      else wHighPop += t.population;
      const [sLow, sMid, sHigh] = getTileJobClassSplit(t);
      wLowJobs += Math.round(t.jobs * sLow);
      wMidJobs += Math.round(t.jobs * sMid);
      wHighJobs += Math.round(t.jobs * sHigh);
      if (t.zone === 'green_res' || t.zone === 'mixed_use') {
        resCount++;
        resLVSum += landValue[i];
        resCapSum += Math.min(ZONE_MAX_TIER[t.zone], t.heightCap);
        if (t.tier >= 3) hiDensityCount++;
        if (t.affordableLock) lockedCount++;
      }
    }
  }

  const jobsRatio = totalPop > 0 ? totalJobs / totalPop : 1.0;
  const avgResLV = resCount > 0 ? resLVSum / resCount : 45;
  const tightness = Math.max(0, (jobsRatio - 0.55) * 45);
  const capRestrict = resCount > 0 ? Math.max(0, (3.2 - resCapSum / resCount) * 14) : 0;
  const densityRelief = Math.min(16, hiDensityCount * 1.4);
  const policyRelief =
    (world.ordinances.community_land_trust ? 14 : 0) +
    (world.ordinances.rent_stabilization ? 18 : 0) +
    Math.min(20, (lockedCount / Math.max(1, resCount)) * 45);
  const rentPressure = Math.max(
    5,
    Math.min(100, Math.round(avgResLV * 0.62 + tightness + capRestrict - densityRelief - policyRelief))
  );
  metrics.rentPressure = rentPressure;
  metrics.wealthPop = { low: wLowPop, mid: wMidPop, high: wHighPop };
  metrics.wealthJobs = { low: wLowJobs, mid: wMidJobs, high: wHighJobs };
  if (totalPop < 30) {
    metrics.affordabilityScore = 82;
  } else {
    const lowShare = wLowPop / totalPop;
    const workforceFit = wLowJobs > 0 ? Math.min(1.15, (wLowPop * 0.68) / wLowJobs) : 1.0;
    const shareScore = Math.min(26, lowShare * 72);
    const rentDrag = Math.max(0, (rentPressure - 34) * 0.58);
    const policyBoost =
      (world.ordinances.community_land_trust ? 8 : 0) +
      (world.ordinances.rent_stabilization ? 6 : 0);
    metrics.affordabilityScore = Math.max(
      5,
      Math.min(100, Math.round(28 + workforceFit * 34 + shareScore + policyBoost - rentDrag))
    );
  }

  // Keep undeveloped zoned lot blockers immediately accurate after placing/clearing streets, zones, or utilities
  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    if (t.zone === 'none' || t.tier > 0) continue;
    const { x, y } = coordsOf(i, size);
    const requireFreight = t.zone === 'eco_industry';
    const hasAccess = hasAdjacentNetwork(world, x, y, requireFreight);
    const effectivePowered = t.powered || (depotCov[i] === 1 && metrics.brownoutRatio < 0.35);
    const demand = metrics.demand[t.zone];
    const blockers: string[] = [];
    if (t.flooded) {
      blockers.push('Flooded! Standing water stalled growth — add uphill Sponge Park or Basin');
    }
    if (!effectivePowered) {
      blockers.push('Brownout! Add Solar/Wind or Grid Battery capacity');
    }
    if (!hasAccess) {
      blockers.push(
        requireFreight
          ? 'Needs adjacent Complete Street or Tramway for freight'
          : 'Needs adjacent Bikeway, Plaza, Street, or Transit access'
      );
    }
    if (blockers.length === 0 && demand <= -15) {
      blockers.push(formatLowDemandBlocker(t.zone, demand));
    }
    if (blockers.length === 0) {
      blockers.push(
        t.growthProgress > 12
          ? `Growing organically toward Tier 1 (${Math.round(t.growthProgress)}%)`
          : 'Zoned — ready for development'
      );
    }
    t.bottleneck = blockers[0];
    t.bottlenecks = blockers;
  }

  return { clinicCov, schoolCov, depotCov, hallCov, conservatoryCov, civicMult, civicHappyDelta };
}

function formatLowDemandBlocker(zone: Exclude<ZoneType, 'none'>, demand: number): string {
  const label =
    zone === 'eco_industry'
      ? 'Eco-Industry'
      : zone === 'commercial_hub'
        ? 'Commercial'
        : zone === 'mixed_use'
          ? 'Mixed-Use'
          : 'Residential';
  return zone === 'eco_industry' || zone === 'commercial_hub'
    ? `Low ${label} demand (${demand}) — zone more Housing/Mixed-Use or lower taxes`
    : `Low ${label} demand (${demand}) — add workplaces or lower taxes`;
}

export function stepGrowth(world: WorldState): void {
  const {
    size,
    tiles,
    elevation,
    tileTemp,
    thermalComfort,
    reach15Min,
    transitScore,
    customerAccess,
    jobAccess,
    serviceAccess,
    freightAccess,
    workerAccess,
    goodsAccess,
    landValue,
    gentrificationRisk,
    neighborWealthFriction,
    metrics,
  } = world;
  const count = size * size;
  const { clinicCov, schoolCov, depotCov, civicHappyDelta } = refreshLandValue(world);

  // Step 2: Update Zone & Social-Class Demand Bars from Jobs/Pop ratios, Taxes, Regional Links & Rent Pressure
  let totalPop = 0;
  let totalJobs = 0;
  let preLowPop = 0;
  let preMidPop = 0;
  let preHighPop = 0;
  let preLowJobs = 0;
  let preMidJobs = 0;
  let preHighJobs = 0;
  let builtResCount = 0;
  let builtResLVSum = 0;
  let builtResCapSum = 0;
  let highDensityResCount = 0;
  let affordableLockedCount = 0;

  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    totalPop += t.population;
    totalJobs += t.jobs;
    if (t.infra === 'eco_arcology') {
      preLowPop += t.population * 0.3;
      preMidPop += t.population * 0.45;
      preHighPop += t.population * 0.25;
      preLowJobs += t.jobs * 0.3;
      preMidJobs += t.jobs * 0.45;
      preHighJobs += t.jobs * 0.25;
    } else if (t.zone !== 'none' && t.tier > 0) {
      const w = getTileWealth(t);
      if (w === 1) preLowPop += t.population;
      else if (w === 2) preMidPop += t.population;
      else preHighPop += t.population;
      const [sLow, sMid, sHigh] = getTileJobClassSplit(t);
      preLowJobs += t.jobs * sLow;
      preMidJobs += t.jobs * sMid;
      preHighJobs += t.jobs * sHigh;
      if (t.zone === 'green_res' || t.zone === 'mixed_use') {
        builtResCount++;
        builtResLVSum += landValue[i];
        builtResCapSum += Math.min(ZONE_MAX_TIER[t.zone], t.heightCap);
        if (t.tier >= 3) highDensityResCount++;
        if (t.affordableLock) affordableLockedCount++;
      }
    }
  }

  const taxMod = (zone: Exclude<ZoneType, 'none'>) => {
    const rate = metrics.taxRates[zone];
    if (rate <= 8) return (8 - rate) * 8;
    // Sharper nonlinear demand resistance above 8% prevents penalty-free tax hikes
    return -Math.round(Math.pow(rate - 8, 1.55) * 11);
  };
  const wealthTaxMod = (rate: number) => {
    if (rate <= 8) return (8 - rate) * 7;
    return -Math.round(Math.pow(rate - 8, 1.45) * 10);
  };
  const wt = metrics.wealthTaxRates ?? { low: 8, mid: 8, high: 9 };
  metrics.wealthTaxRates = wt;

  const avgTaxRate =
    (metrics.taxRates.green_res +
      metrics.taxRates.mixed_use +
      metrics.taxRates.commercial_hub +
      metrics.taxRates.eco_industry) /
    4;
  const highTaxHappyPenalty = avgTaxRate > 9 ? Math.round((avgTaxRate - 9) * 5.5) : 0;
  const railPactDemand = world.tradeContracts?.rail_pact && world.connectedNeighbors?.west ? 10 : 0;
  const regionalBonus = Math.min(4, metrics.regionalConnections ?? 0) * 6 + railPactDemand;
  const jobsRatio = totalPop > 0 ? totalJobs / totalPop : 1.0;

  // Compute citywide Rent Pressure (0..100): rises with high residential LV, tight job ratios, and low height caps;
  // eased by high-density supply, Community Land Trust, Rent Stabilization, and Affordable Covenants.
  const builtResAvgLV = builtResCount > 0 ? builtResLVSum / builtResCount : 45;
  const tightness = Math.max(0, (jobsRatio - 0.55) * 45);
  const capRestrict = builtResCount > 0 ? Math.max(0, (3.2 - builtResCapSum / builtResCount) * 14) : 0;
  const densityRelief = Math.min(16, highDensityResCount * 1.4);
  const policyRelief =
    (world.ordinances.community_land_trust ? 14 : 0) +
    (world.ordinances.rent_stabilization ? 18 : 0) +
    Math.min(20, (affordableLockedCount / Math.max(1, builtResCount)) * 45);
  const rentPressure = Math.max(
    5,
    Math.min(100, Math.round(builtResAvgLV * 0.62 + tightness + capRestrict - densityRelief - policyRelief))
  );
  metrics.rentPressure = rentPressure;

  // Gridlock harms surface transit (buses) and drags down citywide economic demand!
  const gridlockDemandDrag = Math.min(
    24,
    Math.round(
      metrics.congestedStreets * 2.5 +
        metrics.crowdedStops * 4 +
        (metrics.busDelayPct ?? 0) * 0.16
    )
  );
  // Congestion Pricing voter/retail friction unless toll revenues are reinvested into Free Transit
  const tollBacklash =
    world.ordinances.congestion_pricing && !world.ordinances.free_transit
      ? Math.min(12, 3 + Math.max(0, Math.round((metrics.carPct - 15) * 0.45)))
      : 0;

  // Social Class Demand (§ / §§ / §§§)
  const classDemandOf = (clsPop: number, clsJobs: number, fallback: number) =>
    totalPop < 80
      ? fallback
      : Math.max(-50, Math.min(95, (clsJobs / Math.max(10, clsPop) - 0.52) * 110 + 38));
  const lowDem = Math.round(
    Math.max(
      -100,
      Math.min(
        100,
        classDemandOf(preLowPop, preLowJobs, 68) +
          wealthTaxMod(wt.low) +
          (world.ordinances.community_land_trust ? 8 : 0) +
          (world.ordinances.free_transit ? 6 : 0) -
          Math.max(0, rentPressure - 55) * 0.45 -
          Math.round(gridlockDemandDrag * 0.5)
      )
    )
  );
  const midDem = Math.round(
    Math.max(
      -100,
      Math.min(
        100,
        classDemandOf(preMidPop, preMidJobs, 54) +
          wealthTaxMod(wt.mid) +
          Math.round(regionalBonus * 0.5) -
          Math.round(gridlockDemandDrag * 0.5)
      )
    )
  );
  const highDem = Math.round(
    Math.max(
      -100,
      Math.min(
        100,
        classDemandOf(preHighPop, preHighJobs, 28) +
          wealthTaxMod(wt.high) +
          regionalBonus -
          (world.ordinances.luxury_levy ? 6 : 0) -
          (world.ordinances.rent_stabilization ? 8 : 0) -
          Math.round(gridlockDemandDrag * 0.55)
      )
    )
  );
  metrics.wealthDemand = { low: lowDem, mid: midDem, high: highDem };

  // Balanced cities want ~0.68 jobs per resident
  const housingNeed = totalPop < 80 ? 78 : Math.max(-40, Math.min(95, (jobsRatio - 0.52) * 140 + 45));
  const jobNeed = totalJobs < 50 ? 68 : Math.max(-40, Math.min(95, (0.76 - jobsRatio) * 140 + 42));

  metrics.demand.green_res = Math.round(
    Math.max(-100, Math.min(100, housingNeed + regionalBonus + taxMod('green_res') - Math.round(gridlockDemandDrag * 0.7)))
  );
  metrics.demand.mixed_use = Math.round(
    Math.max(
      -100,
      Math.min(100, housingNeed * 0.6 + jobNeed * 0.4 + 12 + regionalBonus + taxMod('mixed_use') - Math.round(gridlockDemandDrag * 0.75))
    )
  );
  metrics.demand.commercial_hub = Math.round(
    Math.max(
      -100,
      Math.min(
        100,
        jobNeed + (totalPop > 140 ? 15 : -8) + regionalBonus + taxMod('commercial_hub') - gridlockDemandDrag - tollBacklash
      )
    )
  );
  metrics.demand.eco_industry = Math.round(
    Math.max(
      -100,
      Math.min(100, jobNeed * 0.9 + 10 + regionalBonus + taxMod('eco_industry') - gridlockDemandDrag)
    )
  );

  // Step 3: Evaluate Organic Supply-and-Demand Growth & Social Class Evolution on every zoned tile
  let newPop = 0;
  let newJobs = 0;
  let finalLowPop = 0;
  let finalMidPop = 0;
  let finalHighPop = 0;
  let finalLowJobs = 0;
  let finalMidJobs = 0;
  let finalHighJobs = 0;
  let happySum = 0;
  let happyCount = 0;
  let civicServedBuilt = 0;
  let totalBuiltZoned = 0;

  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    if (t.constructionTicks && t.constructionTicks > 0) {
      t.constructionTicks--;
    }

    if (t.infra === 'eco_arcology') {
      t.population = 360;
      t.jobs = 220;
      newPop += t.population;
      newJobs += t.jobs;
      finalLowPop += Math.round(t.population * 0.3);
      finalMidPop += Math.round(t.population * 0.45);
      finalHighPop += Math.round(t.population * 0.25);
      finalLowJobs += Math.round(t.jobs * 0.3);
      finalMidJobs += Math.round(t.jobs * 0.45);
      finalHighJobs += Math.round(t.jobs * 0.25);
      gentrificationRisk[i] = 0;
      happySum += 95;
      happyCount++;
      t.bottleneck = 'Self-cooling Canopy Arcology thriving';
      t.bottlenecks = [t.bottleneck];
      continue;
    }

    if (t.zone === 'none') {
      t.population = 0;
      t.jobs = 0;
      t.distressTicks = 0;
      gentrificationRisk[i] = 0;
      const blockers: string[] = [];
      if (t.flooded) {
        blockers.push('Flooded! Add uphill Sponge Parks or Retention Basins');
      }
      if (
        !t.powered &&
        (t.infra === 'metro_station' ||
          t.infra === 'tram_stop' ||
          t.infra === 'bus_stop' ||
          t.infra === 'ferry_pier' ||
          t.infra === 'district_cooling' ||
          t.infra === 'cooling_clinic' ||
          t.infra === 'civic_school' ||
          t.infra === 'resilience_depot')
      ) {
        blockers.push('No grid power — add Solar, Wind, or Battery Bank');
      }
      if (blockers.length === 0) {
        if (t.infra === 'none' && t.network === 'none') {
          blockers.push(elevation[i] === 0 ? 'Coastal / river waterway' : 'Natural permeable earth');
        } else {
          blockers.push('Operational');
        }
      }
      t.bottleneck = blockers[0];
      t.bottlenecks = blockers;
      continue;
    }

    const { x, y } = coordsOf(i, size);
    const maxTier = t.historical && t.tier > 0 ? t.tier : Math.min(ZONE_MAX_TIER[t.zone], t.heightCap);
    const requireFreight = t.zone === 'eco_industry';
    const hasAccess = hasAdjacentNetwork(world, x, y, requireFreight);
    const demand = metrics.demand[t.zone];
    // Resilience Depot provides emergency microgrid backup during minor brownouts
    const effectivePowered = t.powered || (depotCov[i] === 1 && metrics.brownoutRatio < 0.35);

    // Check adjacent plaza/greenway bonus and local street congestion drag
    let nearPlaza = false;
    let localPeakTraffic = 0;
    for (const [dx, dy] of CARDINAL_DIRS) {
      if (inBounds(x + dx, y + dy, size)) {
        const nIdx = idxOf(x + dx, y + dy, size);
        const nt = tiles[nIdx];
        if (nt.network === 'pedestrian_plaza' || nt.network === 'bike_greenway' || nt.sharedBike) {
          nearPlaza = true;
        }
        if (world.streetTraffic[nIdx] > localPeakTraffic) {
          localPeakTraffic = world.streetTraffic[nIdx];
        }
      }
    }

    // Track urban distress during sustained blackouts, extreme heat (>= 33.5°C), or flooding
    const extremeHeat = tileTemp[i] >= 33.5 && clinicCov[i] === 0;
    const inDistress = t.tier > 0 && (!effectivePowered || t.flooded || extremeHeat);
    if (inDistress) {
      const rate = t.flooded ? 1.5 : !effectivePowered ? 1.2 : 0.85;
      t.distressTicks = Math.min(60, (t.distressTicks ?? 0) + rate);
    } else {
      t.distressTicks = Math.max(0, (t.distressTicks ?? 0) - 2);
    }

    // Collect ALL active blockers in strict priority order (Flooding -> Power -> Access -> Distress -> Next Tier Supply/Growth)
    let targetTier = 0;
    const blockers: string[] = [];

    if (t.flooded) {
      blockers.push('Flooded! Standing water stalled growth — add uphill Sponge Park or Basin');
    }
    if (!effectivePowered) {
      blockers.push('Brownout! Add Solar/Wind or Grid Battery capacity');
    }
    if (!hasAccess) {
      blockers.push(
        requireFreight
          ? 'Needs adjacent Complete Street or Tramway for freight'
          : 'Needs adjacent Bikeway, Plaza, Street, or Transit access'
      );
    }
    if ((t.distressTicks ?? 0) >= 6 && t.tier > 1) {
      blockers.push(
        extremeHeat
          ? `Severe heat stress (${tileTemp[i].toFixed(1)}°C) — risk of downgrade without Cooling Clinic`
          : 'Sustained outage/flood distress — risk of building downgrade!'
      );
    }

    const cust = customerAccess[i];
    const jobsAcc = jobAccess[i];
    const servAcc = serviceAccess[i];
    const freightAcc = freightAccess[i];
    const workerAcc = workerAccess[i];
    const goodsAcc = goodsAccess[i];
    const comfort = thermalComfort[i];
    const lv = landValue[i];
    const friction = neighborWealthFriction[i] ?? 0;

    if (!t.flooded && effectivePowered && hasAccess) {
      targetTier = 1;
      const r15 = reach15Min[i];
      const tr = transitScore[i];

      // Spatial Supply & Demand gates:
      // - Commercial & Mixed-Use only upgrade (Tier 2–4) where shoppers AND goods deliveries (via Street, Cargo Tram, or e-cargo Bikeway/Plaza) reach them!
      // - Residential only upgrades where residents have reachable jobs & services (jobAccess + serviceAccess)
      // - Eco-Industry only upgrades when freight corridors are clear AND workers can reach shifts!
      const supplyTier2Ok =
        t.zone === 'commercial_hub'
          ? cust >= 36 && goodsAcc >= 20
          : t.zone === 'mixed_use'
            ? goodsAcc >= 20
            : t.zone === 'green_res'
              ? jobsAcc >= 30 && servAcc >= 24
              : t.zone === 'eco_industry'
                ? freightAcc >= 30 && workerAcc >= 24
                : true;
      const supplyTier3Ok =
        t.zone === 'commercial_hub'
          ? cust >= 54 && goodsAcc >= 20
          : t.zone === 'green_res'
            ? jobsAcc >= 48 && servAcc >= 42
            : t.zone === 'mixed_use'
              ? Math.max(cust, jobsAcc) >= 44 && goodsAcc >= 20
              : t.zone === 'eco_industry'
                ? freightAcc >= 48 && workerAcc >= 40
                : true;
      const supplyTier4Ok =
        t.zone === 'commercial_hub'
          ? cust >= 68 && goodsAcc >= 20
          : t.zone === 'mixed_use'
            ? cust >= 60 && goodsAcc >= 20
            : true;

      const needsReach2 = t.zone === 'eco_industry' ? 24 : 34;
      const tier2Ok = maxTier >= 2 && r15 >= needsReach2 && comfort >= 0.45 && supplyTier2Ok;
      if (tier2Ok) targetTier = 2;

      const needsTransit3 = t.zone === 'green_res' ? 20 : 35;
      const needsReach3 = t.zone === 'eco_industry' ? 40 : 52;
      const hasCivicOrRapid =
        t.zone === 'eco_industry' ||
        clinicCov[i] === 1 ||
        schoolCov[i] === 1 ||
        tr >= 45 ||
        t.tier >= 3;
      const tier3Ok =
        tier2Ok &&
        maxTier >= 3 &&
        tr >= needsTransit3 &&
        r15 >= needsReach3 &&
        comfort >= 0.55 &&
        hasCivicOrRapid &&
        supplyTier3Ok;
      if (tier3Ok) targetTier = 3;

      const tier4Ok =
        tier3Ok &&
        maxTier >= 4 &&
        tr >= 55 &&
        r15 >= 70 &&
        lv >= 66 &&
        comfort >= 0.6 &&
        supplyTier4Ok &&
        (schoolCov[i] === 1 || t.tier >= 4);
      if (tier4Ok) targetTier = 4;

      // Only report upgrade blockers for the NEXT tier (t.tier + 1), never contradicting already-built tiers!
      const nextTier = t.tier + 1;
      if (nextTier <= maxTier && targetTier < nextTier) {
        if (nextTier === 2) {
          if (t.zone === 'commercial_hub' && cust < 36) {
            blockers.push(`Low shopper access (${Math.floor(cust)}/36) — connect Commercial to housing via Transit, Plaza, or clear streets`);
          }
          if ((t.zone === 'commercial_hub' || t.zone === 'mixed_use') && goodsAcc < 20) {
            blockers.push(`Needs goods delivery (${Math.floor(goodsAcc)}/20) — connect via Street, Cargo Tramway, or e-cargo Bikeway/Plaza to Eco-Industry or map border`);
          }
          if (t.zone === 'green_res' && jobsAcc < 30) {
            blockers.push(`Residents need faster Job access (${Math.floor(jobsAcc)}/30) — link to workplaces via Bikeway/Transit`);
          }
          if (t.zone === 'green_res' && servAcc < 24) {
            blockers.push(`Residents underserved (${Math.floor(servAcc)}/24) — add nearby shops, parks, or transit-linked Clinic/School`);
          }
          if (t.zone === 'eco_industry' && freightAcc < 30) {
            blockers.push(`Slow freight corridor (${Math.floor(freightAcc)}/30) — clear road jams, add Cargo Tramway, or link map border`);
          }
          if (t.zone === 'eco_industry' && workerAcc < 24) {
            blockers.push(`Worker shortage (${Math.floor(workerAcc)}/24) — connect housing via Bikeway, Bus, or Tram`);
          }
          if (comfort < 0.45) {
            blockers.push(`Too hot (${tileTemp[i].toFixed(1)}°C) for Tier 2 — add street trees or Cooling Clinic`);
          }
          if (r15 < needsReach2) {
            blockers.push(`Needs 15-min Reach ≥ ${needsReach2} for Tier 2 (currently ${Math.floor(r15)})`);
          }
        } else if (nextTier === 3) {
          if (t.zone === 'commercial_hub' && cust < 54) {
            blockers.push(`Needs stronger customer footfall (${Math.floor(cust)}/54) via Transit/Plaza for Tier 3`);
          }
          if ((t.zone === 'commercial_hub' || t.zone === 'mixed_use') && goodsAcc < 20) {
            blockers.push(`Needs goods delivery (${Math.floor(goodsAcc)}/20) — link via Street, Cargo Tramway, or Plaza to freight for Tier 3`);
          }
          if (t.zone === 'green_res' && jobsAcc < 48) {
            blockers.push(`Needs stronger Job access (${Math.floor(jobsAcc)}/48) for Tier 3`);
          }
          if (t.zone === 'green_res' && servAcc < 42) {
            blockers.push(`Needs stronger retail & transit-linked Civic services (${Math.floor(servAcc)}/42) for Tier 3`);
          }
          if (t.zone === 'mixed_use' && Math.max(cust, jobsAcc) < 44) {
            blockers.push(`Needs stronger customer or job reach (${Math.floor(Math.max(cust, jobsAcc))}/44) for Tier 3`);
          }
          if (t.zone === 'eco_industry' && freightAcc < 48) {
            blockers.push(`Freight bottleneck (${Math.floor(freightAcc)}/48) — clear road jams, add Cargo Tramway, or link map border`);
          }
          if (t.zone === 'eco_industry' && workerAcc < 40) {
            blockers.push(`Needs more workers (${Math.floor(workerAcc)}/40) via Transit/Bikeway for Tier 3`);
          }
          if (tr < needsTransit3) {
            blockers.push('Needs Bus, Tram, Ferry, or Metro stop access for Tier 3');
          }
          if (!hasCivicOrRapid) {
            blockers.push('Needs Cooling Clinic / Eco-School (via transit or nearby) or Rapid Transit for Tier 3');
          }
          if (comfort < 0.55) {
            blockers.push('Needs cooler microclimate (Sponge Park / Cooling Clinic) for Tier 3');
          }
          if (r15 < needsReach3) {
            blockers.push(`Needs 15-min Reach ≥ ${needsReach3} for Tier 3 (currently ${Math.floor(r15)})`);
          }
        } else if (nextTier === 4) {
          if (schoolCov[i] === 0) {
            blockers.push('Needs Eco-School coverage (nearby or transit-connected) for Tier 4');
          }
          if (t.zone === 'commercial_hub' && cust < 68) {
            blockers.push(`Needs peak customer footfall (${Math.floor(cust)}/68) via Rapid Transit for Tier 4`);
          }
          if ((t.zone === 'commercial_hub' || t.zone === 'mixed_use') && goodsAcc < 20) {
            blockers.push(`Needs goods delivery (${Math.floor(goodsAcc)}/20) — link via Street, Cargo Tramway, or Plaza to freight for Tier 4`);
          }
          if (t.zone === 'mixed_use' && cust < 60) {
            blockers.push(`Needs strong customer access (${Math.floor(cust)}/60) for Tier 4`);
          }
          if (tr < 55) {
            blockers.push('Needs strong Metro/Tram/Ferry hub coverage for Tier 4');
          }
          if (lv < 66) {
            blockers.push('Needs higher scenic Land Value (plazas, parks, waterfront) for Tier 4');
          }
        }
      }
    }

    // Clamp existing tier to heightCap
    if (t.tier > t.heightCap) {
      t.tier = t.heightCap;
    }

    // Advance organic lot-by-lot growth with multi-year SimCity pacing + deterministic lot jitter
    const floodLimit = depotCov[i] ? 34 : 18;
    const distressDowngradeLimit = depotCov[i] ? 32 : 20;
    const jamDrag = localPeakTraffic >= 75 ? 0.6 : localPeakTraffic >= 55 ? 0.8 : 1.0;
    const lotJitter = 0.72 + (((x * 37 + y * 53 + world.seed * 13) >>> 0) % 57) / 100;
    const rentStabDrag =
      world.ordinances.rent_stabilization &&
      (t.zone === 'green_res' || t.zone === 'mixed_use') &&
      !t.affordableLock &&
      t.tier >= 2
        ? 0.75
        : 1.0;

    if (targetTier > t.tier && demand > -15 && !t.flooded && effectivePowered && (t.distressTicks ?? 0) < 6) {
      const tierPace = t.tier === 0 ? 0.85 : t.tier === 1 ? 0.25 : t.tier === 2 ? 0.14 : 0.09;
      const rate =
        (9 + Math.max(0, demand) * 0.14 + (nearPlaza ? 3 : 0)) * tierPace * lotJitter * jamDrag * rentStabDrag;
      t.growthProgress = Math.min(100, t.growthProgress + rate);
      if (t.growthProgress >= 100) {
        t.tier = Math.min(targetTier, t.tier + 1);
        t.constructionTicks = 2;
        t.growthProgress = 0;
      }
    } else if (t.flooded && t.floodedTicks > floodLimit && t.tier > 1 && !t.historical) {
      t.tier -= 1;
      t.floodedTicks = 8;
      t.distressTicks = 6;
      t.growthProgress = 0;
    } else if ((t.distressTicks ?? 0) >= distressDowngradeLimit && t.tier > 1 && !t.historical) {
      // Sustained power blackout or unmitigated extreme heatwave downgrades building tier!
      t.tier -= 1;
      t.distressTicks = 6;
      t.growthProgress = 30;
    }

    // Social Class (§ / §§ / §§§) initialization, gentrification, and dilapidation evolution
    gentrificationRisk[i] = 0;
    if (t.tier > 0) {
      if (t.affordableLock && (t.zone === 'green_res' || t.zone === 'mixed_use')) {
        t.wealth = 1;
        t.gentrifyProgress = 0;
        t.dilapidated = false;
      } else if (t.wealth === undefined) {
        if (t.zone === 'green_res' || t.zone === 'mixed_use') {
          // Starter Tier 1 lots spawn as § Working unless placed on genuinely prime high-LV land (LV >= 68 / 84)
          t.wealth =
            lv >= 84 &&
            schoolCov[i] === 1 &&
            friction < 35 &&
            highDem > 5 &&
            !world.ordinances.rent_stabilization
              ? 3
              : lv >= 68
                ? 2
                : 1;
        } else if (t.zone === 'commercial_hub') {
          t.wealth = lv >= 74 && cust >= 54 ? 3 : lv >= 48 ? 2 : 1;
        } else {
          t.wealth = t.tier >= 3 ? 3 : t.tier >= 2 ? 2 : 1;
        }
      }

      const curWealth: WealthTier = getTileWealth(t);
      let targetWealth: WealthTier = curWealth;

      if (t.zone === 'green_res' || t.zone === 'mixed_use') {
        if (t.affordableLock) {
          targetWealth = 1;
        } else if (t.historical) {
          targetWealth = curWealth;
        } else {
          const effLV = lv + rentPressure * 0.1 - friction * 0.24;
          if (
            effLV >= 85 &&
            schoolCov[i] === 1 &&
            comfort >= 0.55 &&
            (curWealth === 3 ? highDem > -20 : highDem > 5) &&
            !world.ordinances.rent_stabilization &&
            friction < 45 &&
            (t.distressTicks ?? 0) < 6
          ) {
            targetWealth = 3;
          } else if (curWealth === 3 && (friction >= 45 || (t.distressTicks ?? 0) >= 6 || effLV < 64)) {
            targetWealth = 2;
          } else if (curWealth === 2 && ((t.distressTicks ?? 0) >= 6 || effLV < 40)) {
            targetWealth = 1;
          } else if (
            (curWealth === 2 && (t.distressTicks ?? 0) < 6 && effLV >= 40) ||
            (effLV >= 60 &&
              comfort >= 0.45 &&
              (curWealth >= 2 || midDem > -10) &&
              (t.distressTicks ?? 0) < 6)
          ) {
            targetWealth = 2;
          } else {
            targetWealth = 1;
          }
        }
      } else if (t.zone === 'commercial_hub') {
        if (t.historical) {
          targetWealth = curWealth;
        } else if (lv >= 74 && cust >= 54 && schoolCov[i] === 1 && friction < 45 && (t.distressTicks ?? 0) < 6) {
          targetWealth = 3;
        } else if (lv >= 48 && cust >= 34 && (t.distressTicks ?? 0) < 6) {
          targetWealth = 2;
        } else {
          targetWealth = 1;
        }
      } else {
        if (t.tier >= 3 && schoolCov[i] === 1 && freightAcc >= 50 && workerAcc >= 45) {
          targetWealth = 3;
        } else if (t.tier >= 2 && freightAcc >= 30 && workerAcc >= 24) {
          targetWealth = 2;
        } else {
          targetWealth = 1;
        }
      }

      // Rehabilitate dilapidated buildings as soon as outages, heat stress, and true § NIMBY clashes clear
      // (§ Working lots and mutual-dilapidation §§ clusters no longer deadlock against each other!)
      const canRehabFriction = curWealth <= 1 || friction < 35;
      if (t.dilapidated && (t.distressTicks ?? 0) === 0 && canRehabFriction && lv >= (curWealth === 2 ? 48 : 30)) {
        t.dilapidated = false;
      }

      const isHousing = t.zone === 'green_res' || t.zone === 'mixed_use';
      const upwardFrozen = isHousing && (Boolean(t.affordableLock) || Boolean(world.ordinances.rent_stabilization));

      if (targetWealth > curWealth && !upwardFrozen) {
        let step = (1.5 + Math.max(0, lv - 52) * 0.045 + rentPressure * 0.015) * lotJitter;
        if (isHousing && targetWealth === 3) step *= 0.6;
        if (isHousing && world.ordinances.community_land_trust) step *= 0.45;
        if (targetWealth === 3 && world.ordinances.luxury_levy) step *= 0.6;
        t.gentrifyProgress = Math.min(100, (t.gentrifyProgress ?? 0) + step);
        if (t.gentrifyProgress >= 100) {
          t.wealth = Math.min(3, curWealth + 1) as WealthTier;
          t.gentrifyProgress = 0;
          t.dilapidated = false;
        }
        if (isHousing && !t.historical && !t.affordableLock) {
          const threshold = curWealth === 1 ? 56 : 80;
          const cltRiskMult = world.ordinances.community_land_trust ? 0.5 : 1.0;
          const rawRisk = (lv + rentPressure * 0.22 - threshold) * 2.2 + Math.max(0, t.gentrifyProgress ?? 0) * 0.45;
          gentrificationRisk[i] = Math.max(0, Math.min(100, Math.round(rawRisk * cltRiskMult)));
        }
      } else if (targetWealth < curWealth && !t.historical && !t.affordableLock) {
        const slip = 8 + (friction >= 45 ? 12 : 0) + ((t.distressTicks ?? 0) >= 6 ? 12 : 0);
        t.gentrifyProgress = Math.max(-100, (t.gentrifyProgress ?? 0) - slip);
        if (t.gentrifyProgress <= -100) {
          t.wealth = Math.max(1, curWealth - 1) as WealthTier;
          t.gentrifyProgress = 0;
          t.dilapidated = true;
        }
      } else {
        const curProg = t.gentrifyProgress ?? 0;
        if (curProg > 0) t.gentrifyProgress = Math.max(0, curProg - 6);
        else if (curProg < 0) t.gentrifyProgress = Math.min(0, curProg + 6);
      }
    }

    const finalWealth: WealthTier = getTileWealth(t);
    if (t.tier > 0) {
      if (t.dilapidated) {
        const distressCause =
          (t.distressTicks ?? 0) >= 6 || !effectivePowered || t.flooded || world.tileTemp[i] >= 33.5;
        blockers.push(
          distressCause
            ? 'Dilapidated — damaged by sustained power, flood, or heat distress (restore utilities & drainage to rehabilitate)'
            : friction >= 35
              ? 'Dilapidated — property values slipped (buffer nearby §/dilapidated clash with Parks or §§ Mixed-Use)'
              : 'Dilapidated — property values slipped (boost Land Value with Parks, Plazas, or Civic access)'
        );
      }
      if (finalWealth === 3 && friction >= 45) {
        blockers.push('Affluent block unhappy beside § / dilapidated neighbor — buffer with §§ Mixed-Use or Parks');
      }
      if (gentrificationRisk[i] >= 65) {
        blockers.push('Rising rents — risk of gentrification (use Affordable Lock or Land Trust)');
      }
    }

    if (blockers.length === 0 && !t.flooded && effectivePowered && hasAccess) {
      if (t.affordableLock && (t.zone === 'green_res' || t.zone === 'mixed_use')) {
        blockers.push(`Protected Affordable (§) Tier ${t.tier} covenant`);
      } else if (t.historical && t.tier > 0) {
        blockers.push(`Preserved Historical Tier ${t.tier} building (locked against redevelopment)`);
      } else if (t.tier >= t.heightCap && t.heightCap < ZONE_MAX_TIER[t.zone]) {
        blockers.push(`Capped at Tier ${t.heightCap} by Height Cap policy`);
      } else if (t.tier >= targetTier && t.tier >= maxTier) {
        blockers.push(
          nearPlaza
            ? `Thriving Tier ${t.tier} walkable block`
            : `At peak Tier ${t.tier} density`
        );
      } else if (targetTier > t.tier && demand <= -15) {
        blockers.push(formatLowDemandBlocker(t.zone, demand));
      } else if (targetTier > t.tier) {
        blockers.push(
          t.growthProgress > 0
            ? `Growing organically toward Tier ${targetTier} (${Math.round(t.growthProgress)}%)`
            : `Growing organically toward Tier ${targetTier}`
        );
      } else {
        blockers.push(`Stable Tier ${t.tier} neighborhood block`);
      }
    }

    // Sustained distress sheds active occupancy/jobs up to -25% before downgrade
    const distressOccMult =
      (t.distressTicks ?? 0) >= 6 ? Math.max(0.75, 1 - ((t.distressTicks ?? 0) - 5) * 0.02) : 1.0;
    // SimCity 4 social-class household density: § denser (+18%), §§ baseline, §§§ spacious (-18%), dilapidated crowded (+12%)
    const wealthPopMult =
      t.tier === 0 ? 1.0 : t.dilapidated ? 1.12 : finalWealth === 1 ? 1.18 : finalWealth === 3 ? 0.82 : 1.0;
    t.population = Math.round(POP_BY_TIER[t.zone][t.tier] * distressOccMult * wealthPopMult);
    t.jobs = Math.round(JOBS_BY_TIER[t.zone][t.tier] * distressOccMult);
    t.bottleneck = blockers[0] ?? 'Stable neighborhood block';
    t.bottlenecks = blockers.length > 0 ? blockers : [t.bottleneck];

    newPop += t.population;
    newJobs += t.jobs;

    if (t.tier > 0) {
      if (finalWealth === 1) finalLowPop += t.population;
      else if (finalWealth === 2) finalMidPop += t.population;
      else finalHighPop += t.population;
      const [sLow, sMid, sHigh] = getTileJobClassSplit(t);
      finalLowJobs += Math.round(t.jobs * sLow);
      finalMidJobs += Math.round(t.jobs * sMid);
      finalHighJobs += Math.round(t.jobs * sHigh);

      totalBuiltZoned++;
      if (clinicCov[i] === 1 || schoolCov[i] === 1) civicServedBuilt++;

      const heatRelief = tileTemp[i] > 32 && clinicCov[i] ? 12 : 0;
      const receivershipPenalty = world.fiscalStatus === 'receivership' ? 10 : world.fiscalStatus === 'warning' ? 4 : 0;
      const civicDeficitPenalty =
        clinicCov[i] === 0 && schoolCov[i] === 0
          ? totalPop >= 600
            ? 10
            : totalPop >= 250
              ? 6
              : 0
          : 0;
      const congestionPenalty = localPeakTraffic >= 90 ? 9 : localPeakTraffic >= 75 ? 5 : 0;
      const jobDisconnectPenalty =
        (t.zone === 'green_res' || t.zone === 'mixed_use') && totalJobs >= 40 && jobsAcc < 25 ? 6 : 0;
      // Citywide rolling brownouts (>25%) darken streetlights, disrupt services, and erode civic morale
      const brownoutHappyPenalty =
        metrics.brownoutRatio > 0.25 ? Math.min(18, Math.round((metrics.brownoutRatio - 0.2) * 32)) : 0;
      const nimbyHappyPenalty = finalWealth === 3 && friction > 0 ? Math.min(14, Math.round(friction * 0.22)) : 0;
      const dilapHappyPenalty = t.dilapidated ? 8 : 0;
      const affordableBonus = (t.affordableLock || world.ordinances.community_land_trust) && finalWealth === 1 ? 4 : 0;
      const classTaxRate = finalWealth === 1 ? wt.low : finalWealth === 2 ? wt.mid : wt.high;
      const classTaxPenalty = classTaxRate > 9 ? Math.round((classTaxRate - 9) * 3.5) : 0;

      const tileHappy =
        50 +
        (thermalComfort[i] - 0.5) * 28 +
        reach15Min[i] * 0.22 +
        heatRelief +
        civicHappyDelta +
        affordableBonus -
        civicDeficitPenalty -
        congestionPenalty -
        jobDisconnectPenalty -
        brownoutHappyPenalty -
        nimbyHappyPenalty -
        dilapHappyPenalty -
        classTaxPenalty -
        tollBacklash -
        highTaxHappyPenalty -
        receivershipPenalty +
        (schoolCov[i] ? 5 : 0) +
        (effectivePowered ? 6 : -22) -
        (t.flooded ? 18 : 0) +
        (world.ordinances.free_transit ? 6 : 0);
      happySum += Math.max(10, Math.min(100, tileHappy));
      happyCount++;
    }
  }

  metrics.population = newPop;
  metrics.jobs = newJobs;
  metrics.wealthPop = { low: finalLowPop, mid: finalMidPop, high: finalHighPop };
  metrics.wealthJobs = { low: finalLowJobs, mid: finalMidJobs, high: finalHighJobs };
  if (newPop < 30) {
    metrics.affordabilityScore = 82;
  } else {
    const lowShare = finalLowPop / newPop;
    const workforceFit = finalLowJobs > 0 ? Math.min(1.15, (finalLowPop * 0.68) / finalLowJobs) : 1.0;
    const shareScore = Math.min(26, lowShare * 72);
    const rentDrag = Math.max(0, (rentPressure - 34) * 0.58);
    const policyBoost =
      (world.ordinances.community_land_trust ? 8 : 0) +
      (world.ordinances.rent_stabilization ? 6 : 0);
    metrics.affordabilityScore = Math.max(
      5,
      Math.min(100, Math.round(28 + workforceFit * 34 + shareScore + policyBoost - rentDrag))
    );
  }
  metrics.happinessScore = happyCount > 0 ? Math.round(happySum / happyCount) : 78;
  metrics.civicCoveragePct = totalBuiltZoned > 0 ? Math.round((civicServedBuilt / totalBuiltZoned) * 100) : 100;

  // Resilience score blends cooling comfort, flood safety, sponge capacity, clean grid, and non-car share
  const nonCarShare = 100 - metrics.carPct;
  const floodPenalty = Math.min(30, metrics.floodedTiles * 1.6);
  const heatPenalty = Math.max(0, (metrics.avgCityTempC - 29) * 2.8);
  const oasisResilBonus = metrics.activeSynergies?.includes('Urban Oasis Canopy') ? 5 : 0;
  const resilience =
    nonCarShare * 0.35 +
    metrics.cleanEnergyPct * 0.3 +
    metrics.spongeCapacityPct * 0.2 +
    metrics.avgReach15Min * 0.15 +
    oasisResilBonus -
    floodPenalty -
    heatPenalty;
  metrics.resilienceScore = Math.max(5, Math.min(100, Math.round(resilience)));

  // Check Eco-Arcology unlock milestone (Tier 5: Climate Metropolis — 2,200 Pop)
  if (
    !metrics.arcologyUnlocked &&
    metrics.population >= 2200 &&
    nonCarShare >= 72 &&
    metrics.cleanEnergyPct >= 85 &&
    metrics.resilienceScore >= 72
  ) {
    metrics.arcologyUnlocked = true;
  }
}
