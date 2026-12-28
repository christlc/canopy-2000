import type { ScenarioId, ScenarioMedal, ScenarioObjective, ScenarioState, WorldState } from '../types';
import { applyToolToTile, idxOf } from '../world';
import { createWorldFromPreset } from '../terrainGen';
import { triggerClimateEvent } from './events';
import { stepEconomy } from './economy';
import { refreshDerivedSystems } from '../engine';

const MEDAL_STORAGE_KEY = 'canopy2000_scenario_medals_v1';

export interface ScenarioCatalogItem {
  id: ScenarioId;
  title: string;
  subtitle: string;
  difficulty: 'Standard' | 'Hard' | 'Master';
  durationYears: number;
  mapSize: 32 | 48;
  goalSummary: string;
}

export const SCENARIO_CATALOG: ScenarioCatalogItem[] = [
  {
    id: 'harbor_surge',
    title: 'Harbor After the Surge',
    subtitle: 'Rebuild a flooded coastal bayfront with living wetlands & sponge parks before Year 2029.',
    difficulty: 'Standard',
    durationYears: 3,
    mapSize: 32,
    goalSummary: 'Pop ≥ 800 · Resilience ≥ 75 · Flooded ≤ 2 · Wetlands ≥ 6',
  },
  {
    id: 'heat_dome',
    title: 'Heat Dome Metropolis',
    subtitle: 'Cool a sizzling car-choked downtown under 30°C and convert commuters to bike & transit in 2 years.',
    difficulty: 'Hard',
    durationYears: 2,
    mapSize: 32,
    goalSummary: 'Avg Temp < 30.0°C · Green Mode ≥ 70% · Pop ≥ 900',
  },
  {
    id: 'transit_miracle',
    title: '15-Minute Transit Miracle',
    subtitle: 'Grow a blank 48×48 twin-ridge basin into a thriving green city with low car share and positive cashflow.',
    difficulty: 'Master',
    durationYears: 3,
    mapSize: 48,
    goalSummary: 'Pop ≥ 1,200 · Car Share ≤ 18% · Net Cashflow > 0',
  },
];

export function loadScenarioMedals(): Record<ScenarioId, ScenarioMedal> {
  const defaults: Record<ScenarioId, ScenarioMedal> = {
    harbor_surge: 'none',
    heat_dome: 'none',
    transit_miracle: 'none',
  };
  try {
    const raw = localStorage.getItem(MEDAL_STORAGE_KEY);
    if (!raw) return defaults;
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return defaults;
  }
}

