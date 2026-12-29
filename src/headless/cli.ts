#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import process from 'node:process';
import type {
  ClimateEventType,
  FiscalDifficulty,
  MapPresetId,
  ScenarioId,
} from '../sim/types';
import { HeadlessSession, type StepStopCondition } from './HeadlessSession';
import { renderAsciiMap, renderStatusSummary, type AsciiMapLens } from './asciiRenderer';
import { executeCommand, parseReplLine, REPL_HELP_TEXT, type HeadlessCommand } from './protocol';

interface CliArgs {
  preset: MapPresetId;
  scenario?: ScenarioId;
  loadFile?: string;
  saveFile?: string;
  scriptFile?: string;
  seed: number;
  size?: 32 | 48 | 64;
  difficulty: FiscalDifficulty;
  sandbox?: boolean;
  allParcels?: boolean;
  terraform?: boolean;
  ticks?: number;
  days?: number;
  months?: number;
  stopOn: StepStopCondition[];
  weather?: ClimateEventType;
  lens: AsciiMapLens;
  region?: { x: number; y: number; w: number; h: number };
  agent: boolean;
  json: boolean;
  color: boolean;
  help: boolean;
}

const CLI_USAGE = `Canopy 2000 — Headless Simulator, Terminal CLI & JSON Agent Runner

Usage:
  npm run headless -- [options]
  node dist-headless/cli.mjs [options]

Modes:
  (default)             Interactive terminal REPL with ASCII/ANSI map
  --ticks N / --days N / --months N
                        Run deterministic batch simulation and print final report
  --script <file>       Execute commands (REPL or NDJSON) from a file before stepping
  --agent               Streaming NDJSON mode (reads JSON commands on stdin, writes JSON responses on stdout)

Options:
  --preset <id>         demo_city | river_delta | coastal_bay | twin_ridge (default: demo_city)
  --scenario <id>       harbor_surge | heat_dome | transit_miracle
  --load <file.json>    Load a Canopy 2000 v1/v2 save JSON file (100% compatible with browser saves)
  --save <file.json>    Write final world state to a save JSON file
  --size <32|48|64>     Map size for fresh presets (default: 64)
  --seed <number>       Deterministic PRNG seed (default: 2042)
  --difficulty <id>     cozy | standard | veteran (default: standard)
  --sandbox             Enable Sandbox Mode (all tools & free expansion)
  --all-parcels         Unlock all 3x3 expansion parcels on 48x48/64x64 maps
  --terraform           Start fresh map in Pre-Founding Terrain Sculptor (§0 free Raise/Lower)
  --weather <event>     Trigger weather at start: clear | heatwave | cloudburst | storm_surge
  --lens <name>         Map lens: diorama | elevation | thermal | stormwater | reach | land_value | traffic
  --region <x,y,w,h>    Crop ASCII map output to a viewport region (great for 48x48/64x64 maps)
  --stop-on-dilemma     Pause batch step when a Mayor's Desk Dilemma arrives
  --stop-on-deficit     Pause batch step when treasury or cashflow goes negative
  --stop-on-receivership Pause batch step if city enters Municipal Receivership
  --stop-on-disaster    Pause batch step when a weather disaster starts
  --stop-on-milestone   Pause batch step when a Milestone Tier or Landmark unlocks
  --stop-on-report      Pause batch step when an Annual Climate Report Card is published
  --json                Output pure JSON in batch mode
  --no-color            Disable ANSI colors in ASCII maps
  -h, --help            Show this help message`;

