import {
  ArrowDown,
  ArrowUp,
  BatteryCharging,
  Bike,
  Building2,
  Bus,
  Droplets,
  Factory,
  Flame,
  Flower2,
  Footprints,
  GraduationCap,
  HeartPulse,
  Home,
  Landmark,
  Lock,
  MousePointerClick,
  Ruler,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Ship,
  Snowflake,
  Sparkles,
  Store,
  Sun,
  TrainFront,
  TrainTrack,
  TramFront,
  Trash2,
  Trees,
  Waves,
  Wind,
  Wrench,
} from 'lucide-react';
import { TOOL_CATALOG, type ToolCategory, type ToolId } from '../sim/types';
import {
  BRIDGE_UPKEEP_MULT,
  CARDINAL_DIRS,
  getToolLockReason,
  getToolTileCost,
  idxOf,
  inBounds,
  isNetworkTool,
  validateToolPlacement,
} from '../sim/world';
import { useGameStore } from '../state/gameStore';

const CATEGORIES: Array<{ id: ToolCategory; label: string }> = [
  { id: 'mobility', label: 'Mobility & Transit' },
  { id: 'zones', label: 'Zones' },
  { id: 'civic', label: 'Civic' },
  { id: 'climate', label: 'Climate & Sponge' },
  { id: 'energy', label: 'Clean Energy' },
  { id: 'landmarks', label: 'Landmarks' },
  { id: 'tools', label: 'Tools' },
];

const TOOLS_BY_CATEGORY: Record<ToolCategory, Array<Exclude<ToolId, 'none'>>> = {
  mobility: [
    'pedestrian_plaza',
    'bike_greenway',
    'complete_street',
    'bus_stop',
    'tram_avenue',
    'tram_stop',
    'metro_station',
    'ferry_pier',
    'bike_hub',
  ],
  zones: ['green_res', 'mixed_use', 'commercial_hub', 'eco_industry'],
  civic: ['cooling_clinic', 'civic_school', 'resilience_depot'],
  climate: ['sponge_park', 'retention_pond', 'wetland', 'seawall'],
  energy: ['solar_array', 'wind_turbine', 'battery_bank', 'geothermal_plant', 'district_cooling'],
  landmarks: [
    'mayors_hall',
    'botanical_conservatory',
    'grand_mobility_hub',
    'offshore_tidal_array',
    'eco_arcology',
  ],
  tools: ['inspect', 'height_cap', 'affordable_covenant', 'raise_terrain', 'lower_terrain', 'bulldoze'],
};

function renderToolIcon(tool: Exclude<ToolId, 'none'>) {
  const props = { size: 14 };
  switch (tool) {
    case 'pedestrian_plaza': return <Footprints {...props} />;
    case 'bike_greenway': return <Bike {...props} />;
    case 'complete_street': return <Wrench {...props} />;
    case 'bus_stop': return <Bus {...props} />;
    case 'tram_avenue': return <TramFront {...props} />;
    case 'tram_stop': return <TramFront {...props} />;
    case 'metro_station': return <TrainFront {...props} />;
    case 'ferry_pier': return <Ship {...props} />;
    case 'bike_hub': return <Bike {...props} />;
    case 'green_res': return <Home {...props} />;
    case 'mixed_use': return <Store {...props} />;
    case 'commercial_hub': return <Building2 {...props} />;
    case 'eco_industry': return <Factory {...props} />;
    case 'cooling_clinic': return <HeartPulse {...props} />;
    case 'civic_school': return <GraduationCap {...props} />;
    case 'resilience_depot': return <ShieldAlert {...props} />;
    case 'sponge_park': return <Trees {...props} />;
    case 'retention_pond': return <Droplets {...props} />;
    case 'wetland': return <Waves {...props} />;
    case 'seawall': return <Shield {...props} />;
    case 'mayors_hall': return <Landmark {...props} />;
    case 'botanical_conservatory': return <Flower2 {...props} />;
    case 'grand_mobility_hub': return <TrainTrack {...props} />;
    case 'offshore_tidal_array': return <Waves {...props} />;
    case 'eco_arcology': return <Sparkles {...props} />;
    case 'solar_array': return <Sun {...props} />;
    case 'wind_turbine': return <Wind {...props} />;
    case 'battery_bank': return <BatteryCharging {...props} />;
    case 'geothermal_plant': return <Flame {...props} />;
    case 'district_cooling': return <Snowflake {...props} />;
    case 'inspect': return <MousePointerClick {...props} />;
    case 'height_cap': return <Ruler {...props} />;
    case 'affordable_covenant': return <ShieldCheck {...props} />;
    case 'raise_terrain': return <ArrowUp {...props} />;
    case 'lower_terrain': return <ArrowDown {...props} />;
    case 'bulldoze': return <Trash2 {...props} />;
  }
}