export function saveScenarioMedal(id: ScenarioId, medal: ScenarioMedal): void {
  const rank: Record<ScenarioMedal, number> = { none: 0, bronze: 1, silver: 2, gold: 3 };
  try {
    const current = loadScenarioMedals();
    if (rank[medal] > rank[current[id]]) {
      current[id] = medal;
      localStorage.setItem(MEDAL_STORAGE_KEY, JSON.stringify(current));
    }
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

const REQUIRED_HOLD_TICKS = 36; // 3 full in-game days (12 ticks/day) of sustained mastery

function buildObjectives(world: WorldState, id: ScenarioId, daytimePeakTempC?: number): ScenarioObjective[] {
  const m = world.metrics;
  const greenMode = m.population + m.jobs > 0 ? 100 - m.carPct : 0;

  if (id === 'harbor_surge') {
    let wetlandCount = 0;
    for (let i = 0; i < world.tiles.length; i++) {
      if (world.tiles[i].infra === 'wetland') wetlandCount++;
    }
    return [
      { id: 'pop', label: 'Population', current: `${m.population}`, target: '≥ 800', met: m.population >= 800 },
      { id: 'resil', label: 'Resilience', current: `${m.resilienceScore}`, target: '≥ 75', met: m.resilienceScore >= 75 },
      { id: 'flood', label: 'Flooded Tiles', current: `${m.floodedTiles}`, target: '≤ 2', met: m.floodedTiles <= 2 },
      { id: 'wetlands', label: 'Coastal Wetlands', current: `${wetlandCount}`, target: '≥ 6', met: wetlandCount >= 6 },
    ];
  }

  if (id === 'heat_dome') {
    const evalTemp = daytimePeakTempC ?? m.avgCityTempC;
    return [
      { id: 'temp', label: 'Day Peak Temp', current: `${evalTemp.toFixed(1)}°C`, target: '< 30.0°C', met: evalTemp < 30 },
      { id: 'green', label: 'Green Mode', current: `${greenMode}%`, target: '≥ 70%', met: greenMode >= 70 },
      { id: 'pop', label: 'Population', current: `${m.population}`, target: '≥ 900', met: m.population >= 900 },
    ];
  }

  return [
    { id: 'pop', label: 'Population', current: `${m.population}`, target: '≥ 1,200', met: m.population >= 1200 },
    { id: 'car', label: 'Car Share', current: `${m.carPct}%`, target: '≤ 18%', met: m.population > 0 && m.carPct <= 18 },
    { id: 'cash', label: 'Net Cashflow', current: `${m.netCashflow >= 0 ? '+' : ''}§${m.netCashflow}`, target: '> §0', met: m.netCashflow > 0 },
  ];
}

export function createScenarioWorld(id: ScenarioId): WorldState {
  const spec = SCENARIO_CATALOG.find((s) => s.id === id) ?? SCENARIO_CATALOG[0];

  if (id === 'harbor_surge') {
    const w = createWorldFromPreset('demo_city', 4041, 32, { sandboxMode: false, allParcelsOpen: true });
    w.cityName = 'Port Veridia';
    w.districts = [
      { id: 'hs_1', x: 15, y: 14, name: 'Harbor Core' },
      { id: 'hs_2', x: 10, y: 20, name: 'Surge Wharf' },
      { id: 'hs_3', x: 22, y: 21, name: 'Canal Quarter' },
      { id: 'hs_4', x: 24, y: 6, name: 'Beacon Ridge' },
    ];
    w.milestoneTier = 3;
    w.unlockedLandmarks = ['mayors_hall', 'botanical_conservatory'];
    w.metrics.arcologyUnlocked = false;
    w.difficulty = 'standard';
    w.metrics.treasury = 3600;
    // Strip coastal wetlands, retention basins, and low-terrace sponge parks, then flood bayfront!
    for (let i = 0; i < w.tiles.length; i++) {
      if (
        w.tiles[i].infra === 'wetland' ||
        w.tiles[i].infra === 'retention_pond' ||
        (w.elevation[i] <= 2 && w.tiles[i].infra === 'sponge_park')
      ) {
        w.tiles[i].infra = 'none';
      }
    }
    triggerClimateEvent(w, 'storm_surge', 48);
    refreshDerivedSystems(w, true);
    // Apply standing surge inundation across low coastal terrace blocks so crisis starts active
    let flooded = 0;
    for (let i = 0; i < w.tiles.length; i++) {
      const y = Math.floor(i / w.size);
      if (w.elevation[i] === 1 && y >= 18) {
        w.waterDepth[i] = 1.45;
        w.tiles[i].flooded = true;
        flooded++;
      }
    }
    w.metrics.floodedTiles = Math.max(w.metrics.floodedTiles, flooded);
    w.metrics.resilienceScore = Math.min(w.metrics.resilienceScore, 58);
    stepEconomy(w, false);
    w.scenario = {
      id,
      title: spec.title,
      subtitle: spec.subtitle,
      deadlineYear: w.clock.year + spec.durationYears,
      status: 'active',
      medal: 'none',
      holdTicks: 0,
      requiredHoldTicks: REQUIRED_HOLD_TICKS,
      objectives: [],
    };
    w.scenario.objectives = buildObjectives(w, id);
    return w;
  }

  if (id === 'heat_dome') {
    const w = createWorldFromPreset('demo_city', 5052, 32, { sandboxMode: false, allParcelsOpen: true });
    w.cityName = 'Sunbelt Core';
    w.districts = [
      { id: 'hd_1', x: 15, y: 14, name: 'Sunbelt Core' },
      { id: 'hd_2', x: 10, y: 20, name: 'Asphalt Strip' },
      { id: 'hd_3', x: 22, y: 21, name: 'Commerce Row' },
      { id: 'hd_4', x: 24, y: 6, name: 'Solar Heights' },
    ];
    w.milestoneTier = 3;
    w.unlockedLandmarks = ['mayors_hall', 'botanical_conservatory'];
    w.metrics.arcologyUnlocked = false;
    w.ordinances.cool_roofs = false;
    w.ordinances.canopy_protection = false;
    w.ordinances.bike_rebate = false;
    w.ordinances.free_transit = false;
    w.clock.season = 'summer';
    w.clock.hour = 14;
    w.difficulty = 'standard';
    w.metrics.treasury = 4200;
    // Strip parks, clinics, cooling, bikeways, plazas, and tramways into hot car-choked asphalt streets!
    for (let i = 0; i < w.tiles.length; i++) {
      const t = w.tiles[i];
      if (
        t.infra === 'sponge_park' ||
        t.infra === 'cooling_clinic' ||
        t.infra === 'district_cooling' ||
        t.infra === 'bike_hub' ||
        t.infra === 'tram_stop' ||
        t.infra === 'metro_station'
      ) {
        t.infra = 'none';
      }
      if (
        t.network === 'bike_greenway' ||
        t.network === 'pedestrian_plaza' ||
        t.network === 'tram_avenue'
      ) {
        t.network = 'complete_street';
        t.sharedBike = false;
        t.sharedStreet = false;
      }
    }
    triggerClimateEvent(w, 'heatwave', 48);
    refreshDerivedSystems(w, true);
    const startPeak = Math.max(33.5, w.metrics.avgCityTempC);
    w.scenario = {
      id,
      title: spec.title,
      subtitle: spec.subtitle,
      deadlineYear: w.clock.year + spec.durationYears,
      status: 'active',
      medal: 'none',
      holdTicks: 0,
      requiredHoldTicks: REQUIRED_HOLD_TICKS,
      daytimePeakTempC: startPeak,
      objectives: [],
    };
    w.scenario.objectives = buildObjectives(w, id, startPeak);
    return w;
  }

  // transit_miracle on a sweeping 48x48 Twin Ridge map with disciplined Master/Veteran economy
  const w = createWorldFromPreset('twin_ridge', 7788, 48, {
    sandboxMode: false,
    allParcelsOpen: false,
    difficulty: 'veteran',
  });
  w.cityName = 'Twin Ridge';
  w.metrics.treasury = 4800;
  // Give a starter street stub in the center parcel to jumpstart planning
  const c = Math.floor(w.size / 2);
  for (let x = c - 3; x <= c + 3; x++) {
    if (w.elevation[idxOf(x, c, w.size)] > 0) {
      applyToolToTile(w, x, c, 'complete_street', { free: true });
    }
  }
  refreshDerivedSystems(w, true);
  w.scenario = {
    id,
    title: spec.title,
    subtitle: spec.subtitle,
    deadlineYear: w.clock.year + spec.durationYears,
    status: 'active',
    medal: 'none',
    holdTicks: 0,
    requiredHoldTicks: REQUIRED_HOLD_TICKS,
    objectives: [],
  };
  w.scenario.objectives = buildObjectives(w, id);
  return w;
}

export function stepScenario(world: WorldState, advanceHold: boolean = true): ScenarioState | null {
  const sc = world.scenario;
  if (!sc || sc.status === 'freeplay') return sc;

  // For Heat Dome, track daytime afternoon peak temperature (10:00..17:00) so nighttime dips cannot cheese < 30°C
  if (sc.id === 'heat_dome') {
    const avg = world.metrics.avgCityTempC;
    const isDayPeak = world.clock.hour >= 10 && world.clock.hour <= 17;
    if (sc.daytimePeakTempC === undefined) {
      sc.daytimePeakTempC = avg;
    } else if (isDayPeak) {
      sc.daytimePeakTempC = sc.daytimePeakTempC * 0.4 + avg * 0.6;
    }
  }

  sc.objectives = buildObjectives(world, sc.id, sc.daytimePeakTempC);

  if (sc.status === 'active') {
    const allMet = sc.objectives.every((o) => o.met);
    if (advanceHold) {
      if (allMet) {
        sc.holdTicks = Math.min(sc.requiredHoldTicks, (sc.holdTicks ?? 0) + 1);
      } else {
        sc.holdTicks = Math.max(0, (sc.holdTicks ?? 0) - 2);
      }
    }

    if (allMet && sc.holdTicks >= sc.requiredHoldTicks) {
      const yearsLeft = sc.deadlineYear - world.clock.year;
      const medal: ScenarioMedal = yearsLeft >= 2 ? 'gold' : yearsLeft >= 1 ? 'silver' : 'bronze';
      sc.status = 'won';
      sc.medal = medal;
      saveScenarioMedal(sc.id, medal);
    } else if (world.clock.year >= sc.deadlineYear) {
      sc.status = 'lost';
      sc.medal = 'none';
    }
  }

  return sc;
}
