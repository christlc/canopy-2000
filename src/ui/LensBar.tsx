import {
  Bike,
  Compass,
  Droplets,
  Eye,
  Flame,
  HeartPulse,
  Home,
  Layers,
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
import { useGameStore } from '../state/gameStore';

interface LensBarProps {
  onRotate: (step: 1 | -1) => void;
  onZoom: (factor: number) => void;
  onResetCamera: () => void;
  onFollowVehicle: () => void;
}

const LENSES: Array<{ id: LensType; label: string; icon: React.ReactNode }> = [
  { id: 'none', label: 'Diorama', icon: <Eye size={13} /> },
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
  const activeLens = useGameStore((s) => s.activeLens);
  const xraySpotlight = useGameStore((s) => s.xraySpotlight);
  const followingAgent = useGameStore((s) => s.followingAgent);
  const setLens = useGameStore((s) => s.setLens);
  const toggleXraySpotlight = useGameStore((s) => s.toggleXraySpotlight);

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
              title="Restrict lens to a circular X-Ray spotlight under your cursor"
            >
              <ScanEye size={13} />
              <span>Cursor X-Ray</span>
            </button>
          </>
        )}
      </div>

      {activeLens !== 'none' && (
        <div className="lens-legend hud-panel">
          {activeLens === 'thermal' && (
            <>
              <strong>Microclimate (°C)</strong>
              <div
                className="legend-gradient"
                style={{ background: 'linear-gradient(90deg, #0ea5e9, #10b981, #fbbf24, #ef4444)' }}
              />
              <div className="legend-labels">
                <span>18°C Cool</span>
                <span>38°C+ UHI</span>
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
              <span style={{ fontSize: 10 }}>Arrows show downhill drainage paths.</span>
            </>
          )}
          {activeLens === 'reach' && (
            <>
              <strong>15-Min Isochrone</strong>
              <div
                className="legend-gradient"
                style={{ background: 'linear-gradient(90deg, #10b981 0% 33%, #14b8a6 33% 66%, #38bdf8 66% 100%)' }}
              />
              <div className="legend-labels">
                <span>5m</span>
                <span>10m</span>
                <span>15m</span>
              </div>
              <span style={{ fontSize: 10 }}>Hover any tile. Blue arcs show Metro links.</span>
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
              <span style={{ fontSize: 10 }}>Gold = Generators · Cyan = Storage/Cooling.</span>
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
              <span style={{ fontSize: 10 }}>Coverage spreads via Transit &amp; clear streets (shrinks in gridlock).</span>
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
              <span style={{ fontSize: 10 }}>Red = Dilapidated, high gentrification risk, or §§§ neighbor clash.</span>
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