export function BuildDock() {
  const world = useGameStore((s) => s.world);
  const activeTool = useGameStore((s) => s.activeTool);
  const activeCategory = useGameStore((s) => s.activeCategory);
  const heightCapBrush = useGameStore((s) => s.heightCapBrush);
  const affordableBrushMode = useGameStore((s) => s.affordableBrushMode);
  const dragRect = useGameStore((s) => s.dragRect);
  const dragPath = useGameStore((s) => s.dragPath);
  const hoveredTile = useGameStore((s) => s.hoveredTile);
  const selectedTile = useGameStore((s) => s.selectedTile);
  useGameStore((s) => s.version);

  const setTool = useGameStore((s) => s.setTool);
  const setCategory = useGameStore((s) => s.setCategory);
  const setHeightCapBrush = useGameStore((s) => s.setHeightCapBrush);
  const setAffordableBrushMode = useGameStore((s) => s.setAffordableBrushMode);

  const spec = TOOL_CATALOG[activeTool];
  const tools = TOOLS_BY_CATEGORY[activeCategory];
  const activeLockReason = getToolLockReason(world, activeTool);

  let dragReadout: {
    label: string;
    validCount: number;
    skippedCount: number;
    totalCost: number;
    skipReason?: string;
  } | null = null;
  if (dragRect) {
    const cols = dragRect.maxX - dragRect.minX + 1;
    const rows = dragRect.maxY - dragRect.minY + 1;
    let validCount = 0;
    let skippedCount = 0;
    let totalCost = 0;
    let skipReason: string | undefined;
    for (let y = dragRect.minY; y <= dragRect.maxY; y++) {
      for (let x = dragRect.minX; x <= dragRect.maxX; x++) {
        const check = validateToolPlacement(world, x, y, activeTool, { free: true });
        if (check.valid) {
          validCount++;
          totalCost += getToolTileCost(world, x, y, activeTool);
        } else {
          skippedCount++;
          if (!skipReason && check.reason) skipReason = check.reason;
        }
      }
    }
    dragReadout = { label: `${cols}×${rows}`, validCount, skippedCount, totalCost, skipReason };
  } else if (dragPath && dragPath.length > 0) {
    let validCount = 0;
    let skippedCount = 0;
    let totalCost = 0;
    let skipReason: string | undefined;
    for (const pt of dragPath) {
      const check = validateToolPlacement(world, pt.x, pt.y, activeTool, { free: true });
      if (check.valid) {
        validCount++;
        totalCost += getToolTileCost(world, pt.x, pt.y, activeTool);
      } else {
        skippedCount++;
        if (!skipReason && check.reason) skipReason = check.reason;
      }
    }
    dragReadout = { label: `${dragPath.length} tiles`, validCount, skippedCount, totalCost, skipReason };
  }

  let invalidHint: string | null = activeLockReason;
  if (!invalidHint && !dragRect && !dragPath && hoveredTile && activeTool !== 'inspect') {
    const check = validateToolPlacement(world, hoveredTile.x, hoveredTile.y, activeTool);
    if (!check.valid && check.reason) {
      invalidHint = check.reason;
    }
  }

  const hoveringBridge =
    !dragRect &&
    !dragPath &&
    !invalidHint &&
    hoveredTile !== null &&
    isNetworkTool(activeTool) &&
    inBounds(hoveredTile.x, hoveredTile.y, world.size) &&
    world.elevation[idxOf(hoveredTile.x, hoveredTile.y, world.size)] === 0;
  const hoveringOffshoreWind =
    !dragRect &&
    !dragPath &&
    !invalidHint &&
    hoveredTile !== null &&
    activeTool === 'wind_turbine' &&
    inBounds(hoveredTile.x, hoveredTile.y, world.size) &&
    world.elevation[idxOf(hoveredTile.x, hoveredTile.y, world.size)] === 0;
  const hoveringSunkenCanal =
    !dragRect &&
    !dragPath &&
    !invalidHint &&
    !hoveringBridge &&
    hoveredTile !== null &&
    (activeTool === 'bike_greenway' || activeTool === 'pedestrian_plaza' || activeTool === 'sponge_park') &&
    inBounds(hoveredTile.x, hoveredTile.y, world.size) &&
    (() => {
      const e = world.elevation[idxOf(hoveredTile.x, hoveredTile.y, world.size)];
      if (e <= 0) return false;
      for (const [dx, dy] of CARDINAL_DIRS) {
        const nx = hoveredTile.x + dx;
        const ny = hoveredTile.y + dy;
        if (inBounds(nx, ny, world.size) && world.elevation[idxOf(nx, ny, world.size)] > e) {
          return true;
        }
      }
      return false;
    })();
  const hoveredBridgeCost = hoveringBridge && hoveredTile
    ? getToolTileCost(world, hoveredTile.x, hoveredTile.y, activeTool)
    : spec.cost;
  const displayedUpkeep = hoveringBridge
    ? Number((spec.upkeep * BRIDGE_UPKEEP_MULT).toFixed(2))
    : spec.upkeep;

  const hideInspectHint = activeTool === 'inspect' && selectedTile !== null && !dragReadout && !invalidHint;

  return (
    <div className="build-dock-wrap">
      {!hideInspectHint && (
        <div className="tool-info-strip hud-panel">
          <span className="tool-info-name">{spec.name}</span>
          {dragReadout ? (
            <span id="drag-box-readout" className="drag-readout-pill mono">
              {dragReadout.label} ({dragReadout.validCount} valid) · §{dragReadout.totalCost}
              {dragReadout.skippedCount > 0 && dragReadout.skipReason
                ? ` · ${dragReadout.skippedCount} skipped: ${dragReadout.skipReason}`
                : ''}
            </span>
          ) : invalidHint ? (
            <span id="invalid-placement-hint" className="invalid-hint-pill">
              {activeLockReason ? `Locked: ${activeLockReason}` : `Cannot place: ${invalidHint}`}
            </span>
          ) : hoveringBridge ? (
            <span className="mono" style={{ color: '#0369a1', fontWeight: 700 }}>
              Water Bridge · §{hoveredBridgeCost} (vs §{spec.cost} land) · {BRIDGE_UPKEEP_MULT}× bridge upkeep
            </span>
          ) : hoveringOffshoreWind ? (
            <span id="offshore-wind-preview" className="mono" style={{ color: '#0284c7', fontWeight: 700 }}>
              Offshore Wind · §280 marine monopile · 60.8 MW steady 24/7 (+35% sea breeze, 0 land)
            </span>
          ) : hoveringSunkenCanal ? (
            <span id="sunken-canal-preview" className="mono" style={{ color: '#0e7490', fontWeight: 700 }}>
              Sunken Cloudburst Canal · 0.85m floodway · captures &amp; channels uphill runoff to rivers/ponds
            </span>
          ) : (
            <span>{spec.description}</span>
          )}
          {(spec.upkeep > 0 || spec.heatDelta !== 0 || spec.permeability > 0) && !dragReadout && !invalidHint && (
            <span className="tool-info-stats">
              {displayedUpkeep > 0 && (
                <span style={{ color: '#b45309', fontWeight: 700 }}>
                  -§{displayedUpkeep}/mo
                </span>
              )}
              {spec.heatDelta !== 0 && (
                <span style={{ color: spec.heatDelta < 0 ? '#059669' : '#d97706' }}>
                  {spec.heatDelta > 0 ? `+${spec.heatDelta}` : spec.heatDelta}°C
                </span>
              )}
              {spec.permeability > 0 && (
                <span style={{ color: '#0284c7' }}>
                  {Math.round(spec.permeability * 100)}% Sponge
                </span>
              )}
            </span>
          )}
          {activeTool === 'height_cap' && (
            <div className="height-cap-picker">
              <span style={{ fontSize: 10.5, fontWeight: 600 }}>Cap:</span>
              {[1, 2, 3, 4].map((tier) => (
                <button
                  key={tier}
                  id={`btn-cap-tier-${tier}`}
                  className={`cap-pill ${heightCapBrush === tier ? 'active' : ''}`}
                  onClick={() => setHeightCapBrush(tier)}
                >
                  T{tier}
                </button>
              ))}
            </div>
          )}
          {activeTool === 'affordable_covenant' && (
            <div className="height-cap-picker" id="covenant-brush-picker">
              <span style={{ fontSize: 10.5, fontWeight: 600 }}>Mode:</span>
              <button
                id="btn-covenant-mode-lock"
                className={`cap-pill ${affordableBrushMode === 'lock' ? 'active' : ''}`}
                onClick={() => setAffordableBrushMode('lock')}
              >
                Lock §
              </button>
              <button
                id="btn-covenant-mode-unlock"
                className={`cap-pill ${affordableBrushMode === 'unlock' ? 'active' : ''}`}
                onClick={() => setAffordableBrushMode('unlock')}
              >
                Unlock
              </button>
            </div>
          )}
        </div>
      )}

      <nav className="build-dock hud-panel" aria-label="Build Toolbar">
        <div className="category-tabs">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              id={`tab-cat-${cat.id}`}
              className={`cat-tab ${activeCategory === cat.id ? 'active' : ''}`}
              onClick={() => {
                setCategory(cat.id);
                const list = TOOLS_BY_CATEGORY[cat.id];
                if (!list.includes(activeTool)) {
                  setTool(list[0]);
                }
              }}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="tools-row">
          {tools.map((toolId) => {
            const t = TOOL_CATALOG[toolId];
            const lockReason = getToolLockReason(world, toolId);
            const locked = Boolean(lockReason);
            const isFreeTf =
              Boolean(world.terraformMode) &&
              (toolId === 'raise_terrain' || toolId === 'lower_terrain');
            return (
              <button
                key={toolId}
                id={`tool-${toolId}`}
                className={`tool-btn ${activeTool === toolId ? 'active' : ''} ${locked ? 'locked' : ''}`}
                onClick={() => setTool(toolId)}
                title={
                  lockReason
                    ? `${t.name} (Locked: ${lockReason})`
                    : `${t.name}${t.hotkey ? ` (${t.hotkey})` : ''} — ${t.description}`
                }
              >
                <div className="tool-swatch" style={{ background: t.accentColor }}>
                  {locked ? <Lock size={13} /> : renderToolIcon(toolId)}
                </div>
                <span className="tool-label">{t.shortName}</span>
                <span
                  className="tool-cost"
                  style={isFreeTf ? { color: '#0f766e', fontWeight: 700 } : undefined}
                >
                  {isFreeTf ? '§0 Free' : t.cost > 0 ? `§${t.cost}` : 'Free'}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
