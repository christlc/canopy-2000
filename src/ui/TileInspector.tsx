import { useEffect, useRef, useState } from 'react';
import { Building2, Bus, Route, X, Zap } from 'lucide-react';
import { TOOL_CATALOG, WEALTH_LABELS, ZONE_MAX_TIER, type CommuteMode, type InfraType } from '../sim/types';
import { getParcelPrice, isTileInOwnedParcel, parcelCoordsOf } from '../sim/world';
import { getTramFreightHeadwayMult, TRAM_FREIGHT_SOFT_CAP } from '../sim/systems/mobility';
import { getSelectedTileEntity, useGameStore } from '../state/gameStore';

const MODE_META: Record<CommuteMode, { label: string; color: string }> = {
  walk: { label: 'Walk', color: '#d97706' },
  bike: { label: 'Bike', color: '#059669' },
  bus: { label: 'Bus', color: '#0ea5e9' },
  tram: { label: 'Tram', color: '#0891b2' },
  metro: { label: 'Metro', color: '#2563eb' },
  ferry: { label: 'Ferry', color: '#0284c7' },
  car: { label: 'Car', color: '#dc2626' },
  freight: { label: 'Freight', color: '#92400e' },
};

const LANDMARK_IMPACT: Partial<Record<Exclude<InfraType, 'none'>, { badge: string; detail: string }>> = {
  mayors_hall: {
    badge: '+14 LV · r=7',
    detail: 'Boosts Land Value by +14 within 7 tiles and cools nearby blocks (-1.0°C).',
  },
  botanical_conservatory: {
    badge: '-3.8°C · r=8',
    detail: 'Glass biome dome radiating strong -3.8°C microclimate cooling, 96% sponge absorption, and +10 Land Value across 8 tiles.',
  },
  grand_mobility_hub: {
    badge: '+20% Cap · 1,200',
    detail: 'Intermodal centerpiece serving 1,200 riders/day and boosting station capacity citywide by +20%.',
  },
  offshore_tidal_array: {
    badge: '120 MW · 24/7',
    detail: 'Constant clean coastal tidal baseload power day and night — unaffected by cloudbursts or nightfall.',
  },
  eco_arcology: {
    badge: '360 Pop · 28 MW',
    detail: 'Self-sustaining biodome housing 360 residents & 220 jobs with integrated solar/wind power and -2.5°C cooling.',
  },
};

