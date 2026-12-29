import {
  DIFFICULTY_PROFILES,
  ORDINANCE_CATALOG,
  TOOL_CATALOG,
  TRADE_CONTRACTS,
  type AdvisorMessage,
  type AnnualReport,
  type BorderEdge,
  type BudgetLedger,
  type ClimateEventType,
  type DilemmaEvent,
  type EmergencyDispatchId,
  type FiscalDifficulty,
  type FiscalStatus,
  type MapPresetId,
  type OrdinanceId,
  type RouteQueryResult,
  type ScenarioId,
  type ScenarioState,
  type TileEntity,
  type ToolId,
  type TradeContractId,
  type WeatherForecast,
  type WorldClock,
  type WorldState,
  type ZoneType,
} from '../sim/types';
import {
  applyToolToTile,
  buyParcel,
  cloneWorld,
  deserializeWorld,
  getParcelPrice,
  idxOf,
  inBounds,
  serializeWorld,
  toggleTileAffordableLock,
  validateToolPlacement,
  type SerializedWorld,
  type ToolValidation,
} from '../sim/world';
import { createWorldFromPreset, type PresetOptions } from '../sim/terrainGen';
import { refreshDerivedSystems, stepSimulation } from '../sim/engine';
import { issueGreenBond, repayGreenBond } from '../sim/systems/economy';
import { dispatchEmergencyAction, getEmergencyActionCost, triggerClimateEvent } from '../sim/systems/events';
import { queryTileRoutes } from '../sim/systems/mobility';
import { resolveDilemma } from '../sim/systems/dilemmas';
import { createScenarioWorld } from '../sim/systems/scenarios';

export type SpatialGridLayer =
  | 'elevation'
  | 'temp'
  | 'water'
  | 'reach'
  | 'land_value'
  | 'traffic'
  | 'transit';

export type StepStopCondition =
  | 'dilemma'
  | 'deficit'
  | 'receivership'
  | 'disaster'
  | 'milestone'
  | 'report'
  | 'scenario_end';

export interface StepOptions {
  stopOn?: StepStopCondition[];
}

export interface HeadlessActionResult {
  ok: boolean;
  changed: boolean;
  cost: number;
  message: string;
  affectedTiles?: number;
}

export interface HeadlessTileInspection {
  x: number;
  y: number;
  elevation: number;
  tile: TileEntity;
  tempC: number;
  thermalComfort: number;
  permeability: number;
  waterDepth: number;
  landValue: number;
  gentrificationRisk: number;
  neighborWealthFriction: number;
  reach15Min: number;
  walkScore: number;
  bikeScore: number;
  transitScore: number;
  customerAccess: number;
  reachableShoppers: number;
  jobAccess: number;
  reachableJobs: number;
  serviceAccess: number;
  freightAccess: number;
  workerAccess: number;
  goodsAccess: number;
  clinicAccess: number;
  schoolAccess: number;
  depotAccess: number;
  streetTraffic: number;
  stopRidership: number;
  stopCapacity: number;
  routeQuery: RouteQueryResult;
}

export interface HeadlessObservation {
  cityName: string;
  mapPreset: MapPresetId;
  seed: number;
  size: number;
  difficulty: FiscalDifficulty;
  sandboxMode: boolean;
  terraformMode: boolean;
  fiscalStatus: FiscalStatus;
  deficitStrikes: number;
  milestoneTier: WorldState['milestoneTier'];
  clock: WorldClock;
  activeEvent: ClimateEventType;
  eventTicksRemaining: number;
  emergencyCooldownHours: number;
  forecast: WeatherForecast;
  metrics: {
    population: number;
    jobs: number;
    treasury: number;
    monthlyIncome: number;
    monthlyUpkeep: number;
    netCashflow: number;
    bondDebt: number;
    bondPayment: number;
    transitFunding: number;
    civicFunding: number;
    taxRates: Record<Exclude<ZoneType, 'none'>, number>;
    wealthTaxRates: { low: number; mid: number; high: number };
    wealthPop: { low: number; mid: number; high: number };
    wealthJobs: { low: number; mid: number; high: number };
    wealthDemand: { low: number; mid: number; high: number };
    affordabilityScore: number;
    rentPressure: number;
    demand: Record<Exclude<ZoneType, 'none'>, number>;
    avgCityTempC: number;
    maxCityTempC: number;
    floodedTiles: number;
    spongeCapacityPct: number;
    walkPct: number;
    bikePct: number;
    transitPct: number;
    carPct: number;
    greenModePct: number;
    avgReach15Min: number;
    congestedStreets: number;
    crowdedStops: number;
    busDelayPct: number;
    avgStreetTraffic: number;
    powerDemandMW: number;
    powerGenMW: number;
    gridChargePct: number;
    cleanEnergyPct: number;
    brownoutRatio: number;
    resilienceScore: number;
    happinessScore: number;
    civicCoveragePct: number;
    activeSynergies: string[];
    regionalConnections: number;
  };
  budgetLedger: BudgetLedger | null;
  ordinances: Record<OrdinanceId, boolean>;
  tradeContracts: Record<TradeContractId, boolean>;
  connectedNeighbors: Record<BorderEdge, boolean>;
  ownedParcels: boolean[];
  nextParcelPrice: number;
  unlockedLandmarks: WorldState['unlockedLandmarks'];
  activeDilemma: DilemmaEvent | null;
  activeChallenge: WorldState['activeChallenge'];
  completedChallenges: string[];
  unreadReport: AnnualReport | null;
  scenario: ScenarioState | null;
  advisors: AdvisorMessage[];
  emergencyCosts: Record<EmergencyDispatchId, number>;
  hotspots: {
    busiestStop: { x: number; y: number; riders: number } | null;
    worstJam: { x: number; y: number; traffic: number } | null;
    hottestTile: { x: number; y: number; tempC: number } | null;
    deepestFlood: { x: number; y: number; depth: number } | null;
  };
}

