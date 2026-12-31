import {
  Bell,
  CloudRain,
  FastForward,
  Pause,
  Play,
  Redo2,
  ShieldCheck,
  Sun,
  ThermometerSun,
  Trees,
  Undo2,
  Volume2,
  VolumeX,
  Waves,
  Zap,
} from 'lucide-react';
import { useGameStore } from '../state/gameStore';

const SEASON_LABELS: Record<string, string> = {
  spring: 'Spring',
  summer: 'Summer',
  autumn: 'Autumn',
  winter: 'Winter',
};

export function TopBar() {
  const world = useGameStore((s) => s.world);
  useGameStore((s) => s.version);
  const speed = useGameStore((s) => s.speed);
  const setSpeed = useGameStore((s) => s.setSpeed);
  const soundMuted = useGameStore((s) => s.soundMuted);
  const toggleSound = useGameStore((s) => s.toggleSound);
  const undo = useGameStore((s) => s.undo);
  const redo = useGameStore((s) => s.redo);
  const canUndo = useGameStore((s) => s.undoStack.length > 0);
  const canRedo = useGameStore((s) => s.redoStack.length > 0);
  const drawerOpen = useGameStore((s) => s.drawerOpen);
  const openDrawer = useGameStore((s) => s.openDrawer);
  const closeDrawer = useGameStore((s) => s.closeDrawer);

  const m = world.metrics;
  const clock = world.clock;
  const hasCritical = world.advisors.some((a) => a.severity === 'critical');
  const hasWarning = world.advisors.some((a) => a.severity === 'warning');

  const demandItems = [
    { key: 'green_res', letter: 'R', color: '#16a34a', val: m.demand.green_res },
    { key: 'mixed_use', letter: 'M', color: '#ea580c', val: m.demand.mixed_use },
    { key: 'commercial_hub', letter: 'C', color: '#2563eb', val: m.demand.commercial_hub },
    { key: 'eco_industry', letter: 'I', color: '#ca8a04', val: m.demand.eco_industry },
  ];

  const hourStr = `${String(clock.hour).padStart(2, '0')}:00`;

  return (
    <header className="top-bar hud-panel" aria-label="City Telemetry">
      <div className="brand-block">
        <h1 className="brand-badge" style={{ margin: 0 }}>
          <Trees size={15} />
          CANOPY <span className="year-tag">2000</span>
        </h1>
        <button
          id="btn-city-maps"
          className="city-name-btn"
          onClick={() => openDrawer('maps')}
          title="Open Maps, New City & Save Slots"
        >
          <span className="city-name-title" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            {world.cityName}
            {world.mapPreset === 'demo_city' && (
              <span
                id="showcase-badge"
                style={{
                  fontSize: 9,
                  fontWeight: 700,
                  padding: '1px 5px',
                  borderRadius: 999,
                  background: '#ccfbf1',
                  color: '#0f766e',
                  textTransform: 'uppercase',
                  letterSpacing: '0.03em',
                }}
              >
                Demo
              </span>
            )}
          </span>
          <span className="city-name-sub">
            {SEASON_LABELS[clock.season]} D{clock.day} '{String(clock.year).slice(2)} · {hourStr}
            {speed === 0 && (
              <strong style={{ color: world.terraformMode ? '#0f766e' : '#d97706', marginLeft: 4 }}>
                {world.terraformMode ? '· SCULPTING' : '· PAUSED'}
              </strong>
            )}
          </span>
        </button>
        <button
          id="btn-new-city"
          className="cap-pill"
          style={{ fontSize: 10, padding: '3px 7px', flexShrink: 0 }}
          onClick={() => openDrawer('maps')}
          title="Start a brand-new city, pick a challenge scenario, or manage saves"
        >
          New City
        </button>
      </div>

      <div className="kpi-strip">
        <button
          id="btn-kpi-budget"
          className="kpi-chip"
          onClick={() => openDrawer('budget')}
          title={`City Treasury (§) & Monthly Net Cashflow · Next payday in ${5 - ((clock.day - 1) % 5)} day(s) (Click for Budget)`}
        >
          <span className="kpi-val mono">§{m.treasury.toLocaleString()}</span>
          <span className={m.netCashflow >= 0 ? 'kpi-delta-pos mono' : 'kpi-delta-neg mono'}>
            {m.netCashflow >= 0 ? `+${m.netCashflow}` : m.netCashflow}
          </span>
        </button>

        <div
          className="kpi-chip"
          title={`Total Residents & Job Openings · ${m.regionalConnections} active Regional Map-Edge Link(s)`}
        >
          <span className="kpi-label">Pop</span>
          <span className="kpi-val mono">{m.population.toLocaleString()}</span>
          <span className="kpi-label" style={{ marginLeft: 3 }}>Jobs</span>
          <span className="kpi-val mono">{m.jobs.toLocaleString()}</span>
        </div>

        <button
          id="btn-kpi-mobility"
          className="modal-chip"
          onClick={() => openDrawer('pulse')}
          title={
            m.population + m.jobs > 0
              ? `Green Mode = % of trips by Walk (${m.walkPct}%), Bike (${m.bikePct}%), or Transit (${m.transitPct}%) vs Car (${m.carPct}%)`
              : 'Green Mode = % of non-car trips (Walk, Bike & Transit)'
          }
        >
          <div className="modal-header">
            <span>Green Mode</span>
            <span className="mono">{m.population + m.jobs > 0 ? `${100 - m.carPct}%` : '—'}</span>
          </div>
          <div className="modal-bar">
            {m.population + m.jobs > 0 && (
              <>
                <div className="modal-seg-walk" style={{ width: `${m.walkPct}%` }} />
                <div className="modal-seg-bike" style={{ width: `${m.bikePct}%` }} />
                <div className="modal-seg-transit" style={{ width: `${m.transitPct}%` }} />
                <div className="modal-seg-car" style={{ width: `${m.carPct}%` }} />
              </>
            )}
          </div>
        </button>

        <button
          id="btn-kpi-grid"
          className="kpi-chip"
          onClick={() => {
            const st = useGameStore.getState();
            st.setLens(st.activeLens === 'energy' ? 'none' : 'energy');
          }}
          title={`Clean Power Grid: ${m.powerGenMW} MW Generated / ${m.powerDemandMW} MW Demand · Grid Battery Charge: ${m.batteryStoredMWh}/${m.batteryCapMWh} MWh (Click for Power Lens)`}
        >
          <Zap
            size={12}
            color={m.brownoutRatio > 0.05 ? '#dc2626' : '#0d9488'}
          />
          <span className="kpi-val mono">{m.cleanEnergyPct}%</span>
          <span className="kpi-label">Bat</span>
          <span className="kpi-val mono">{m.gridChargePct}%</span>
        </button>

        <div
          className="kpi-chip"
          title="Climate Resilience (0–100): measures heat cooling, sponge-city flood safety, clean power & civic cover"
        >
          <ShieldCheck size={12} color={m.resilienceScore >= 70 ? '#15803d' : '#d97706'} />
          <span className="kpi-label">Resil</span>
          <span className="kpi-val mono">{m.resilienceScore}</span>
        </div>

        <button
          id="btn-kpi-demand"
          className="demand-meter"
          onClick={() => openDrawer('pulse')}
          title="Zone Demand: R = Green Residential, M = Mixed-Use, C = Commerce, I = Eco-Industry (higher bar = stronger demand)"
        >
          {demandItems.map((d) => {
            const pct = Math.max(8, Math.min(100, Math.round((d.val + 100) / 2)));
            return (
              <div key={d.key} className="demand-col">
                <div className="demand-track">
                  <div
                    className="demand-fill"
                    style={{ height: `${pct}%`, background: d.color }}
                  />
                </div>
                <span className="demand-letter">{d.letter}</span>
              </div>
            );
          })}
        </button>
      </div>

      <div className="time-controls">
        <button
          id="btn-weather-status"
          className={`weather-pill event-${world.activeEvent}`}
          onClick={() => openDrawer('pulse')}
          title={
            world.activeEvent !== 'clear'
              ? `Active ${world.activeEvent.replace('_', ' ')} (${world.eventTicksRemaining}h left) · Avg Temp ${m.avgCityTempC.toFixed(1)}°C`
              : `Avg City Temp ${m.avgCityTempC.toFixed(1)}°C · Weather Forecast: ${world.forecast.label} arrives in ${world.forecast.daysUntil} day(s)`
          }
        >
          {world.activeEvent === 'heatwave' ? (
            <ThermometerSun size={13} />
          ) : world.activeEvent === 'cloudburst' ? (
            <CloudRain size={13} />
          ) : world.activeEvent === 'storm_surge' ? (
            <Waves size={13} />
          ) : (
            <Sun size={13} />
          )}
          <span className="mono">{m.avgCityTempC.toFixed(1)}°C</span>
          {world.activeEvent !== 'clear' ? (
            <span className="mono" style={{ fontSize: 10 }}>
              {world.activeEvent === 'heatwave'
                ? 'Heat'
                : world.activeEvent === 'cloudburst'
                  ? 'Storm'
                  : 'Surge'}{' '}
              {world.eventTicksRemaining}h
            </span>
          ) : (
            <span style={{ opacity: 0.72, fontSize: 10 }}>
              in {world.forecast.daysUntil}d
            </span>
          )}
        </button>

        <div className="icon-btn-group" role="group" aria-label="Simulation Speed">
          <button
            id="btn-speed-0"
            className={`icon-btn ${speed === 0 ? 'active' : ''}`}
            onClick={() => setSpeed(0)}
            title="Pause (Space)"
          >
            <Pause size={12} />
          </button>
          <button
            id="btn-speed-1"
            className={`icon-btn ${speed === 1 ? 'active' : ''}`}
            onClick={() => setSpeed(1)}
            title="1x Speed"
          >
            <Play size={12} />
          </button>
          <button
            id="btn-speed-2"
            className={`icon-btn ${speed === 2 ? 'active' : ''}`}
            onClick={() => setSpeed(2)}
            title="2x Speed"
          >
            <FastForward size={12} />
          </button>
          <button
            id="btn-speed-4"
            className={`icon-btn mono ${speed === 4 ? 'active' : ''}`}
            onClick={() => setSpeed(4)}
            title="4x Speed"
          >
            4x
          </button>
        </div>

        <div className="icon-btn-group">
          <button
            id="btn-undo"
            className="icon-btn"
            onClick={undo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 size={12} />
          </button>
          <button
            id="btn-redo"
            className="icon-btn"
            onClick={redo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 size={12} />
          </button>
          <button
            id="btn-sound-toggle"
            className="icon-btn"
            onClick={toggleSound}
            title={soundMuted ? 'Unmute Sound Effects' : 'Mute Sound Effects'}
            aria-label={soundMuted ? 'Unmute Sound Effects' : 'Mute Sound Effects'}
          >
            {soundMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
          </button>
        </div>

        <button
          id="btn-civic-drawer"
          className="civic-btn"
          onClick={() => (drawerOpen ? closeDrawer() : openDrawer('pulse'))}
          title="Open City Hall — Advisors, Budget, Ordinances, Data & Maps"
        >
          <Bell size={12} />
          <span>City Hall</span>
          {(hasCritical || hasWarning) && (
            <span className={`alert-dot ${hasCritical ? 'critical' : ''}`} />
          )}
        </button>
      </div>
    </header>
  );
}
