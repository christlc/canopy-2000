import { useMemo, useState } from 'react';
import { ArrowRight, Sparkles, X } from 'lucide-react';
import { useGameStore } from '../state/gameStore';
import { selectDiscoveryTip, type DiscoveryTipId } from './discoveryTips';

const SEEN_TIPS_STORAGE_KEY = 'canopy2000_seen_tips_v1';

function loadSeenTips(): Set<DiscoveryTipId> {
  try {
    const raw = localStorage.getItem(SEEN_TIPS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((x): x is DiscoveryTipId => typeof x === 'string'));
  } catch {
    return new Set();
  }
}

function saveSeenTips(ids: ReadonlySet<DiscoveryTipId>): void {
  try {
    localStorage.setItem(SEEN_TIPS_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/**
 * Brief, non-intrusive one-time tip card that surfaces clever mechanics
 * (Sunken Cloudburst Canals, Offshore Wind, Cargo Tramways, Hub Interchanges)
 * naturally when relevant, persisted per-tip in localStorage.
 */
export function DiscoveryTip() {
  const world = useGameStore((s) => s.world);
  const version = useGameStore((s) => s.version);
  const activeCategory = useGameStore((s) => s.activeCategory);
  const activeTool = useGameStore((s) => s.activeTool);
  const selectedTile = useGameStore((s) => s.selectedTile);
  const drawerOpen = useGameStore((s) => s.drawerOpen);
  const setCategory = useGameStore((s) => s.setCategory);
  const setTool = useGameStore((s) => s.setTool);

  const [seenIds, setSeenIds] = useState<Set<DiscoveryTipId>>(() => loadSeenTips());

  const tip = useMemo(() => {
    void version;
    return selectDiscoveryTip(world, {
      activeCategory,
      activeTool,
      seenIds,
    });
  }, [world, version, activeCategory, activeTool, seenIds]);

  // Keep HUD uncluttered when inspecting tiles, browsing civic drawer, or terraforming
  if (!tip || selectedTile || drawerOpen || world.terraformMode) {
    return null;
  }

  const dismiss = (id: DiscoveryTipId) => {
    const next = new Set(seenIds);
    next.add(id);
    setSeenIds(next);
    saveSeenTips(next);
  };

  const handleTryTool = () => {
    setCategory(tip.actionCategory);
    setTool(tip.actionTool);
    dismiss(tip.id);
  };

  return (
    <aside
      id="discovery-tip-card"
      className="discovery-tip hud-panel"
      aria-label={`Discovery Tip: ${tip.title}`}
      style={{ borderLeft: `3px solid ${tip.accent}` }}
    >
      <div className="discovery-tip-head">
        <span className="discovery-tip-badge" style={{ color: tip.accent }}>
          <Sparkles size={11} />
          {tip.badge}
        </span>
        <button
          id="btn-dismiss-discovery-tip"
          className="icon-btn"
          onClick={() => dismiss(tip.id)}
          title="Dismiss tip"
          aria-label="Dismiss tip"
        >
          <X size={12} />
        </button>
      </div>

      <div className="discovery-tip-title">{tip.title}</div>
      <p className="discovery-tip-body">{tip.body}</p>

      <div className="discovery-tip-actions">
        <button
          id="btn-try-discovery-tip"
          className="discovery-tip-cta"
          style={{ background: tip.accent }}
          onClick={handleTryTool}
        >
          <span>{tip.actionLabel}</span>
          <ArrowRight size={11} />
        </button>
        <button
          className="discovery-tip-skip"
          onClick={() => dismiss(tip.id)}
        >
          Got it
        </button>
      </div>
    </aside>
  );
}