export interface StepSummary {
  ticksAdvanced: number;
  stoppedReason: StepStopCondition | null;
  clock: WorldClock;
  population: number;
  jobs: number;
  treasury: number;
  netCashflow: number;
  fiscalStatus: FiscalStatus;
  greenModePct: number;
  cleanEnergyPct: number;
  resilienceScore: number;
  happinessScore: number;
  avgCityTempC: number;
  floodedTiles: number;
  activeEvent: ClimateEventType;
  milestoneTier: WorldState['milestoneTier'];
  dilemmaPending: boolean;
  reportReady: boolean;
  scenarioStatus: ScenarioState['status'] | null;
}

const MAX_UNDO_HISTORY = 25;

/**
 * Pure zero-DOM, zero-Three.js headless simulation session for Canopy 2000.
 * Suitable for Node CLIs, AI/RL agents, automated playtesting, and Monte Carlo balance sweeps.
 */
export class HeadlessSession {
  public world: WorldState;
  private undoStack: WorldState[] = [];
  private redoStack: WorldState[] = [];

  constructor(world: WorldState) {
    this.world = world;
  }

  public static fromPreset(
    preset: MapPresetId = 'demo_city',
    options?: PresetOptions & { seed?: number; size?: 32 | 48 | 64 }
  ): HeadlessSession {
    const seed = options?.seed ?? 2042;
    const size = options?.size ?? (preset === 'demo_city' ? 32 : 64);
    const world = createWorldFromPreset(preset, seed, size, {
      allParcelsOpen: options?.allParcelsOpen,
      sandboxMode: options?.sandboxMode,
      difficulty: options?.difficulty,
      terraformMode: options?.terraformMode,
    });
    return new HeadlessSession(world);
  }

  public static fromScenario(id: ScenarioId): HeadlessSession {
    return new HeadlessSession(createScenarioWorld(id));
  }

  public static fromSaveJson(input: string | SerializedWorld): HeadlessSession {
    const parsed: SerializedWorld = typeof input === 'string' ? JSON.parse(input) : input;
    const world = deserializeWorld(parsed);
    refreshDerivedSystems(world, true);
    return new HeadlessSession(world);
  }

