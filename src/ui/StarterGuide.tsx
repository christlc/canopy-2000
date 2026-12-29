import { useState } from 'react';
import { CheckCircle2, Compass, X } from 'lucide-react';
import { useGameStore } from '../state/gameStore';

/**
 * Lightweight, dismissible 3-step onboarding checklist displayed on fresh blank maps
 * (hidden automatically on Veridia Bay showcase or while TileInspector is open).
 */
export function StarterGuide() {
  const world = useGameStore((s) => s.world);
  useGameStore((s) => s.version);
  const selectedTile = useGameStore((s) => s.selectedTile);
  const [dismissedSeed, setDismissedSeed] = useState<number | null>(null);

  if (world.mapPreset === 'demo_city' || world.terraformMode || selectedTile || dismissedSeed === world.seed) {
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
        Your starter <strong>Wind Turbine &amp; Battery</strong> are already running inside your starting parcel.
      </p>

      <div className="starter-steps">
        <GuideStep
          done={step1}
          title="1. Lay Streets or Bikeways"
          detail="Place 3+ Bikeways, Plazas, or Complete Streets (crossings merge automatically)."
        />
        <GuideStep
          done={step2}
          title="2. Zone Mixed-Use & Housing"
          detail="Zone orthogonally beside streets (Eco-Industry needs Street/Tram freight)."
        />
        <GuideStep
          done={step3}
          title="3. Reach 80 Residents (Tier 1)"
          detail="Press 4x speed to unlock Mayor's Hall (+§250 base grant), then inspect lenses."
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
