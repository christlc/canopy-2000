import { useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  CloudRain,
  Download,
  FolderOpen,
  Globe2,
  Landmark,
  Lock,
  MapPin,
  Newspaper,
  Save,
  Sparkles,
  Sun,
  ThermometerSun,
  TrendingUp,
  Trophy,
  Upload,
  Waves,
  X,
} from 'lucide-react';
import {
  BORDER_NEIGHBORS,
  DIFFICULTY_PROFILES,
  MAP_PRESETS,
  MILESTONE_TIERS,
  ORDINANCE_CATALOG,
  TOOL_CATALOG,
  TRADE_CONTRACTS,
  type FiscalDifficulty,
  type HistoryPoint,
  type ZoneType,
} from '../sim/types';
import { SCENARIO_CATALOG } from '../sim/systems/scenarios';
import { useGameStore, type DrawerTab } from '../state/gameStore';

const ZONE_LABELS: Record<Exclude<ZoneType, 'none'>, string> = {
  green_res: 'Green Residential',
  mixed_use: 'Mixed-Use Blocks',
  commercial_hub: 'Commercial & Civic',
  eco_industry: 'Eco-Industry',
};

const DIFFICULTY_ORDER: FiscalDifficulty[] = ['cozy', 'standard', 'veteran'];

export function CivicDrawer() {
  const drawerOpen = useGameStore((s) => s.drawerOpen);
  const drawerTab = useGameStore((s) => s.drawerTab);
  const world = useGameStore((s) => s.world);
  const scenarioMedals = useGameStore((s) => s.scenarioMedals);
  const saveSlots = useGameStore((s) => s.saveSlots);
  useGameStore((s) => s.version);

  const openDrawer = useGameStore((s) => s.openDrawer);
  const closeDrawer = useGameStore((s) => s.closeDrawer);
  const jumpToTile = useGameStore((s) => s.jumpToTile);
  const triggerWeather = useGameStore((s) => s.triggerWeather);
  const toggleOrdinance = useGameStore((s) => s.toggleOrdinance);
  const toggleTradeContract = useGameStore((s) => s.toggleTradeContract);
  const toggleSandboxMode = useGameStore((s) => s.toggleSandboxMode);
  const setDifficulty = useGameStore((s) => s.setDifficulty);
  const setTaxRate = useGameStore((s) => s.setTaxRate);
  const setWealthTaxRate = useGameStore((s) => s.setWealthTaxRate);
  const setTransitFunding = useGameStore((s) => s.setTransitFunding);
  const setCivicFunding = useGameStore((s) => s.setCivicFunding);
  const takeGreenBond = useGameStore((s) => s.takeGreenBond);
  const payOffGreenBond = useGameStore((s) => s.payOffGreenBond);
  const loadPreset = useGameStore((s) => s.loadPreset);
  const launchScenario = useGameStore((s) => s.launchScenario);
  const saveToSlot = useGameStore((s) => s.saveToSlot);
  const loadFromSlot = useGameStore((s) => s.loadFromSlot);
  const importSaveJson = useGameStore((s) => s.importSaveJson);
  const exportSaveJson = useGameStore((s) => s.exportSaveJson);
  const renameCity = useGameStore((s) => s.renameCity);
  const openChronicle = useGameStore((s) => s.openChronicle);

  const [newMapSize, setNewMapSize] = useState<32 | 48>(48);
  const [newAllParcels, setNewAllParcels] = useState<boolean>(false);
  const [newSandbox, setNewSandbox] = useState<boolean>(false);
  const [newTerraform, setNewTerraform] = useState<boolean>(false);
  const [newDifficulty, setNewDifficulty] = useState<FiscalDifficulty>('standard');
  const [cityDraft, setCityDraft] = useState<string>('');
  const [synergiesExpanded, setSynergiesExpanded] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!drawerOpen) return null;

  const m = world.metrics;
  const ledger = m.budgetLedger;
  const wp = m.wealthPop ?? { low: 0, mid: 0, high: 0 };
  const wd = m.wealthDemand ?? { low: 65, mid: 55, high: 30 };
  const wt = m.wealthTaxRates ?? { low: 8, mid: 8, high: 9 };
  const wpTotal = Math.max(1, wp.low + wp.mid + wp.high);
  const lowPct = Math.round((wp.low / wpTotal) * 100);
  const midPct = Math.round((wp.mid / wpTotal) * 100);
  const highPct = Math.max(0, 100 - lowPct - midPct);

  // Compute busiest transit hub & worst congested street for quick-jump overview
  let busiestStopIdx = -1;
  let busiestStopRiders = 0;
  let worstJamIdx = -1;
  let worstJamVol = 0;
  for (let i = 0; i < world.tiles.length; i++) {
    if (world.stopRidership[i] > busiestStopRiders) {
      busiestStopRiders = world.stopRidership[i];
      busiestStopIdx = i;
    }
    if (world.streetTraffic[i] > worstJamVol) {
      worstJamVol = world.streetTraffic[i];
      worstJamIdx = i;
    }
  }

  const tabs: Array<{ id: DrawerTab; label: string }> = [
    { id: 'pulse', label: 'Pulse' },
    { id: 'budget', label: 'Budget' },
    { id: 'ordinances', label: 'Ordinances' },
    { id: 'charts', label: 'Charts' },
    { id: 'maps', label: 'Maps' },
  ];

  const handleExport = () => {
    const json = exportSaveJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${world.cityName.toLowerCase().replace(/\s+/g, '-')}-canopy2000.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <aside className="civic-drawer hud-panel" aria-label="Civic Hub Drawer">
      <div className="drawer-header">
        <strong style={{ fontFamily: 'var(--font-display)', fontSize: 15 }}>
          Civic Hub — {world.cityName}
        </strong>
        <button id="btn-close-drawer" className="icon-btn" onClick={closeDrawer} title="Close Civic Hub (Esc)" aria-label="Close Civic Hub">
          <X size={15} />
        </button>
      </div>

      <div className="drawer-tabs">
        {tabs.map((t) => (
          <button
            key={t.id}
            id={`drawer-tab-${t.id}`}
            className={`drawer-tab ${drawerTab === t.id ? 'active' : ''}`}
            onClick={() => openDrawer(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="drawer-body">
        {drawerTab === 'pulse' && (
          <>
            {/* RMCI Demand Drivers & Transit Overview */}
            <div id="pulse-demand-card" className="advisor-card">
              <div className="advisor-head">
                <span className="advisor-name">RMCI Demand &amp; Transit Snapshot</span>
                <span className="advisor-role mono">
                  Jobs/Pop {m.population > 0 ? (m.jobs / m.population).toFixed(2) : '—'}
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 4 }}>
                {(
                  [
                    { key: 'green_res', label: 'Green Res', color: '#16a34a' },
                    { key: 'mixed_use', label: 'Mixed-Use', color: '#ea580c' },
                    { key: 'commercial_hub', label: 'Commerce', color: '#2563eb' },
                    { key: 'eco_industry', label: 'Eco-Ind', color: '#ca8a04' },
                  ] as const
                ).map((d) => {
                  const val = m.demand[d.key];
                  const pct = Math.max(5, Math.min(100, Math.round((val + 100) / 2)));
                  return (
                    <div key={d.key} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5 }}>
                        <span style={{ fontWeight: 600 }}>{d.label}</span>
                        <span className="mono" style={{ fontWeight: 700, color: val >= 0 ? d.color : '#dc2626' }}>
                          {val >= 0 ? `+${val}` : val}
                        </span>
                      </div>
                      <div className="meter-track">
                        <div className="meter-bar" style={{ width: `${pct}%`, background: d.color }} />
                      </div>
                    </div>
                  );
                })}
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--ink-secondary)', marginTop: 4 }}>
                Modal Split: <strong>Walk {m.walkPct}%</strong> · <strong>Bike {m.bikePct}%</strong> ·{' '}
                <strong>Transit {m.transitPct}%</strong> · Car {m.carPct}%
              </div>
              {(busiestStopIdx >= 0 || worstJamIdx >= 0) && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                  {busiestStopIdx >= 0 && (
                    <button
                      id="btn-jump-busiest-stop"
                      className="jump-link"
                      onClick={() => jumpToTile(busiestStopIdx)}
                    >
                      <MapPin size={10} style={{ display: 'inline', marginRight: 2 }} />
                      Busiest Stop ({Math.round(busiestStopRiders)} riders)
                    </button>
                  )}
                  {worstJamIdx >= 0 && worstJamVol >= 35 && (
                    <button
                      id="btn-jump-worst-jam"
                      className="jump-link"
                      onClick={() => jumpToTile(worstJamIdx)}
                    >
                      <MapPin size={10} style={{ display: 'inline', marginRight: 2 }} />
                      Top Traffic ({Math.round(worstJamVol)} cars/hr)
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Social Class & Housing Affordability Card */}
            <div id="pulse-wealth-card" className="advisor-card">
              <div className="advisor-head">
                <span className="advisor-name">Social Class &amp; Affordability</span>
                <span
                  className="advisor-role mono"
                  style={{
                    color:
                      (m.affordabilityScore ?? 82) >= 68
                        ? '#15803d'
                        : (m.affordabilityScore ?? 82) >= 48
                          ? '#d97706'
                          : '#dc2626',
                    fontWeight: 700,
                  }}
                >
                  Afford {m.affordabilityScore ?? 82}/100 · Rent {m.rentPressure ?? 25}
                </span>
              </div>
              <div className="wealth-share-bar" title={`§ ${lowPct}% · §§ ${midPct}% · §§§ ${highPct}%`}>
                <div style={{ width: `${lowPct}%`, background: '#f59e0b' }} />
                <div style={{ width: `${midPct}%`, background: '#14b8a6' }} />
                <div style={{ width: `${highPct}%`, background: '#6366f1' }} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5, marginTop: 5 }}>
                {(
                  [
                    { key: 'low', sym: '§ Working', pop: wp.low, share: lowPct, dem: wd.low, color: '#d97706' },
                    { key: 'mid', sym: '§§ Middle', pop: wp.mid, share: midPct, dem: wd.mid, color: '#0d9488' },
                    { key: 'high', sym: '§§§ Affluent', pop: wp.high, share: highPct, dem: wd.high, color: '#4f46e5' },
                  ] as const
                ).map((c) => (
                  <div key={c.key} style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: c.color }}>{c.sym}</span>
                    <span className="mono" style={{ fontSize: 10.5, fontWeight: 700 }}>
                      {c.pop.toLocaleString()} ({c.share}%)
                    </span>
                    <span className="mono" style={{ fontSize: 9.5, color: c.dem >= 0 ? 'var(--ink-secondary)' : '#dc2626' }}>
                      Dem {c.dem >= 0 ? `+${c.dem}` : c.dem}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
              Civic Advisors
            </div>
            {world.advisors.map((adv) => (
              <div key={adv.id} className={`advisor-card severity-${adv.severity}`}>
                <div className="advisor-head">
                  <span className="advisor-name">{adv.name}</span>
                  <span className="advisor-role">{adv.role}</span>
                </div>
                <div className="advisor-text">{adv.text}</div>
                {adv.targetTile !== undefined && (
                  <button
                    className="jump-link"
                    onClick={() => jumpToTile(adv.targetTile!)}
                  >
                    <MapPin size={11} style={{ display: 'inline', marginRight: 3 }} />
                    Jump to hotspot
                  </button>
                )}
              </div>
            ))}

            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-muted)', marginTop: 4 }}>
              Climate Stress Tests
            </div>
            <div className="stress-grid">
              <button id="btn-stress-heat" className="action-btn" onClick={() => triggerWeather('heatwave')}>
                <ThermometerSun size={13} color="#d97706" /> Test Heatwave
              </button>
              <button id="btn-stress-rain" className="action-btn" onClick={() => triggerWeather('cloudburst')}>
                <CloudRain size={13} color="#0284c7" /> Test Cloudburst
              </button>
              <button id="btn-stress-surge" className="action-btn" onClick={() => triggerWeather('storm_surge')}>
                <Waves size={13} color="#1d4ed8" /> Test Storm Surge
              </button>
              <button id="btn-stress-clear" className="action-btn" onClick={() => triggerWeather('clear')}>
                <Sun size={13} color="#15803d" /> Clear Skies
              </button>
            </div>

            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-muted)', marginTop: 4 }}>
              Citizen Pulse Feed
            </div>
            {world.citizenFeed.slice(0, 5).map((p) => (
              <div key={p.id} className="pulse-post">
                <span className="pulse-handle">{p.handle} · Day {p.day}</span>
                <span>{p.text}</span>
              </div>
            ))}
          </>
        )}

        {drawerTab === 'budget' && (
          <>
            <div id="fiscal-difficulty-card" className="advisor-card">
              <div className="advisor-head">
                <span className="advisor-name">Fiscal Difficulty</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  {DIFFICULTY_ORDER.map((diff) => {
                    const active = (world.difficulty ?? 'standard') === diff;
                    return (
                      <button
                        key={diff}
                        id={`btn-diff-${diff}`}
                        className={`cap-pill ${active ? 'active' : ''}`}
                        onClick={() => setDifficulty(diff)}
                      >
                        {DIFFICULTY_PROFILES[diff].label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--ink-secondary)', marginTop: 3 }}>
                {DIFFICULTY_PROFILES[world.difficulty ?? 'standard'].subtitle}
              </div>
              <div className="mono" style={{ fontSize: 10, color: 'var(--ink-muted)', marginTop: 2 }}>
                Tax {Math.round(DIFFICULTY_PROFILES[world.difficulty ?? 'standard'].taxMult * 100)}% · Upkeep{' '}
                {Math.round(DIFFICULTY_PROFILES[world.difficulty ?? 'standard'].upkeepMult * 100)}% · Grants{' '}
                {Math.round(DIFFICULTY_PROFILES[world.difficulty ?? 'standard'].grantMult * 100)}%
              </div>
            </div>

            <div className="inspector-grid">
              <div className="stat-box">
                <div className="stat-box-label">Monthly Income</div>
                <div className="stat-box-val" style={{ color: '#15803d' }}>+§{m.monthlyIncome}</div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Monthly Upkeep</div>
                <div className="stat-box-val" style={{ color: '#dc2626' }}>-§{m.monthlyUpkeep}</div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Net Cashflow</div>
                <div className="stat-box-val">{m.netCashflow >= 0 ? `+§${m.netCashflow}` : `§${m.netCashflow}`}</div>
              </div>
              <div className="stat-box">
                <div className="stat-box-label">Green Bond Debt</div>
                <div className="stat-box-val">§{m.bondDebt}</div>
              </div>
            </div>

            {ledger && (
              <div id="budget-ledger-card" className="ledger-grid">
                <div className="ledger-col">
                  <div className="ledger-title" style={{ color: '#15803d' }}>Revenue Breakdown</div>
                  <div className="ledger-row"><span>Green Res Tax</span><strong className="mono">+§{ledger.resTax}</strong></div>
                  <div className="ledger-row"><span>Mixed-Use Tax</span><strong className="mono">+§{ledger.mixedTax}</strong></div>
                  <div className="ledger-row"><span>Commerce Tax</span><strong className="mono">+§{ledger.commTax}</strong></div>
                  <div className="ledger-row"><span>Eco-Ind Tax</span><strong className="mono">+§{ledger.indTax}</strong></div>
                  {ledger.wealthTaxRev && (
                    <div
                      id="budget-wealth-tax-share"
                      className="ledger-row"
                      style={{ fontSize: 9.5, color: 'var(--ink-muted)', paddingTop: 1 }}
                    >
                      <span>By Class</span>
                      <span className="mono">
                        § {ledger.wealthTaxRev.low} · §§ {ledger.wealthTaxRev.mid} · §§§ {ledger.wealthTaxRev.high}
                      </span>
                    </div>
                  )}
                  <div className="ledger-row"><span>Transit Fares</span><strong className="mono">+§{ledger.transitFares}</strong></div>
                  {(ledger.powerExport > 0 || ledger.congestionPricing > 0) && (
                    <div className="ledger-row">
                      <span>Trade / Tolls</span>
                      <strong className="mono">+§{ledger.powerExport + ledger.congestionPricing}</strong>
                    </div>
                  )}
                  {ledger.greenGrant > 0 && (
                    <div className="ledger-row"><span>Eco-City Grant</span><strong className="mono">+§{ledger.greenGrant}</strong></div>
                  )}
                </div>
                <div className="ledger-col">
                  <div className="ledger-title" style={{ color: '#b91c1c' }}>Expense Breakdown</div>
                  <div className="ledger-row"><span>Roads &amp; Bikes</span><strong className="mono">-§{ledger.roadsUpkeep}</strong></div>
                  <div className="ledger-row"><span>Transit Dept.</span><strong className="mono">-§{ledger.transitUpkeep}</strong></div>
                  <div className="ledger-row"><span>Civic Services</span><strong className="mono">-§{ledger.civicUpkeep}</strong></div>
                  <div className="ledger-row"><span>Parks &amp; Sponge</span><strong className="mono">-§{ledger.climateUpkeep}</strong></div>
                  <div className="ledger-row"><span>Clean Grid</span><strong className="mono">-§{ledger.energyUpkeep}</strong></div>
                  <div className="ledger-row"><span>Ordinances/Trade</span><strong className="mono">-§{ledger.ordinancesCost + ledger.tradeCost}</strong></div>
                  {(ledger.stormRepairCost ?? 0) > 0 && (
                    <div className="ledger-row" style={{ color: '#b91c1c' }}>
                      <span>Storm Repairs</span>
                      <strong className="mono">-§{ledger.stormRepairCost}</strong>
                    </div>
                  )}
                  {ledger.bondPayment > 0 && (
                    <div className="ledger-row"><span>Bond Service</span><strong className="mono">-§{ledger.bondPayment}</strong></div>
                  )}
                </div>
              </div>
            )}

            <div
              id="budget-regional-summary"
              className="stat-box"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 9px' }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 600 }}>
                <Globe2 size={12} color="#0d9488" />
                Regional Links ({m.regionalConnections})
              </span>
              <span className="mono" style={{ fontSize: 11, fontWeight: 700, color: '#0d9488' }}>
                +{Math.min(4, m.regionalConnections) * 6}% Export Tax
              </span>
            </div>

            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-muted)', marginTop: 4 }}>
              Named Neighbor Trade Contracts
            </div>
            {TRADE_CONTRACTS.map((contract) => {
              const connected = world.connectedNeighbors[contract.edge];
              const active = connected && world.tradeContracts[contract.id];
              const edgeLabel = contract.edge.charAt(0).toUpperCase() + contract.edge.slice(1);
              return (
                <div key={contract.id} className="ordinance-row">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 12 }}>
                      {contract.name}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--ink-secondary)', marginTop: 1 }}>
                      {BORDER_NEIGHBORS[contract.edge].name} ({edgeLabel} border) ·{' '}
                      {contract.monthlyCost > 0 ? `§${contract.monthlyCost}/mo` : 'Revenue share'}
                    </div>
                    <div className="mono" style={{ fontSize: 10, color: 'var(--accent-tram)', marginTop: 3 }}>
                      {contract.impactSummary}
                    </div>
                  </div>
                  <button
                    id={`trade-${contract.id}`}
                    className={`ordinance-toggle ${active ? 'on' : ''}`}
                    disabled={!connected}
                    title={
                      connected
                        ? `Toggle trade contract with ${contract.neighborName}`
                        : `Build a street, tram, bikeway, or bay ferry to the ${edgeLabel} border first`
                    }
                    onClick={() => toggleTradeContract(contract.id)}
                  >
                    {!connected ? `Link ${edgeLabel}` : active ? 'Active' : 'Sign'}
                  </button>
                </div>
              );
            })}

            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-muted)', marginTop: 4 }}>
              Zone Tax Rates (5% – 15%)
            </div>
            {(Object.keys(ZONE_LABELS) as Array<Exclude<ZoneType, 'none'>>).map((zone) => (
              <div key={zone} className="tax-row">
                <span>{ZONE_LABELS[zone]}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    id={`tax-${zone}`}
                    type="range"
                    min={5}
                    max={15}
                    value={m.taxRates[zone]}
                    onChange={(e) => setTaxRate(zone, Number(e.target.value))}
                  />
                  <span className="mono" style={{ width: 32, textAlign: 'right', fontWeight: 700 }}>
                    {m.taxRates[zone]}%
                  </span>
                </div>
              </div>
            ))}

            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-muted)', marginTop: 6 }}>
              Wealth Tax Brackets (5% – 15%)
            </div>
            <div id="wealth-tax-formula-note" style={{ fontSize: 10, color: 'var(--ink-muted)', marginTop: -2, marginBottom: 2 }}>
              Blends 50/50 with Zone Taxes · Base yield: § 0.86× · §§ 1.04× · §§§ 1.38×
            </div>
            {(
              [
                { key: 'low', label: '§ Working Class', color: '#b45309' },
                { key: 'mid', label: '§§ Middle Class', color: '#0f766e' },
                { key: 'high', label: '§§§ Affluent', color: '#4338ca' },
              ] as const
            ).map((br) => (
              <div key={br.key} className="tax-row">
                <span style={{ fontWeight: 600, color: br.color }}>{br.label}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    id={`wealth-tax-${br.key}`}
                    type="range"
                    min={5}
                    max={15}
                    value={wt[br.key]}
                    onChange={(e) => setWealthTaxRate(br.key, Number(e.target.value))}
                  />
                  <span className="mono" style={{ width: 32, textAlign: 'right', fontWeight: 700 }}>
                    {wt[br.key]}%
                  </span>
                </div>
              </div>
            ))}

            <div className="advisor-card" style={{ marginTop: 4 }}>
              <div className="advisor-head">
                <span className="advisor-name">Transit Dept. Funding</span>
                <span className="advisor-role mono">
                  {(m.transitFunding ?? 100) >= 110
                    ? 'Express (3m)'
                    : (m.transitFunding ?? 100) >= 90
                      ? 'Standard (5m)'
                      : 'Reduced (9m)'}
                </span>
              </div>
              <div className="tax-row" style={{ marginTop: 4 }}>
                <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                  Scales stop capacity &amp; tram/metro speed
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    id="slider-transit-funding"
                    type="range"
                    min={50}
                    max={120}
                    step={5}
                    value={m.transitFunding ?? 100}
                    onChange={(e) => setTransitFunding(Number(e.target.value))}
                  />
                  <span className="mono" style={{ width: 38, textAlign: 'right', fontWeight: 700 }}>
                    {m.transitFunding ?? 100}%
                  </span>
                </div>
              </div>
            </div>

            <div className="advisor-card" style={{ marginTop: 4 }}>
              <div className="advisor-head">
                <span className="advisor-name">Eco-Civic Services Funding</span>
                <span className="advisor-role mono">
                  {(m.civicFunding ?? 100) >= 110
                    ? 'Expanded'
                    : (m.civicFunding ?? 100) >= 90
                      ? 'Standard'
                      : 'Lean'}
                </span>
              </div>
              <div className="tax-row" style={{ marginTop: 4 }}>
                <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                  Clinics, Eco-Schools &amp; Resilience Depots
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    id="slider-civic-funding"
                    type="range"
                    min={50}
                    max={120}
                    step={5}
                    value={m.civicFunding ?? 100}
                    onChange={(e) => setCivicFunding(Number(e.target.value))}
                  />
                  <span className="mono" style={{ width: 38, textAlign: 'right', fontWeight: 700 }}>
                    {m.civicFunding ?? 100}%
                  </span>
                </div>
              </div>
            </div>

            <div className="advisor-card" style={{ marginTop: 6 }}>
              <div className="advisor-head">
                <span className="advisor-name">Municipal Green Bond</span>
                <span className="advisor-role">4% Climate Rate</span>
              </div>
              <div className="advisor-text">
                Borrow §2,500 immediately to fund tramways, metro stations, solar arrays, or flood basins.
              </div>
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <button
                  id="btn-issue-bond"
                  className="action-btn primary"
                  style={{ flex: 1 }}
                  onClick={takeGreenBond}
                >
                  <Landmark size={13} /> Issue §2,500
                </button>
                {m.bondDebt > 0 && (
                  <button
                    id="btn-repay-bond"
                    className="action-btn"
                    style={{ flex: 1 }}
                    onClick={payOffGreenBond}
                  >
                    Repay §{Math.min(2500, m.bondDebt).toLocaleString()}
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {drawerTab === 'ordinances' && (
          <>
            <div id="city-synergies-card" className="advisor-card" style={{ marginBottom: 6 }}>
              <div className="advisor-head">
                <span className="advisor-name">District &amp; Policy Synergies</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span className="advisor-role">
                    {(m.activeSynergies?.length ?? 0)}/4 Active
                  </span>
                  <button
                    id="btn-toggle-synergies"
                    className="cap-pill"
                    style={{ fontSize: 10, padding: '1px 6px' }}
                    onClick={() => setSynergiesExpanded((prev) => !prev)}
                  >
                    {synergiesExpanded ? 'Recipes ▴' : 'Recipes ▾'}
                  </button>
                </div>
              </div>
              <div style={{ fontSize: 10.5, color: 'var(--ink-secondary)', marginTop: 3, lineHeight: 1.45 }}>
                {m.activeSynergies && m.activeSynergies.length > 0 ? (
                  <strong style={{ color: '#0f766e' }}>{m.activeSynergies.join(' · ')}</strong>
                ) : (
                  'Combine ordinances & eco-infrastructure to unlock citywide combo bonuses.'
                )}
              </div>
              {synergiesExpanded && (
                <div id="synergies-recipes-list" style={{ fontSize: 10, color: 'var(--ink-muted)', marginTop: 4, lineHeight: 1.4 }}>
                  • <strong>15-Minute Cyclist Boom</strong>: Bike Rebate + Free Transit (or 2+ Bike Hubs) + 75% Green → +8 LV &amp; +12% Com/Mix Tax<br />
                  • <strong>Urban Oasis Canopy</strong>: Cool Roofs + Canopy Protection + Conservatory (or 4+ Parks) → -1.5°C &amp; +5 Resil<br />
                  • <strong>Zero-Carbon Microgrid</strong>: Smart Microgrid + ≥95% Clean Grid + ≥50% Bat → -15% Grid Upkeep &amp; +§80/mo<br />
                  • <strong>Inclusive 15-Minute City</strong>: Community Land Trust + Free Transit + ≥70 Affordability → +8% Workplace Staffing
                </div>
              )}
            </div>
            {ORDINANCE_CATALOG.map((ord) => {
              const enabled = world.ordinances[ord.id];
              return (
                <div key={ord.id} className="ordinance-row">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 12.5 }}>{ord.name}</div>
                    <div style={{ fontSize: 11, color: 'var(--ink-secondary)', marginTop: 2 }}>
                      {ord.description}
                    </div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--accent-tram)', marginTop: 4 }}>
                      {ord.impactSummary} · §{ord.monthlyCost}/mo
                    </div>
                  </div>
                  <button
                    id={`ord-${ord.id}`}
                    className={`ordinance-toggle ${enabled ? 'on' : ''}`}
                    onClick={() => toggleOrdinance(ord.id)}
                  >
                    {enabled ? 'Active' : 'Off'}
                  </button>
                </div>
              );
            })}
          </>
        )}

        {drawerTab === 'charts' && (
          <>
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

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 }}>
              <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                <TrendingUp size={12} /> SC2000 Historical Ledger ({world.history.length}d)
              </span>
              <button
                id="btn-read-chronicle"
                className="action-btn"
                style={{ padding: '3px 7px', fontSize: 10.5 }}
                onClick={openChronicle}
              >
                <Newspaper size={11} /> Chronicle
              </button>
            </div>

            <MiniChart
              title="Population & Jobs"
              history={world.history}
              series={[
                { label: 'Pop', color: '#15803d', getValue: (h) => h.population },
                { label: 'Jobs', color: '#d97706', getValue: (h) => h.jobs },
              ]}
            />
            <MiniChart
              title="Municipal Treasury (§)"
              history={world.history}
              prefix="§"
              series={[{ label: 'Treasury', color: '#0d9488', getValue: (h) => h.treasury }]}
            />
            <MiniChart
              title="Green Mode % & Resilience"
              history={world.history}
              fixedMin={0}
              fixedMax={100}
              suffix="%"
              series={[
                { label: 'Green Mode', color: '#059669', getValue: (h) => h.greenModePct },
                { label: 'Resilience', color: '#2563eb', getValue: (h) => h.resilienceScore },
              ]}
            />
            <MiniChart
              title="Clean Grid % & Battery %"
              history={world.history}
              fixedMin={0}
              fixedMax={100}
              suffix="%"
              series={[
                { label: 'Grid', color: '#0d9488', getValue: (h) => h.cleanEnergyPct ?? 100 },
                { label: 'Bat', color: '#d97706', getValue: (h) => h.gridChargePct ?? 100 },
              ]}
            />
            <MiniChart
              title="Avg City Temperature (°C)"
              history={world.history}
              fixedMin={16}
              fixedMax={42}
              suffix="°C"
              decimals={1}
              series={[{ label: 'Avg Temp', color: '#ea580c', getValue: (h) => h.avgTempC }]}
            />
          </>
        )}

        {drawerTab === 'maps' && (
          <>
            {/* Editable City Charter Name */}
            <div className="map-config-box" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input
                id="input-city-name"
                type="text"
                maxLength={24}
                placeholder={world.cityName}
                value={cityDraft}
                onChange={(e) => setCityDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && cityDraft.trim()) {
                    renameCity(cityDraft);
                    setCityDraft('');
                  }
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: '4px 8px',
                  fontSize: 11.5,
                  borderRadius: 5,
                  border: '1px solid var(--border-hairline)',
                  background: '#ffffff',
                }}
              />
              <button
                id="btn-rename-city"
                className="action-btn"
                style={{ padding: '4px 9px', fontSize: 11 }}
                disabled={!cityDraft.trim()}
                onClick={() => {
                  renameCity(cityDraft);
                  setCityDraft('');
                }}
              >
                Rename City
              </button>
            </div>

            {/* 5-Tier City Milestone Ladder + Sandbox Toggle */}
            <div className="advisor-card">
              <div className="advisor-head">
                <span className="advisor-name" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Sparkles size={13} color="#d97706" />
                  Milestone Ladder (Tier {world.milestoneTier}/5)
                </span>
                <button
                  id="btn-toggle-sandbox"
                  className={`ordinance-toggle ${world.sandboxMode ? 'on' : ''}`}
                  style={{ padding: '2px 8px', fontSize: 10 }}
                  onClick={toggleSandboxMode}
                  title="Sandbox unlocks all tools, landmarks & free parcel expansion immediately"
                >
                  {world.sandboxMode ? 'Sandbox ON' : 'Career Mode'}
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, marginTop: 4 }}>
                {MILESTONE_TIERS.map((tier) => {
                  const unlocked = world.sandboxMode || world.unlockedLandmarks.includes(tier.landmark);
                  return (
                    <div key={tier.tier} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 5, color: unlocked ? '#15803d' : 'var(--ink-secondary)' }}>
                        {unlocked ? <CheckCircle2 size={12} color="#15803d" /> : <Lock size={11} color="#94a3b8" />}
                        <strong>T{tier.tier}</strong> {tier.title} · {TOOL_CATALOG[tier.landmark].shortName}
                      </span>
                      <span className="mono" style={{ fontSize: 10, color: unlocked ? '#15803d' : 'var(--ink-muted)' }}>
                        {unlocked ? 'Unlocked' : `${Math.min(m.population, tier.minPop)}/${tier.minPop} Pop`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
                Save Slots &amp; JSON
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button id="btn-export-json" className="action-btn" style={{ padding: '3px 7px', fontSize: 10.5 }} onClick={handleExport} title="Export JSON">
                  <Download size={11} /> Export
                </button>
                <button
                  id="btn-import-json"
                  className="action-btn"
                  style={{ padding: '3px 7px', fontSize: 10.5 }}
                  onClick={() => fileInputRef.current?.click()}
                  title="Import JSON save file"
                >
                  <Upload size={11} /> Import
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === 'string') importSaveJson(reader.result);
                    };
                    reader.readAsText(file);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {([1, 2, 3] as const).map((slot) => {
                const meta = saveSlots[slot - 1];
                return (
                  <div key={slot} className="save-slot-row">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 11.5 }}>
                        Slot {slot} · {meta ? meta.cityName : 'Empty Slot'}
                      </div>
                      <div className="mono" style={{ fontSize: 10, color: 'var(--ink-muted)' }}>
                        {meta ? `Pop ${meta.population.toLocaleString()} · Yr ${meta.year} · ${meta.size}×${meta.size}` : 'Ready to save'}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        id={`btn-save-slot-${slot}`}
                        className="action-btn primary"
                        style={{ padding: '3px 7px', fontSize: 10.5 }}
                        onClick={() => saveToSlot(slot)}
                      >
                        <Save size={11} /> Save
                      </button>
                      <button
                        id={`btn-load-slot-${slot}`}
                        className="action-btn"
                        style={{ padding: '3px 7px', fontSize: 10.5 }}
                        disabled={!meta}
                        onClick={() => loadFromSlot(slot)}
                      >
                        <FolderOpen size={11} /> Load
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* 3 Playable Challenge Scenarios */}
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-muted)', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
              <Trophy size={12} color="#d97706" /> Challenge Scenarios
            </div>
            {SCENARIO_CATALOG.map((sc) => {
              const medal = scenarioMedals[sc.id];
              return (
                <div key={sc.id} className="ordinance-row">
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontWeight: 700, fontSize: 12 }}>{sc.title}</span>
                      <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-muted)' }}>
                        {sc.difficulty} · {sc.mapSize}×{sc.mapSize}
                      </span>
                      {medal !== 'none' && (
                        <span className={`medal-pill small medal-${medal}`}>
                          <Award size={10} /> {medal}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
                      {sc.subtitle}
                    </div>
                    <div className="mono" style={{ fontSize: 10, color: 'var(--accent-tram)', marginTop: 3 }}>
                      {sc.goalSummary}
                    </div>
                  </div>
                  <button
                    id={`btn-scenario-${sc.id}`}
                    className="action-btn primary"
                    style={{ padding: '5px 9px', fontSize: 11 }}
                    onClick={() => launchScenario(sc.id)}
                  >
                    Play
                  </button>
                </div>
              );
            })}

            {/* New Map Size & Parcel Configurator */}
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--ink-muted)', marginTop: 4 }}>
              Start New Map / Preset
            </div>
            <div className="map-config-box">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 700 }}>Map Scale</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    id="btn-size-32"
                    className={`cap-pill ${newMapSize === 32 ? 'active' : ''}`}
                    onClick={() => setNewMapSize(32)}
                  >
                    32×32 Diorama
                  </button>
                  <button
                    id="btn-size-48"
                    className={`cap-pill ${newMapSize === 48 ? 'active' : ''}`}
                    onClick={() => setNewMapSize(48)}
                  >
                    48×48 Metropolis
                  </button>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 6 }}>
                <span style={{ fontSize: 11, fontWeight: 700 }}>Economy</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  {DIFFICULTY_ORDER.map((diff) => (
                    <button
                      key={diff}
                      id={`btn-new-diff-${diff}`}
                      className={`cap-pill ${newDifficulty === diff ? 'active' : ''}`}
                      onClick={() => setNewDifficulty(diff)}
                    >
                      {DIFFICULTY_PROFILES[diff].label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="mono" style={{ fontSize: 10, color: 'var(--ink-muted)', marginTop: 4 }}>
                Start §{DIFFICULTY_PROFILES[newDifficulty].startingTreasury.toLocaleString()} · Tax{' '}
                {Math.round(DIFFICULTY_PROFILES[newDifficulty].taxMult * 100)}% · Upkeep{' '}
                {Math.round(DIFFICULTY_PROFILES[newDifficulty].upkeepMult * 100)}%
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11, color: 'var(--ink-secondary)', marginTop: 6 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                  <input
                    id="chk-all-parcels"
                    type="checkbox"
                    checked={newAllParcels}
                    onChange={(e) => setNewAllParcels(e.target.checked)}
                  />
                  All Parcels Open
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                  <input
                    id="chk-new-sandbox"
                    type="checkbox"
                    checked={newSandbox}
                    onChange={(e) => setNewSandbox(e.target.checked)}
                  />
                  Sandbox Mode
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                  <input
                    id="chk-new-terraform"
                    type="checkbox"
                    checked={newTerraform}
                    onChange={(e) => setNewTerraform(e.target.checked)}
                  />
                  Sculpt Terrain First (§0)
                </label>
              </div>
            </div>

            {MAP_PRESETS.map((preset) => (
              <div key={preset.id} className="ordinance-row">
                <div>
                  <div style={{ fontWeight: 700, fontSize: 12.5 }}>{preset.name}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-secondary)', marginTop: 2 }}>
                    {preset.subtitle}
                  </div>
                </div>
                <button
                  id={`preset-${preset.id}`}
                  className="action-btn"
                  onClick={() =>
                    loadPreset(
                      preset.id,
                      preset.seed,
                      preset.id === 'demo_city' ? 32 : newMapSize,
                      {
                        allParcelsOpen: preset.id === 'demo_city' ? true : newAllParcels,
                        sandboxMode: preset.id === 'demo_city' ? true : newSandbox,
                        difficulty: newDifficulty,
                        terraformMode: preset.id === 'demo_city' ? false : newTerraform,
                      }
                    )
                  }
                >
                  Launch
                </button>
              </div>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}

interface ChartSeries {
  label: string;
  color: string;
  getValue: (h: HistoryPoint) => number;
}

function MiniChart({
  title,
  history,
  series,
  fixedMin,
  fixedMax,
  prefix = '',
  suffix = '',
  decimals = 0,
}: {
  title: string;
  history: HistoryPoint[];
  series: ChartSeries[];
  fixedMin?: number;
  fixedMax?: number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const w = 328;
  const h = 80;
  const padLeft = 36;
  const padRight = 8;
  const padY = 9;

  const allVals = history.flatMap((pt) => series.map((s) => s.getValue(pt)));
  const rawMin = fixedMin ?? (allVals.length > 0 ? Math.min(0, ...allVals) : 0);
  const rawMax = fixedMax ?? (allVals.length > 0 ? Math.max(...allVals) : 100);
  const span = Math.max(1, rawMax - rawMin);

  const mapX = (i: number) => {
    if (history.length <= 1) return padLeft + (w - padLeft - padRight) / 2;
    return padLeft + (i / (history.length - 1)) * (w - padLeft - padRight);
  };
  const mapY = (v: number) => {
    const t = Math.max(0, Math.min(1, (v - rawMin) / span));
    return h - padY - t * (h - padY * 2);
  };

  const activeIndex =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < history.length
      ? hoverIdx
      : history.length - 1;
  const activePoint = history[activeIndex];
  const latest = history[history.length - 1];
  const fmt = (v: number) => `${prefix}${decimals > 0 ? v.toFixed(decimals) : Math.round(v).toLocaleString()}${suffix}`;
  const fmtAxis = (v: number) => {
    if (Math.abs(v) >= 1000) return `${prefix}${(v / 1000).toFixed(1)}k`;
    return `${prefix}${decimals > 0 ? v.toFixed(0) : Math.round(v)}${suffix}`;
  };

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
          ) : null}
        </span>
        <div className="chart-legend">
          {series.map((s) => (
            <span key={s.label} className="mono" style={{ color: s.color, fontWeight: 700 }}>
              {s.label} {activePoint ? fmt(s.getValue(activePoint)) : '—'}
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

        {/* Compact Y-axis max & min bounds */}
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

        {/* Interactive hover hairline & point markers */}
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