  private pushUndo(): void {
    this.undoStack.push(cloneWorld(this.world));
    if (this.undoStack.length > MAX_UNDO_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  public foundCity(): HeadlessActionResult {
    if (!this.world.terraformMode) {
      return { ok: true, changed: false, cost: 0, message: `${this.world.cityName} is already founded.` };
    }
    this.world.terraformMode = false;
    refreshDerivedSystems(this.world, true);
    return { ok: true, changed: true, cost: 0, message: `Founded ${this.world.cityName}! Pre-founding Terraform Mode closed.` };
  }

  public step(ticks: number = 1, options?: StepOptions): StepSummary {
    const count = Math.max(0, Math.min(20000, Math.floor(ticks)));
    const stopSet = new Set<StepStopCondition>(options?.stopOn ?? []);
    let advanced = 0;
    let stoppedReason: StepStopCondition | null = null;

    if (count > 0 && this.world.terraformMode) {
      this.world.terraformMode = false;
    }

    for (let i = 0; i < count; i++) {
      const hadDilemma = Boolean(this.world.activeDilemma);
      const hadReport = Boolean(this.world.unreadReport);
      const prevEvent = this.world.activeEvent;
      const prevTier = this.world.milestoneTier;
      const prevLandmarks = this.world.unlockedLandmarks.length;
      const prevScen = this.world.scenario?.status;

      stepSimulation(this.world);
      advanced++;

      if (stopSet.size > 0) {
        if (stopSet.has('dilemma') && !hadDilemma && this.world.activeDilemma) {
          stoppedReason = 'dilemma';
          break;
        }
        if (stopSet.has('receivership') && this.world.fiscalStatus === 'receivership') {
          stoppedReason = 'receivership';
          break;
        }
        if (
          stopSet.has('deficit') &&
          (this.world.metrics.treasury < 0 ||
            this.world.fiscalStatus === 'warning' ||
            this.world.fiscalStatus === 'receivership')
        ) {
          stoppedReason = 'deficit';
          break;
        }
        if (stopSet.has('disaster') && prevEvent === 'clear' && this.world.activeEvent !== 'clear') {
          stoppedReason = 'disaster';
          break;
        }
        if (
          stopSet.has('milestone') &&
          (this.world.milestoneTier > prevTier || this.world.unlockedLandmarks.length > prevLandmarks)
        ) {
          stoppedReason = 'milestone';
          break;
        }
        if (stopSet.has('report') && !hadReport && this.world.unreadReport) {
          stoppedReason = 'report';
          break;
        }
        if (
          stopSet.has('scenario_end') &&
          prevScen === 'active' &&
          (this.world.scenario?.status === 'won' || this.world.scenario?.status === 'lost')
        ) {
          stoppedReason = 'scenario_end';
          break;
        }
      }
    }

    const m = this.world.metrics;
    const greenModePct = m.population + m.jobs > 0 ? 100 - m.carPct : 0;
    return {
      ticksAdvanced: advanced,
      stoppedReason,
      clock: { ...this.world.clock },
      population: m.population,
      jobs: m.jobs,
      treasury: m.treasury,
      netCashflow: m.netCashflow,
      fiscalStatus: this.world.fiscalStatus ?? 'healthy',
      greenModePct,
      cleanEnergyPct: m.cleanEnergyPct,
      resilienceScore: m.resilienceScore,
      happinessScore: m.happinessScore,
      avgCityTempC: Math.round(m.avgCityTempC * 10) / 10,
      floodedTiles: m.floodedTiles,
      activeEvent: this.world.activeEvent,
      milestoneTier: this.world.milestoneTier,
      dilemmaPending: Boolean(this.world.activeDilemma),
      reportReady: Boolean(this.world.unreadReport),
      scenarioStatus: this.world.scenario?.status ?? null,
    };
  }

  public stepDays(days: number = 1, options?: StepOptions): StepSummary {
    return this.step(Math.max(1, Math.floor(days)) * 12, options);
  }

  public stepMonths(months: number = 1, options?: StepOptions): StepSummary {
    return this.step(Math.max(1, Math.floor(months)) * 60, options);
  }

  public validate(
    x: number,
    y: number,
    tool: Exclude<ToolId, 'none'>,
    options?: { heightCapValue?: number; affordableLockValue?: boolean; free?: boolean }
  ): ToolValidation {
    return validateToolPlacement(this.world, x, y, tool, options);
  }

  public build(
    x: number,
    y: number,
    tool: Exclude<ToolId, 'none'>,
    options?: { heightCapValue?: number; affordableLockValue?: boolean; free?: boolean }
  ): HeadlessActionResult {
    const check = validateToolPlacement(this.world, x, y, tool, options);
    if (!check.valid) {
      return { ok: false, changed: false, cost: 0, message: check.reason ?? 'Invalid placement' };
    }
    this.pushUndo();
    const res = applyToolToTile(this.world, x, y, tool, options);
    if (!res.changed) {
      this.undoStack.pop();
      return { ok: false, changed: false, cost: 0, message: res.reason ?? 'No change applied' };
    }
    refreshDerivedSystems(this.world, res.terrainChanged);
    return {
      ok: true,
      changed: true,
      cost: res.cost,
      affectedTiles: 1,
      message: `Applied ${TOOL_CATALOG[tool].name} at (${x}, ${y})${res.cost > 0 ? ` (-§${res.cost})` : ''}`,
    };
  }

  public buildRect(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    tool: Exclude<ToolId, 'none'>,
    options?: { heightCapValue?: number; affordableLockValue?: boolean; free?: boolean }
  ): HeadlessActionResult {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);

    this.pushUndo();
    let attempted = 0;
    let applied = 0;
    let totalCost = 0;
    let terrainChanged = false;
    let lastReason: string | undefined;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        attempted++;
        const res = applyToolToTile(this.world, x, y, tool, options);
        if (res.changed) {
          applied++;
          totalCost += res.cost;
          if (res.terrainChanged) terrainChanged = true;
        } else if (res.reason) {
          lastReason = res.reason;
        }
      }
    }