function parseRegionFlag(raw: string | undefined): { x: number; y: number; w: number; h: number } | undefined {
  if (!raw) return undefined;
  const nums = raw.split(',').map((s) => Number(s.trim()));
  if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) return undefined;
  return { x: nums[0], y: nums[1], w: nums[2], h: nums[3] };
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    preset: 'demo_city',
    seed: 2042,
    difficulty: 'standard',
    stopOn: [],
    lens: 'diorama',
    agent: false,
    json: false,
    color: Boolean(process.stdout.isTTY),
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const next = () => argv[++i];
    switch (flag) {
      case '-h':
      case '--help':
        args.help = true;
        break;
      case '--preset':
        args.preset = next() as MapPresetId;
        break;
      case '--scenario':
        args.scenario = next() as ScenarioId;
        break;
      case '--load':
        args.loadFile = next();
        break;
      case '--save':
        args.saveFile = next();
        break;
      case '--script':
        args.scriptFile = next();
        break;
      case '--seed':
        args.seed = Number(next()) || 2042;
        break;
      case '--size': {
        const s = Number(next());
        args.size = s === 64 ? 64 : s === 48 ? 48 : 32;
        break;
      }
      case '--difficulty':
      case '--diff':
        args.difficulty = next() as FiscalDifficulty;
        break;
      case '--sandbox':
        args.sandbox = true;
        break;
      case '--all-parcels':
        args.allParcels = true;
        break;
      case '--terraform':
        args.terraform = true;
        break;
      case '--ticks':
        args.ticks = Number(next()) || 0;
        break;
      case '--days':
        args.days = Number(next()) || 0;
        break;
      case '--months':
        args.months = Number(next()) || 0;
        break;
      case '--stop-on-dilemma':
        args.stopOn.push('dilemma');
        break;
      case '--stop-on-deficit':
        args.stopOn.push('deficit');
        break;
      case '--stop-on-receivership':
        args.stopOn.push('receivership');
        break;
      case '--stop-on-disaster':
        args.stopOn.push('disaster');
        break;
      case '--stop-on-milestone':
        args.stopOn.push('milestone');
        break;
      case '--stop-on-report':
        args.stopOn.push('report');
        break;
      case '--weather':
        args.weather = next() as ClimateEventType;
        break;
      case '--lens':
        args.lens = next() as AsciiMapLens;
        break;
      case '--region':
        args.region = parseRegionFlag(next());
        break;
      case '--agent':
      case '--stdio':
        args.agent = true;
        break;
      case '--json':
        args.json = true;
        break;
      case '--no-color':
        args.color = false;
        break;
      case '--color':
        args.color = true;
        break;
    }
  }
  return args;
}

function initSession(args: CliArgs): HeadlessSession {
  let session: HeadlessSession;
  if (args.loadFile) {
    const raw = readFileSync(args.loadFile, 'utf8');
    session = HeadlessSession.fromSaveJson(raw);
  } else if (args.scenario) {
    session = HeadlessSession.fromScenario(args.scenario);
  } else {
    session = HeadlessSession.fromPreset(args.preset, {
      seed: args.seed,
      size: args.size,
      difficulty: args.difficulty,
      sandboxMode: args.sandbox,
      allParcelsOpen: args.allParcels,
      terraformMode: args.terraform,
    });
  }
  if (args.weather) {
    session.triggerWeather(args.weather, 24);
  }
  return session;
}

function runAgentServer(initialSession: HeadlessSession): void {
  let session = initialSession;
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

  // Emit initial ready handshake with observation
  process.stdout.write(
    `${JSON.stringify({ ok: true, cmd: 'ready', data: session.getObservation() })}\n`
  );

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const cmd = JSON.parse(trimmed) as HeadlessCommand;
      const res = executeCommand(session, cmd);
      if (res.session) {
        session = res.session;
      }
      const { session: _drop, ...payload } = res;
      process.stdout.write(`${JSON.stringify(payload)}\n`);
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({
          ok: false,
          cmd: 'error',
          message: err instanceof Error ? err.message : String(err),
        })}\n`
      );
    }
  });
}

function runBatch(initialSession: HeadlessSession, args: CliArgs): void {
  let session = initialSession;
  const scriptLog: Array<{ line: string; ok: boolean; message?: string; text?: string }> = [];

  if (args.scriptFile) {
    const lines = readFileSync(args.scriptFile, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parsed = parseReplLine(trimmed, false);
      if (parsed.kind === 'cmd') {
        const res = executeCommand(session, parsed.command);
        if (res.session) session = res.session;
        scriptLog.push({ line: trimmed, ok: res.ok, message: res.message, text: res.text });
      } else if (parsed.kind === 'error') {
        scriptLog.push({ line: trimmed, ok: false, message: parsed.message });
      }
    }
  }

  const stepOpts = args.stopOn.length > 0 ? { stopOn: args.stopOn } : undefined;
  let stepResult = null;
  if (args.months && args.months > 0) {
    stepResult = session.stepMonths(args.months, stepOpts);
  } else if (args.days && args.days > 0) {
    stepResult = session.stepDays(args.days, stepOpts);
  } else if (args.ticks && args.ticks > 0) {
    stepResult = session.step(args.ticks, stepOpts);
  }

  if (args.saveFile) {
    writeFileSync(args.saveFile, session.toSaveJson(), 'utf8');
  }

  if (args.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: true,
          step: stepResult,
          scriptSteps: scriptLog.length > 0 ? scriptLog : undefined,
          observation: session.getObservation(),
        },
        null,
        2
      )}\n`
    );
    return;
  }

  const failedSteps = scriptLog.filter((s) => !s.ok);
  if (failedSteps.length > 0) {
    for (const f of failedSteps) {
      process.stderr.write(`Script warning: "${f.line}" -> ${f.message ?? 'failed'}\n`);
    }
  }
  if (stepResult?.stoppedReason) {
    process.stdout.write(`Stopped early after ${stepResult.ticksAdvanced} ticks (trigger: ${stepResult.stoppedReason})\n`);
  }
  process.stdout.write(`${renderStatusSummary(session, args.color)}\n\n`);
  process.stdout.write(
    `${renderAsciiMap(session.world, { lens: args.lens, color: args.color, region: args.region })}\n`
  );
  if (args.saveFile) {
    process.stdout.write(`\nSaved world JSON to ${args.saveFile}\n`);
  }
}

