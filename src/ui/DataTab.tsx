import { useState } from 'react';
import {
  Bike,
  Droplets,
  Eye,
  Flame,
  Globe2,
  HeartPulse,
  MapPin,
  Newspaper,
  TrendingUp,
  Users,
  Zap,
} from 'lucide-react';
import type { HistoryPoint, LensType, ZoneType } from '../sim/types';
import { computeCityDiagnostics } from '../sim/systems/diagnostics';
import { useGameStore } from '../state/gameStore';

type DataSubTab = 'overview' | 'class' | 'mobility' | 'climate';

const ZONE_META: Array<{ id: Exclude<ZoneType, 'none'>; label: string; color: string }> = [
  { id: 'green_res', label: 'Green Res', color: '#16a34a' },
  { id: 'mixed_use', label: 'Mixed-Use', color: '#ea580c' },
  { id: 'commercial_hub', label: 'Commerce', color: '#2563eb' },
  { id: 'eco_industry', label: 'Eco-Ind', color: '#ca8a04' },
];

export function DataTab() {
  const world = useGameStore((s) => s.world);
  useGameStore((s) => s.version);
  const setLens = useGameStore((s) => s.setLens);
  const closeDrawer = useGameStore((s) => s.closeDrawer);
  const jumpToTile = useGameStore((s) => s.jumpToTile);
  const openChronicle = useGameStore((s) => s.openChronicle);

  const [subTab, setSubTab] = useState<DataSubTab>('overview');
  const [range, setRange] = useState<'14d' | 'all'>('all');

  const m = world.metrics;
  const diag = computeCityDiagnostics(world);
  const fullHistory = world.history;
  const history =
    range === '14d' && fullHistory.length > 14 ? fullHistory.slice(-14) : fullHistory;

  const wp = m.wealthPop ?? { low: 0, mid: 0, high: 0 };
  const wj = m.wealthJobs ?? { low: 0, mid: 0, high: 0 };
  const wd = m.wealthDemand ?? { low: 65, mid: 55, high: 30 };

  const openMapLens = (lens: LensType) => {
    setLens(lens);
    closeDrawer();
  };

  const firstPt = history[0];
  const popDelta = firstPt ? m.population - firstPt.population : 0;
  const jobDelta = firstPt ? m.jobs - firstPt.jobs : 0;
  const greenModePct = m.population + m.jobs > 0 ? 100 - m.carPct : 0;

  const totalPowerGen = Math.max(1, m.powerGenMW);
  const solarShare = Math.round((m.solarGenMW / totalPowerGen) * 100);
  const windShare = Math.round((m.windGenMW / totalPowerGen) * 100);
  const roofShare = Math.round((m.rooftopSolarMW / totalPowerGen) * 100);
  const baseShare = Math.max(0, 100 - solarShare - windShare - roofShare);

  const subTabs: Array<{ id: DataSubTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'class', label: 'Class' },
    { id: 'mobility', label: 'Mobility' },
    { id: 'climate', label: 'Climate' },
  ];

  return (
    <div className="data-tab-root" id="civic-data-tab">
      <div className="data-subtab-bar">
        <div className="data-subtab-pills" role="tablist" aria-label="Data Categories">
          {subTabs.map((t) => (
            <button
              key={t.id}
              id={`data-subtab-${t.id}`}
              role="tab"
              aria-selected={subTab === t.id}
              className={`data-pill ${subTab === t.id ? 'active' : ''}`}
              onClick={() => setSubTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {fullHistory.length > 14 && (
            <button
              id="btn-history-range"
              className="cap-pill"
              style={{ fontSize: 10, padding: '2px 6px' }}
              onClick={() => setRange((r) => (r === 'all' ? '14d' : 'all'))}
              title="Toggle chart history window"
            >
              {range === '14d' ? '14d' : `${fullHistory.length}d`}
            </button>
          )}
          <button
            id="btn-read-chronicle"
            className="action-btn"
            style={{ padding: '3px 7px', fontSize: 10.5 }}
            onClick={openChronicle}
            title="Open Annual City Chronicle"
          >
            <Newspaper size={11} />
          </button>
        </div>
      </div>

      {subTab === 'overview' && (
        <>
          <div className="data-kpi-grid" id="data-overview-kpis">
            <div className="stat-box">
              <div className="stat-box-label">Population</div>
              <div className="stat-box-val">
                {m.population.toLocaleString()}
                {popDelta !== 0 && (
                  <span className={`data-delta ${popDelta > 0 ? 'pos' : 'neg'}`}>
                    {popDelta > 0 ? `+${popDelta.toLocaleString()}` : popDelta.toLocaleString()}
                  </span>
                )}
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">Jobs</div>
              <div className="stat-box-val">
                {m.jobs.toLocaleString()}
                {jobDelta !== 0 && (
                  <span className={`data-delta ${jobDelta > 0 ? 'pos' : 'neg'}`}>
                    {jobDelta > 0 ? `+${jobDelta.toLocaleString()}` : jobDelta.toLocaleString()}
                  </span>
                )}
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">Net Cashflow</div>
              <div
                className="stat-box-val"
                style={{ color: m.netCashflow >= 0 ? '#15803d' : '#dc2626' }}
              >
                {m.netCashflow >= 0 ? `+§${m.netCashflow}` : `-§${Math.abs(m.netCashflow)}`}
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">Happiness</div>
              <div className="stat-box-val">{m.happinessScore}/100</div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">Affordability</div>
              <div
                className="stat-box-val"
                style={{
                  color:
                    (m.affordabilityScore ?? 70) >= 65
                      ? '#15803d'
                      : (m.affordabilityScore ?? 70) >= 45
                        ? '#d97706'
                        : '#dc2626',
                }}
              >
                {m.affordabilityScore ?? 70}/100
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">Resilience</div>
              <div className="stat-box-val">{m.resilienceScore}/100</div>
            </div>
          </div>

          <div className="advisor-card" id="data-zone-census">
            <div className="advisor-head">
              <span className="advisor-name">Building &amp; Zone Census</span>
              <span className="advisor-role mono">
                {diag.totalBuiltLots} built · Avg LV {diag.avgLandValue}
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 4 }}>
              {ZONE_META.map((z) => {
                const count = diag.builtLotsByZone[z.id];
                const dem = Math.round(m.demand[z.id]);
                const pct = Math.max(0, Math.min(100, (dem + 100) / 2));
                return (
                  <div key={z.id} className="data-zone-row">
                    <span style={{ fontWeight: 600, color: z.color, fontSize: 11 }}>{z.label}</span>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-secondary)' }}>
                      {count} {count === 1 ? 'lot' : 'lots'}
                    </span>
                    <div className="data-demand-track" title={`Demand ${dem}`}>
                      <div className="data-demand-mid" />
                      <div
                        className="data-demand-fill"
                        style={{
                          left: dem >= 0 ? '50%' : `${pct}%`,
                          width: `${Math.abs(dem) / 2}%`,
                          background: dem >= 0 ? z.color : '#dc2626',
                        }}
                      />
                    </div>
                    <span
                      className="mono"
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        textAlign: 'right',
                        color: dem >= 0 ? '#15803d' : '#dc2626',
                      }}
                    >
                      {dem >= 0 ? `+${dem}` : dem}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="data-tier-strip mono">
              <span>T1: {diag.tierCounts[0]}</span>
              <span>T2: {diag.tierCounts[1]}</span>
              <span>T3: {diag.tierCounts[2]}</span>
              <span>T4: {diag.tierCounts[3]}</span>
              <span>Open: {diag.undevelopedLots}</span>
            </div>
          </div>

          <div className="data-section-label">
            <TrendingUp size={12} /> Historical Trends ({history.length}d)
          </div>

          <MiniChart
            title="Population & Jobs"
            history={history}
            series={[
              { label: 'Pop', color: '#15803d', getValue: (h) => h.population },
              { label: 'Jobs', color: '#d97706', getValue: (h) => h.jobs },
            ]}
          />
          <MiniChart
            title="Monthly Income vs. Upkeep"
            history={history}
            prefix="§"
            series={[
              { label: 'In', color: '#15803d', getValue: (h) => h.monthlyIncome ?? m.monthlyIncome },
              { label: 'Out', color: '#dc2626', getValue: (h) => h.monthlyUpkeep ?? m.monthlyUpkeep },
            ]}
          />
          <MiniChart
            title="Municipal Treasury (§)"
            history={history}
            prefix="§"
            series={[{ label: 'Treasury', color: '#0d9488', getValue: (h) => h.treasury }]}
          />
        </>
      )}

      {subTab === 'class' && (
        <>
          <div className="advisor-card" id="data-workforce-table">
            <div className="advisor-head">
              <span className="advisor-name" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <Users size={13} color="#4f46e5" />
                Social Class Workforce Balance
              </span>
              <button
                id="btn-open-wealth-lens"
                className="cap-pill"
                style={{ fontSize: 10, padding: '2px 7px', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                onClick={() => openMapLens('wealth')}
              >
                <Eye size={10} /> Wealth Lens
              </button>
            </div>
            <div className="data-table-head mono">
              <span>Class</span>
              <span>Pop</span>
              <span>Jobs</span>
              <span>Dem</span>
            </div>
            {(
              [
                { sym: '§ Working', pop: wp.low, jobs: wj.low, dem: wd.low, color: '#d97706' },
                { sym: '§§ Middle', pop: wp.mid, jobs: wj.mid, dem: wd.mid, color: '#0d9488' },
                { sym: '§§§ Affluent', pop: wp.high, jobs: wj.high, dem: wd.high, color: '#4f46e5' },
              ] as const
            ).map((row) => (
              <div key={row.sym} className="data-table-row">
                <span style={{ fontWeight: 700, color: row.color }}>{row.sym}</span>
                <span className="mono">{row.pop.toLocaleString()}</span>
                <span className="mono">{row.jobs.toLocaleString()}</span>
                <span
                  className="mono"
                  style={{ fontWeight: 700, color: row.dem >= 0 ? '#15803d' : '#dc2626' }}
                >
                  {row.dem >= 0 ? `+${row.dem}` : row.dem}
                </span>
              </div>
            ))}
          </div>

          <div className="advisor-card" id="data-housing-health">
            <div className="advisor-head">
              <span className="advisor-name">Housing &amp; Neighborhood Health</span>
              <span className="advisor-role mono">Rent Heat {m.rentPressure ?? 0}</span>
            </div>
            <div className="data-kpi-grid" style={{ marginTop: 4 }}>
              <div className="stat-box">
                <div className="stat-box-label">§ Covenants</div>
                <div className="stat-box-val" style={{ color: '#15803d' }}>
                  {diag.covenantLots}
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Dilapidated</div>
                <div
                  className="stat-box-val"
                  style={{ color: diag.dilapidatedLots > 0 ? '#dc2626' : '#15803d' }}
                >
                  {diag.dilapidatedLots}
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">NIMBY Clash</div>
                <div
                  className="stat-box-val"
                  style={{ color: diag.nimbyClashLots > 0 ? '#dc2626' : '#15803d' }}
                >
                  {diag.nimbyClashLots}
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Gentrifying</div>
                <div
                  className="stat-box-val"
                  style={{ color: diag.gentrifyingLots > 0 ? '#d97706' : '#15803d' }}
                >
                  {diag.gentrifyingLots}
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Affordability</div>
                <div className="stat-box-val">{m.affordabilityScore ?? 70}/100</div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Avg Land Val</div>
                <div className="stat-box-val">{diag.avgLandValue}/100</div>
              </div>
            </div>
            {(diag.worstClashIdx >= 0 || diag.worstGentrifyIdx >= 0) && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
                {diag.worstClashIdx >= 0 && (
                  <button
                    id="btn-jump-nimby"
                    className="jump-link"
                    onClick={() => jumpToTile(diag.worstClashIdx)}
                  >
                    <MapPin size={11} style={{ display: 'inline', marginRight: 3 }} />
                    Jump to NIMBY Clash
                  </button>
                )}
                {diag.worstGentrifyIdx >= 0 && (
                  <button
                    id="btn-jump-gentrify"
                    className="jump-link"
                    onClick={() => jumpToTile(diag.worstGentrifyIdx)}
                  >
                    <MapPin size={11} style={{ display: 'inline', marginRight: 3 }} />
                    Jump to Gentrifying Lot
                  </button>
                )}
              </div>
            )}
          </div>

          <MiniChart
            title="Social Class Residents (§ / §§ / §§§)"
            history={history}
            series={[
              { label: '§', color: '#d97706', getValue: (h) => h.wealthLowPop ?? wp.low },
              { label: '§§', color: '#0d9488', getValue: (h) => h.wealthMidPop ?? wp.mid },
              { label: '§§§', color: '#4f46e5', getValue: (h) => h.wealthHighPop ?? wp.high },
            ]}
          />
          <MiniChart
            title="Affordability & Rent Pressure"
            history={history}
            fixedMin={0}
            fixedMax={100}
            series={[
              {
                label: 'Afford',
                color: '#15803d',
                getValue: (h) => h.affordabilityScore ?? m.affordabilityScore ?? 70,
              },
              {
                label: 'Rent',
                color: '#dc2626',
                getValue: (h) => h.rentPressure ?? m.rentPressure ?? 0,
              },
            ]}
          />
        </>
      )}

      {subTab === 'mobility' && (
        <>
          <div className="advisor-card" id="data-modal-split">
            <div className="advisor-head">
              <span className="advisor-name" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <Bike size={13} color="#059669" />
                Modal Split &amp; Street Load
              </span>
              <button
                id="btn-open-mobility-lens"
                className="cap-pill"
                style={{ fontSize: 10, padding: '2px 7px', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                onClick={() => openMapLens('mobility')}
              >
                <Eye size={10} /> Mobility Lens
              </button>
            </div>
            <div className="data-stacked-bar" aria-label="Commute Modal Split">
              <div style={{ width: `${m.walkPct}%`, background: '#f59e0b' }} title={`Walk ${m.walkPct}%`} />
              <div style={{ width: `${m.bikePct}%`, background: '#10b981' }} title={`Bike ${m.bikePct}%`} />
              <div style={{ width: `${m.transitPct}%`, background: '#0284c7' }} title={`Transit ${m.transitPct}%`} />
              <div style={{ width: `${m.carPct}%`, background: '#ef4444' }} title={`Car ${m.carPct}%`} />
            </div>
            <div className="data-legend-row mono">
              <span style={{ color: '#b45309' }}>Walk {m.walkPct}%</span>
              <span style={{ color: '#047857' }}>Bike {m.bikePct}%</span>
              <span style={{ color: '#0369a1' }}>Transit {m.transitPct}%</span>
              <span style={{ color: '#dc2626' }}>Car {m.carPct}%</span>
            </div>
            <div className="inspector-grid" style={{ marginTop: 6 }}>
              <div className="stat-box">
                <div className="stat-box-label">15-Min Reach</div>
                <div className="stat-box-val">{Math.round(m.avgReach15Min)}/100</div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Transit Riders</div>
                <div className="stat-box-val">{diag.totalTransitRidership.toLocaleString()}/d</div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Avg Traffic / Jams</div>
                <div
                  className="stat-box-val"
                  style={{ color: m.congestedStreets > 0 ? '#dc2626' : '#15803d' }}
                >
                  {Math.round(m.avgStreetTraffic ?? 0)} · {m.congestedStreets} jam
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Crowded / Bus Delay</div>
                <div
                  className="stat-box-val"
                  style={{ color: m.crowdedStops > 0 || (m.busDelayPct ?? 0) > 15 ? '#d97706' : '#15803d' }}
                >
                  {m.crowdedStops} stop · {Math.round(m.busDelayPct ?? 0)}%
                </div>
              </div>
            </div>
          </div>

          <div className="advisor-card" id="data-supply-chain">
            <div className="advisor-head">
              <span className="advisor-name">Spatial Economy &amp; Supply Access</span>
              <span className="advisor-role mono">Citywide Avg</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 4 }}>
              {(
                [
                  { label: 'Shopper Access', val: diag.avgShopperAccess, active: diag.shopLotCount > 0, color: '#2563eb' },
                  { label: 'Commercial Goods', val: diag.avgGoodsAccess, active: diag.shopLotCount > 0, color: '#0d9488' },
                  { label: 'Residential Job Access', val: diag.avgJobAccess, active: diag.resLotCount > 0, color: '#16a34a' },
                  { label: 'Industry Freight', val: diag.avgFreightAccess, active: diag.indLotCount > 0, color: '#d97706' },
                  { label: 'Industry Staffing', val: diag.avgWorkerAccess, active: diag.indLotCount > 0, color: '#7c3aed' },
                ] as const
              ).map((bar) => (
                <div key={bar.label} className="meter-row">
                  <div className="meter-header" style={{ fontSize: 10.5 }}>
                    <span>{bar.label}</span>
                    <span className="mono">{bar.active ? `${bar.val}/100` : '—'}</span>
                  </div>
                  <div className="meter-track">
                    <div
                      className="meter-bar"
                      style={{
                        width: `${bar.active ? bar.val : 0}%`,
                        background: bar.active && bar.val < 38 ? '#dc2626' : bar.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div id="regional-links-card" className="advisor-card">
            <div className="advisor-head">
              <span className="advisor-name" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <Globe2 size={13} color="#0d9488" />
                Regional Edge Connections
              </span>
              <span className="advisor-role mono" style={{ fontWeight: 700, color: '#0d9488' }}>
                {m.regionalConnections} active
              </span>
            </div>
            <div className="advisor-text">
              {m.regionalConnections > 0
                ? `Export tax bonus +${Math.min(4, m.regionalConnections) * 6}% on Commercial & Eco-Industry · Regional demand +${Math.min(4, m.regionalConnections) * 5}.`
                : 'Connect a street, tramway, bikeway, or ferry pier to a map edge to unlock regional trade & demand bonuses.'}
            </div>
          </div>

          <MiniChart
            title="Green Mode % & 15-Min Reach"
            history={history}
            fixedMin={0}
            fixedMax={100}
            suffix="%"
            series={[
              { label: 'Green', color: '#059669', getValue: (h) => h.greenModePct },
              { label: 'Reach', color: '#0284c7', getValue: (h) => h.avgReach15Min ?? Math.round(m.avgReach15Min) },
            ]}
          />
          <MiniChart
            title="Avg Street Traffic (cars/hr)"
            history={history}
            series={[
              { label: 'Traffic', color: '#dc2626', getValue: (h) => h.avgStreetTraffic ?? Math.round(m.avgStreetTraffic ?? 0) },
            ]}
          />
        </>
      )}

      {subTab === 'climate' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 4 }}>
            <button id="btn-open-thermal-lens" className="cap-pill" style={{ padding: '4px 4px', fontSize: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 3 }} onClick={() => openMapLens('thermal')}>
              <Flame size={10} />
              Thermal
            </button>
            <button id="btn-open-stormwater-lens" className="cap-pill" style={{ padding: '4px 4px', fontSize: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 3 }} onClick={() => openMapLens('stormwater')}>
              <Droplets size={10} />
              Storm
            </button>
            <button id="btn-open-energy-lens" className="cap-pill" style={{ padding: '4px 4px', fontSize: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 3 }} onClick={() => openMapLens('energy')}>
              <Zap size={10} />
              Power
            </button>
            <button id="btn-open-civic-lens" className="cap-pill" style={{ padding: '4px 4px', fontSize: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 3 }} onClick={() => openMapLens('civic')}>
              <HeartPulse size={10} />
              Civic
            </button>
          </div>

          <div className="advisor-card" id="data-power-mix">
            <div className="advisor-head">
              <span className="advisor-name" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <Zap size={13} color="#d97706" />
                Clean Power Supply Mix
              </span>
              <span
                className="advisor-role mono"
                style={{ fontWeight: 700, color: m.powerGenMW >= m.powerDemandMW ? '#15803d' : '#dc2626' }}
              >
                {Math.round(m.powerGenMW)} / {Math.round(m.powerDemandMW)} MW
              </span>
            </div>
            <div className="data-stacked-bar" aria-label="Power Generation Mix">
              <div style={{ width: `${solarShare}%`, background: '#f59e0b' }} title={`Solar ${Math.round(m.solarGenMW)} MW`} />
              <div style={{ width: `${windShare}%`, background: '#0ea5e9' }} title={`Wind ${Math.round(m.windGenMW)} MW`} />
              <div style={{ width: `${roofShare}%`, background: '#14b8a6' }} title={`Rooftop ${Math.round(m.rooftopSolarMW)} MW`} />
              <div style={{ width: `${baseShare}%`, background: '#6366f1' }} title={`Baseload ${diag.baseloadGenMW} MW`} />
            </div>
            <div className="data-legend-row mono">
              <span style={{ color: '#b45309' }}>Solar {Math.round(m.solarGenMW)}</span>
              <span style={{ color: '#0369a1' }}>Wind {Math.round(m.windGenMW)}</span>
              <span style={{ color: '#0f766e' }}>Roof {Math.round(m.rooftopSolarMW)}</span>
              {diag.baseloadGenMW > 0 && <span style={{ color: '#4338ca' }}>Base {diag.baseloadGenMW}</span>}
            </div>
            <div className="inspector-grid" style={{ marginTop: 6 }}>
              <div className="stat-box">
                <div className="stat-box-label">Grid Battery</div>
                <div className="stat-box-val">
                  {Math.round(m.batteryStoredMWh)}/{Math.round(m.batteryCapMWh)} MWh
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Clean / Outage</div>
                <div
                  className="stat-box-val"
                  style={{ color: m.brownoutRatio > 0.02 ? '#dc2626' : '#15803d' }}
                >
                  {m.cleanEnergyPct}% · {Math.round(m.brownoutRatio * 100)}% off
                </div>
              </div>
            </div>
          </div>

          <div className="advisor-card" id="data-hydro-climate">
            <div className="advisor-head">
              <span className="advisor-name" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <Droplets size={13} color="#0284c7" />
                Sponge City &amp; Microclimate
              </span>
              <span className="advisor-role mono">
                {m.rainfallMmHr > 0 ? `${m.rainfallMmHr} mm/h` : 'Dry'}
              </span>
            </div>
            <div className="inspector-grid" style={{ marginTop: 4 }}>
              <div className="stat-box">
                <div className="stat-box-label">Avg / Peak Temp</div>
                <div
                  className="stat-box-val"
                  style={{ color: m.maxCityTempC >= 33.5 ? '#dc2626' : '#15803d' }}
                >
                  {m.avgCityTempC.toFixed(1)} / {m.maxCityTempC.toFixed(1)}°C
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Avg Permeability</div>
                <div className="stat-box-val">{diag.avgPermeabilityPct}%</div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Sponge Buffer</div>
                <div className="stat-box-val">{m.spongeCapacityPct}%</div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Flooded Tiles</div>
                <div
                  className="stat-box-val"
                  style={{ color: m.floodedTiles > 0 ? '#dc2626' : '#15803d' }}
                >
                  {m.floodedTiles}
                </div>
              </div>
            </div>
          </div>

          <div className="advisor-card" id="data-civic-split">
            <div className="advisor-head">
              <span className="advisor-name" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <HeartPulse size={13} color="#e11d48" />
                Civic Reach by Service
              </span>
              <span className="advisor-role mono">Overall {m.civicCoveragePct ?? 0}%</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 4 }}>
              {(
                [
                  { label: 'Cooling Clinics', pct: diag.clinicCoveragePct, color: '#e11d48' },
                  { label: 'Civic Eco-Schools', pct: diag.schoolCoveragePct, color: '#4f46e5' },
                  { label: 'Resilience Depots', pct: diag.depotCoveragePct, color: '#d97706' },
                ] as const
              ).map((svc) => (
                <div key={svc.label} className="meter-row">
                  <div className="meter-header" style={{ fontSize: 10.5 }}>
                    <span>{svc.label}</span>
                    <span className="mono">{svc.pct}%</span>
                  </div>
                  <div className="meter-track">
                    <div className="meter-bar" style={{ width: `${svc.pct}%`, background: svc.color }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <MiniChart
            title="Power Gen vs. Demand (MW)"
            history={history}
            suffix=" MW"
            series={[
              { label: 'Gen', color: '#059669', getValue: (h) => h.powerGenMW ?? Math.round(m.powerGenMW) },
              { label: 'Dem', color: '#dc2626', getValue: (h) => h.powerDemandMW ?? Math.round(m.powerDemandMW) },
            ]}
          />
          <MiniChart
            title="Clean Grid % & Battery %"
            history={history}
            fixedMin={0}
            fixedMax={100}
            suffix="%"
            series={[
              { label: 'Grid', color: '#0d9488', getValue: (h) => h.cleanEnergyPct ?? 100 },
              { label: 'Bat', color: '#d97706', getValue: (h) => h.gridChargePct ?? 100 },
            ]}
          />
          <MiniChart
            title="Sponge Cap % & Flooded Tiles"
            history={history}
            fixedMin={0}
            fixedMax={100}
            series={[
              {
                label: 'Sponge',
                color: '#0284c7',
                getValue: (h) => h.spongeCapacityPct ?? m.spongeCapacityPct,
                formatValue: (h) => `${Math.round(h.spongeCapacityPct ?? m.spongeCapacityPct)}%`,
              },
              {
                label: 'Flood',
                color: '#dc2626',
                getValue: (h) => Math.min(100, (h.floodedTiles ?? m.floodedTiles) * 4),
                formatValue: (h) => `${Math.round(h.floodedTiles ?? m.floodedTiles)}`,
              },
            ]}
          />
          <MiniChart
            title="Avg City Temperature (°C)"
            history={history}
            fixedMin={16}
            fixedMax={42}
            suffix="°C"
            decimals={1}
            series={[{ label: 'Avg Temp', color: '#ea580c', getValue: (h) => h.avgTempC }]}
          />
        </>
      )}

      {subTab === 'overview' && (
        <MiniChart
          title="Green Mode % & Resilience"
          history={history}
          fixedMin={0}
          fixedMax={100}
          suffix="%"
          series={[
            { label: 'Green', color: '#059669', getValue: (h) => h.greenModePct ?? greenModePct },
            { label: 'Resil', color: '#2563eb', getValue: (h) => h.resilienceScore },
          ]}
        />
      )}
    </div>
  );
}

interface ChartSeries {
  label: string;
  color: string;
  getValue: (pt: HistoryPoint) => number;
  formatValue?: (pt: HistoryPoint) => string;
}

interface MiniChartProps {
  title: string;
  history: HistoryPoint[];
  series: ChartSeries[];
  fixedMin?: number;
  fixedMax?: number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
}

export function MiniChart({
  title,
  history,
  series,
  fixedMin,
  fixedMax,
  prefix = '',
  suffix = '',
  decimals = 0,
}: MiniChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const w = 292;
  const h = 76;
  const padLeft = 32;
  const padRight = 8;
  const padY = 8;

  const allVals = history.flatMap((pt) => series.map((s) => s.getValue(pt)));
  const rawMin = fixedMin ?? (allVals.length ? Math.min(...allVals) : 0);
  const rawMax = fixedMax ?? (allVals.length ? Math.max(...allVals) : 100);
  const span = Math.max(1, rawMax - rawMin);

  const mapX = (idx: number) =>
    history.length <= 1
      ? padLeft + (w - padLeft - padRight) / 2
      : padLeft + (idx / (history.length - 1)) * (w - padLeft - padRight);

  const mapY = (val: number) => h - padY - ((val - rawMin) / span) * (h - padY * 2);

  const latest = history[history.length - 1];
  const first = history[0];
  const activeIndex = hoverIdx !== null && hoverIdx < history.length ? hoverIdx : history.length - 1;
  const activePoint = history[activeIndex];
  const fmt = (v: number) => `${prefix}${decimals > 0 ? v.toFixed(decimals) : Math.round(v).toLocaleString()}${suffix}`;
  const fmtAxis = (v: number) => {
    if (Math.abs(v) >= 1000) return `${prefix}${(v / 1000).toFixed(1)}k`;
    return `${prefix}${decimals > 0 ? v.toFixed(0) : Math.round(v)}${suffix}`;
  };

  const primaryDelta =
    history.length >= 2 && latest && first && series[0]
      ? series[0].getValue(latest) - series[0].getValue(first)
      : 0;
  const showDelta = hoverIdx === null && Math.abs(primaryDelta) >= (decimals > 0 ? 0.1 : 1);

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (history.length < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * w;
    const norm = Math.max(0, Math.min(1, (relX - padLeft) / (w - padLeft - padRight)));
    setHoverIdx(Math.round(norm * (history.length - 1)));
  };

  return (
    <div className="chart-card">
      <div className="chart-head">
        <span style={{ fontWeight: 700, color: 'var(--ink-primary)' }}>
          {title}
          {hoverIdx !== null && activePoint ? (
            <span className="mono" style={{ marginLeft: 5, fontSize: 10, color: 'var(--ink-muted)' }}>
              ({activePoint.label})
            </span>
          ) : showDelta ? (
            <span className={`data-delta ${primaryDelta > 0 ? 'pos' : 'neg'}`}>
              {series.length > 1 ? `${series[0].label} ` : ''}
              {primaryDelta > 0 ? '+' : ''}
              {decimals > 0 ? primaryDelta.toFixed(decimals) : Math.round(primaryDelta).toLocaleString()}
              {suffix}
            </span>
          ) : null}
        </span>
        <div className="chart-legend">
          {series.map((s) => (
            <span key={s.label} className="mono" style={{ color: s.color, fontWeight: 700 }}>
              {s.label} {activePoint ? (s.formatValue ? s.formatValue(activePoint) : fmt(s.getValue(activePoint))) : '—'}
            </span>
          ))}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${w} ${h}`}
        width="100%"
        height={h}
        role="img"
        aria-label={title}
        style={{ display: 'block', cursor: history.length >= 2 ? 'crosshair' : 'default' }}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        {[0, 0.5, 1].map((r) => {
          const yPos = padY + r * (h - padY * 2);
          return (
            <line
              key={r}
              x1={padLeft}
              y1={yPos}
              x2={w - padRight}
              y2={yPos}
              stroke="rgba(15, 23, 42, 0.08)"
              strokeDasharray="3 3"
            />
          );
        })}

        <text x={padLeft - 4} y={padY + 3} textAnchor="end" fontSize={8.5} fill="#64748b" fontFamily="monospace">
          {fmtAxis(rawMax)}
        </text>
        <text x={padLeft - 4} y={h - padY + 3} textAnchor="end" fontSize={8.5} fill="#64748b" fontFamily="monospace">
          {fmtAxis(rawMin)}
        </text>

        {history.length >= 2 ? (
          series.map((s) => {
            const pts = history
              .map((pt, idx) => `${mapX(idx).toFixed(1)},${mapY(s.getValue(pt)).toFixed(1)}`)
              .join(' ');
            return (
              <polyline
                key={s.label}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={pts}
              />
            );
          })
        ) : history.length === 1 ? (
          series.map((s) => (
            <circle
              key={s.label}
              cx={mapX(0)}
              cy={mapY(s.getValue(history[0]))}
              r={3.5}
              fill={s.color}
            />
          ))
        ) : null}

        {hoverIdx !== null && activePoint && history.length >= 2 && (
          <>
            <line
              x1={mapX(activeIndex)}
              y1={padY}
              x2={mapX(activeIndex)}
              y2={h - padY}
              stroke="rgba(15, 23, 42, 0.28)"
              strokeWidth={1}
            />
            {series.map((s) => (
              <circle
                key={s.label}
                cx={mapX(activeIndex)}
                cy={mapY(s.getValue(activePoint))}
                r={3.5}
                fill={s.color}
                stroke="#ffffff"
                strokeWidth={1.2}
              />
            ))}
          </>
        )}
      </svg>

      <div className="chart-foot mono" style={{ paddingLeft: padLeft - 2 }}>
        <span>{history[0]?.label ?? 'Day 1'}</span>
        <span>{latest?.label ?? '—'}</span>
      </div>
    </div>
  );
}