export function TileInspector() {
  const state = useGameStore();
  const info = getSelectedTileEntity(state);
  const panelRef = useRef<HTMLElement | null>(null);
  const selX = info?.x ?? -1;
  const selY = info?.y ?? -1;

  useEffect(() => {
    panelRef.current?.scrollTo(0, 0);
  }, [selX, selY]);

  if (!info) return null;

  const {
    tile,
    x,
    y,
    elevation,
    temp,
    permeability,
    waterDepth,
    retentionFill,
    reach15Min,
    transitScore,
    landValue,
    gentrificationRisk,
    neighborWealthFriction,
    streetTraffic,
    freightTraffic,
    tramFreightLoad,
    stopRidership,
    stopCapacity,
    routeQuery,
    busCorridorActive,
    interchangePartners,
    isSunkenCanal,
    civicInfo,
    energyInfo,
    jobClassBreakdown,
  } = info;

  let title = elevation === 0 ? 'Coastal Bay / River' : 'Natural Meadow Terrace';
  if (tile.infra !== 'none') {
    title = TOOL_CATALOG[tile.infra].name;
  } else if (tile.network !== 'none') {
    title = TOOL_CATALOG[tile.network].name;
    if (tile.network === 'complete_street' && tile.sharedBike) {
      title = 'Complete Street + Bike Crossing';
    } else if (tile.network === 'tram_avenue' && tile.sharedStreet) {
      title = 'Tramway + Street Crossing';
    } else if (tile.network === 'tram_avenue' && tile.sharedBike) {
      title = 'Tramway + Bike Crossing';
    }
    if (elevation === 0) {
      title += ' (Bridge)';
    }
  } else if (tile.zone !== 'none') {
    const maxTier = Math.min(ZONE_MAX_TIER[tile.zone], tile.heightCap);
    title = `${TOOL_CATALOG[tile.zone].name} (Tier ${tile.tier}/${maxTier})`;
  }

  const tileWealth = tile.zone !== 'none' && tile.tier > 0 ? (tile.wealth ?? (tile.tier >= 3 ? 2 : 1)) : null;

  const baseBlockers = tile.bottlenecks && tile.bottlenecks.length > 0 ? tile.bottlenecks : [tile.bottleneck];
  const isPausedUndeveloped =
    state.speed === 0 &&
    !state.world.terraformMode &&
    tile.zone !== 'none' &&
    tile.tier === 0 &&
    !tile.flooded &&
    tile.powered &&
    !baseBlockers.some((b) => b.includes('Needs') || b.includes('Low ') || b.includes('Brownout') || b.includes('Flood'));
  const blockers = isPausedUndeveloped
    ? ['Simulation is paused — press Space or Play ▶ to start development']
    : baseBlockers;
  const isWarn =
    isPausedUndeveloped ||
    tile.flooded ||
    !tile.powered ||
    Boolean(tile.dilapidated) ||
    (tile.distressTicks ?? 0) >= 6 ||
    gentrificationRisk >= 65 ||
    neighborWealthFriction >= 45 ||
    blockers.some(
      (b) =>
        b.includes('Needs') ||
        b.includes('Low ') ||
        b.includes('Too hot') ||
        b.includes('Flood') ||
        b.includes('Brownout') ||
        b.includes('downgrade') ||
        b.includes('unhappy') ||
        b.includes('Dilapidated') ||
        b.includes('gentrification')
    );

  const stopLoadPct = stopCapacity > 0 ? Math.round((stopRidership / stopCapacity) * 100) : 0;
  const isStreetTile = tile.network === 'complete_street' || tile.sharedStreet;
  const trafficLevel =
    streetTraffic >= 95 ? 'Heavy Jam' : streetTraffic >= 75 ? 'Congested' : streetTraffic >= 40 ? 'Busy' : 'Smooth';
  const canCovenant = tile.zone === 'green_res' || tile.zone === 'mixed_use';
  const canHistorical = tile.zone !== 'none' && tile.tier > 0;

  return (
    <section ref={panelRef} className="tile-inspector hud-panel" aria-label="Tile Inspector and Route Query">
      <div className="inspector-head">
        <div>
          <div className="inspector-title">{title}</div>
          <div className="inspector-coords mono">
            Tile ({x}, {y}) · Terrace L{elevation}
            {(tile.constructionTicks ?? 0) > 0 && ' · Building'}
          </div>
          {tileWealth && (
            <div className="wealth-badge-row">
              <span className={`wealth-badge tier-${tileWealth}`}>
                {WEALTH_LABELS[tileWealth]}
              </span>
              {tile.affordableLock && (
                <span className="wealth-badge covenant">Affordable § Lock</span>
              )}
              {tile.dilapidated && (
                <span className="wealth-badge danger">Dilapidated</span>
              )}
              {tileWealth === 3 && neighborWealthFriction >= 45 && (
                <span className="wealth-badge danger">NIMBY Clash</span>
              )}
              {gentrificationRisk >= 65 && (
                <span className="wealth-badge warn">Gentrifying</span>
              )}
            </div>
          )}
        </div>
        <button
          id="btn-close-inspector"
          className="icon-btn"
          onClick={() => state.selectTile(null)}
          title="Close Inspector"
        >
          <X size={14} />
        </button>
      </div>

      {!isTileInOwnedParcel(state.world, x, y) && (() => {
        const { px, py } = parcelCoordsOf(state.world, x, y);
        const price = getParcelPrice(state.world);
        return (
          <div id="inspector-locked-parcel" className="route-query-card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
              Outside city charter boundary
            </span>
            <button
              id="btn-insp-unlock-parcel"
              className="action-btn primary"
              style={{ padding: '4px 8px', fontSize: 10.5, whiteSpace: 'nowrap' }}
              onClick={() => state.setPendingParcelBuy({ px, py })}
            >
              {price > 0 ? `Unlock (§${price.toLocaleString()})` : 'Unlock Sector'}
            </button>
          </div>
        );
      })()}

      {(canCovenant || canHistorical) && (
        <div className="inspector-quick-actions" id="inspector-quick-actions">
          {canCovenant && (
            <button
              id="btn-toggle-affordable"
              className={`action-btn inspector-quick-btn ${tile.affordableLock ? 'primary' : ''}`}
              onClick={() => state.toggleTileAffordableLock(x, y)}
              title="Toggle per-lot Affordable Covenant (§ Working-Class lock)"
            >
              {tile.affordableLock ? '🛡 § Locked' : '🛡 § Lock'}
            </button>
          )}
          {canHistorical && (
            <button
              id="btn-toggle-historical"
              className={`action-btn inspector-quick-btn ${tile.historical ? 'primary' : ''}`}
              onClick={() => state.toggleTileHistorical(x, y)}
              title="Preserve building at its current tier (prevents upgrades)"
            >
              {tile.historical ? '★ Historic' : '☆ Historic'}
            </button>
          )}
        </div>
      )}

      {tile.infra !== 'none' && LANDMARK_IMPACT[tile.infra] && (
        <div id="landmark-impact-card" className="route-query-card">
          <div className="route-query-head">
            <span style={{ fontWeight: 700, color: '#0f766e' }}>Landmark Aura &amp; Bonus</span>
            <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: '#0d9488' }}>
              {LANDMARK_IMPACT[tile.infra]!.badge}
            </span>
          </div>
          <div style={{ fontSize: 11, color: 'var(--ink-secondary)', lineHeight: 1.35 }}>
            {LANDMARK_IMPACT[tile.infra]!.detail}
          </div>
        </div>
      )}

      {civicInfo && (
        <div id="civic-building-card" className="route-query-card">
          <div className="route-query-head">
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#3730a3' }}>
              <Building2 size={13} color="#4f46e5" />
              Civic Service Operations
            </span>
            <span
              className="mono"
              style={{
                fontSize: 10.5,
                fontWeight: 700,
                color: civicInfo.operational ? '#0f766e' : '#dc2626',
              }}
            >
              {civicInfo.operational
                ? civicInfo.reachMinutes > 0
                  ? `Funding ${civicInfo.fundingPct}%`
                  : `Aura r=${civicInfo.auraRadius ?? 7}`
                : 'Offline'}
            </span>
          </div>

          <div className="inspector-grid" style={{ marginTop: 4, marginBottom: 5 }}>
            <div className="stat-box" id="civic-users-served">
              <div className="stat-box-label">Users Served</div>
              <div className="stat-box-val" style={{ color: '#3730a3' }}>
                {civicInfo.servedUsers.toLocaleString()}
                <span className="stat-box-sub">
                  {civicInfo.servedPop.toLocaleString()} res · {civicInfo.servedJobs.toLocaleString()} jobs
                </span>
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">
                {civicInfo.reachMinutes > 0 ? 'Transit Reach' : 'Aura Coverage'}
              </div>
              <div className="stat-box-val">
                {civicInfo.reachMinutes > 0 ? `${civicInfo.reachMinutes} min` : `r=${civicInfo.auraRadius ?? 7} tiles`}
                <span className="stat-box-sub">
                  {civicInfo.servedBlocks} blk · {civicInfo.servedCityUsersPct}% users
                </span>
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">Monthly Upkeep</div>
              <div className="stat-box-val" style={{ color: '#b45309' }}>
                -§{civicInfo.monthlyUpkeep}/mo
                <span className="stat-box-sub">
                  {civicInfo.coolingRadius ? `Aura r=${civicInfo.coolingRadius}` : 'Walk-in r=2.5'}
                </span>
              </div>
            </div>
            <div className="stat-box">
              <div className="stat-box-label">
                {civicInfo.reachMinutes > 0 ? 'Network Link' : 'City Coverage'}
              </div>
              <div
                className="stat-box-val"
                style={{
                  color:
                    civicInfo.reachMinutes > 0
                      ? civicInfo.networkConnected
                        ? '#15803d'
                        : '#d97706'
                      : '#0f766e',
                }}
              >
                {civicInfo.reachMinutes > 0
                  ? civicInfo.networkConnected
                    ? 'Connected'
                    : 'Walk-in Only'
                  : `${civicInfo.cityCoveragePct}% blk`}
                <span className="stat-box-sub">
                  {civicInfo.reachMinutes > 0
                    ? civicInfo.networkConnected
                      ? `City cov ${civicInfo.cityCoveragePct}%`
                      : 'Link street/stop'
                    : 'Built blocks'}
                </span>
              </div>
            </div>
          </div>

          {civicInfo.servedPop > 0 && (
            <div
              id="civic-served-class-row"
              className="mono"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 10,
                padding: '3px 6px',
                marginBottom: 5,
                borderRadius: 5,
                background: 'rgba(79, 70, 229, 0.06)',
                color: 'var(--ink-secondary)',
              }}
            >
              <span style={{ fontWeight: 700, color: '#3730a3' }}>Served Res:</span>
              <span style={{ color: '#b45309' }}>§ {civicInfo.servedUsersByClass.low.toLocaleString()}</span>
              <span style={{ color: '#0f766e' }}>§§ {civicInfo.servedUsersByClass.mid.toLocaleString()}</span>
              <span style={{ color: '#4338ca' }}>§§§ {civicInfo.servedUsersByClass.high.toLocaleString()}</span>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5, color: 'var(--ink-secondary)', lineHeight: 1.35 }}>
            {civicInfo.effects.map((line, i) => (
              <div key={i}>• {line}</div>
            ))}
          </div>
        </div>
      )}

      {energyInfo && (
        <div id="energy-building-card" className="route-query-card">
          <div className="route-query-head">
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#0f766e' }}>
              <Zap size={13} color={energyInfo.operational ? '#0d9488' : '#dc2626'} />
              Energy Facility Telemetry
            </span>
            <span
              className="mono"
              style={{
                fontSize: 10.5,
                fontWeight: 700,
                color: !energyInfo.operational
                  ? '#dc2626'
                  : energyInfo.statusLabel === 'Night Idle' || energyInfo.statusLabel === 'Depleted'
                    ? '#d97706'
                    : '#0f766e',
              }}
            >
              {energyInfo.statusLabel}
            </span>
          </div>

          <div className="inspector-grid" style={{ marginTop: 4, marginBottom: 5 }}>
            {energyInfo.kind === 'battery_bank' ? (
              <>
                <div className="stat-box">
                  <div className="stat-box-label">Bank Storage</div>
                  <div className="stat-box-val">
                    {energyInfo.bankStoredMWh} / {energyInfo.storageCapMWh} MWh
                    <span className="stat-box-sub">
                      Grid charge {energyInfo.gridChargePct ?? 0}%
                    </span>
                  </div>
                </div>
                <div className="stat-box">
                  <div className="stat-box-label">Grid Balance</div>
                  <div
                    className="stat-box-val"
                    style={{ color: (energyInfo.gridNetMW ?? 0) >= 0 ? '#15803d' : '#d97706' }}
                  >
                    {(energyInfo.gridNetMW ?? 0) >= 0 ? `+${energyInfo.gridNetMW}` : energyInfo.gridNetMW} MW
                    <span className="stat-box-sub">Upkeep -§{energyInfo.monthlyUpkeep}/mo</span>
                  </div>
                </div>
              </>
            ) : energyInfo.kind === 'district_cooling' ? (
              <>
                <div className="stat-box">
                  <div className="stat-box-label">Blocks Cooled</div>
                  <div className="stat-box-val">
                    {energyInfo.cooledBlocks ?? 0}
                    <span className="stat-box-sub">
                      {(energyInfo.cooledPop ?? 0).toLocaleString()} res · -{energyInfo.acLoadCutPct}% AC
                    </span>
                  </div>
                </div>
                <div className="stat-box">
                  <div className="stat-box-label">Power / Upkeep</div>
                  <div className="stat-box-val" style={{ color: '#b45309' }}>
                    {energyInfo.demandMW} MW
                    <span className="stat-box-sub">-§{energyInfo.monthlyUpkeep}/mo · r={energyInfo.coolingRadius}</span>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="stat-box">
                  <div className="stat-box-label">Live Output</div>
                  <div
                    className="stat-box-val"
                    style={{ color: energyInfo.outputMW > 0 ? '#0f766e' : '#d97706' }}
                  >
                    {energyInfo.outputMW} MW
                    <span className="stat-box-sub">
                      Peak {energyInfo.peakMW} MW{energyInfo.demandMW > 0 ? ` · Load ${energyInfo.demandMW} MW` : ''}
                    </span>
                  </div>
                </div>
                <div className="stat-box">
                  <div className="stat-box-label">Grid Share / Cost</div>
                  <div className="stat-box-val">
                    {energyInfo.cityGenSharePct}% of gen
                    <span className="stat-box-sub">-§{energyInfo.monthlyUpkeep}/mo upkeep</span>
                  </div>
                </div>
              </>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5, color: 'var(--ink-secondary)', lineHeight: 1.35 }}>
            {energyInfo.factors.map((line, i) => (
              <div key={i}>• {line}</div>
            ))}
          </div>
        </div>
      )}

      {tile.infra === 'bus_stop' && (
        <div id="bus-corridor-card" className="route-query-card">
          <div className="route-query-head">
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#0369a1' }}>
              <Bus size={13} color="#0ea5e9" />
              Electric Bus Line
            </span>
            <span
              className="mono"
              style={{
                fontSize: 10.5,
                fontWeight: 700,
                color:
                  tile.flooded || !tile.powered
                    ? '#dc2626'
                    : !busCorridorActive
                      ? '#d97706'
                      : streetTraffic >= 55
                        ? '#dc2626'
                        : '#0f766e',
              }}
            >
              {tile.flooded
                ? 'Line Paused (Flooded)'
                : !tile.powered
                  ? 'Line Paused (No Power)'
                  : !busCorridorActive
                    ? 'Needs 2nd Stop'
                    : streetTraffic >= 55
                      ? 'Traffic Delay'
                      : 'Line Active'}
            </span>
          </div>
          <div style={{ fontSize: 10.5, color: 'var(--ink-secondary)', lineHeight: 1.35 }}>
            {tile.flooded
              ? 'Floodwater has suspended bus service at this stop — drain the street with Sponge Parks or Flood Pumps.'
              : !tile.powered
                ? 'No clean grid power reaching this Electric Bus Stop — restore power to resume line service.'
                : !busCorridorActive
                  ? 'Place a 2nd Electric Bus Stop along this Complete Street to open a two-way bus corridor.'
                  : streetTraffic >= 55
                    ? `Street congestion (${Math.round(streetTraffic)} cars/hr) is slowing headways and trimming stop capacity.`
                    : 'Clear street corridor — buses run at full express speed (0.82 min/tile) and boost 15-min Civic reach.'}
          </div>
        </div>
      )}

      {(routeQuery.totalTrips > 0 || (tile.infra === 'bus_stop' && Boolean(routeQuery.summary))) && (
        <div id="route-query-panel" className="route-query-card">
          <div className="route-query-head">
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700 }}>
              <Route size={13} color="#0d9488" />
              Route Query
            </span>
            <span className="mono" style={{ fontWeight: 700 }}>
              {routeQuery.totalTrips} trips · {routeQuery.routes.length} flows
            </span>
          </div>
          {routeQuery.summary && (
            <div style={{ fontSize: 10.5, color: 'var(--ink-secondary)', marginBottom: 4 }}>
              {routeQuery.summary}
            </div>
          )}
          <div className="mode-pill-row">
            {(['walk', 'bike', 'bus', 'tram', 'metro', 'ferry', 'car', 'freight'] as CommuteMode[]).map((mode) => {
              const count = routeQuery.byMode[mode];
              if (count <= 0) return null;
              return (
                <span
                  key={mode}
                  className="mode-pill mono"
                  style={{ background: MODE_META[mode].color }}
                >
                  {MODE_META[mode].label} {count}
                </span>
              );
            })}
          </div>
          {routeQuery.routes.length > 0 && (() => {
            const worldSize = state.world.size;
            const tiles = state.world.tiles;
            const shortLabel = (tileIdx: number) => {
              const t = tiles[tileIdx];
              if (!t) return 'Tile';
              if (t.zone === 'green_res') return 'Res';
              if (t.zone === 'mixed_use') return 'Mix';
              if (t.zone === 'commercial_hub') return 'Com';
              if (t.zone === 'eco_industry') return 'Ind';
              if (t.infra !== 'none') return TOOL_CATALOG[t.infra].shortName;
              const tx = tileIdx % worldSize;
              const ty = Math.floor(tileIdx / worldSize);
              if (tx === 0 || ty === 0 || tx === worldSize - 1 || ty === worldSize - 1) return 'Border';
              return 'Road';
            };
            const shownFlows = [...routeQuery.routes]
              .sort((a, b) => (a.mode === 'car' ? -1 : b.mode === 'car' ? 1 : b.riders - a.riders))
              .slice(0, 4);
            return (
              <div
                id="route-flow-list"
                style={{
                  marginTop: 5,
                  paddingTop: 5,
                  borderTop: '1px solid rgba(15, 23, 42, 0.08)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                  fontSize: 10,
                }}
              >
                {shownFlows.map((r, idx) => {
                  const fx = r.fromIdx % worldSize;
                  const fy = Math.floor(r.fromIdx / worldSize);
                  const tx = r.toIdx % worldSize;
                  const ty = Math.floor(r.toIdx / worldSize);
                  return (
                    <div
                      key={`${r.mode}-${r.fromIdx}-${r.toIdx}-${idx}`}
                      className="mono"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        flexWrap: 'wrap',
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      <span
                        style={{
                          display: 'inline-block',
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          background: MODE_META[r.mode].color,
                          flexShrink: 0,
                        }}
                      />
                      <span style={{ fontWeight: 700, color: MODE_META[r.mode].color }}>
                        {MODE_META[r.mode].label} {r.riders}
                      </span>
                      <button
                        type="button"
                        onClick={() => state.selectTile({ x: fx, y: fy })}
                        title={`Inspect origin ${shortLabel(r.fromIdx)} (${fx}, ${fy})`}
                        style={{
                          background: 'rgba(15, 23, 42, 0.05)',
                          border: '1px solid rgba(15, 23, 42, 0.1)',
                          borderRadius: 4,
                          padding: '0px 4px',
                          fontSize: 9.5,
                          color: 'var(--ink-primary)',
                          cursor: 'pointer',
                        }}
                      >
                        {shortLabel(r.fromIdx)} ({fx},{fy})
                      </button>
                      <span style={{ opacity: 0.6 }}>→</span>
                      <button
                        type="button"
                        onClick={() => state.selectTile({ x: tx, y: ty })}
                        title={`Inspect destination ${shortLabel(r.toIdx)} (${tx}, ${ty})`}
                        style={{
                          background: 'rgba(15, 23, 42, 0.05)',
                          border: '1px solid rgba(15, 23, 42, 0.1)',
                          borderRadius: 4,
                          padding: '0px 4px',
                          fontSize: 9.5,
                          color: 'var(--ink-primary)',
                          cursor: 'pointer',
                        }}
                      >
                        {shortLabel(r.toIdx)} ({tx},{ty})
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })()}
          {(() => {
            const chainCounts = new Map<string, number>();
            for (const r of routeQuery.routes) {
              if (r.legs && r.legs.length >= 2) {
                const key = r.legs.join(' → ');
                chainCounts.set(key, (chainCounts.get(key) ?? 0) + r.riders);
              }
            }
            const topChains = Array.from(chainCounts.entries())
              .sort((a, b) => b[1] - a[1])
              .slice(0, 3);
            if (topChains.length === 0) return null;
            return (
              <div
                id="route-transfer-chains"
                style={{
                  marginTop: 6,
                  paddingTop: 5,
                  borderTop: '1px solid rgba(15, 23, 42, 0.08)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 10,
                  color: 'var(--ink-secondary)',
                }}
              >
                <span style={{ fontWeight: 700, color: 'var(--ink-muted)' }}>Transfers:</span>
                {topChains.map(([chain, riders]) => (
                  <span
                    key={chain}
                    className="mono"
                    style={{
                      background: 'rgba(13, 148, 136, 0.1)',
                      color: '#0f766e',
                      border: '1px solid rgba(13, 148, 136, 0.24)',
                      borderRadius: 999,
                      padding: '1px 6px',
                      fontWeight: 600,
                    }}
                  >
                    {chain} ({riders})
                  </span>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      <div className={`bottleneck-box ${isWarn ? 'warn' : ''}`}>
        {blockers.length === 1 ? (
          <>
            <strong>Status:</strong> {blockers[0]}
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <strong>Active Issues ({blockers.length}):</strong>
            {blockers.map((b, idx) => (
              <div key={idx}>• {b}</div>
            ))}
          </div>
        )}
      </div>

      {stopCapacity > 0 && (
        <div className="meter-row">
          <div className="meter-header">
            <span>Station Load ({stopLoadPct >= 100 ? 'Crowded!' : 'Healthy'})</span>
            <span className="mono" style={{ color: stopLoadPct >= 100 ? '#dc2626' : undefined }}>
              {Math.round(stopRidership)} / {Math.round(stopCapacity)} ({stopLoadPct}%)
            </span>
          </div>
          <div className="meter-track">
            <div
              className="meter-bar"
              style={{
                width: `${Math.min(100, stopLoadPct)}%`,
                background: stopLoadPct >= 100 ? '#dc2626' : stopLoadPct >= 75 ? '#d97706' : '#0d9488',
              }}
            />
          </div>
        </div>
      )}

      {interchangePartners.length > 0 && (
        <div
          id="interchange-hub-card"
          style={{
            background: 'rgba(13, 148, 136, 0.08)',
            border: '1px solid rgba(13, 148, 136, 0.25)',
            borderRadius: 8,
            padding: '6px 8px',
            marginBottom: 8,
            fontSize: 11,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <strong style={{ color: '#0f766e' }}>
              {tile.infra === 'bike_hub' ? 'Active Bike Hub Link' : 'Interchange Hub (+130 cap)'}
            </strong>
            <span className="mono" style={{ fontSize: 10, color: '#0f766e' }}>
              {tile.infra === 'bike_hub'
                ? '7-tile catchment · 6-tile e-cargo'
                : `${interchangePartners.length} linked`}
            </span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {interchangePartners.map((p) => (
              <button
                key={p.idx}
                type="button"
                onClick={() => state.selectTile({ x: p.x, y: p.y })}
                style={{
                  background: 'rgba(255,255,255,0.75)',
                  border: '1px solid rgba(13, 148, 136, 0.3)',
                  borderRadius: 5,
                  padding: '2px 6px',
                  fontSize: 10,
                  color: '#0f766e',
                  cursor: 'pointer',
                }}
              >
                {TOOL_CATALOG[p.infra].shortName} ({p.x},{p.y})
              </button>
            ))}
          </div>
        </div>
      )}

      {isSunkenCanal && (
        <div
          id="sunken-canal-card"
          style={{
            background: 'rgba(2, 132, 199, 0.08)',
            border: '1px solid rgba(2, 132, 199, 0.25)',
            borderRadius: 8,
            padding: '6px 8px',
            marginBottom: 8,
            fontSize: 11,
            color: '#0369a1',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong>Sunken Cloudburst Canal</strong>
            <span className="mono" style={{ fontSize: 10 }}>
              Floodway · 0.85m cap
            </span>
          </div>
          <div style={{ fontSize: 10, opacity: 0.9, marginTop: 2 }}>
            Recessed below adjacent land—captures uphill runoff and channels it swiftly to rivers or ponds.
          </div>
        </div>
      )}

      {isStreetTile && (
        <div className="meter-row">
          <div className="meter-header">
            <span>Street Traffic ({trafficLevel})</span>
            <span className="mono" style={{ color: streetTraffic >= 75 ? '#dc2626' : undefined }}>
              {freightTraffic >= 1
                ? `${Math.round(streetTraffic)} veh/hr (${Math.max(0, Math.round(streetTraffic - freightTraffic))} cars · ${Math.round(freightTraffic)} trucks)`
                : `${Math.round(streetTraffic)} cars/hr`}
            </span>
          </div>
          <div className="meter-track">
            <div
              className="meter-bar"
              style={{
                width: `${Math.min(100, Math.round((streetTraffic / 110) * 100))}%`,
                background: streetTraffic >= 75 ? '#dc2626' : streetTraffic >= 40 ? '#d97706' : '#10b981',
              }}
            />
          </div>
        </div>
      )}

      {tile.network === 'tram_avenue' && tramFreightLoad > 0 && (() => {
        const headwayMult = getTramFreightHeadwayMult(tramFreightLoad);
        const loadState =
          tramFreightLoad >= 110 ? 'Saturated' : tramFreightLoad > TRAM_FREIGHT_SOFT_CAP ? 'Headway Slow' : 'Smooth';
        return (
          <div className="meter-row">
            <div className="meter-header">
              <span>Cargo Tram Load ({loadState})</span>
              <span className="mono" style={{ color: tramFreightLoad >= 110 ? '#dc2626' : tramFreightLoad > TRAM_FREIGHT_SOFT_CAP ? '#d97706' : undefined }}>
                {Math.round(tramFreightLoad)}/{TRAM_FREIGHT_SOFT_CAP} cap
                {headwayMult > 1.005 ? ` · ${headwayMult.toFixed(2)}× headway` : ''}
              </span>
            </div>
            <div className="meter-track">
              <div
                className="meter-bar"
                style={{
                  width: `${Math.min(100, Math.round((tramFreightLoad / 140) * 100))}%`,
                  background: tramFreightLoad >= 110 ? '#dc2626' : tramFreightLoad > TRAM_FREIGHT_SOFT_CAP ? '#d97706' : '#0d9488',
                }}
              />
            </div>
          </div>
        );
      })()}

      <div className="inspector-grid">
        <div className="stat-box">
          <div className="stat-box-label">Temperature</div>
          <div
            className="stat-box-val"
            style={{ color: temp > 32 ? '#dc2626' : temp < 24 ? '#0284c7' : '#15803d' }}
          >
            {temp.toFixed(1)}°C
          </div>
        </div>

        <div className="stat-box">
          <div className="stat-box-label">Permeability</div>
          <div className="stat-box-val">{Math.round(permeability * 100)}%</div>
        </div>

        <div className="stat-box">
          <div className="stat-box-label">Water / Sponge</div>
          <div className="stat-box-val" style={{ color: tile.flooded ? '#dc2626' : '#0284c7' }}>
            {elevation === 0
              ? 'Open Water'
              : tile.flooded
                ? `Flood ${waterDepth.toFixed(2)}`
                : retentionFill > 0.05
                  ? `Stored ${retentionFill.toFixed(1)}`
                  : 'Dry'}
          </div>
        </div>

        <div className="stat-box">
          <div className="stat-box-label">Pop / Jobs</div>
          <div className="stat-box-val">
            {tile.population > 0 ? tile.population : tile.infra === 'eco_arcology' ? 360 : 0} /{' '}
            {tile.jobs > 0 ? tile.jobs : tile.infra === 'eco_arcology' ? 220 : 0}
          </div>
        </div>
      </div>

      {jobClassBreakdown && (
        <div
          id="tile-job-class-card"
          className="stat-box"
          style={{ display: 'flex', flexDirection: 'column', gap: 5 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="stat-box-label">Jobs by Class</span>
            <span className="mono" style={{ fontSize: 10.5, fontWeight: 700, color: 'var(--ink-secondary)' }}>
              {jobClassBreakdown.total.toLocaleString()} jobs
            </span>
          </div>
          <div
            className="wealth-share-bar"
            title={`§ ${jobClassBreakdown.pctLow}% · §§ ${jobClassBreakdown.pctMid}% · §§§ ${jobClassBreakdown.pctHigh}%`}
          >
            <div style={{ width: `${jobClassBreakdown.pctLow}%`, background: '#f59e0b' }} />
            <div style={{ width: `${jobClassBreakdown.pctMid}%`, background: '#14b8a6' }} />
            <div style={{ width: `${jobClassBreakdown.pctHigh}%`, background: '#6366f1' }} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
            {(
              [
                { label: '§ Work', count: jobClassBreakdown.low, pct: jobClassBreakdown.pctLow, color: '#b45309' },
                { label: '§§ Mid', count: jobClassBreakdown.mid, pct: jobClassBreakdown.pctMid, color: '#0f766e' },
                { label: '§§§ Affl', count: jobClassBreakdown.high, pct: jobClassBreakdown.pctHigh, color: '#4338ca' },
              ] as const
            ).map((cls) => (
              <div key={cls.label} style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                <span style={{ fontSize: 9.5, fontWeight: 700, color: cls.color }}>{cls.label}</span>
                <span className="mono" style={{ fontSize: 10.5, fontWeight: 700 }}>
                  {cls.count.toLocaleString()}{' '}
                  <span style={{ fontSize: 9.5, fontWeight: 500, color: 'var(--ink-muted)' }}>
                    ({cls.pct}%)
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="meter-row">
        <div className="meter-header">
          <span>15-Minute Reach</span>
          <span className="mono">{Math.round(reach15Min)}/100</span>
        </div>
        <div className="meter-track">
          <div className="meter-bar" style={{ width: `${Math.round(reach15Min)}%`, background: '#059669' }} />
        </div>
      </div>

      <div className="meter-row">
        <div className="meter-header">
          <span>Transit Catchment</span>
          <span className="mono">{Math.round(transitScore)}/100</span>
        </div>
        <div className="meter-track">
          <div className="meter-bar" style={{ width: `${Math.round(transitScore)}%`, background: '#0284c7' }} />
        </div>
      </div>

      {tile.zone !== 'none' && (
        <div className="inspector-grid" style={{ marginTop: 2 }}>
          {(tile.zone === 'commercial_hub' || tile.zone === 'mixed_use') && (
            <div className="stat-box">
              <div className="stat-box-label">Shopper Access</div>
              <div
                className="stat-box-val"
                style={{ color: info.customerAccess >= 54 ? '#15803d' : info.customerAccess >= 36 ? '#d97706' : '#dc2626' }}
              >
                {Math.round(info.customerAccess)}/100
                <span className="stat-box-sub">
                  {Math.round(info.reachableShoppers).toLocaleString()} res · Gds {Math.round(info.goodsAccess)}
                </span>
              </div>
            </div>
          )}
          {(tile.zone === 'green_res' || tile.zone === 'mixed_use') && (
            <div className="stat-box">
              <div className="stat-box-label">Jobs / Served</div>
              <div className="stat-box-val">
                {Math.round(info.jobAccess)} / {Math.round(info.serviceAccess)}
                <span className="stat-box-sub">
                  {Math.round(info.reachableJobs).toLocaleString()} jobs reached
                </span>
              </div>
            </div>
          )}
          {tile.zone === 'eco_industry' && (
            <div className="stat-box">
              <div className="stat-box-label">Freight / Workers</div>
              <div
                className="stat-box-val"
                style={{
                  color:
                    info.freightAccess >= 48 && info.workerAccess >= 40
                      ? '#15803d'
                      : info.freightAccess >= 30 && info.workerAccess >= 24
                        ? '#d97706'
                        : '#dc2626',
                }}
              >
                {Math.round(info.freightAccess)} / {Math.round(info.workerAccess)}
                <span className="stat-box-sub">Corridor · Staff</span>
              </div>
            </div>
          )}
          <div className="stat-box">
            <div className="stat-box-label">Civic (Transit)</div>
            <div className="civic-chip-row">
              {info.clinicAccess >= 25 && <span className="civic-chip">Clinic</span>}
              {info.schoolAccess >= 25 && <span className="civic-chip">School</span>}
              {info.depotAccess >= 25 && <span className="civic-chip">Depot</span>}
              {info.clinicAccess < 25 && info.schoolAccess < 25 && info.depotAccess < 25 && (
                <span className="civic-chip none">None</span>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="meter-row">
        <div className="meter-header">
          <span>Land Value</span>
          <span className="mono">{Math.round(landValue)}/100</span>
        </div>
        <div className="meter-track">
          <div className="meter-bar" style={{ width: `${Math.round(landValue)}%`, background: '#d97706' }} />
        </div>
      </div>

      {tile.zone !== 'none' && (
        <div className="stat-box" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span className="stat-box-label">Height Cap</span>
            <div style={{ display: 'flex', gap: 4 }}>
              {[1, 2, 3, 4].map((cap) => (
                <button
                  key={cap}
                  id={`btn-insp-cap-${cap}`}
                  className={`cap-pill ${tile.heightCap === cap ? 'active' : ''}`}
                  onClick={() => state.setTileHeightCap(x, y, cap)}
                >
                  T{cap}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <DistrictSignPin x={x} y={y} />
    </section>
  );
}

function DistrictSignPin({ x, y }: { x: number; y: number }) {
  const world = useGameStore((s) => s.world);
  const setDistrictSign = useGameStore((s) => s.setDistrictSign);
  const existing = (world.districts ?? []).find((d) => Math.hypot(d.x - x, d.y - y) <= 2.2);
  const [draft, setDraft] = useState(existing?.name ?? '');

  useEffect(() => {
    setDraft(existing?.name ?? '');
  }, [x, y, existing?.name]);

  const trimmed = draft.trim();
  const canSubmit = trimmed.length > 0 && trimmed !== existing?.name;

  return (
    <div className="stat-box" style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span className="stat-box-label">Neighborhood District Sign</span>
      <div style={{ display: 'flex', gap: 4 }}>
        <input
          id="input-district-name"
          type="text"
          maxLength={22}
          placeholder="e.g. Old Harbor..."
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSubmit) setDistrictSign(x, y, trimmed);
          }}
          style={{
            flex: 1,
            minWidth: 0,
            padding: '4px 7px',
            fontSize: 11.5,
            borderRadius: 5,
            border: '1px solid var(--border-hairline)',
            background: '#ffffff',
            color: 'var(--ink-primary)',
          }}
        />
        <button
          id="btn-pin-district"
          className="action-btn primary"
          style={{ padding: '4px 8px', fontSize: 11 }}
          disabled={!canSubmit}
          onClick={() => setDistrictSign(x, y, trimmed)}
        >
          {existing ? 'Update' : 'Pin'}
        </button>
        {existing && (
          <button
            id="btn-clear-district"
            className="action-btn"
            style={{ padding: '4px 7px', fontSize: 11 }}
            onClick={() => {
              setDraft('');
              setDistrictSign(x, y, '');
            }}
            title="Remove this district sign"
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
}
