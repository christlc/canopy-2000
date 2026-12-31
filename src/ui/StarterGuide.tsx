import { useState } from 'react';
import { CheckCircle2, Compass, Sparkles, X } from 'lucide-react';
import { MILESTONE_TIERS, TOOL_CATALOG } from '../sim/types';
import { useGameStore } from '../state/gameStore';

/**
 * Lightweight, dismissible onboarding checklist on fresh blank maps that transitions
 * smoothly into a compact Next Milestone tracker once the starter village reaches Tier 1.
 */
export function StarterGuide() {
  const world = useGameStore((s) => s.world);
  useGameStore((s) => s.version);
  const selectedTile = useGameStore((s) => s.selectedTile);
  const openDrawer = useGameStore((s) => s.openDrawer);
  const [dismissedSeed, setDismissedSeed] = useState<number | null>(null);
  const [dismissedMilestoneTier, setDismissedMilestoneTier] = useState<number | null>(null);

  if (world.mapPreset === 'demo_city' || world.terraformMode || world.scenario || selectedTile) {
    return null;
  }

  let networkCount = 0;
  let zoneCount = 0;
  for (let i = 0; i < world.tiles.length; i++) {
    if (world.tiles[i].network !== 'none') networkCount++;
    if (world.tiles[i].zone !== 'none') zoneCount++;
  }

  const step1 = networkCount >= 3;
  const step2 = zoneCount >= 4;
  const step3 = world.metrics.population >= 80;

  if (step1 && step2 && step3) {
    if (world.sandboxMode) return null;
    const nextTier = MILESTONE_TIERS.find((t) => t.tier > world.milestoneTier);
    if (!nextTier || dismissedMilestoneTier === nextTier.tier) return null;
    const m = world.metrics;
    const popPct = Math.min(100, Math.round((m.population / nextTier.minPop) * 100));
    const unlockNames = [
      ...nextTier.unlocksTools.slice(0, 2).map((id) => TOOL_CATALOG[id].shortName),
      TOOL_CATALOG[nextTier.landmark].shortName,
    ].join(', ');

    return (
      <aside id="next-milestone-card" className="starter-guide hud-panel" aria-label="Next City Milestone">
        <div className="inspector-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <Sparkles size={13} color="#d97706" />
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: 12.5 }}>
              Next: Tier {nextTier.tier} {nextTier.title}
            </strong>
          </div>
          <button
            id="btn-dismiss-milestone"
            className="icon-btn"
            onClick={() => setDismissedMilestoneTier(nextTier.tier)}
            title="Hide milestone tracker"
          >
            <X size={13} />
          </button>
        </div>
        <div className="meter-row" style={{ marginTop: 2 }}>
          <div className="meter-header" style={{ fontSize: 10.5 }}>
            <span>Population Goal</span>
            <span className="mono">
              {m.population.toLocaleString()} / {nextTier.minPop.toLocaleString()}
            </span>
          </div>
          <div className="meter-track">
            <div className="meter-bar" style={{ width: `${popPct}%`, background: '#0d9488' }} />
          </div>
        </div>
        <div style={{ fontSize: 10.5, color: 'var(--ink-secondary)', lineHeight: 1.35 }}>
          Unlocks <strong>{unlockNames}</strong> (+§{nextTier.rewardGrant} grant).
          {nextTier.minGreenMode ? ` Needs ${nextTier.minGreenMode}% Green Mode.` : ''}
          {nextTier.minResilience ? ` Needs ${nextTier.minResilience} Resilience.` : ''}
        </div>
        <button
          id="btn-milestone-advisors"
          className="action-btn"
          style={{ width: '100%', padding: '3px 7px', fontSize: 10.5, marginTop: 2 }}
          onClick={() => openDrawer('pulse')}
        >
          Check Advisors in City Hall
        </button>
      </aside>
    );
  }

  if (dismissedSeed === world.seed) {
    return null;
  }

  return (
    <aside id="starter-guide" className="starter-guide hud-panel" aria-label="Getting Started Checklist">
      <div className="inspector-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Compass size={14} color="#0d9488" />
          <strong style={{ fontFamily: 'var(--font-display)', fontSize: 13 }}>
            Quick Start Guide
          </strong>
        </div>
        <button
          id="btn-dismiss-guide"
          className="icon-btn"
          onClick={() => setDismissedSeed(world.seed)}
          title="Dismiss guide"
        >
          <X size={13} />
        </button>
      </div>

      <p className="starter-note">
        Your starter <strong>Wind Turbine &amp; Battery</strong> are already running inside your starting parcel — no power lines needed!
      </p>

      <div className="starter-steps">
        <GuideStep
          done={step1}
          title="1. Lay Streets or Bikeways"
          detail="Build 3+ Street, Bikeway, or Plaza tiles (crossings merge automatically)."
        />
        <GuideStep
          done={step2}
          title="2. Zone Homes, Shops & Jobs"
          detail="Paint Green Res, Mixed-Use & Commerce right beside streets (keep Eco-Ind separate from housing)."
        />
        <GuideStep
          done={step3}
          title="3. Reach 80 Residents (Tier 1)"
          detail="Press 4x speed to unlock Mayor's Hall (+§250 base grant) & track Tier 2 next."
        />
      </div>
    </aside>
  );
}

function GuideStep({ done, title, detail }: { done: boolean; title: string; detail: string }) {
  return (
    <div className={`starter-step ${done ? 'done' : ''}`}>
      <CheckCircle2 size={14} color={done ? '#15803d' : '#94a3b8'} style={{ flexShrink: 0, marginTop: 1 }} />
      <div>
        <div className="starter-step-title">{title}</div>
        <div className="starter-step-detail">{detail}</div>
      </div>
    </div>
  );
}
