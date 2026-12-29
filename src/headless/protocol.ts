import {
  DIFFICULTY_PROFILES,
  MAP_PRESETS,
  ORDINANCE_CATALOG,
  TOOL_CATALOG,
  TRADE_CONTRACTS,
  ZONE_MAX_TIER,
  type ClimateEventType,
  type EmergencyDispatchId,
  type FiscalDifficulty,
  type MapPresetId,
  type OrdinanceId,
  type ScenarioId,
  type ToolId,
  type TradeContractId,
  type ZoneType,
} from '../sim/types';
import type { SerializedWorld } from '../sim/world';
import { SCENARIO_CATALOG } from '../sim/systems/scenarios';
import { HeadlessSession, type SpatialGridLayer, type StepStopCondition } from './HeadlessSession';
import {
  renderAsciiMap,
  renderBudgetSummary,
  renderStatusSummary,
  type AsciiMapLens,
} from './asciiRenderer';

export type HeadlessCommand =
  | { cmd: 'observe' }
  | { cmd: 'status'; color?: boolean }
  | { cmd: 'budget' }
  | { cmd: 'advisors' }
  | { cmd: 'catalog' }
  | { cmd: 'map'; lens?: AsciiMapLens; color?: boolean; region?: { x: number; y: number; w: number; h: number } }
  | { cmd: 'grid'; layer: SpatialGridLayer }
  | { cmd: 'inspect'; x: number; y: number }
  | { cmd: 'validate'; x: number; y: number; tool: Exclude<ToolId, 'none'> }
  | { cmd: 'build'; x: number; y: number; tool: Exclude<ToolId, 'none'>; heightCap?: number }
  | { cmd: 'build_rect'; x1: number; y1: number; x2: number; y2: number; tool: Exclude<ToolId, 'none'> }
  | { cmd: 'build_line'; x1: number; y1: number; x2: number; y2: number; tool: Exclude<ToolId, 'none'>; axis?: 'x' | 'y' }
  | { cmd: 'historical'; x: number; y: number }
  | { cmd: 'affordable'; x: number; y: number }
  | { cmd: 'district'; x: number; y: number; name: string }
  | { cmd: 'buy_parcel'; px: number; py: number }
  | { cmd: 'found' }
  | { cmd: 'step'; ticks?: number; days?: number; months?: number; stopOn?: StepStopCondition[] }
  | { cmd: 'tax'; zone: Exclude<ZoneType, 'none'>; rate: number }
  | { cmd: 'wealth_tax'; tier: 'low' | 'mid' | 'high'; rate: number }
  | { cmd: 'funding'; dept: 'transit' | 'civic'; pct: number }
  | { cmd: 'difficulty'; difficulty: FiscalDifficulty }
  | { cmd: 'sandbox'; enabled: boolean }
  | { cmd: 'ordinance'; id: OrdinanceId; enabled?: boolean }
  | { cmd: 'trade'; id: TradeContractId; enabled?: boolean }
  | { cmd: 'bond'; action: 'issue' | 'repay' }
  | { cmd: 'dilemma'; choice: 0 | 1 }
  | { cmd: 'dismiss_report' }
  | { cmd: 'emergency'; kind: EmergencyDispatchId }
  | { cmd: 'weather'; event: ClimateEventType; hours?: number }
  | { cmd: 'undo' }
  | { cmd: 'redo' }
  | {
      cmd: 'new';
      preset: MapPresetId;
      seed?: number;
      size?: 32 | 48 | 64;
      difficulty?: FiscalDifficulty;
      sandbox?: boolean;
      allParcels?: boolean;
      terraform?: boolean;
    }
  | { cmd: 'scenario'; id: ScenarioId }
  | { cmd: 'save' }
  | { cmd: 'load'; data: SerializedWorld };

export interface HeadlessResponse {
  ok: boolean;
  cmd: string;
  message?: string;
  text?: string;
  data?: unknown;
  /** Returned when `new`, `scenario`, or `load` replaces the active session instance. */
  session?: HeadlessSession;
}