function runRepl(initialSession: HeadlessSession, args: CliArgs): void {
  let session = initialSession;
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: 'canopy> ',
  });

  process.stdout.write(`${renderStatusSummary(session, args.color)}\n\n`);
  process.stdout.write(`${renderAsciiMap(session.world, { lens: args.lens, color: args.color, region: args.region })}\n`);
  process.stdout.write('\nType "help" for commands, or "quit" to exit.\n');
  rl.prompt();

  rl.on('line', (line) => {
    const parsed = parseReplLine(line, args.color);
    if (parsed.kind === 'empty') {
      rl.prompt();
      return;
    }
    if (parsed.kind === 'quit') {
      rl.close();
      return;
    }
    if (parsed.kind === 'help') {
      process.stdout.write(`${REPL_HELP_TEXT}\n`);
      rl.prompt();
      return;
    }
    if (parsed.kind === 'error') {
      process.stdout.write(`Error: ${parsed.message}\n`);
      rl.prompt();
      return;
    }
    if (parsed.kind === 'save_file') {
      try {
        writeFileSync(parsed.path, session.toSaveJson(), 'utf8');
        process.stdout.write(`Saved ${session.world.cityName} to ${parsed.path}\n`);
      } catch (err) {
        process.stdout.write(`Save failed: ${err instanceof Error ? err.message : String(err)}\n`);
      }
      rl.prompt();
      return;
    }
    if (parsed.kind === 'load_file') {
      try {
        session = HeadlessSession.fromSaveJson(readFileSync(parsed.path, 'utf8'));
        process.stdout.write(`Loaded ${session.world.cityName} from ${parsed.path}\n`);
        process.stdout.write(`${renderStatusSummary(session, args.color)}\n`);
      } catch (err) {
        process.stdout.write(`Load failed: ${err instanceof Error ? err.message : String(err)}\n`);
      }
      rl.prompt();
      return;
    }

    const res = executeCommand(session, parsed.command);
    if (res.session) {
      session = res.session;
    }
    if (res.text) {
      process.stdout.write(`${res.text}\n`);
    } else if (res.message) {
      process.stdout.write(`${res.ok ? '' : 'Error: '}${res.message}\n`);
    } else if (res.data !== undefined) {
      process.stdout.write(`${JSON.stringify(res.data, null, 2)}\n`);
    }
    rl.prompt();
  });
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write(`${CLI_USAGE}\n`);
    return;
  }

  const session = initSession(args);
  if (args.agent) {
    runAgentServer(session);
  } else if (
    args.ticks !== undefined ||
    args.days !== undefined ||
    args.months !== undefined ||
    args.scriptFile !== undefined ||
    args.json
  ) {
    runBatch(session, args);
  } else {
    runRepl(session, args);
  }
}

main();
