import { describe, expect, it } from 'vitest';
import {
  HeadlessSession,
  executeCommand,
  parseReplLine,
  renderAsciiMap,
  renderBudgetSummary,
  renderStatusSummary,
  type AsciiMapLens,
} from '../index';

describe('Canopy 2000 Headless Kit', () => {
  it('runs a full deterministic fresh-city session with line/rect builds, undo/redo, stepping, and save JSON round-trip', () => {
    const session = HeadlessSession.fromPreset('river_delta', {
      seed: 1337,
      size: 32,
      difficulty: 'standard',
    });

    const startObs = session.getObservation();
    expect(startObs.size).toBe(32);
    expect(startObs.difficulty).toBe('standard');
    expect(startObs.metrics.treasury).toBe(3400);

    // Find a flat land patch to build a starter street + mixed-use corridor
    let buildX = 14;
    let buildY = 14;
    for (let y = 8; y < 22; y++) {
      for (let x = 8; x < 22; x++) {
        const check = session.validate(x, y, 'complete_street');
        const checkRight = session.validate(x + 3, y, 'complete_street');
        const checkZone = session.validate(x, y - 1, 'mixed_use');
        if (check.valid && checkRight.valid && checkZone.valid) {
          buildX = x;
          buildY = y;
          break;
        }
      }
    }

    const lineRes = session.buildLine(buildX, buildY, buildX + 3, buildY, 'complete_street');
    expect(lineRes.ok).toBe(true);
    expect(lineRes.affectedTiles).toBeGreaterThanOrEqual(1);

    const rectRes = session.buildRect(buildX, buildY - 1, buildX + 2, buildY - 1, 'mixed_use');
    expect(rectRes.ok).toBe(true);

    // Undo and redo restore exact treasury & tile state
    const treasuryAfterRect = session.world.metrics.treasury;
    expect(session.undo().ok).toBe(true);
    expect(session.world.metrics.treasury).toBeGreaterThan(treasuryAfterRect);
    expect(session.redo().ok).toBe(true);
    expect(session.world.metrics.treasury).toBe(treasuryAfterRect);

    // Step 6 days (past first payday) and verify observation, spatial grids, and tile inspection
    const stepSum = session.stepDays(6);
    expect(stepSum.ticksAdvanced).toBe(72);
    expect(stepSum.clock.day).toBe(7);

    const elevGrid = session.getSpatialGrid('elevation');
    expect(elevGrid.values.length).toBe(32 * 32);

    const insp = session.inspectTile(buildX, buildY);
    expect(insp).not.toBeNull();
    expect(insp!.tile.network).toBe('complete_street');

    // Save JSON round-trip preserves exact difficulty, clock, and treasury
    const saveJson = session.toSaveJson();
    const restored = HeadlessSession.fromSaveJson(saveJson);
    expect(restored.world.difficulty).toBe('standard');
    expect(restored.world.clock.tick).toBe(session.world.clock.tick);
    expect(restored.world.metrics.treasury).toBe(session.world.metrics.treasury);
  });

  it('renders ASCII maps across all 7 lenses plus status and budget summaries', () => {
    const session = HeadlessSession.fromPreset('demo_city', { difficulty: 'veteran' });
    const lenses: AsciiMapLens[] = [
      'diorama',
      'elevation',
      'thermal',
      'stormwater',
      'reach',
      'land_value',
      'traffic',
    ];
    for (const lens of lenses) {
      const ascii = renderAsciiMap(session.world, { lens, color: false });
      const lines = ascii.split('\n');
      // 2 ruler header rows + 32 map rows + 1 legend row = 35 lines
      expect(lines.length).toBe(35);
    }

    const status = renderStatusSummary(session, false);
    expect(status).toContain('Veridia Bay');
    expect(status).toContain('Veteran');

    const budget = renderBudgetSummary(session);
    expect(budget).toContain('Municipal Budget (Veteran)');
    expect(budget).toContain('Storm Repairs');
  });

  it('executes JSON agent commands and parses REPL lines cleanly', () => {
    let session = HeadlessSession.fromPreset('demo_city', { difficulty: 'standard' });

    // Human REPL parsing -> executeCommand
    const parsedDiff = parseReplLine('diff veteran', false);
    expect(parsedDiff.kind).toBe('cmd');
    if (parsedDiff.kind === 'cmd') {
      const res = executeCommand(session, parsedDiff.command);
      expect(res.ok).toBe(true);
      expect(session.world.difficulty).toBe('veteran');
    }

    // Raw JSON command accepted by parseReplLine
    const parsedJson = parseReplLine('{"cmd":"bond","action":"issue"}', false);
    expect(parsedJson.kind).toBe('cmd');
    if (parsedJson.kind === 'cmd') {
      const tBefore = session.world.metrics.treasury;
      const res = executeCommand(session, parsedJson.command);
      expect(res.ok).toBe(true);
      expect(session.world.metrics.treasury).toBe(tBefore + 2500);
    }

    // Scenario switch returns replacement session cleanly
    const scenRes = executeCommand(session, { cmd: 'scenario', id: 'harbor_surge' });
    expect(scenRes.ok).toBe(true);
    expect(scenRes.session).toBeDefined();
    session = scenRes.session!;
    expect(session.world.scenario?.id).toBe('harbor_surge');

    // Catalog returns tools, ordinances, scenarios, difficulties
    const catRes = executeCommand(session, { cmd: 'catalog' });
    expect(catRes.ok).toBe(true);
    const catData = catRes.data as { tools: unknown[]; scenarios: unknown[] };
    expect(catData.tools.length).toBeGreaterThan(20);
    expect(catData.scenarios.length).toBe(3);

    // Invalid commands return clean errors
    const bad = parseReplLine('build complete_street abc def', false);
    expect(bad.kind).toBe('error');
  });

  it('supports cropped ASCII viewport maps, stopOn conditional stepping, and pre-founding terraformMode CLI flow', () => {
    const tf = HeadlessSession.fromPreset('coastal_bay', {
      seed: 707,
      size: 48,
      difficulty: 'standard',
      terraformMode: true,
    });
    expect(tf.world.terraformMode).toBe(true);
    expect(renderStatusSummary(tf, false)).toContain('Terraform §0');

    // Cropped ASCII map: 10x8 viewport -> 2 ruler header rows + 8 map rows + 1 legend row = 11 lines
    const mapCmd = parseReplLine('map elevation 16 16 10 8', false);
    expect(mapCmd.kind).toBe('cmd');
    if (mapCmd.kind === 'cmd') {
      const mapRes = executeCommand(tf, mapCmd.command);
      expect(mapRes.ok).toBe(true);
      const mapLines = (mapRes.text ?? '').split('\n');
      expect(mapLines.length).toBe(11);
      expect(mapLines[mapLines.length - 1]).toContain('region (16,16) 10x8');
    }

    // Free terraforming outside the center owned parcel works during terraformMode
    const treasuryStart = tf.world.metrics.treasury;
    const elevBefore = tf.world.elevation[2 * 48 + 2];
    const raiseRes = executeCommand(tf, { cmd: 'build', tool: 'raise_terrain', x: 2, y: 2 });
    expect(raiseRes.ok).toBe(true);
    expect(tf.world.metrics.treasury).toBe(treasuryStart);
    expect(tf.world.elevation[2 * 48 + 2]).toBe(Math.min(5, elevBefore + 1));

    // "found" command exits terraformMode cleanly
    const foundParsed = parseReplLine('found', false);
    expect(foundParsed.kind).toBe('cmd');
    if (foundParsed.kind === 'cmd') {
      const foundRes = executeCommand(tf, foundParsed.command);
      expect(foundRes.ok).toBe(true);
      expect(tf.world.terraformMode).toBe(false);
    }

    // Conditional stepping parses --stop-on-* flags and stops immediately when triggered
    const demo = HeadlessSession.fromPreset('demo_city', { difficulty: 'standard' });
    const parsedStep = parseReplLine('day 15 --stop-on-dilemma --stop-on-deficit', false);
    expect(parsedStep.kind).toBe('cmd');
    if (parsedStep.kind === 'cmd') {
      expect(parsedStep.command.cmd).toBe('step');
      const res = executeCommand(demo, parsedStep.command);
      expect(res.ok).toBe(true);
      const data = res.data as { stoppedReason?: string; ticksAdvanced: number };
      expect(data.stoppedReason).toBe('dilemma');
      expect(data.ticksAdvanced).toBeLessThan(15 * 12);
    }
  });

  it('refreshes Land Value immediately on load, prevents accidental infra overwrite, fixes --stop-on-deficit, and shows accurate max zone tier', () => {
    const demo = HeadlessSession.fromPreset('demo_city', { difficulty: 'standard' });
    const reloaded = HeadlessSession.fromSaveJson(demo.toSaveJson());
    // Tile (15,15) / surrounding Veridia Core blocks must show real computed Land Value immediately on load (not stale 50)
    const inspCore = reloaded.inspectTile(15, 16);
    expect(inspCore).not.toBeNull();
    expect(inspCore!.landValue).toBeGreaterThan(55);

    // Inspecting a green_res tile shows accurate Tier X/3 (not hardcoded /4)
    let resX = -1;
    let resY = -1;
    for (let y = 0; y < reloaded.world.size; y++) {
      for (let x = 0; x < reloaded.world.size; x++) {
        if (reloaded.world.tiles[y * reloaded.world.size + x].zone === 'green_res') {
          resX = x;
          resY = y;
          break;
        }
      }
      if (resX >= 0) break;
    }
    expect(resX).toBeGreaterThanOrEqual(0);
    const inspCmd = executeCommand(reloaded, { cmd: 'inspect', x: resX, y: resY });
    expect(inspCmd.ok).toBe(true);
    expect(inspCmd.text).toContain('/3');

    // Fresh map with positive treasury (§3,400) does NOT halt on Tick 1 under --stop-on-deficit
    const fresh = HeadlessSession.fromPreset('river_delta', { seed: 2026, size: 32, difficulty: 'standard' });
    const stepSum = fresh.step(6, { stopOn: ['deficit'] });
    expect(stepSum.stoppedReason).toBeNull();
    expect(stepSum.ticksAdvanced).toBe(6);

    // Infra overwrite guard protects starter Wind Turbine from being overwritten by a Sponge Park without bulldoze
    let windX = -1;
    let windY = -1;
    for (let y = 0; y < fresh.world.size; y++) {
      for (let x = 0; x < fresh.world.size; x++) {
        if (fresh.world.tiles[y * fresh.world.size + x].infra === 'wind_turbine') {
          windX = x;
          windY = y;
          break;
        }
      }
      if (windX >= 0) break;
    }
    expect(windX).toBeGreaterThanOrEqual(0);
    const overwriteAttempt = fresh.build(windX, windY, 'sponge_park');
    expect(overwriteAttempt.ok).toBe(false);
    expect(overwriteAttempt.message).toContain('Wind Turbine');
    expect(fresh.world.tiles[windY * fresh.world.size + windX].infra).toBe('wind_turbine');

    // Partial-build feedback reports placed/attempted tiles and stop reason when funds run out mid-line
    let buildY = 16;
    for (let y = 12; y <= 20; y++) {
      let okRow = true;
      for (let x = 12; x <= 17; x++) {
        if (!fresh.validate(x, y, 'complete_street').valid) {
          okRow = false;
          break;
        }
      }
      if (okRow) {
        buildY = y;
        break;
      }
    }
    fresh.world.metrics.treasury = 70; // only enough for a couple complete_street tiles out of 6
    const partial = fresh.buildLine(12, buildY, 17, buildY, 'complete_street');
    expect(partial.ok).toBe(true);
    expect(partial.affectedTiles).toBeGreaterThanOrEqual(1);
    expect(partial.affectedTiles).toBeLessThan(6);
    expect(partial.message).toContain(`${partial.affectedTiles}/6`);
    expect(partial.message).toContain('partial:');
    expect(partial.message).toContain('Insufficient funds');

    // dismissReport() clears unread Annual Report Card cleanly via API & CLI command
    reloaded.world.unreadReport = {
      year: 2026,
      grade: 'A',
      population: 320,
      popDelta: 50,
      treasury: 4200,
      treasuryDelta: 600,
      greenModePct: 86,
      cleanEnergyPct: 100,
      resilienceScore: 84,
      activeNeighbors: ['Solara Port'],
      highlight: 'Strong transit year',
    };
    const dismissParsed = parseReplLine('dismiss', false);
    expect(dismissParsed.kind).toBe('cmd');
    if (dismissParsed.kind === 'cmd') {
      const dismissRes = executeCommand(reloaded, dismissParsed.command);
      expect(dismissRes.ok).toBe(true);
      expect(dismissRes.message).toContain('Dismissed Year 2026');
      expect(reloaded.world.unreadReport).toBeNull();
    }
  });

  it('supports SC4 social classes, wealth ASCII lens, affordable covenant toggle, and wealth-tax brackets via Headless CLI', () => {
    const demo = HeadlessSession.fromPreset('demo_city', { difficulty: 'standard' });
    const obs = demo.getObservation();
    expect(obs.metrics.wealthPop.low).toBeGreaterThan(0);
    expect(obs.metrics.wealthPop.mid).toBeGreaterThan(0);
    expect(obs.metrics.wealthPop.high).toBeGreaterThan(0);
    expect(obs.metrics.affordabilityScore).toBeGreaterThanOrEqual(55);

    // Status output includes Social Class counts & Affordability
    const statusRes = executeCommand(demo, { cmd: 'status' });
    expect(statusRes.ok).toBe(true);
    expect(statusRes.text).toContain('Classes: §');
    expect(statusRes.text).toContain('Affordability:');

    // ASCII wealth map renders wealth tiers & legend
    const mapParsed = parseReplLine('map wealth', false);
    expect(mapParsed.kind).toBe('cmd');
    if (mapParsed.kind === 'cmd') {
      const mapRes = executeCommand(demo, mapParsed.command);
      expect(mapRes.ok).toBe(true);
      expect(mapRes.text).toContain('Lens: wealth');
      expect(mapRes.text).toMatch(/[123]/);
    }

    // Find a residential tile and toggle Affordable Covenant via REPL command
    let resX = -1;
    let resY = -1;
    for (let y = 0; y < demo.world.size; y++) {
      for (let x = 0; x < demo.world.size; x++) {
        const t = demo.world.tiles[y * demo.world.size + x];
        if ((t.zone === 'green_res' || t.zone === 'mixed_use') && t.tier > 0 && t.wealth !== 1) {
          resX = x;
          resY = y;
          break;
        }
      }
      if (resX >= 0) break;
    }
    expect(resX).toBeGreaterThanOrEqual(0);

    const affParsed = parseReplLine(`affordable ${resX} ${resY}`, false);
    expect(affParsed.kind).toBe('cmd');
    if (affParsed.kind === 'cmd') {
      const affRes = executeCommand(demo, affParsed.command);
      expect(affRes.ok).toBe(true);
      expect(affRes.message).toContain('Affordable (§) Covenant');
    }
    const insp = executeCommand(demo, { cmd: 'inspect', x: resX, y: resY });
    expect(insp.ok).toBe(true);
    expect(insp.text).toContain('AffordableLock');
    expect(demo.world.tiles[resY * demo.world.size + resX].wealth).toBe(1);

    // Adjust wealth-tax bracket via REPL and verify revenue response
    const incomeBefore = demo.getObservation().metrics.monthlyIncome;
    const taxParsed = parseReplLine('wealth-tax high 13', false);
    expect(taxParsed.kind).toBe('cmd');
    if (taxParsed.kind === 'cmd') {
      const taxRes = executeCommand(demo, taxParsed.command);
      expect(taxRes.ok).toBe(true);
      expect(taxRes.message).toContain('13%');
    }
    expect(demo.getObservation().metrics.wealthTaxRates.high).toBe(13);
    expect(demo.getObservation().metrics.monthlyIncome).toBeGreaterThan(incomeBefore);

    // Drag-paint affordable_covenant brush via HeadlessSession.buildRect (unlock & relock)
    const brushUnlock = demo.buildRect(resX, resY, resX, resY, 'affordable_covenant', { affordableLockValue: false });
    expect(brushUnlock.ok).toBe(true);
    expect(demo.world.tiles[resY * demo.world.size + resX].affordableLock).toBe(false);
    const brushRelock = demo.buildRect(resX, resY, resX, resY, 'affordable_covenant', { affordableLockValue: true });
    expect(brushRelock.ok).toBe(true);
    expect(demo.world.tiles[resY * demo.world.size + resX].affordableLock).toBe(true);
  });
});