const VALID_TOOLS = new Set<string>(Object.keys(TOOL_CATALOG));
const VALID_ZONES = new Set<string>(['green_res', 'mixed_use', 'commercial_hub', 'eco_industry']);
const VALID_WEALTH_TIERS = new Set<string>(['low', 'mid', 'high']);
const VALID_LENSES = new Set<string>([
  'diorama',
  'elevation',
  'thermal',
  'stormwater',
  'reach',
  'land_value',
  'wealth',
  'traffic',
]);
const VALID_GRIDS = new Set<string>([
  'elevation',
  'temp',
  'water',
  'reach',
  'land_value',
  'traffic',
  'transit',
]);
const VALID_DIFFS = new Set<string>(['cozy', 'standard', 'veteran']);
const VALID_PRESETS = new Set<string>(['demo_city', 'river_delta', 'coastal_bay', 'twin_ridge']);
const VALID_SCENARIOS = new Set<string>(['harbor_surge', 'heat_dome', 'transit_miracle']);
const VALID_WEATHER = new Set<string>(['clear', 'heatwave', 'cloudburst', 'storm_surge']);
const VALID_EMERGENCY = new Set<string>(['cooling_shelters', 'flood_pumps', 'battery_boost']);
const VALID_ORDINANCES = new Set<string>(ORDINANCE_CATALOG.map((o) => o.id));
const VALID_TRADES = new Set<string>(TRADE_CONTRACTS.map((c) => c.id));

