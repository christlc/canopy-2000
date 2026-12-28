import type { WorldState, ZoneType } from '../types';
import { getTileWealth } from './mobility';

export interface CityDiagnostics {
  // Zone & density census
  builtLotsByZone: Record<Exclude<ZoneType, 'none'>, number>;
  undevelopedLots: number;
  tierCounts: [number, number, number, number]; // T1, T2, T3, T4
  totalBuiltLots: number;

  // Social class & housing health
  covenantLots: number;
  dilapidatedLots: number;
  nimbyClashLots: number;
  gentrifyingLots: number;
  worstClashIdx: number;
  worstGentrifyIdx: number;
  avgLandValue: number;

  // Spatial supply-chain & access averages (0..100 across relevant built lots)
  avgShopperAccess: number;
  avgGoodsAccess: number;
  avgJobAccess: number;
  avgFreightAccess: number;
  avgWorkerAccess: number;
  shopLotCount: number;
  resLotCount: number;
  indLotCount: number;

  // Climate, sponge & civic split
  avgPermeabilityPct: number;
  clinicCoveragePct: number;
  schoolCoveragePct: number;
  depotCoveragePct: number;
  baseloadGenMW: number; // Tidal + Eco-Arcology MW
  totalTransitRidership: number;
}

/**
 * Pure citywide telemetry aggregation shared by the Civic Hub Data tab
 * and the right-side Data Lenses live legends.
 */
export function computeCityDiagnostics(world: WorldState): CityDiagnostics {
  const {
    tiles,
    elevation,
    permeability,
    landValue,
    gentrificationRisk,
    neighborWealthFriction,
    customerAccess,
    goodsAccess,
    jobAccess,
    freightAccess,
    workerAccess,
    clinicAccess,
    schoolAccess,
    depotAccess,
    stopRidership,
    metrics,
  } = world;

  const builtLotsByZone: Record<Exclude<ZoneType, 'none'>, number> = {
    green_res: 0,
    mixed_use: 0,
    commercial_hub: 0,
    eco_industry: 0,
  };
  let undevelopedLots = 0;
  const tierCounts: [number, number, number, number] = [0, 0, 0, 0];

  let covenantLots = 0;
  let dilapidatedLots = 0;
  let nimbyClashLots = 0;
  let gentrifyingLots = 0;
  let worstClashIdx = -1;
  let worstClashVal = 44;
  let worstGentrifyIdx = -1;
  let worstGentrifyVal = 64;

  let lvSum = 0;
  let lvCount = 0;

  let shopperSum = 0;
  let goodsSum = 0;
  let shopLotCount = 0;
  let jobSum = 0;
  let resLotCount = 0;
  let freightSum = 0;
  let workerSum = 0;
  let indLotCount = 0;

  let permSum = 0;
  let landCount = 0;

  let clinicServed = 0;
  let schoolServed = 0;
  let depotServed = 0;
  let totalBuiltLots = 0;
  let totalTransitRidership = 0;

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (elevation[i] > 0) {
      permSum += permeability[i];
      landCount++;
    }
    if (stopRidership[i] > 0) {
      totalTransitRidership += stopRidership[i];
    }

    if (t.zone === 'none') continue;

    if (t.affordableLock && (t.zone === 'green_res' || t.zone === 'mixed_use')) {
      covenantLots++;
    }

    if (t.tier <= 0) {
      undevelopedLots++;
      continue;
    }

    totalBuiltLots++;
    builtLotsByZone[t.zone]++;
    const tBucket = Math.max(0, Math.min(3, t.tier - 1));
    tierCounts[tBucket]++;

    lvSum += landValue[i];
    lvCount++;

    if (t.dilapidated) dilapidatedLots++;

    const w = getTileWealth(t);
    const fric = neighborWealthFriction[i] ?? 0;
    if (w === 3 && fric >= 45) {
      nimbyClashLots++;
      if (fric > worstClashVal) {
        worstClashVal = fric;
        worstClashIdx = i;
      }
    }

    const gRisk = gentrificationRisk[i] ?? 0;
    if (gRisk >= 65) {
      gentrifyingLots++;
      if (gRisk > worstGentrifyVal) {
        worstGentrifyVal = gRisk;
        worstGentrifyIdx = i;
      }
    }

    if (t.zone === 'commercial_hub' || t.zone === 'mixed_use') {
      shopperSum += customerAccess[i];
      goodsSum += goodsAccess[i];
      shopLotCount++;
    }
    if (t.zone === 'green_res' || t.zone === 'mixed_use') {
      jobSum += jobAccess[i];
      resLotCount++;
    }
    if (t.zone === 'eco_industry') {
      freightSum += freightAccess[i];
      workerSum += workerAccess[i];
      indLotCount++;
    }

    if (clinicAccess[i] >= 25) clinicServed++;
    if (schoolAccess[i] >= 25) schoolServed++;
    if (depotAccess[i] >= 25) depotServed++;
  }

  const baseloadGenMW = Math.max(
    0,
    Math.round(metrics.powerGenMW - metrics.solarGenMW - metrics.windGenMW - metrics.rooftopSolarMW)
  );

  return {
    builtLotsByZone,
    undevelopedLots,
    tierCounts,
    totalBuiltLots,
    covenantLots,
    dilapidatedLots,
    nimbyClashLots,
    gentrifyingLots,
    worstClashIdx,
    worstGentrifyIdx,
    avgLandValue: lvCount > 0 ? Math.round(lvSum / lvCount) : 0,
    avgShopperAccess: shopLotCount > 0 ? Math.round(shopperSum / shopLotCount) : 0,
    avgGoodsAccess: shopLotCount > 0 ? Math.round(goodsSum / shopLotCount) : 0,
    avgJobAccess: resLotCount > 0 ? Math.round(jobSum / resLotCount) : 0,
    avgFreightAccess: indLotCount > 0 ? Math.round(freightSum / indLotCount) : 0,
    avgWorkerAccess: indLotCount > 0 ? Math.round(workerSum / indLotCount) : 0,
    shopLotCount,
    resLotCount,
    indLotCount,
    avgPermeabilityPct: landCount > 0 ? Math.round((permSum / landCount) * 100) : 0,
    clinicCoveragePct: totalBuiltLots > 0 ? Math.round((clinicServed / totalBuiltLots) * 100) : 0,
    schoolCoveragePct: totalBuiltLots > 0 ? Math.round((schoolServed / totalBuiltLots) * 100) : 0,
    depotCoveragePct: totalBuiltLots > 0 ? Math.round((depotServed / totalBuiltLots) * 100) : 0,
    baseloadGenMW,
    totalTransitRidership: Math.round(totalTransitRidership),
  };
}
