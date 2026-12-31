import {
  Bike,
  Compass,
  Droplets,
  Eye,
  Flame,
  HeartPulse,
  Home,
  Layers,
  LayoutGrid,
  RotateCcw,
  RotateCw,
  ScanEye,
  Users,
  Video,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { LensType } from '../sim/types';
import { computeCityDiagnostics } from '../sim/systems/diagnostics';
import { useGameStore } from '../state/gameStore';

interface LensBarProps {
  onRotate: (step: 1 | -1) => void;
  onZoom: (factor: number) => void;
  onResetCamera: () => void;
  onFollowVehicle: () => void;
}

const LENSES: Array<{ id: LensType; label: string; icon: React.ReactNode }> = [
  { id: 'none', label: 'Diorama', icon: <Eye size={13} /> },
  { id: 'zones', label: 'Zoning', icon: <LayoutGrid size={13} /> },
  { id: 'thermal', label: 'Thermal', icon: <Flame size={13} /> },
  { id: 'stormwater', label: 'Stormwater', icon: <Droplets size={13} /> },
  { id: 'reach', label: '15-Min Reach', icon: <Compass size={13} /> },
  { id: 'mobility', label: 'Mobility Score', icon: <Bike size={13} /> },
  { id: 'energy', label: 'Power & Grid', icon: <Zap size={13} /> },
  { id: 'civic', label: 'Civic Coverage', icon: <HeartPulse size={13} /> },
  { id: 'land_value', label: 'Land Value', icon: <Home size={13} /> },
  { id: 'wealth', label: 'Wealth & Class', icon: <Users size={13} /> },
];

export function LensBar({ onRotate, onZoom, onResetCamera, onFollowVehicle }: LensBarProps) {
  const world = useGameStore((s) => s.world);
  useGameStore((s) => s.version);
  const activeLens = useGameStore((s) => s.activeLens);
  const xraySpotlight = useGameStore((s) => s.xraySpotlight);
  const followingAgent = useGameStore((s) => s.followingAgent);
  const setLens = useGameStore((s) => s.setLens);
  const toggleXraySpotlight = useGameStore((s) => s.toggleXraySpotlight);

  const m = world.metrics;
  const diag = activeLens !== 'none' ? computeCityDiagnostics(world) : null;
  const zoneCounts = { res: 0, mix: 0, com: 0, ind: 0, empty: 0 };
  if (activeLens === 'zones') {
    for (let i = 0; i < world.tiles.length; i++) {
      const t = world.tiles[i];
      if (t.zone === 'green_res') zoneCounts.res++;
      else if (t.zone === 'mixed_use') zoneCounts.mix++;
      else if (t.zone === 'commercial_hub') zoneCounts.com++;
      else if (t.zone === 'eco_industry') zoneCounts.ind++;
      if (t.zone !== 'none' && t.tier === 0) zoneCounts.empty++;
    }
  }
  const wp = m.wealthPop ?? { low: 0, mid: 0, high: 0 };
  const wpTotal = Math.max(1, wp.low + wp.mid + wp.high);
  const lowPct = Math.round((wp.low / wpTotal) * 100);
  const midPct = Math.round((wp.mid / wpTotal) * 100);
  const highPct = Math.max(0, 100 - lowPct - midPct);
  const wj = m.wealthJobs ?? { low: 0, mid: 0, high: 0 };
  const wjTotal = wj.low + wj.mid + wj.high;
  const jLowPct = wjTotal > 0 ? Math.round((wj.low / wjTotal) * 100) : 0;
  const jMidPct = wjTotal > 0 ? Math.round((wj.mid / wjTotal) * 100) : 0;
  const jHighPct = wjTotal > 0 ? Math.max(0, 100 - jLowPct - jMidPct) : 0;
  const greenModePct = m.population + m.jobs > 0 ? 100 - m.carPct : 0;

  return (
    <aside className="lens-bar" aria-label="Data Lenses and Camera">
      <div className="lens-card hud-panel">
        <div className="lens-title">
          <Layers size={10} style={{ display: 'inline', marginRight: 4 }} />
          Data Lenses
        </div>
        {LENSES.map((l) => (
          <button
            key={l.id}
            id={`lens-${l.id}`}
            className={`lens-btn ${activeLens === l.id ? 'active' : ''}`}
            onClick={() => setLens(l.id)}
          >
            {l.icon}
            <span>{l.label}</span>
          </button>
        ))}

        {activeLens !== 'none' && (
          <>
            <div className="lens-divider" />
              <button
              id="btn-xray-toggle"
              className={`lens-btn ${xraySpotlight ? 'active' : ''}`}
              onClick={toggleXraySpotlight}
              title="Spotlight mode: show this data lens only inside a circle around your cursor"
            >
              <ScanEye size={13} />
              <span>Cursor X-Ray</span>
            </button>
          </>
        )}
      </div>

      {activeLens !== 'none' && diag && (
        <div className="lens-legend hud-panel" id="lens-legend-box">
          {activeLens === 'zones' && (
            <>
              <strong>Zoning Map</strong>
              <div
                className="legend-gradient"
                style={{
                  background:
                    'linear-gradient(90deg, #16a34a 0% 25%, #ea580c 25% 50%, #2563eb 50% 75%, #ca8a04 75% 100%)',
                }}
              />
              <div className="legend-labels">
                <span>R Res</span>
                <span>M Mix</span>
                <span>C Com</span>
                <span>I Ind</span>
              </div>
              <div className="legend-live-stats mono" id="lens-live-stats">
                R {zoneCounts.res} · M {zoneCounts.mix} · C {zoneCounts.com} · I {zoneCounts.ind}
                {zoneCounts.empty > 0 ? ` (${zoneCounts.empty} empty)` : ''}
              </div>
            </>
          )}
          {activeLens === 'thermal' && (
            <>
              <strong>Heat &amp; Cooling (°C)</strong>
              <div
                className="legend-gradient"
                style={{ background: 'linear-gradient(90deg, #0ea5e9, #10b981, #fbbf24, #ef4444)' }}
              />
              <div className="legend-labels">
                <span>18°C Cool</span>
                <span>38°C+ Hot</span>
              </div>
              <div className="legend-live-stats mono" id="lens-live-stats">
                Avg {m.avgCityTempC.toFixed(1)}°C · Peak {m.maxCityTempC.toFixed(1)}°C
              </div>
            </>
          )}
          {activeLens === 'stormwater' && (
            <>
              <strong>Sponge &amp; Runoff</strong>
              <div
                className="legend-gradient"
                style={{ background: 'linear-gradient(90deg, #ef4444, #fbbf24, #10b981, #1d4ed8)' }}
              />
              <div className="legend-labels">
                <span>Impervious</span>
                <span>Sponge</span>
              </div>
              <div className="legend-live-stats mono" id="lens-live-stats">
                Sponge {m.spongeCapacityPct}% · Perm {diag.avgPermeabilityPct}% · {m.floodedTiles} Flood
              </div>
            </>
          )}
          {activeLens === 'reach' && (
            <>
              <strong>15-Min Travel Reach</strong>
              <div
                className="legend-gradient"
                style={{ background: 'linear-gradient(90deg, #10b981 0% 33%, #14b8a6 33% 66%, #38bdf8 66% 100%)' }}
              />
              <div className="legend-labels">
                <span>5m</span>
                <span>10m</span>
                <span>15m</span>
              </div>
              <div className="legend-live-stats mono" id="lens-live-stats">
                Avg Reach {Math.round(m.avgReach15Min)}/100 · {diag.totalTransitRidership.toLocaleString()} riders
              </div>
            </>
          )}
          {activeLens === 'mobility' && (
            <>
              <strong>Mobility &amp; Traffic</strong>
              <div
                className="legend-gradient"
                style={{ background: 'linear-gradient(90deg, #ef4444, #fbbf24, #10b981)' }}
              />
              <div className="legend-labels">
                <span>Jam / Crowded</span>
                <span>Flowing</span>
              </div>
              <div className="legend-live-stats mono" id="lens-live-stats">
                Green {greenModePct}% · {m.congestedStreets} Jams · {m.crowdedStops} Crowded
              </div>
            </>
          )}
          {activeLens === 'energy' && (
            <>
              <strong>Clean Energy Grid</strong>
              <div
                className="legend-gradient"
                style={{ background: 'linear-gradient(90deg, #ef4444 0% 25%, #10b981 25% 55%, #06b6d4 55% 78%, #facc15 78% 100%)' }}
              />
              <div className="legend-labels">
                <span>Outage</span>
                <span>Powered</span>
                <span>Gen</span>
              </div>
              <div className="legend-live-stats mono" id="lens-live-stats">
                {Math.round(m.powerGenMW)}/{Math.round(m.powerDemandMW)} MW · Bat {m.gridChargePct}%
              </div>
            </>
          )}
          {activeLens === 'civic' && (
            <>
              <strong>Civic Coverage</strong>
              <div
                className="legend-gradient"
                style={{ background: 'linear-gradient(90deg, #ef4444, #6366f1, #0ea5e9, #10b981)' }}
              />
              <div className="legend-labels">
                <span>Uncovered</span>
                <span>All 3</span>
              </div>
              <div className="legend-live-stats mono" id="lens-live-stats">
                Cln {diag.clinicCoveragePct}% · Sch {diag.schoolCoveragePct}% · Dep {diag.depotCoveragePct}%
              </div>
            </>
          )}
          {activeLens === 'land_value' && (
            <>
              <strong>Land Value</strong>
              <div
                className="legend-gradient"
                style={{ background: 'linear-gradient(90deg, #ef4444, #fbbf24, #0ea5e9)' }}
              />
              <div className="legend-labels">
                <span>Low</span>
                <span>Prime</span>
              </div>
              <div className="legend-live-stats mono" id="lens-live-stats">
                Avg LV {diag.avgLandValue}/100 · Rent Heat {m.rentPressure ?? 0}
              </div>
            </>
          )}
          {activeLens === 'wealth' && (
            <>
              <strong>Wealth &amp; Affordability</strong>
              <div
                className="legend-gradient"
                style={{ background: 'linear-gradient(90deg, #f59e0b 0% 25%, #14b8a6 25% 50%, #6366f1 50% 75%, #ef4444 75% 100%)' }}
              />
              <div className="legend-labels">
                <span>§</span>
                <span>§§</span>
                <span>§§§</span>
                <span>Clash</span>
              </div>
              <div className="legend-live-stats mono" id="lens-live-stats">
                Aff {m.affordabilityScore ?? 70} · Pop §{lowPct}% §§{midPct}% §§§{highPct}%
              </div>
              {wjTotal > 0 && (
                <div className="legend-live-stats mono" id="lens-live-jobs-class" style={{ marginTop: 1 }}>
                  Jobs §{jLowPct}% · §§{jMidPct}% · §§§{jHighPct}%
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="lens-card hud-panel">
        <div className="lens-title">Camera</div>
        <div className="cam-row">
          <button id="btn-cam-rot-l" className="cam-btn" onClick={() => onRotate(-1)} title="Rotate Left (Q)" aria-label="Rotate Left">
            <RotateCcw size={12} />
          </button>
          <button id="btn-cam-rot-r" className="cam-btn" onClick={() => onRotate(1)} title="Rotate Right (E)" aria-label="Rotate Right">
            <RotateCw size={12} />
          </button>
          <button id="btn-cam-zoom-in" className="cam-btn" onClick={() => onZoom(1.18)} title="Zoom In" aria-label="Zoom In">
            <ZoomIn size={12} />
          </button>
          <button id="btn-cam-zoom-out" className="cam-btn" onClick={() => onZoom(0.84)} title="Zoom Out" aria-label="Zoom Out">
            <ZoomOut size={12} />
          </button>
          <button
            id="btn-cam-ride"
            className={`cam-btn ${followingAgent ? 'active' : ''}`}
            onClick={onFollowVehicle}
            title="Ride Along on a tram, bus, or ferry"
            aria-label="Ride Along Follow-Cam"
          >
            <Video size={12} />
          </button>
          <button id="btn-cam-reset" className="cam-btn" onClick={onResetCamera} title="Reset Camera View" aria-label="Reset Camera">
            <Compass size={12} />
          </button>
        </div>
      </div>
    </aside>
  );
}
