import { useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardCheck,
  Expand,
  MailWarning,
  PauseCircle,
  PlayCircle,
  Trophy,
  Video,
  X,
} from 'lucide-react';
import { DIFFICULTY_PROFILES, ORDINANCE_CATALOG } from '../sim/types';
import { getParcelPrice } from '../sim/world';
import { getEmergencyActionCost } from '../sim/systems/events';
import { useGameStore } from '../state/gameStore';

const SECTOR_NAMES = [
  ['North-West', 'North', 'North-East'],
  ['West', 'Central', 'East'],
  ['South-West', 'South', 'South-East'],
];

interface MayorDeskOverlayProps {
  onStopFollow: () => void;
  onCycleFollow: (dir: 1 | -1) => void;
}

export function MayorDeskOverlay({ onStopFollow, onCycleFollow }: MayorDeskOverlayProps) {
  const world = useGameStore((s) => s.world);
  const autoPauseAlerts = useGameStore((s) => s.autoPauseAlerts);
  const followingAgent = useGameStore((s) => s.followingAgent);
  const pendingParcelBuy = useGameStore((s) => s.pendingParcelBuy);
  const chronicleNonce = useGameStore((s) => s.chronicleNonce);
  const drawerOpen = useGameStore((s) => s.drawerOpen);
  useGameStore((s) => s.version);

  const toggleAutoPauseAlerts = useGameStore((s) => s.toggleAutoPauseAlerts);
  const answerDilemma = useGameStore((s) => s.answerDilemma);
  const dismissAnnualReport = useGameStore((s) => s.dismissAnnualReport);
  const setPendingParcelBuy = useGameStore((s) => s.setPendingParcelBuy);
  const confirmBuyParcel = useGameStore((s) => s.confirmBuyParcel);
  const continueScenarioFreeplay = useGameStore((s) => s.continueScenarioFreeplay);
  const triggerEmergencyDispatch = useGameStore((s) => s.triggerEmergencyDispatch);
  const finishTerraform = useGameStore((s) => s.finishTerraform);
  const setActiveTool = useGameStore((s) => s.setTool);
  const openDrawer = useGameStore((s) => s.openDrawer);

  const [openPanel, setOpenPanel] = useState<'none' | 'dilemma' | 'report'>('none');

  useEffect(() => {
    if (chronicleNonce > 0) {
      setOpenPanel('report');
    }
  }, [chronicleNonce]);

  const dilemma = world.activeDilemma;
  const report = world.unreadReport;
  const scenario = world.scenario;

  const showCoolingDispatch = world.activeEvent === 'heatwave';
  const showPumpDispatch =
    world.activeEvent === 'cloudburst' ||
    world.activeEvent === 'storm_surge' ||
    world.metrics.floodedTiles > 0;
  const showGridDispatch = world.metrics.brownoutRatio > 0.05;
  const hasEmergency = showCoolingDispatch || showPumpDispatch || showGridDispatch;
  const inTerraform = Boolean(world.terraformMode);
  const fiscalAlert = world.fiscalStatus === 'receivership' || world.fiscalStatus === 'warning';
  const activeChallenge = world.activeChallenge && !world.activeChallenge.completed ? world.activeChallenge : null;

  const showDilemmaModal = openPanel === 'dilemma' && Boolean(dilemma);
  const showReportModal = openPanel === 'report' && Boolean(report);
  const showScenarioResult = scenario !== null && (scenario.status === 'won' || scenario.status === 'lost');
  const hasRibbonItems = Boolean(
    inTerraform ||
      fiscalAlert ||
      dilemma ||
      report ||
      hasEmergency ||
      (scenario && scenario.status === 'active') ||
      activeChallenge
  );

  const parcelPrice = getParcelPrice(world);
  const canAffordParcel = world.metrics.treasury >= parcelPrice;
  const sectorLabel = pendingParcelBuy
    ? `${SECTOR_NAMES[pendingParcelBuy.py]?.[pendingParcelBuy.px] ?? 'Outer'} Sector`
    : '';

  const holdDays = scenario ? (scenario.holdTicks / 12).toFixed(1) : '0.0';
  const reqDays = scenario ? Math.round(scenario.requiredHoldTicks / 12) : 3;

  const dispatchCooldown = world.emergencyCooldownHours ?? 0;
  const coolingCost = getEmergencyActionCost(world, 'cooling_shelters');
  const pumpCost = getEmergencyActionCost(world, 'flood_pumps');
  const gridCost = getEmergencyActionCost(world, 'battery_boost');

  return (
    <div className={`mayor-desk-stack ${drawerOpen ? 'drawer-shifted' : ''}`} aria-live="polite">
      {/* Non-blocking top ribbon for Terraform Mode, Fiscal Alerts, Scenario/Challenge tracker, Emergency Dispatch, Dilemma & Report */}
      {hasRibbonItems && (
        <div className="mayor-desk-bar">
          {inTerraform && (
            <div id="terraform-hud-pill" className="scenario-pill hud-panel">
              <div className="scenario-pill-head">
                <strong>Pre-Founding Terrain Sculptor (§0 Free)</strong>
                <div style={{ display: 'flex', gap: 4, marginLeft: 'auto' }}>
                  <button
                    id="btn-tf-raise"
                    className="cap-pill"
                    onClick={() => setActiveTool('raise_terrain')}
                  >
                    Raise §0
                  </button>
                  <button
                    id="btn-tf-lower"
                    className="cap-pill"
                    onClick={() => setActiveTool('lower_terrain')}
                  >
                    Lower §0
                  </button>
                  <button
                    id="btn-found-city"
                    className="cap-pill active"
                    onClick={() => finishTerraform()}
                  >
                    Found City ▶
                  </button>
                </div>
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--ink-secondary)' }}>
                Sculpt valleys, ridges, and harbors freely across the whole map — click Found City when ready.
              </div>
            </div>
          )}

          {fiscalAlert && (
            <button
              id="btn-fiscal-alert"
              className="desk-pill emergency"
              onClick={() => openDrawer('budget')}
              title="Open Municipal Budget to balance taxes, funding sliders, or Green Bonds"
            >
              <span>
                {world.fiscalStatus === 'receivership'
                  ? `⚠ Municipal Receivership (-§${Math.abs(world.metrics.treasury)}) · Open Budget`
                  : `⚠ Deficit Warning (Strike 1/2 · -§${Math.abs(world.metrics.treasury)}) · Open Budget`}
              </span>
            </button>
          )}

          {activeChallenge && !scenario && !hasEmergency && !inTerraform && (
            <div
              id="challenge-hud-pill"
              className="challenge-pill hud-panel"
              title={`${activeChallenge.partner}: ${activeChallenge.targetLabel}`}
            >
              <Trophy size={12} color="#0d9488" />
              <strong>{activeChallenge.title}</strong>
              <span className="challenge-pill-target">{activeChallenge.targetLabel}</span>
              <span className="mono" style={{ color: '#0f766e', fontSize: 10, fontWeight: 700 }}>
                {activeChallenge.progressTicks}/{activeChallenge.requiredTicks} · +§{activeChallenge.rewardFunds}
              </span>
            </div>
          )}

          {scenario && scenario.status === 'active' && (
            <div id="scenario-hud-pill" className="scenario-pill hud-panel">
              <div className="scenario-pill-head">
                <Trophy size={12} color="#d97706" />
                <strong>{scenario.title}</strong>
                <span className="mono" style={{ color: 'var(--ink-muted)', fontSize: 10 }}>
                  by Yr {scenario.deadlineYear}
                </span>
                {scenario.holdTicks > 0 && (
                  <span
                    className="mono"
                    style={{
                      marginLeft: 'auto',
                      fontSize: 10,
                      fontWeight: 700,
                      color: '#15803d',
                      background: '#dcfce7',
                      padding: '1px 6px',
                      borderRadius: 999,
                    }}
                  >
                    Hold {holdDays}/{reqDays}d
                  </span>
                )}
              </div>
              <div className="scenario-obj-row">
                {scenario.objectives.map((obj) => (
                  <span key={obj.id} className={`scenario-obj-chip ${obj.met ? 'met' : ''}`}>
                    {obj.met ? <CheckCircle2 size={10} /> : <Circle size={10} />}
                    {obj.label}: <strong className="mono">{obj.current}</strong> ({obj.target})
                  </span>
                ))}
              </div>
            </div>
          )}

          {showCoolingDispatch && (
            <button
              id="btn-dispatch-cooling"
              className="desk-pill emergency"
              disabled={dispatchCooldown > 0}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                triggerEmergencyDispatch('cooling_shelters');
              }}
              title={`Open Civic Cooling Shelters (-§${coolingCost}): -2.2°C citywide relief for 12h, trims heatwave & +8 Happiness`}
            >
              <span>
                {dispatchCooldown > 0
                  ? `❄ Cooling (${dispatchCooldown}h)`
                  : `❄ Cooling Shelters (-§${coolingCost})`}
              </span>
            </button>
          )}

          {showPumpDispatch && (
            <button
              id="btn-dispatch-pumps"
              className="desk-pill emergency-blue"
              disabled={dispatchCooldown > 0}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                triggerEmergencyDispatch('flood_pumps');
              }}
              title={`Deploy Mobile Flood Pumps (-§${pumpCost}): drains standing water, restores 30% sponge headroom, and actively pumps for 12h`}
            >
              <span>
                {(world.floodPumpReliefHours ?? 0) > 0
                  ? `💧 Pumping (${world.floodPumpReliefHours}h)`
                  : dispatchCooldown > 0
                    ? `💧 Pumps (${dispatchCooldown}h)`
                    : `💧 Flood Pumps (-§${pumpCost})`}
              </span>
            </button>
          )}

          {showGridDispatch && (
            <button
              id="btn-dispatch-grid"
              className="desk-pill emergency"
              disabled={dispatchCooldown > 0}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                triggerEmergencyDispatch('battery_boost');
              }}
              title={`Import Emergency Grid Reserve (-§${gridCost}): +350 MWh charge & clears brownouts immediately`}
            >
              <span>
                {dispatchCooldown > 0
                  ? `⚡ Grid (${dispatchCooldown}h)`
                  : `⚡ Grid Reserve (-§${gridCost})`}
              </span>
            </button>
          )}

          {dilemma && (
            <button
              id="btn-open-dilemma"
              className="desk-pill amber"
              onClick={() => setOpenPanel(openPanel === 'dilemma' ? 'none' : 'dilemma')}
            >
              <MailWarning size={13} />
              <span>Mayor&apos;s Desk: {dilemma.title}</span>
            </button>
          )}

          {report && (
            <button
              id="btn-open-report"
              className="desk-pill teal"
              onClick={() => setOpenPanel(openPanel === 'report' ? 'none' : 'report')}
            >
              <ClipboardCheck size={13} />
              <span>The Canopy Chronicle · Yr {report.year} (Grade {report.grade})</span>
            </button>
          )}

          {(dilemma || report) && (
            <button
              id="btn-autopause-toggle"
              className={`desk-pill subtle ${autoPauseAlerts ? 'on' : ''}`}
              onClick={toggleAutoPauseAlerts}
              title="Automatically pause the clock when a new Mayor's Desk petition or Year-End Report arrives"
            >
              {autoPauseAlerts ? <PauseCircle size={12} /> : <PlayCircle size={12} />}
              <span>Auto-Pause {autoPauseAlerts ? 'ON' : 'OFF'}</span>
            </button>
          )}
        </div>
      )}

      {/* Expanded Mayor's Desk Dilemma Card */}
      {showDilemmaModal && dilemma && (
        <section id="dilemma-modal" className="desk-card hud-panel" aria-label="Mayor's Desk Petition">
          <div className="desk-card-head">
            <div>
              <div className="desk-eyebrow">Mayor&apos;s Desk · {dilemma.sender}</div>
              <div className="desk-title">{dilemma.title}</div>
            </div>
            <button className="icon-btn" onClick={() => setOpenPanel('none')} title="Minimize to top bar" aria-label="Minimize Mayor's Desk petition">
              <X size={14} />
            </button>
          </div>
          <p className="desk-body">{dilemma.body}</p>
          <div className="desk-options">
            {dilemma.options.map((opt, idx) => {
              const ordSpec = opt.enableOrdinance
                ? ORDINANCE_CATALOG.find((o) => o.id === opt.enableOrdinance)
                : undefined;
              const upkeepMult = DIFFICULTY_PROFILES[world.difficulty ?? 'standard'].upkeepMult;
              const ongoingCost = ordSpec ? Math.round(ordSpec.monthlyCost * upkeepMult) : 0;
              return (
                <button
                  key={opt.label}
                  id={`btn-dilemma-${idx}`}
                  className="desk-option-btn"
                  onClick={() => {
                    answerDilemma(idx as 0 | 1);
                    setOpenPanel('none');
                  }}
                >
                  <span className="desk-option-label">{opt.label}</span>
                  <span className="desk-option-impact mono">{opt.impactPreview}</span>
                  {ordSpec && (
                    <span
                      className="desk-option-upkeep mono"
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        color: ongoingCost > 0 ? '#b45309' : '#0f766e',
                        marginTop: 2,
                      }}
                    >
                      {ongoingCost > 0
                        ? `Ongoing: -§${ongoingCost}/mo (${ordSpec.name}${ordSpec.id === 'free_transit' ? ' + §0 fares' : ''})`
                        : `Ongoing: §0/mo (${ordSpec.name})`}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Expanded The Canopy Chronicle Broadsheet Newspaper */}
      {showReportModal && report && (
        <section id="report-modal" className="desk-card chronicle-paper hud-panel" aria-label="The Canopy Chronicle">
          <div className="chronicle-masthead">
            <div>
              <div className="chronicle-banner">THE CANOPY CHRONICLE</div>
              <div className="chronicle-sub">
                {world.cityName} Edition · Year {report.year} Annual Review
              </div>
            </div>
            <div className={`grade-badge grade-${report.grade.replace('+', 'plus')}`}>
              {report.grade}
            </div>
          </div>

          <h3 className="chronicle-headline">
            {report.grade === 'A+' || report.grade === 'A'
              ? `${world.cityName.toUpperCase()} HAILED AS CLIMATE MODEL — ${report.greenModePct}% GREEN COMMUTERS!`
              : report.greenModePct < 60
                ? `TRAFFIC CLOGS ${world.cityName.toUpperCase()} — CITIZENS DEMAND BIKEWAYS & TRAMS`
                : report.resilienceScore < 60
                  ? `EXTREME WEATHER TESTS ${world.cityName.toUpperCase()} SPONGE DEFENSES`
                  : `${world.cityName.toUpperCase()} REACHES ${report.population.toLocaleString()} RESIDENTS IN YEAR ${report.year}`}
          </h3>

          <div className="inspector-grid">
            <div className="stat-box">
              <div className="stat-box-label">Population</div>
              <div className="stat-box-val">
                {report.population.toLocaleString()}{' '}
                <span style={{ fontSize: 10.5, color: report.popDelta >= 0 ? '#15803d' : '#dc2626' }}>
                  ({report.popDelta >= 0 ? `+${report.popDelta}` : report.popDelta})
                </span>
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">Treasury</div>
              <div className="stat-box-val">
                §{report.treasury.toLocaleString()}{' '}
                <span style={{ fontSize: 10.5, color: report.treasuryDelta >= 0 ? '#15803d' : '#dc2626' }}>
                  ({report.treasuryDelta >= 0 ? `+§${report.treasuryDelta}` : `-§${Math.abs(report.treasuryDelta)}`})
                </span>
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">Green Mode / Grid</div>
              <div className="stat-box-val">{report.greenModePct}% / {report.cleanEnergyPct}%</div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">Resilience Score</div>
              <div className="stat-box-val">{report.resilienceScore}/100</div>
            </div>
          </div>

          <p className="desk-body" style={{ marginTop: 2 }}>{report.highlight}</p>

          {report.activeNeighbors.length > 0 && (
            <div style={{ fontSize: 11, color: 'var(--accent-tram)', fontWeight: 600 }}>
              Regional Wire: Active trade &amp; rail corridors with {report.activeNeighbors.join(', ')}.
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginTop: 4 }}>
            <span className="mono" style={{ fontSize: 10, color: 'var(--ink-muted)' }}>
              Archive: {world.annualReports.length} issue{world.annualReports.length === 1 ? '' : 's'} printed
            </span>
            <button
              id="btn-dismiss-report"
              className="action-btn primary"
              onClick={() => {
                dismissAnnualReport();
                setOpenPanel('none');
              }}
            >
              Fold Newspaper
            </button>
          </div>
        </section>
      )}

      {/* Scenario Win / Loss Modal */}
      {showScenarioResult && scenario && (
        <section id="scenario-result-modal" className="desk-card hud-panel" aria-label="Scenario Result">
          <div className="desk-card-head">
            <div>
              <div className="desk-eyebrow">
                {scenario.status === 'won' ? 'Challenge Complete!' : 'Scenario Deadline Reached'}
              </div>
              <div className="desk-title">{scenario.title}</div>
            </div>
            {scenario.status === 'won' && (
              <span className={`medal-pill medal-${scenario.medal}`}>
                <Award size={13} /> {scenario.medal.toUpperCase()}
              </span>
            )}
          </div>
          <p className="desk-body">
            {scenario.status === 'won'
              ? `Congratulations, Mayor! You sustained every climate & mobility target before Year ${scenario.deadlineYear} and earned a ${scenario.medal.toUpperCase()} medal.`
              : `The Year ${scenario.deadlineYear} deadline elapsed before all targets were met. You can still keep building this city in Freeplay!`}
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5 }}>
            {scenario.objectives.map((obj) => (
              <div key={obj.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: 5, color: obj.met ? '#15803d' : '#b45309' }}>
                  {obj.met ? <CheckCircle2 size={12} /> : <Circle size={12} />}
                  {obj.label} ({obj.target})
                </span>
                <strong className="mono">{obj.current}</strong>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 6 }}>
            <button
              id="btn-scenario-freeplay"
              className="action-btn primary"
              onClick={continueScenarioFreeplay}
            >
              Continue in Freeplay
            </button>
          </div>
        </section>
      )}

      {/* Buy Expansion Parcel Confirmation Card */}
      {pendingParcelBuy && (
        <section id="parcel-buy-card" className="desk-card compact hud-panel" aria-label="Purchase Expansion Parcel">
          <div className="desk-card-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Expand size={15} color="#0d9488" />
              <div>
                <div className="desk-eyebrow">City Expansion Charter</div>
                <div className="desk-title">
                  Unlock {sectorLabel} ({Math.round(world.size / 3)}×{Math.round(world.size / 3)})
                </div>
              </div>
            </div>
            <button className="icon-btn" onClick={() => setPendingParcelBuy(null)} title="Close (Esc)" aria-label="Close expansion charter">
              <X size={14} />
            </button>
          </div>
          <p className="desk-body">
            Annex this highlighted {Math.round(world.size / 3)}×{Math.round(world.size / 3)} forested sector to expand zones, transit corridors, and regional border links.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
            <span className="mono" style={{ fontWeight: 700, fontSize: 12.5, color: canAffordParcel ? '#0f766e' : '#dc2626' }}>
              {parcelPrice > 0 ? `Charter Fee: §${parcelPrice.toLocaleString()}` : 'Free (Sandbox Mode)'}
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="action-btn" onClick={() => setPendingParcelBuy(null)}>
                Cancel
              </button>
              <button
                id="btn-buy-parcel"
                className="action-btn primary"
                disabled={!canAffordParcel}
                onClick={confirmBuyParcel}
              >
                {parcelPrice > 0 ? `Buy §${parcelPrice.toLocaleString()}` : 'Unlock Free'}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Ride-Along Follow-Cam Trip HUD */}
      {followingAgent && (
        <section id="follow-cam-hud" className="follow-cam-card hud-panel" aria-label="Ride-Along Camera">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span className="follow-live-dot" />
            <Video size={13} color="#0d9488" />
            <div>
              <div style={{ fontWeight: 700, fontSize: 12 }}>
                Ride-Along · {followingAgent.label}
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--ink-secondary)' }}>
                {followingAgent.routeSummary} · <strong className="mono">{followingAgent.riders}</strong> aboard
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              id="btn-ride-prev"
              className="cam-btn"
              onClick={() => onCycleFollow(-1)}
              title="Previous vehicle (Tram / Ferry / Bus / Cyclist)"
              style={{ padding: '4px 5px' }}
            >
              <ChevronLeft size={13} />
            </button>
            <button
              id="btn-ride-next"
              className="cam-btn"
              onClick={() => onCycleFollow(1)}
              title="Next vehicle (Tram / Ferry / Bus / Cyclist)"
              style={{ padding: '4px 5px' }}
            >
              <ChevronRight size={13} />
            </button>
            <button id="btn-exit-ride" className="action-btn" onClick={onStopFollow} style={{ padding: '4px 8px', fontSize: 11 }}>
              Exit (Esc)
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
