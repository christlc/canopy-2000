import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Map as MapIcon } from 'lucide-react';
import { isTileInOwnedParcel, PARCEL_GRID } from '../sim/world';
import { getTileWealth } from '../sim/systems/mobility';
import { useGameStore } from '../state/gameStore';
import type { CameraViewSnapshot } from '../render/IsoScene';

interface MinimapProps {
  cameraView: CameraViewSnapshot | null;
  onPanToTile: (x: number, y: number) => void;
}

const CANVAS_PX = 144;

export function Minimap({ cameraView, onPanToTile }: MinimapProps) {
  const world = useGameStore((s) => s.world);
  const version = useGameStore((s) => s.version);
  const activeLens = useGameStore((s) => s.activeLens);
  const [collapsed, setCollapsed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (collapsed) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { size, elevation, tiles, ownedParcels } = world;
    const cell = CANVAS_PX / size;
    ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = y * size + x;
        const elev = elevation[idx];
        const t = tiles[idx];

        let fill = '#4d7c49';
        if (elev === 0) {
          fill = '#1e5b88';
        } else if (t.flooded) {
          fill = '#38bdf8';
        } else if (activeLens === 'wealth' && t.zone !== 'none') {
          if (t.tier === 0) {
            fill = '#94a3b8';
          } else {
            const w = getTileWealth(t);
            const gRisk = world.gentrificationRisk[idx] ?? 0;
            const nFric = world.neighborWealthFriction[idx] ?? 0;
            if (t.dilapidated || gRisk >= 65 || (w === 3 && nFric >= 45)) {
              fill = '#ef4444';
            } else if (w === 1) {
              fill = '#f59e0b';
            } else if (w === 2) {
              fill = '#14b8a6';
            } else {
              fill = '#6366f1';
            }
          }
        } else if (activeLens === 'zones' && t.zone !== 'none') {
          if (t.zone === 'green_res') fill = t.tier > 0 ? '#16a34a' : '#4ade80';
          else if (t.zone === 'mixed_use') fill = t.tier > 0 ? '#ea580c' : '#fb923c';
          else if (t.zone === 'commercial_hub') fill = t.tier > 0 ? '#2563eb' : '#60a5fa';
          else fill = t.tier > 0 ? '#ca8a04' : '#facc15';
        } else if (t.infra === 'mayors_hall' || t.infra === 'botanical_conservatory' || t.infra === 'grand_mobility_hub' || t.infra === 'offshore_tidal_array' || t.infra === 'eco_arcology') {
          fill = '#f59e0b';
        } else if (t.infra === 'sponge_park' || t.infra === 'wetland') {
          fill = '#15803d';
        } else if (t.infra === 'retention_pond') {
          fill = '#0284c7';
        } else if (t.infra === 'solar_array' || t.infra === 'wind_turbine' || t.infra === 'battery_bank' || t.infra === 'geothermal_plant') {
          fill = '#38bdf8';
        } else if (t.infra === 'metro_station' || t.infra === 'tram_stop' || t.infra === 'ferry_pier' || t.infra === 'bus_stop') {
          fill = '#06b6d4';
        } else if (t.network === 'tram_avenue') {
          fill = '#0d9488';
        } else if (t.network === 'bike_greenway') {
          fill = '#10b981';
        } else if (t.network === 'pedestrian_plaza') {
          fill = '#d6c3a5';
        } else if (t.network === 'complete_street') {
          fill = '#475569';
        } else if (t.zone === 'green_res') {
          fill = t.tier > 0 ? '#16a34a' : '#4ade80';
        } else if (t.zone === 'mixed_use') {
          fill = t.tier > 0 ? '#ea580c' : '#fb923c';
        } else if (t.zone === 'commercial_hub') {
          fill = t.tier > 0 ? '#2563eb' : '#60a5fa';
        } else if (t.zone === 'eco_industry') {
          fill = t.tier > 0 ? '#ca8a04' : '#facc15';
        } else {
          // Terraced natural land
          fill = elev === 1 ? '#68935c' : elev === 2 ? '#54824f' : elev === 3 ? '#467346' : '#3d6641';
        }

        ctx.fillStyle = fill;
        ctx.fillRect(x * cell, y * cell, Math.ceil(cell), Math.ceil(cell));

        if (!isTileInOwnedParcel(world, x, y)) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
          ctx.fillRect(x * cell, y * cell, Math.ceil(cell), Math.ceil(cell));
        }
      }
    }

    // Owned 16x16 parcel dashed border outline on 48x48 maps
    const allOwned = !ownedParcels || ownedParcels.length < 9 || ownedParcels.every(Boolean);
    if (!allOwned) {
      const pSpan = CANVAS_PX / PARCEL_GRID;
      ctx.save();
      ctx.strokeStyle = 'rgba(254, 243, 199, 0.9)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 2]);
      for (let py = 0; py < PARCEL_GRID; py++) {
        for (let px = 0; px < PARCEL_GRID; px++) {
          if (ownedParcels[py * PARCEL_GRID + px]) {
            ctx.strokeRect(px * pSpan + 0.5, py * pSpan + 0.5, pSpan - 1, pSpan - 1);
          }
        }
      }
      ctx.restore();
    }

    // Live camera viewport indicator
    if (cameraView) {
      const cx = (cameraView.centerTileX / size) * CANVAS_PX;
      const cy = (cameraView.centerTileY / size) * CANVAS_PX;
      const box = Math.max(14, Math.min(CANVAS_PX * 0.9, (cameraView.spanTiles / size) * CANVAS_PX));
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 3;
      ctx.strokeRect(cx - box * 0.5, cy - box * 0.42, box, box * 0.84);
      ctx.restore();
    }
  }, [world, version, activeLens, cameraView, collapsed]);

  const panFromClient = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    onPanToTile(nx * world.size, ny * world.size);
  };

  return (
    <aside id="minimap-panel" className="minimap-panel hud-panel" aria-label="City Minimap">
      <div className="minimap-head">
        <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-muted)' }}>
          <MapIcon size={11} color="#0d9488" />
          Map ({world.size}×{world.size})
          {activeLens === 'wealth' ? ' · Wealth' : activeLens === 'zones' ? ' · Zoning' : ''}
        </span>
        <button
          id="btn-minimap-toggle"
          className="icon-btn"
          style={{ padding: 2 }}
          onClick={() => setCollapsed((c) => !c)}
          title={collapsed ? 'Expand Minimap' : 'Collapse Minimap'}
        >
          {collapsed ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      </div>
      {!collapsed && (
        <canvas
          ref={canvasRef}
          id="minimap-canvas"
          width={CANVAS_PX}
          height={CANVAS_PX}
          className="minimap-canvas"
          onPointerDown={(e) => {
            draggingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            panFromClient(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (draggingRef.current) panFromClient(e.clientX, e.clientY);
          }}
          onPointerUp={() => {
            draggingRef.current = false;
          }}
        />
      )}
    </aside>
  );
}