    if (applied === 0) {
      this.undoStack.pop();
      return { ok: false, changed: false, cost: 0, affectedTiles: 0, message: lastReason ?? 'No valid tiles in rectangle' };
    }

    refreshDerivedSystems(this.world, terrainChanged);
    const partialNote = applied < attempted && lastReason ? ` (partial: ${lastReason})` : '';
    const countLabel = applied < attempted ? `${applied}/${attempted}` : `${applied}`;
    return {
      ok: true,
      changed: true,
      cost: totalCost,
      affectedTiles: applied,
      message: `Applied ${TOOL_CATALOG[tool].name} to ${countLabel} tiles${totalCost > 0 ? ` (-§${totalCost})` : ''}${partialNote}`,
    };
  }

  public buildLine(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    tool: Exclude<ToolId, 'none'>,
    axis: 'x' | 'y' = 'x',
    options?: { free?: boolean }
  ): HeadlessActionResult {
    const path: Array<{ x: number; y: number }> = [];
    const pushPoint = (px: number, py: number) => {
      const prev = path[path.length - 1];
      if (!prev || prev.x !== px || prev.y !== py) {
        path.push({ x: px, y: py });
      }
    };
    const stepAxis = (sx: number, sy: number, tx: number, ty: number) => {
      let cx = sx;
      let cy = sy;
      pushPoint(cx, cy);
      while (cx !== tx) {
        cx += cx < tx ? 1 : -1;
        pushPoint(cx, cy);
      }
      while (cy !== ty) {
        cy += cy < ty ? 1 : -1;
        pushPoint(cx, cy);
      }
    };

    if (axis === 'x') {
      stepAxis(x1, y1, x2, y1);
      stepAxis(x2, y1, x2, y2);
    } else {
      stepAxis(x1, y1, x1, y2);
      stepAxis(x1, y2, x2, y2);
    }

    this.pushUndo();
    const attempted = path.length;
    let applied = 0;
    let totalCost = 0;
    let terrainChanged = false;
    let lastReason: string | undefined;

    for (const pt of path) {
      const res = applyToolToTile(this.world, pt.x, pt.y, tool, options);
      if (res.changed) {
        applied++;
        totalCost += res.cost;
        if (res.terrainChanged) terrainChanged = true;
      } else if (res.reason) {
        lastReason = res.reason;
      }
    }

    if (applied === 0) {
      this.undoStack.pop();
      return { ok: false, changed: false, cost: 0, affectedTiles: 0, message: lastReason ?? 'No valid tiles along path' };
    }

    refreshDerivedSystems(this.world, terrainChanged);
    const partialNote = applied < attempted && lastReason ? ` (partial: ${lastReason})` : '';
    const countLabel = applied < attempted ? `${applied}/${attempted}` : `${applied}`;
    return {
      ok: true,
      changed: true,
      cost: totalCost,
      affectedTiles: applied,
      message: `Built ${TOOL_CATALOG[tool].name} along ${countLabel} tiles${totalCost > 0 ? ` (-§${totalCost})` : ''}${partialNote}`,
    };
  }

  public setHeightCap(x: number, y: number, cap: number): HeadlessActionResult {
    return this.build(x, y, 'height_cap', { heightCapValue: cap });
  }

  public toggleHistorical(x: number, y: number): HeadlessActionResult {
    if (!inBounds(x, y, this.world.size)) {
      return { ok: false, changed: false, cost: 0, message: 'Out of map bounds' };
    }
    const tile = this.world.tiles[idxOf(x, y, this.world.size)];
    if (tile.zone === 'none' || tile.tier === 0) {
      return { ok: false, changed: false, cost: 0, message: 'No developed building on this tile' };
    }
    tile.historical = !tile.historical;
    return {
      ok: true,
      changed: true,
      cost: 0,
      message: tile.historical ? `Locked (${x}, ${y}) as Historical` : `Unlocked Historical status at (${x}, ${y})`,
    };
  }

  public toggleAffordableLock(x: number, y: number): HeadlessActionResult {
    if (!inBounds(x, y, this.world.size)) {
      return { ok: false, changed: false, cost: 0, message: 'Out of map bounds' };
    }
    const changed = toggleTileAffordableLock(this.world, x, y);
    if (!changed) {
      return { ok: false, changed: false, cost: 0, message: 'Affordable Covenant only applies to Green Residential or Mixed-Use lots' };
    }
    const tile = this.world.tiles[idxOf(x, y, this.world.size)];
    refreshDerivedSystems(this.world, false);
    return {
      ok: true,
      changed: true,
      cost: 0,
      message: tile.affordableLock
        ? `Protected (${x}, ${y}) with Affordable (§) Covenant`
        : `Removed Affordable (§) Covenant at (${x}, ${y})`,
    };
  }

  public setDistrict(x: number, y: number, name: string): HeadlessActionResult {
    if (!inBounds(x, y, this.world.size)) {
      return { ok: false, changed: false, cost: 0, message: 'Out of map bounds' };
    }
    const clean = name.trim().slice(0, 26);
    const existingIdx = this.world.districts.findIndex((d) => Math.hypot(d.x - x, d.y - y) <= 2.5);
    if (!clean) {
      if (existingIdx >= 0) {
        this.world.districts.splice(existingIdx, 1);
        return { ok: true, changed: true, cost: 0, message: 'Removed district sign' };
      }
      return { ok: false, changed: false, cost: 0, message: 'No nearby district sign to remove' };
    }
    if (existingIdx >= 0) {
      this.world.districts[existingIdx] = { ...this.world.districts[existingIdx], x, y, name: clean };
    } else {
      this.world.districts.push({ id: `d_${Date.now()}_${x}_${y}`, x, y, name: clean });
    }
    return { ok: true, changed: true, cost: 0, message: `Named district "${clean}" at (${x}, ${y})` };
  }

  public buyParcel(px: number, py: number): HeadlessActionResult {
    this.pushUndo();
    const res = buyParcel(this.world, px, py);
    if (!res.bought) {
      this.undoStack.pop();
      return { ok: false, changed: false, cost: 0, message: res.reason ?? 'Could not purchase parcel' };
    }
    refreshDerivedSystems(this.world, false);
    return {
      ok: true,
      changed: true,
      cost: res.cost,
      message: `Purchased parcel (${px}, ${py})${res.cost > 0 ? ` for §${res.cost}` : ' (free)'}`,
    };
  }

  public setDifficulty(difficulty: FiscalDifficulty): HeadlessActionResult {
    this.world.difficulty = difficulty;
    refreshDerivedSystems(this.world, false);
    const prof = DIFFICULTY_PROFILES[difficulty];
    return { ok: true, changed: true, cost: 0, message: `Difficulty set to ${prof.label} (${prof.subtitle})` };
  }

  public setSandboxMode(enabled: boolean): HeadlessActionResult {
    this.world.sandboxMode = enabled;
    if (enabled) {
      this.world.milestoneTier = 5;
      this.world.unlockedLandmarks = [
        'mayors_hall',
        'botanical_conservatory',
        'grand_mobility_hub',
        'offshore_tidal_array',
        'eco_arcology',
      ];
      this.world.metrics.arcologyUnlocked = true;
    }
    refreshDerivedSystems(this.world, false);
    return { ok: true, changed: true, cost: 0, message: `Sandbox mode ${enabled ? 'enabled' : 'disabled'}` };
  }

  public setTaxRate(zone: Exclude<ZoneType, 'none'>, rate: number): HeadlessActionResult {
    const clamped = Math.max(5, Math.min(15, Math.round(rate)));
    this.world.metrics.taxRates[zone] = clamped;
    refreshDerivedSystems(this.world, false);
    return { ok: true, changed: true, cost: 0, message: `Set ${zone} tax rate to ${clamped}%` };
  }

  public setWealthTaxRate(tier: 'low' | 'mid' | 'high', rate: number): HeadlessActionResult {
    const clamped = Math.max(5, Math.min(15, Math.round(rate)));
    if (!this.world.metrics.wealthTaxRates) {
      this.world.metrics.wealthTaxRates = { low: 8, mid: 8, high: 9 };
    }
    this.world.metrics.wealthTaxRates[tier] = clamped;
    refreshDerivedSystems(this.world, false);
    const label = tier === 'low' ? '§ Working' : tier === 'mid' ? '§§ Middle' : '§§§ Affluent';
    return { ok: true, changed: true, cost: 0, message: `Set ${label} tax bracket to ${clamped}%` };
  }

  public setTransitFunding(pct: number): HeadlessActionResult {
    const clamped = Math.max(50, Math.min(120, Math.round(pct)));
    this.world.metrics.transitFunding = clamped;
    refreshDerivedSystems(this.world, false);
    return { ok: true, changed: true, cost: 0, message: `Set Transit funding to ${clamped}%` };
  }

  public setCivicFunding(pct: number): HeadlessActionResult {
    const clamped = Math.max(50, Math.min(120, Math.round(pct)));
    this.world.metrics.civicFunding = clamped;
    refreshDerivedSystems(this.world, false);
    return { ok: true, changed: true, cost: 0, message: `Set Eco-Civic funding to ${clamped}%` };
  }

  public toggleOrdinance(id: OrdinanceId, enabled?: boolean): HeadlessActionResult {
    const next = enabled ?? !this.world.ordinances[id];
    this.world.ordinances[id] = next;
    refreshDerivedSystems(this.world, false);
    const spec = ORDINANCE_CATALOG.find((o) => o.id === id);
    return { ok: true, changed: true, cost: 0, message: `${spec?.name ?? id}: ${next ? 'Active' : 'Off'}` };
  }

  public toggleTradeContract(id: TradeContractId, enabled?: boolean): HeadlessActionResult {
    const next = enabled ?? !this.world.tradeContracts[id];
    this.world.tradeContracts[id] = next;
    refreshDerivedSystems(this.world, false);
    const spec = TRADE_CONTRACTS.find((c) => c.id === id);
    return { ok: true, changed: true, cost: 0, message: `${spec?.name ?? id}: ${next ? 'Active' : 'Off'}` };
  }

  public issueBond(): HeadlessActionResult {
    const res = issueGreenBond(this.world);
    if (!res.ok) {
      return { ok: false, changed: false, cost: 0, message: res.reason ?? 'Could not issue bond' };
    }
    refreshDerivedSystems(this.world, false);
    return { ok: true, changed: true, cost: 0, message: 'Issued §2,500 Green Bond (+§2,750 debt)' };
  }

  public repayBond(): HeadlessActionResult {
    const res = repayGreenBond(this.world);
    if (!res.ok) {
      return { ok: false, changed: false, cost: 0, message: res.reason ?? 'Could not repay bond' };
    }
    refreshDerivedSystems(this.world, false);
    return { ok: true, changed: true, cost: res.paid, message: `Repaid §${res.paid} of Green Bond debt` };
  }

  public answerDilemma(choice: 0 | 1): HeadlessActionResult {
    const summary = resolveDilemma(this.world, choice);
    if (!summary) {
      return { ok: false, changed: false, cost: 0, message: 'No active dilemma on Mayor Desk' };
    }
    refreshDerivedSystems(this.world, false);
    return { ok: true, changed: true, cost: 0, message: summary };
  }

  public dismissReport(): HeadlessActionResult {
    const report = this.world.unreadReport;
    if (!report) {
      return { ok: true, changed: false, cost: 0, message: 'No unread Annual Climate Report Card' };
    }
    this.world.unreadReport = null;
    return {
      ok: true,
      changed: true,
      cost: 0,
      message: `Dismissed Year ${report.year} Climate Report Card (Grade ${report.grade})`,
    };
  }

  public dispatchEmergency(kind: EmergencyDispatchId): HeadlessActionResult {
    const res = dispatchEmergencyAction(this.world, kind);
    if (!res.ok) {
      return { ok: false, changed: false, cost: 0, message: res.message };
    }
    refreshDerivedSystems(this.world, false);
    return { ok: true, changed: true, cost: getEmergencyActionCost(this.world, kind), message: res.message };
  }

  public triggerWeather(event: ClimateEventType, durationHours: number = 24): HeadlessActionResult {
    triggerClimateEvent(this.world, event, durationHours);
    refreshDerivedSystems(this.world, false);
    return { ok: true, changed: true, cost: 0, message: `Weather set to ${event} (${durationHours}h)` };
  }

  public undo(): HeadlessActionResult {
    const prev = this.undoStack.pop();
    if (!prev) {
      return { ok: false, changed: false, cost: 0, message: 'Nothing to undo' };
    }
    this.redoStack.push(cloneWorld(this.world));
    this.world = prev;
    refreshDerivedSystems(this.world, true);
    return { ok: true, changed: true, cost: 0, message: 'Undid last build action' };
  }

  public redo(): HeadlessActionResult {
    const next = this.redoStack.pop();
    if (!next) {
      return { ok: false, changed: false, cost: 0, message: 'Nothing to redo' };
    }
    this.undoStack.push(cloneWorld(this.world));
    this.world = next;
    refreshDerivedSystems(this.world, true);
    return { ok: true, changed: true, cost: 0, message: 'Redid build action' };
  }

  public inspectTile(x: number, y: number): HeadlessTileInspection | null {
    const w = this.world;
    if (!inBounds(x, y, w.size)) return null;
    const idx = idxOf(x, y, w.size);
    return {
      x,
      y,
      elevation: w.elevation[idx],
      tile: { ...w.tiles[idx] },
      tempC: Math.round(w.tileTemp[idx] * 10) / 10,
      thermalComfort: Math.round(w.thermalComfort[idx] * 100) / 100,
      permeability: Math.round(w.permeability[idx] * 100) / 100,
      waterDepth: Math.round(w.waterDepth[idx] * 100) / 100,
      landValue: Math.round(w.landValue[idx]),
      gentrificationRisk: Math.round(w.gentrificationRisk[idx]),
      neighborWealthFriction: Math.round(w.neighborWealthFriction[idx]),
      reach15Min: Math.round(w.reach15Min[idx]),
      walkScore: Math.round(w.walkScore[idx]),
      bikeScore: Math.round(w.bikeScore[idx]),
      transitScore: Math.round(w.transitScore[idx]),
      customerAccess: Math.round(w.customerAccess[idx]),
      reachableShoppers: Math.round(w.reachableShoppers[idx]),
      jobAccess: Math.round(w.jobAccess[idx]),
      reachableJobs: Math.round(w.reachableJobs[idx]),
      serviceAccess: Math.round(w.serviceAccess[idx]),
      freightAccess: Math.round(w.freightAccess[idx]),
      workerAccess: Math.round(w.workerAccess[idx]),
      goodsAccess: Math.round(w.goodsAccess[idx]),
      clinicAccess: Math.round(w.clinicAccess[idx]),
      schoolAccess: Math.round(w.schoolAccess[idx]),
      depotAccess: Math.round(w.depotAccess[idx]),
      streetTraffic: Math.round(w.streetTraffic[idx]),
      stopRidership: Math.round(w.stopRidership[idx]),
      stopCapacity: Math.round(w.stopCapacity[idx]),
      routeQuery: queryTileRoutes(w, idx),
    };
  }

  public getSpatialGrid(layer: SpatialGridLayer): { size: number; layer: SpatialGridLayer; values: number[] } {
    const w = this.world;
    let source: ArrayLike<number>;
    switch (layer) {
      case 'elevation':
        source = w.elevation;
        break;
      case 'temp':
        source = w.tileTemp;
        break;
      case 'water':
        source = w.waterDepth;
        break;
      case 'reach':
        source = w.reach15Min;
        break;
      case 'land_value':
        source = w.landValue;
        break;
      case 'traffic':
        source = w.streetTraffic;
        break;
      case 'transit':
        source = w.transitScore;
        break;
    }
    const values: number[] = new Array(source.length);
    for (let i = 0; i < source.length; i++) {
      values[i] = Math.round(source[i] * 100) / 100;
    }
    return { size: w.size, layer, values };
  }

  public getObservation(): HeadlessObservation {
    const w = this.world;
    const m = w.metrics;
    const size = w.size;
    const greenModePct = m.population + m.jobs > 0 ? 100 - m.carPct : 0;

    let busiestStopIdx = -1;
    let busiestRiders = 0;
    let worstJamIdx = -1;
    let worstTraffic = 0;
    let hottestIdx = -1;
    let hottestTemp = -Infinity;
    let deepestIdx = -1;
    let deepestDepth = 0;

    for (let i = 0; i < w.tiles.length; i++) {
      if (w.stopRidership[i] > busiestRiders) {
        busiestRiders = w.stopRidership[i];
        busiestStopIdx = i;
      }
      if (w.streetTraffic[i] > worstTraffic) {
        worstTraffic = w.streetTraffic[i];
        worstJamIdx = i;
      }
      if (w.elevation[i] > 0 && w.tileTemp[i] > hottestTemp) {
        hottestTemp = w.tileTemp[i];
        hottestIdx = i;
      }
      if (w.waterDepth[i] > deepestDepth) {
        deepestDepth = w.waterDepth[i];
        deepestIdx = i;
      }
    }

    const pt = (idx: number) => ({ x: idx % size, y: Math.floor(idx / size) });

    return {
      cityName: w.cityName,
      mapPreset: w.mapPreset,
      seed: w.seed,
      size,
      difficulty: w.difficulty ?? 'standard',
      sandboxMode: w.sandboxMode,
      terraformMode: Boolean(w.terraformMode),
      fiscalStatus: w.fiscalStatus ?? 'healthy',
      deficitStrikes: w.deficitStrikes ?? 0,
      milestoneTier: w.milestoneTier,
      clock: { ...w.clock },
      activeEvent: w.activeEvent,
      eventTicksRemaining: w.eventTicksRemaining,
      emergencyCooldownHours: w.emergencyCooldownHours ?? 0,
      forecast: { ...w.forecast },
      metrics: {
        population: m.population,
        jobs: m.jobs,
        treasury: m.treasury,
        monthlyIncome: m.monthlyIncome,
        monthlyUpkeep: m.monthlyUpkeep,
        netCashflow: m.netCashflow,
        bondDebt: m.bondDebt,
        bondPayment: m.bondPayment,
        transitFunding: m.transitFunding,
        civicFunding: m.civicFunding,
        taxRates: { ...m.taxRates },
        wealthTaxRates: m.wealthTaxRates ? { ...m.wealthTaxRates } : { low: 8, mid: 8, high: 9 },
        wealthPop: m.wealthPop ? { ...m.wealthPop } : { low: 0, mid: 0, high: 0 },
        wealthJobs: m.wealthJobs ? { ...m.wealthJobs } : { low: 0, mid: 0, high: 0 },
        wealthDemand: m.wealthDemand ? { ...m.wealthDemand } : { low: 65, mid: 55, high: 30 },
        affordabilityScore: m.affordabilityScore ?? 82,
        rentPressure: m.rentPressure ?? 25,
        demand: { ...m.demand },
        avgCityTempC: Math.round(m.avgCityTempC * 10) / 10,
        maxCityTempC: Math.round(m.maxCityTempC * 10) / 10,
        floodedTiles: m.floodedTiles,
        spongeCapacityPct: Math.round(m.spongeCapacityPct),
        walkPct: m.walkPct,
        bikePct: m.bikePct,
        transitPct: m.transitPct,
        carPct: m.carPct,
        greenModePct,
        avgReach15Min: Math.round(m.avgReach15Min),
        congestedStreets: m.congestedStreets,
        crowdedStops: m.crowdedStops,
        busDelayPct: m.busDelayPct ?? 0,
        avgStreetTraffic: m.avgStreetTraffic ?? 0,
        powerDemandMW: Math.round(m.powerDemandMW),
        powerGenMW: Math.round(m.powerGenMW),
        gridChargePct: Math.round(m.gridChargePct),
        cleanEnergyPct: Math.round(m.cleanEnergyPct),
        brownoutRatio: Math.round(m.brownoutRatio * 100) / 100,
        resilienceScore: m.resilienceScore,
        happinessScore: m.happinessScore,
        civicCoveragePct: m.civicCoveragePct ?? 100,
        activeSynergies: [...(m.activeSynergies ?? [])],
        regionalConnections: m.regionalConnections,
      },
      budgetLedger: m.budgetLedger ? { ...m.budgetLedger } : null,
      ordinances: { ...w.ordinances },
      tradeContracts: { ...w.tradeContracts },
      connectedNeighbors: { ...w.connectedNeighbors },
      ownedParcels: [...w.ownedParcels],
      nextParcelPrice: getParcelPrice(w),
      unlockedLandmarks: [...w.unlockedLandmarks],
      activeDilemma: w.activeDilemma ? { ...w.activeDilemma } : null,
      activeChallenge: w.activeChallenge ? { ...w.activeChallenge } : null,
      completedChallenges: [...(w.completedChallenges ?? [])],
      unreadReport: w.unreadReport ? { ...w.unreadReport } : null,
      scenario: w.scenario
        ? { ...w.scenario, objectives: w.scenario.objectives.map((o) => ({ ...o })) }
        : null,
      advisors: w.advisors.map((a) => ({ ...a })),
      emergencyCosts: {
        cooling_shelters: getEmergencyActionCost(w, 'cooling_shelters'),
        flood_pumps: getEmergencyActionCost(w, 'flood_pumps'),
        battery_boost: getEmergencyActionCost(w, 'battery_boost'),
      },
      hotspots: {
        busiestStop: busiestStopIdx >= 0 ? { ...pt(busiestStopIdx), riders: Math.round(busiestRiders) } : null,
        worstJam: worstJamIdx >= 0 ? { ...pt(worstJamIdx), traffic: Math.round(worstTraffic) } : null,
        hottestTile: hottestIdx >= 0 ? { ...pt(hottestIdx), tempC: Math.round(hottestTemp * 10) / 10 } : null,
        deepestFlood: deepestIdx >= 0 && deepestDepth > 0.05 ? { ...pt(deepestIdx), depth: Math.round(deepestDepth * 100) / 100 } : null,
      },
    };
  }

  public toSaveObject(): SerializedWorld {
    return serializeWorld(this.world);
  }

  public toSaveJson(): string {
    return JSON.stringify(serializeWorld(this.world), null, 2);
  }
}
