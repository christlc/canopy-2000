import type { ToolCategory, ToolId, WorldState } from '../sim/types';
import { isSunkenCanalTile } from '../sim/systems/hydrology';
import { isTileInOwnedParcel } from '../sim/world';

export type DiscoveryTipId =
  | 'sunken_canal'
  | 'offshore_wind'
  | 'cargo_tramway'
  | 'station_interchange';

export interface DiscoveryTipSpec {
  id: DiscoveryTipId;
  badge: string;
  title: string;
  body: string;
  actionLabel: string;
  actionCategory: ToolCategory;
  actionTool: Exclude<ToolId, 'none'>;
  accent: string;
}

export const DISCOVERY_TIPS: Record<DiscoveryTipId, DiscoveryTipSpec> = {
  sunken_canal: {
    id: 'sunken_canal',
    badge: 'Hydrology Tip',
    title: 'Sunken Cloudburst Canals',
    body: 'Carve a 1-level trench with Lower Terrace and lay a Bikeway or Plaza inside it. On dry days it is a green bike corridor; in storms it drains runoff fast and never counts as flooded.',
    actionLabel: 'Use Lower Terrace',
    actionCategory: 'tools',
    actionTool: 'lower_terrain',
    accent: '#0284c7',
  },
  offshore_wind: {
    id: 'offshore_wind',
    badge: 'Clean Grid Tip',
    title: 'Offshore Wind Turbines',
    body: 'Place Wind Turbines directly on owned water tiles (§280) to capture a +35% coastal breeze bonus while saving dry land for homes, parks, and shops.',
    actionLabel: 'Select Wind Turbine',
    actionCategory: 'energy',
    actionTool: 'wind_turbine',
    accent: '#0ea5e9',
  },
  cargo_tramway: {
    id: 'cargo_tramway',
    badge: 'Freight Tip',
    title: 'Jam-Free Cargo Tramways',
    body: 'Grass-Track Tramways run electric cargo trams straight from Eco-Industry to shops & ports—cutting freight traffic, cooling avenues, and unlocking Tier 3–4 growth.',
    actionLabel: 'Select Tramway',
    actionCategory: 'mobility',
    actionTool: 'tram_avenue',
    accent: '#0d9488',
  },
  station_interchange: {
    id: 'station_interchange',
    badge: 'Transit Tip',
    title: 'Interchanges & Bike Hubs',
    body: 'Transit stops within 2 tiles form an automatic transfer hub. Place a Last-Mile Bike Hub within 2 tiles for +130 station capacity and 6-tile e-cargo bike freight.',
    actionLabel: 'Select Bike Hub',
    actionCategory: 'mobility',
    actionTool: 'bike_hub',
    accent: '#10b981',
  },
};

export interface DiscoveryTipContext {
  activeCategory: ToolCategory;
  activeTool: Exclude<ToolId, 'none'>;
  seenIds: ReadonlySet<DiscoveryTipId>;
}

/**
 * Pure contextual tip selector: surfaces at most one brief, relevant, unseen
 * mechanic tip when the player's current city state or active tool makes it
 * immediately useful—and automatically suppresses tips for mechanics already built.
 */