export function executeCommand(session: HeadlessSession, command: HeadlessCommand): HeadlessResponse {
  switch (command.cmd) {
    case 'observe':
      return { ok: true, cmd: 'observe', data: session.getObservation() };

    case 'status': {
      const text = renderStatusSummary(session, command.color ?? false);
      return { ok: true, cmd: 'status', text, data: session.getObservation() };
    }

    case 'budget': {
      const obs = session.getObservation();
      return {
        ok: true,
        cmd: 'budget',
        text: renderBudgetSummary(session),
        data: {
          difficulty: obs.difficulty,
          treasury: obs.metrics.treasury,
          monthlyIncome: obs.metrics.monthlyIncome,
          monthlyUpkeep: obs.metrics.monthlyUpkeep,
          netCashflow: obs.metrics.netCashflow,
          bondDebt: obs.metrics.bondDebt,
          taxRates: obs.metrics.taxRates,
          wealthTaxRates: obs.metrics.wealthTaxRates,
          transitFunding: obs.metrics.transitFunding,
          civicFunding: obs.metrics.civicFunding,
          ledger: obs.budgetLedger,
        },
      };
    }

    case 'advisors': {
      const obs = session.getObservation();
      const text =
        obs.advisors.length === 0
          ? 'No active advisor alerts.'
          : obs.advisors
              .map((a) => `[${a.severity.toUpperCase()}] ${a.name} (${a.role}): ${a.text}`)
              .join('\n');
      return { ok: true, cmd: 'advisors', text, data: obs.advisors };
    }

    case 'catalog': {
      const tools = Object.values(TOOL_CATALOG).map((t) => ({
        id: t.id,
        name: t.name,
        category: t.category,
        cost: t.cost,
        upkeep: t.upkeep,
      }));
      return {
        ok: true,
        cmd: 'catalog',
        data: {
          tools,
          ordinances: ORDINANCE_CATALOG,
          tradeContracts: TRADE_CONTRACTS,
          presets: MAP_PRESETS,
          scenarios: SCENARIO_CATALOG,
          difficulties: DIFFICULTY_PROFILES,
        },
      };
    }

    case 'map': {
      const lens = command.lens ?? 'diorama';
      if (!VALID_LENSES.has(lens)) {
        return { ok: false, cmd: 'map', message: `Unknown map lens "${lens}"` };
      }
      const text = renderAsciiMap(session.world, {
        lens,
        color: command.color ?? false,
        region: command.region,
      });
      return { ok: true, cmd: 'map', text };
    }

    case 'grid': {
      if (!VALID_GRIDS.has(command.layer)) {
        return { ok: false, cmd: 'grid', message: `Unknown grid layer "${command.layer}"` };
      }
      return { ok: true, cmd: 'grid', data: session.getSpatialGrid(command.layer) };
    }

    case 'inspect': {
      const info = session.inspectTile(command.x, command.y);
      if (!info) {
        return { ok: false, cmd: 'inspect', message: `Tile (${command.x}, ${command.y}) out of bounds` };
      }
      const t = info.tile;
      const maxZoneTier = t.zone !== 'none' ? Math.min(ZONE_MAX_TIER[t.zone], t.heightCap) : t.heightCap;
      const civicTags = [
        info.clinicAccess >= 25 ? `Clinic(${info.clinicAccess})` : null,
        info.schoolAccess >= 25 ? `School(${info.schoolAccess})` : null,
        info.depotAccess >= 25 ? `Depot(${info.depotAccess})` : null,
      ]
        .filter(Boolean)
        .join(' · ') || 'None';
      const wSym = t.zone !== 'none' && t.tier > 0 ? (t.wealth === 3 ? '§§§' : t.wealth === 2 ? '§§' : '§') : '';
      const wealthFlags = [
        wSym,
        t.affordableLock ? 'AffordableLock' : '',
        t.dilapidated ? 'Dilapidated' : '',
        info.gentrificationRisk >= 50 ? `GentRisk:${info.gentrificationRisk}` : '',
        info.neighborWealthFriction >= 30 ? `NIMBY:${info.neighborWealthFriction}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      const lines = [
        `Tile (${info.x}, ${info.y}) L${info.elevation} | Zone: ${t.zone} (Tier ${t.tier}/${maxZoneTier}${wealthFlags ? ` ${wealthFlags}` : ''}${t.historical ? ' Historical' : ''}) | Net: ${t.network} | Infra: ${t.infra}`,
        `Pop: ${t.population} | Jobs: ${t.jobs} | Land Value: ${info.landValue}/100 | 15m Reach: ${info.reach15Min} | Temp: ${info.tempC}°C | Water: ${info.waterDepth}m`,
        `Mobility: Walk ${info.walkScore} · Bike ${info.bikeScore} · Transit ${info.transitScore} | Traffic: ${info.streetTraffic} | Stop: ${info.stopRidership}/${info.stopCapacity}`,
        `Supply: Shoppers ${info.customerAccess} (${info.reachableShoppers} res) · Jobs ${info.jobAccess} (${info.reachableJobs} jobs) · Served ${info.serviceAccess} · Freight ${info.freightAccess} · Workers ${info.workerAccess} · Goods ${info.goodsAccess} | Civic (Transit): ${civicTags}`,
        `Status: ${t.bottleneck || 'Healthy'} | Routes: ${info.routeQuery.totalTrips} trips${info.routeQuery.summary ? ` (${info.routeQuery.summary})` : ''}`,
      ];
      return { ok: true, cmd: 'inspect', text: lines.join('\n'), data: info };
    }

    case 'validate': {
      if (!VALID_TOOLS.has(command.tool)) {
        return { ok: false, cmd: 'validate', message: `Unknown tool "${command.tool}"` };
      }
      const res = session.validate(command.x, command.y, command.tool);
      return { ok: res.valid, cmd: 'validate', message: res.reason, data: res };
    }

    case 'build': {
      if (!VALID_TOOLS.has(command.tool)) {
        return { ok: false, cmd: 'build', message: `Unknown tool "${command.tool}"` };
      }
      const res = session.build(command.x, command.y, command.tool, {
        heightCapValue: command.heightCap,
      });
      return { ok: res.ok, cmd: 'build', message: res.message, data: res };
    }

    case 'build_rect': {
      if (!VALID_TOOLS.has(command.tool)) {
        return { ok: false, cmd: 'build_rect', message: `Unknown tool "${command.tool}"` };
      }
      const res = session.buildRect(command.x1, command.y1, command.x2, command.y2, command.tool);
      return { ok: res.ok, cmd: 'build_rect', message: res.message, data: res };
    }

    case 'build_line': {
      if (!VALID_TOOLS.has(command.tool)) {
        return { ok: false, cmd: 'build_line', message: `Unknown tool "${command.tool}"` };
      }
      const res = session.buildLine(
        command.x1,
        command.y1,
        command.x2,
        command.y2,
        command.tool,
        command.axis ?? 'x'
      );
      return { ok: res.ok, cmd: 'build_line', message: res.message, data: res };
    }

    case 'historical': {
      const res = session.toggleHistorical(command.x, command.y);
      return { ok: res.ok, cmd: 'historical', message: res.message, data: res };
    }

    case 'affordable': {
      const res = session.toggleAffordableLock(command.x, command.y);
      return { ok: res.ok, cmd: 'affordable', message: res.message, data: res };
    }

    case 'district': {
      const res = session.setDistrict(command.x, command.y, command.name);
      return { ok: res.ok, cmd: 'district', message: res.message, data: res };
    }

    case 'buy_parcel': {
      const res = session.buyParcel(command.px, command.py);
      return { ok: res.ok, cmd: 'buy_parcel', message: res.message, data: res };
    }

    case 'found': {
      const res = session.foundCity();
      return { ok: res.ok, cmd: 'found', message: res.message, data: res };
    }

    case 'step': {
      const opts = command.stopOn && command.stopOn.length > 0 ? { stopOn: command.stopOn } : undefined;
      const summary =
        command.months !== undefined
          ? session.stepMonths(command.months, opts)
          : command.days !== undefined
            ? session.stepDays(command.days, opts)
            : session.step(command.ticks ?? 1, opts);
      const netStr =
        summary.netCashflow >= 0
          ? `+§${summary.netCashflow}/mo`
          : `-§${Math.abs(summary.netCashflow)}/mo`;
      const stopNote = summary.stoppedReason ? ` [stopped: ${summary.stoppedReason}]` : '';
      return {
        ok: true,
        cmd: 'step',
        message: `Advanced ${summary.ticksAdvanced} ticks${stopNote} -> ${summary.clock.season} D${summary.clock.day} Yr ${summary.clock.year} ${String(summary.clock.hour).padStart(2, '0')}:00 | Pop ${summary.population} | §${summary.treasury} (${netStr})`,
        data: summary,
      };
    }

    case 'tax': {
      if (!VALID_ZONES.has(command.zone)) {
        return { ok: false, cmd: 'tax', message: `Unknown zone "${command.zone}"` };
      }
      const res = session.setTaxRate(command.zone, command.rate);
      return { ok: res.ok, cmd: 'tax', message: res.message, data: res };
    }

    case 'wealth_tax': {
      if (!VALID_WEALTH_TIERS.has(command.tier)) {
        return { ok: false, cmd: 'wealth_tax', message: `Unknown wealth bracket "${command.tier}" (use low|mid|high)` };
      }
      const res = session.setWealthTaxRate(command.tier, command.rate);
      return { ok: res.ok, cmd: 'wealth_tax', message: res.message, data: res };
    }

    case 'funding': {
      const res =
        command.dept === 'transit'
          ? session.setTransitFunding(command.pct)
          : session.setCivicFunding(command.pct);
      return { ok: res.ok, cmd: 'funding', message: res.message, data: res };
    }

    case 'difficulty': {
      if (!VALID_DIFFS.has(command.difficulty)) {
        return { ok: false, cmd: 'difficulty', message: `Unknown difficulty "${command.difficulty}"` };
      }
      const res = session.setDifficulty(command.difficulty);
      return { ok: res.ok, cmd: 'difficulty', message: res.message, data: res };
    }

    case 'sandbox': {
      const res = session.setSandboxMode(Boolean(command.enabled));
      return { ok: res.ok, cmd: 'sandbox', message: res.message, data: res };
    }

    case 'ordinance': {
      if (!VALID_ORDINANCES.has(command.id)) {
        return { ok: false, cmd: 'ordinance', message: `Unknown ordinance "${command.id}"` };
      }
      const res = session.toggleOrdinance(command.id, command.enabled);
      return { ok: res.ok, cmd: 'ordinance', message: res.message, data: res };
    }

    case 'trade': {
      if (!VALID_TRADES.has(command.id)) {
        return { ok: false, cmd: 'trade', message: `Unknown trade contract "${command.id}"` };
      }
      const res = session.toggleTradeContract(command.id, command.enabled);
      return { ok: res.ok, cmd: 'trade', message: res.message, data: res };
    }

    case 'bond': {
      const res = command.action === 'issue' ? session.issueBond() : session.repayBond();
      return { ok: res.ok, cmd: 'bond', message: res.message, data: res };
    }

    case 'dilemma': {
      const res = session.answerDilemma(command.choice);
      return { ok: res.ok, cmd: 'dilemma', message: res.message, data: res };
    }

    case 'dismiss_report': {
      const res = session.dismissReport();
      return { ok: res.ok, cmd: 'dismiss_report', message: res.message, data: res };
    }

    case 'emergency': {
      if (!VALID_EMERGENCY.has(command.kind)) {
        return { ok: false, cmd: 'emergency', message: `Unknown emergency dispatch "${command.kind}"` };
      }
      const res = session.dispatchEmergency(command.kind);
      return { ok: res.ok, cmd: 'emergency', message: res.message, data: res };
    }

    case 'weather': {
      if (!VALID_WEATHER.has(command.event)) {
        return { ok: false, cmd: 'weather', message: `Unknown weather event "${command.event}"` };
      }
      const res = session.triggerWeather(command.event, command.hours ?? 24);
      return { ok: res.ok, cmd: 'weather', message: res.message, data: res };
    }

    case 'undo': {
      const res = session.undo();
      return { ok: res.ok, cmd: 'undo', message: res.message, data: res };
    }

    case 'redo': {
      const res = session.redo();
      return { ok: res.ok, cmd: 'redo', message: res.message, data: res };
    }

    case 'new': {
      if (!VALID_PRESETS.has(command.preset)) {
        return { ok: false, cmd: 'new', message: `Unknown preset "${command.preset}"` };
      }
      const next = HeadlessSession.fromPreset(command.preset, {
        seed: command.seed,
        size: command.size,
        difficulty: command.difficulty,
        sandboxMode: command.sandbox,
        allParcelsOpen: command.allParcels,
        terraformMode: command.terraform,
      });
      return {
        ok: true,
        cmd: 'new',
        message: `Started ${next.world.cityName} (${next.world.size}×${next.world.size}, ${next.world.difficulty}${next.world.terraformMode ? ', Terraform §0' : ''})`,
        data: next.getObservation(),
        session: next,
      };
    }

    case 'scenario': {
      if (!VALID_SCENARIOS.has(command.id)) {
        return { ok: false, cmd: 'scenario', message: `Unknown scenario "${command.id}"` };
      }
      const next = HeadlessSession.fromScenario(command.id);
      return {
        ok: true,
        cmd: 'scenario',
        message: `Launched scenario "${next.world.scenario?.title ?? command.id}"`,
        data: next.getObservation(),
        session: next,
      };
    }

    case 'save':
      return { ok: true, cmd: 'save', data: session.toSaveObject() };

    case 'load': {
      const next = HeadlessSession.fromSaveJson(command.data);
      return {
        ok: true,
        cmd: 'load',
        message: `Loaded ${next.world.cityName} (${next.world.size}×${next.world.size})`,
        data: next.getObservation(),
        session: next,
      };
    }
  }
}

export type ParsedReplCommand =
  | { kind: 'cmd'; command: HeadlessCommand }
  | { kind: 'save_file'; path: string }
  | { kind: 'load_file'; path: string }
  | { kind: 'help' }
  | { kind: 'quit' }
  | { kind: 'empty' }
  | { kind: 'error'; message: string };

const num = (v: string | undefined): number | null => {
  if (v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const STOP_FLAG_MAP: Record<string, StepStopCondition> = {
  '--stop-on-dilemma': 'dilemma',
  '--stop-on-deficit': 'deficit',
  '--stop-on-receivership': 'receivership',
  '--stop-on-disaster': 'disaster',
  '--stop-on-milestone': 'milestone',
  '--stop-on-report': 'report',
  '--stop-on-scenario': 'scenario_end',
};

function parseStopFlags(tokens: string[]): StepStopCondition[] | undefined {
  const stopOn: StepStopCondition[] = [];
  for (const tok of tokens) {
    const mapped = STOP_FLAG_MAP[tok.toLowerCase()];
    if (mapped) stopOn.push(mapped);
  }
  return stopOn.length > 0 ? stopOn : undefined;
}

/**
 * Parses a human-friendly REPL line (or raw JSON command) into a typed command.
 */
export function parseReplLine(rawLine: string, defaultColor: boolean = true): ParsedReplCommand {
  const line = rawLine.trim();
  if (!line) return { kind: 'empty' };

  if (line.startsWith('{')) {
    try {
      const parsed = JSON.parse(line) as HeadlessCommand;
      if (!parsed || typeof parsed.cmd !== 'string') {
        return { kind: 'error', message: 'JSON command must include a "cmd" string field' };
      }
      return { kind: 'cmd', command: parsed };
    } catch (err) {
      return { kind: 'error', message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  const parts = line.split(/\s+/);
  const op = parts[0].toLowerCase();

  if (op === 'help' || op === '?') return { kind: 'help' };
  if (op === 'quit' || op === 'exit' || op === 'q') return { kind: 'quit' };
  if (op === 'status' || op === 's') return { kind: 'cmd', command: { cmd: 'status', color: defaultColor } };
  if (op === 'observe' || op === 'obs') return { kind: 'cmd', command: { cmd: 'observe' } };
  if (op === 'budget' || op === 'b') return { kind: 'cmd', command: { cmd: 'budget' } };
  if (op === 'advisors' || op === 'adv') return { kind: 'cmd', command: { cmd: 'advisors' } };
  if (op === 'tools' || op === 'catalog') return { kind: 'cmd', command: { cmd: 'catalog' } };
  if (op === 'found') return { kind: 'cmd', command: { cmd: 'found' } };
  if (op === 'undo') return { kind: 'cmd', command: { cmd: 'undo' } };
  if (op === 'redo') return { kind: 'cmd', command: { cmd: 'redo' } };

  if (op === 'map' || op === 'm') {
    let lens: AsciiMapLens = 'diorama';
    let numStart = 1;
    if (parts[1] && num(parts[1]) === null) {
      lens = parts[1] as AsciiMapLens;
      numStart = 2;
    }
    let region: { x: number; y: number; w: number; h: number } | undefined;
    if (parts.length >= numStart + 4) {
      const rx = num(parts[numStart]);
      const ry = num(parts[numStart + 1]);
      const rw = num(parts[numStart + 2]);
      const rh = num(parts[numStart + 3]);
      if (rx === null || ry === null || rw === null || rh === null) {
        return { kind: 'error', message: 'Usage: map [lens] [x y w h]' };
      }
      region = { x: rx, y: ry, w: rw, h: rh };
    }
    return { kind: 'cmd', command: { cmd: 'map', lens, color: defaultColor, region } };
  }

  if (op === 'step' || op === 'tick' || op === 't') {
    const ticks = num(parts[1]) ?? 1;
    const stopOn = parseStopFlags(parts.slice(1));
    return { kind: 'cmd', command: { cmd: 'step', ticks, stopOn } };
  }
  if (op === 'day' || op === 'days') {
    const days = num(parts[1]) ?? 1;
    const stopOn = parseStopFlags(parts.slice(1));
    return { kind: 'cmd', command: { cmd: 'step', days, stopOn } };
  }
  if (op === 'month' || op === 'months') {
    const months = num(parts[1]) ?? 1;
    const stopOn = parseStopFlags(parts.slice(1));
    return { kind: 'cmd', command: { cmd: 'step', months, stopOn } };
  }

  if (op === 'inspect' || op === 'i') {
    const x = num(parts[1]);
    const y = num(parts[2]);
    if (x === null || y === null) return { kind: 'error', message: 'Usage: inspect <x> <y>' };
    return { kind: 'cmd', command: { cmd: 'inspect', x, y } };
  }

  if (op === 'affordable' || op === 'covenant') {
    const x = num(parts[1]);
    const y = num(parts[2]);
    if (x === null || y === null) return { kind: 'error', message: 'Usage: affordable <x> <y>' };
    return { kind: 'cmd', command: { cmd: 'affordable', x, y } };
  }

  if (op === 'build' || op === 'place') {
    const tool = parts[1] as Exclude<ToolId, 'none'>;
    const x = num(parts[2]);
    const y = num(parts[3]);
    if (!tool || x === null || y === null) return { kind: 'error', message: 'Usage: build <tool> <x> <y>' };
    return { kind: 'cmd', command: { cmd: 'build', tool, x, y } };
  }

  if (op === 'rect') {
    const tool = parts[1] as Exclude<ToolId, 'none'>;
    const x1 = num(parts[2]);
    const y1 = num(parts[3]);
    const x2 = num(parts[4]);
    const y2 = num(parts[5]);
    if (!tool || x1 === null || y1 === null || x2 === null || y2 === null) {
      return { kind: 'error', message: 'Usage: rect <tool> <x1> <y1> <x2> <y2>' };
    }
    return { kind: 'cmd', command: { cmd: 'build_rect', tool, x1, y1, x2, y2 } };
  }

  if (op === 'line') {
    const tool = parts[1] as Exclude<ToolId, 'none'>;
    const x1 = num(parts[2]);
    const y1 = num(parts[3]);
    const x2 = num(parts[4]);
    const y2 = num(parts[5]);
    const axis = parts[6] === 'y' ? 'y' : 'x';
    if (!tool || x1 === null || y1 === null || x2 === null || y2 === null) {
      return { kind: 'error', message: 'Usage: line <tool> <x1> <y1> <x2> <y2> [x|y]' };
    }
    return { kind: 'cmd', command: { cmd: 'build_line', tool, x1, y1, x2, y2, axis } };
  }

  if (op === 'tax') {
    const zone = parts[1] as Exclude<ZoneType, 'none'>;
    const rate = num(parts[2]);
    if (!zone || rate === null) return { kind: 'error', message: 'Usage: tax <green_res|mixed_use|commercial_hub|eco_industry> <rate>' };
    return { kind: 'cmd', command: { cmd: 'tax', zone, rate } };
  }

  if (op === 'wealth-tax' || op === 'wealth_tax') {
    const tier = parts[1] as 'low' | 'mid' | 'high';
    const rate = num(parts[2]);
    if (!tier || rate === null) return { kind: 'error', message: 'Usage: wealth-tax <low|mid|high> <5..15>' };
    return { kind: 'cmd', command: { cmd: 'wealth_tax', tier, rate } };
  }

  if (op === 'funding') {
    const dept = parts[1] as 'transit' | 'civic';
    const pct = num(parts[2]);
    if ((dept !== 'transit' && dept !== 'civic') || pct === null) {
      return { kind: 'error', message: 'Usage: funding <transit|civic> <50..120>' };
    }
    return { kind: 'cmd', command: { cmd: 'funding', dept, pct } };
  }

  if (op === 'diff' || op === 'difficulty') {
    const difficulty = parts[1] as FiscalDifficulty;
    if (!difficulty) return { kind: 'error', message: 'Usage: diff <cozy|standard|veteran>' };
    return { kind: 'cmd', command: { cmd: 'difficulty', difficulty } };
  }

  if (op === 'sandbox') {
    const enabled = parts[1] === 'on' || parts[1] === 'true' || parts[1] === '1';
    return { kind: 'cmd', command: { cmd: 'sandbox', enabled } };
  }

  if (op === 'ord' || op === 'ordinance') {
    const id = parts[1] as OrdinanceId;
    if (!id) return { kind: 'error', message: 'Usage: ord <ordinance_id> [on|off]' };
    const enabled = parts[2] === undefined ? undefined : parts[2] === 'on' || parts[2] === 'true';
    return { kind: 'cmd', command: { cmd: 'ordinance', id, enabled } };
  }

  if (op === 'trade') {
    const id = parts[1] as TradeContractId;
    if (!id) return { kind: 'error', message: 'Usage: trade <power_export|eco_freight|flood_mutual_aid|rail_pact> [on|off]' };
    const enabled = parts[2] === undefined ? undefined : parts[2] === 'on' || parts[2] === 'true';
    return { kind: 'cmd', command: { cmd: 'trade', id, enabled } };
  }

  if (op === 'bond') {
    const action = parts[1] as 'issue' | 'repay';
    if (action !== 'issue' && action !== 'repay') return { kind: 'error', message: 'Usage: bond <issue|repay>' };
    return { kind: 'cmd', command: { cmd: 'bond', action } };
  }

  if (op === 'dilemma') {
    const c = num(parts[1]);
    if (c !== 0 && c !== 1) return { kind: 'error', message: 'Usage: dilemma <0|1>' };
    return { kind: 'cmd', command: { cmd: 'dilemma', choice: c } };
  }

  if (op === 'dismiss' || op === 'dismiss_report') {
    return { kind: 'cmd', command: { cmd: 'dismiss_report' } };
  }

  if (op === 'emergency') {
    const kind = parts[1] as EmergencyDispatchId;
    if (!kind) return { kind: 'error', message: 'Usage: emergency <cooling_shelters|flood_pumps|battery_boost>' };
    return { kind: 'cmd', command: { cmd: 'emergency', kind } };
  }

  if (op === 'weather') {
    const event = parts[1] as ClimateEventType;
    const hours = num(parts[2]) ?? 24;
    if (!event) return { kind: 'error', message: 'Usage: weather <clear|heatwave|cloudburst|storm_surge> [hours]' };
    return { kind: 'cmd', command: { cmd: 'weather', event, hours } };
  }

  if (op === 'parcel') {
    const px = num(parts[1]);
    const py = num(parts[2]);
    if (px === null || py === null) return { kind: 'error', message: 'Usage: parcel <0..2> <0..2>' };
    return { kind: 'cmd', command: { cmd: 'buy_parcel', px, py } };
  }

  if (op === 'new') {
    const preset = (parts[1] ?? 'demo_city') as MapPresetId;
    const sizeRaw = num(parts[2]);
    const size: 32 | 48 | 64 =
      sizeRaw === 64 ? 64 : sizeRaw === 48 ? 48 : sizeRaw === 32 ? 32 : preset === 'demo_city' ? 32 : 64;
    const diffCandidate = parts[3] && !parts[3].startsWith('--') ? (parts[3] as FiscalDifficulty) : 'standard';
    const terraform = parts.some((p) => p.toLowerCase() === '--terraform');
    return { kind: 'cmd', command: { cmd: 'new', preset, size, difficulty: diffCandidate, terraform } };
  }

  if (op === 'scenario') {
    const id = parts[1] as ScenarioId;
    if (!id) return { kind: 'error', message: 'Usage: scenario <harbor_surge|heat_dome|transit_miracle>' };
    return { kind: 'cmd', command: { cmd: 'scenario', id } };
  }

  if (op === 'save') {
    const file = parts[1];
    if (!file) return { kind: 'error', message: 'Usage: save <filepath.json>' };
    return { kind: 'save_file', path: file };
  }

  if (op === 'load') {
    const file = parts[1];
    if (!file) return { kind: 'error', message: 'Usage: load <filepath.json>' };
    return { kind: 'load_file', path: file };
  }

  return { kind: 'error', message: `Unknown command "${op}". Type "help" for commands.` };
}

export const REPL_HELP_TEXT = `Canopy 2000 Headless Commands:
  status | map [diorama|elevation|thermal|stormwater|reach|land_value|wealth|traffic] [x y w h]
  budget | advisors | tools | inspect <x> <y> | affordable <x> <y>
  step [ticks] | day [days] | month [months] [--stop-on-dilemma|--stop-on-deficit|--stop-on-disaster|--stop-on-milestone|--stop-on-receivership|--stop-on-report]
  build <tool> <x> <y> | rect <tool> <x1> <y1> <x2> <y2> | line <tool> <x1> <y1> <x2> <y2> [x|y]
  tax <zone> <5..15> | wealth-tax <low|mid|high> <5..15> | funding <transit|civic> <50..120> | diff <cozy|standard|veteran>
  ord <id> [on|off] | trade <id> [on|off] | bond <issue|repay> | parcel <px> <py> | found
  dilemma <0|1> | dismiss | emergency <cooling_shelters|flood_pumps|battery_boost> | weather <event> [hours]
  undo | redo | new <preset> [32|48] [diff] [--terraform] | scenario <id>
  save <file.json> | load <file.json> | help | quit
  (Raw JSON commands like {"cmd":"observe"} are also accepted directly.)`;