export function selectDiscoveryTip(
  world: WorldState,
  ctx: DiscoveryTipContext
): DiscoveryTipSpec | null {
  if (world.terraformMode) return null;

  const { size, tiles, elevation } = world;
  let hasSunkenCanal = false;
  let hasOffshoreWind = false;
  let hasOwnedWater = false;
  let hasIndustry = false;
  let hasTramway = false;
  let hasBikeHub = false;
  let transitStopCount = 0;

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const elev = elevation[i];

    if (elev === 0) {
      if (t.infra === 'wind_turbine') {
        hasOffshoreWind = true;
      } else if (!hasOwnedWater && t.infra === 'none') {
        const x = i % size;
        const y = Math.floor(i / size);
        if (isTileInOwnedParcel(world, x, y)) {
          hasOwnedWater = true;
        }
      }
    } else if (!hasSunkenCanal && (t.network === 'bike_greenway' || t.network === 'pedestrian_plaza')) {
      if (isSunkenCanalTile(world, i)) {
        // Distinguish an intentional carved trench (2+ higher walls) from a bikeway merely touching a natural hillside
        const x = i % size;
        const y = Math.floor(i / size);
        let higherWalls = 0;
        if (x > 0 && elevation[i - 1] > elev) higherWalls++;
        if (x < size - 1 && elevation[i + 1] > elev) higherWalls++;
        if (y > 0 && elevation[i - size] > elev) higherWalls++;
        if (y < size - 1 && elevation[i + size] > elev) higherWalls++;
        if (higherWalls >= 2) {
          hasSunkenCanal = true;
        }
      }
    }

    if (t.zone === 'eco_industry') hasIndustry = true;
    if (t.network === 'tram_avenue') hasTramway = true;
    if (t.infra === 'bike_hub') hasBikeHub = true;
    if (
      t.infra === 'bus_stop' ||
      t.infra === 'tram_stop' ||
      t.infra === 'metro_station' ||
      t.infra === 'ferry_pier'
    ) {
      transitStopCount++;
    }
  }

  const pop = world.metrics.population;
  const activeStorm =
    world.activeEvent === 'cloudburst' ||
    world.activeEvent === 'storm_surge' ||
    world.metrics.floodedTiles > 0;
  const stormSoon =
    (world.forecast.event === 'cloudburst' || world.forecast.event === 'storm_surge') &&
    world.forecast.daysUntil <= 2 &&
    pop >= 60;

  // 1. Sunken Cloudburst Canals (urgent during storms/flooding or when choosing Lower Terrace)
  if (
    !ctx.seenIds.has('sunken_canal') &&
    !hasSunkenCanal &&
    (activeStorm || ctx.activeTool === 'lower_terrain')
  ) {
    return DISCOVERY_TIPS.sunken_canal;
  }

  // 2. Offshore Wind (immediate when opening Energy tab or selecting Wind Turbine on a water map)
  const energyFocused = ctx.activeCategory === 'energy' || ctx.activeTool === 'wind_turbine';
  if (!ctx.seenIds.has('offshore_wind') && !hasOffshoreWind && hasOwnedWater && energyFocused) {
    return DISCOVERY_TIPS.offshore_wind;
  }

  // 3. Cargo Tramways (when Trams are unlocked and player has Eco-Industry without Tramways yet)
  const tramUnlocked = world.sandboxMode || world.milestoneTier >= 2;
  if (!ctx.seenIds.has('cargo_tramway') && tramUnlocked && hasIndustry && !hasTramway) {
    return DISCOVERY_TIPS.cargo_tramway;
  }

  // 4. Offshore Wind (proactive when power demand approaches capacity on a map with owned water)
  const gridTight =
    pop >= 60 &&
    world.metrics.powerDemandMW > 0 &&
    world.metrics.powerDemandMW >= world.metrics.powerGenMW * 0.72;
  if (!ctx.seenIds.has('offshore_wind') && !hasOffshoreWind && hasOwnedWater && gridTight) {
    return DISCOVERY_TIPS.offshore_wind;
  }

  // 5. Transit Hub Interchanges & Bike Hubs (once city has 2+ transit stops and no Bike Hub)
  if (!ctx.seenIds.has('station_interchange') && !hasBikeHub && transitStopCount >= 2 && pop >= 100) {
    return DISCOVERY_TIPS.station_interchange;
  }

  // 6. Sunken Cloudburst Canals (advance warning right before a forecast storm)
  if (!ctx.seenIds.has('sunken_canal') && !hasSunkenCanal && stormSoon) {
    return DISCOVERY_TIPS.sunken_canal;
  }

  return null;
}
