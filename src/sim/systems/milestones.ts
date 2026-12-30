import {
  BORDER_NEIGHBORS,
  DIFFICULTY_PROFILES,
  MILESTONE_TIERS,
  type AnnualReport,
  type BorderEdge,
  type CivicChallenge,
  type WorldState,
} from '../types';

export const CHALLENGE_CATALOG: Array<Omit<CivicChallenge, 'progressTicks' | 'yearIssued' | 'completed'>> = [
  {
    id: 'clean_grid_sprint',
    title: 'Clean Grid Sprint',
    partner: 'Veridia Climate Council',
    description: 'Maintain ≥ 95% clean renewable power with zero brownouts for 3 consecutive days.',
    metric: 'clean_grid_streak',
    targetLabel: 'Grid ≥ 95% (3d)',
    requiredTicks: 36,
    rewardFunds: 600,
  },
  {
    id: 'fifteen_min_district',
    title: '15-Minute District Charter',
    partner: 'Cascadia Mobility Compact',
    description: 'Achieve Avg 15m Reach ≥ 72 and Green Mode Share ≥ 78% for 3 days.',
    metric: 'reach_green_mode',
    targetLabel: 'Reach ≥ 72 & Green ≥ 78% (3d)',
    requiredTicks: 36,
    rewardFunds: 750,
  },
  {
    id: 'zero_flood_monsoon',
    title: 'Sponge City Stress Test',
    partner: 'Pelagic Isles Mutual Aid',
    description: 'Keep flooded tiles ≤ 2 during an active Cloudburst or Storm Surge for 12 hours (6 ticks).',
    metric: 'zero_flood_storm',
    targetLabel: '≤ 2 Flooded in Storm (12h)',
    requiredTicks: 6,
    rewardFunds: 850,
  },
  {
    id: 'solara_power_export',
    title: 'Solara Peak Power Export',
    partner: 'Solara Port',
    description: 'Generate ≥ 45 MW of surplus renewable power for 2.5 days to stabilize the regional grid.',
    metric: 'power_export_surplus',
    targetLabel: '+45 MW Surplus (2.5d)',
    requiredTicks: 30,
    rewardFunds: 900,
  },
];

/**
 * Issues and advances rotating Regional & Civic Challenges so mayors always have
 * high-dopamine medium-term goals between major Milestone Tiers.
 */
export function stepCivicChallenge(
  world: WorldState,
  advanceTick: boolean = true
): { completedTitle: string | null } {
  // Challenges run on career & sandbox cities (disabled during scripted scenarios or pre-founding terraform)
  if (world.scenario || world.terraformMode) {
    return { completedTitle: null };
  }
  const m = world.metrics;
  if (m.population < 40 && !world.activeChallenge) {
    return { completedTitle: null };
  }

  if (!world.completedChallenges) {
    world.completedChallenges = [];
  }

  // Pick a fresh challenge if none active or previous was completed on an earlier day
  if (!world.activeChallenge || world.activeChallenge.completed) {
    const remaining = CHALLENGE_CATALOG.filter((c) => !world.completedChallenges!.includes(c.id));
    if (remaining.length === 0) {
      return { completedTitle: null };
    }
    const idx = Math.abs(world.seed + world.completedChallenges.length + world.clock.year) % remaining.length;
    const spec = remaining[idx];
    world.activeChallenge = {
      ...spec,
      progressTicks: 0,
      yearIssued: world.clock.year,
      completed: false,
    };
  }

  if (!advanceTick || !world.activeChallenge || world.activeChallenge.completed) {
    return { completedTitle: null };
  }

  const ch = world.activeChallenge;
  const greenMode = m.population + m.jobs > 0 ? 100 - m.carPct : 0;
  let met = false;
  if (ch.metric === 'clean_grid_streak') {
    met = m.cleanEnergyPct >= 95 && m.brownoutRatio <= 0.02;
  } else if (ch.metric === 'reach_green_mode') {
    met = m.avgReach15Min >= 72 && greenMode >= 78;
  } else if (ch.metric === 'power_export_surplus') {
    met = m.powerGenMW - m.powerDemandMW >= 45 && m.cleanEnergyPct >= 90;
  } else if (ch.metric === 'zero_flood_storm') {
    met = (world.activeEvent === 'cloudburst' || world.activeEvent === 'storm_surge') && m.floodedTiles <= 2;
  }

  if (met) {
    ch.progressTicks++;
  } else if (ch.metric === 'zero_flood_storm') {
    const inStorm = world.activeEvent === 'cloudburst' || world.activeEvent === 'storm_surge';
    if (inStorm && m.floodedTiles > 2) {
      ch.progressTicks = 0;
    }
  } else {
    ch.progressTicks = Math.max(0, ch.progressTicks - 1);
  }

  if (ch.progressTicks >= ch.requiredTicks) {
    ch.completed = true;
    world.completedChallenges.push(ch.id);
    const profile = DIFFICULTY_PROFILES[world.difficulty ?? 'standard'];
    const reward = Math.round(ch.rewardFunds * profile.grantMult);
    m.treasury += reward;
    return { completedTitle: `${ch.title} (+§${reward})` };
  }

  return { completedTitle: null };
}

/**
 * Evaluates the 5-Tier Milestone Ladder and unlocks Reward Landmarks + Civic Grants
 * as the city grows in population, green modal share, clean grid, and resilience.
 */
export function stepMilestones(world: WorldState): { unlockedTierTitle: string | null } {
  const m = world.metrics;
  const profile = DIFFICULTY_PROFILES[world.difficulty ?? 'standard'];
  const greenMode = m.population + m.jobs > 0 ? 100 - m.carPct : 0;
  let unlockedTierTitle: string | null = null;

  for (const spec of MILESTONE_TIERS) {
    const meetsPop = m.population >= spec.minPop;
    const meetsGreen = spec.minGreenMode === undefined || greenMode >= spec.minGreenMode;
    const meetsGrid = spec.minCleanGrid === undefined || m.cleanEnergyPct >= spec.minCleanGrid;
    const meetsResil = spec.minResilience === undefined || m.resilienceScore >= spec.minResilience;

    if (meetsPop && meetsGreen && meetsGrid && meetsResil) {
      if (!world.unlockedLandmarks.includes(spec.landmark)) {
        world.unlockedLandmarks.push(spec.landmark);
        if (spec.tier > world.milestoneTier) {
          world.milestoneTier = spec.tier;
        }
        if (spec.landmark === 'eco_arcology') {
          m.arcologyUnlocked = true;
        }
        // Award civic milestone grant on non-sandbox progression, scaled by fiscal difficulty
        if (!world.sandboxMode && world.clock.tick > 2) {
          const grant = Math.round(spec.rewardGrant * profile.grantMult);
          m.treasury += grant;
          unlockedTierTitle = `Tier ${spec.tier}: ${spec.title} (+§${grant})`;
        }
      } else if (spec.tier > world.milestoneTier) {
        world.milestoneTier = spec.tier;
      }
    }
  }

  return { unlockedTierTitle };
}

/**
 * Compiles an Annual Climate Report Card at year-end with a Mayor Grade (A+..D),
 * YoY growth/treasury deltas, and active named border neighbors.
 */
export function createEmptyAnnualStats(): NonNullable<WorldState['annualStats']> {
  return {
    ticks: 0,
    cleanEnergySum: 0,
    resilienceSum: 0,
    greenModeSum: 0,
    brownoutTicks: 0,
    severeBrownoutTicks: 0,
    maxBrownoutRatio: 0,
    peakFloodedTiles: 0,
  };
}

export function recordAnnualSample(world: WorldState): void {
  const m = world.metrics;
  const stats = world.annualStats ?? createEmptyAnnualStats();
  const greenMode = m.population + m.jobs > 0 ? 100 - m.carPct : 0;
  stats.ticks++;
  stats.cleanEnergySum += m.cleanEnergyPct;
  stats.resilienceSum += m.resilienceScore;
  stats.greenModeSum += greenMode;
  if (m.brownoutRatio > 0.10) stats.brownoutTicks++;
  if (m.brownoutRatio > 0.25) stats.severeBrownoutTicks++;
  if (m.brownoutRatio > stats.maxBrownoutRatio) stats.maxBrownoutRatio = m.brownoutRatio;
  if (m.floodedTiles > stats.peakFloodedTiles) stats.peakFloodedTiles = m.floodedTiles;
  world.annualStats = stats;
}

export function recordAnnualReport(world: WorldState, completedYear: number): AnnualReport {
  const m = world.metrics;
  const prev = world.annualReports[world.annualReports.length - 1];
  const stats = world.annualStats;
  const hasSamples = Boolean(stats && stats.ticks > 0);

  const instGreenMode = m.population + m.jobs > 0 ? 100 - m.carPct : 0;
  const greenMode = hasSamples ? Math.round(stats!.greenModeSum / stats!.ticks) : instGreenMode;
  const avgCleanEnergy = hasSamples ? Math.round(stats!.cleanEnergySum / stats!.ticks) : m.cleanEnergyPct;
  const avgResilience = hasSamples ? Math.round(stats!.resilienceSum / stats!.ticks) : m.resilienceScore;
  const severeBrownoutShare = hasSamples ? stats!.severeBrownoutTicks / stats!.ticks : 0;
  const moderateBrownoutShare = hasSamples ? stats!.brownoutTicks / stats!.ticks : 0;
  const peakFlooded = hasSamples ? stats!.peakFloodedTiles : m.floodedTiles;

  const score =
    Math.min(35, greenMode * 0.42) +
    Math.min(30, avgCleanEnergy * 0.3) +
    Math.min(25, avgResilience * 0.28) +
    (m.netCashflow >= 0 ? 10 : 2);

  const inReceivership = world.fiscalStatus === 'receivership' || m.treasury < -500;
  let grade: AnnualReport['grade'] = inReceivership
    ? 'F'
    : score >= 88
      ? 'A+'
      : score >= 78
        ? 'A'
        : score >= 68
          ? 'B+'
          : score >= 58
            ? 'B'
            : score >= 45
              ? 'C'
              : 'D';

  const severeBrownout =
    avgCleanEnergy < 60 ||
    m.brownoutRatio > 0.25 ||
    (hasSamples && severeBrownoutShare >= 0.08);
  const moderateBrownout =
    !severeBrownout &&
    (avgCleanEnergy < 80 ||
      m.brownoutRatio > 0.10 ||
      (hasSamples && (moderateBrownoutShare >= 0.10 || stats!.maxBrownoutRatio > 0.25)));
  const chronicFlood = hasSamples && peakFlooded >= 20 && avgResilience < 75;

  if (!inReceivership) {
    if (severeBrownout && (grade === 'A+' || grade === 'A' || grade === 'B+' || grade === 'B')) {
      grade = 'C';
    } else if ((moderateBrownout || chronicFlood) && (grade === 'A+' || grade === 'A' || grade === 'B+')) {
      grade = 'B';
    }
  }

  const activeNeighbors = (['north', 'east', 'south', 'west'] as BorderEdge[])
    .filter((edge) => world.connectedNeighbors[edge])
    .map((edge) => BORDER_NEIGHBORS[edge].name);

  let highlight = 'Steady urban stewardship across all climate and transit benchmarks.';
  if (inReceivership) {
    highlight = 'CITY ENTERS MUNICIPAL RECEIVERSHIP — Emergency bond oversight imposed after prolonged deficit!';
  } else if (severeBrownout) {
    highlight = 'Rolling grid brownouts hurt year-round reliability — add Wind, Tidal, and Grid Batteries.';
  } else if (moderateBrownout) {
    highlight = 'Intermittent power shortages held back your rating — expand clean grid storage next year.';
  } else if (chronicFlood) {
    highlight = `Severe storm flooding (${peakFlooded} peak tiles) dragged down resilience — add Sponge Parks & Wetlands.`;
  } else if (grade === 'A+' || grade === 'A') {
    highlight = 'Regional leaders praised your 15-minute streets, clean grid, and sponge resilience!';
  } else if (m.carPct > 35) {
    highlight = 'Car share dragged down your rating — expand Bikeways, Trams, and Bus Stops next year.';
  } else if (avgResilience < 60) {
    highlight = 'Storm & heat stress hurt civic resilience — invest in Sponge Parks and Cooling Clinics.';
  } else if (m.netCashflow < 0) {
    highlight = 'Operating deficit lowered your fiscal grade — grow taxpayers or export surplus power.';
  }

  const baselinePop = prev ? prev.population : (world.history[0]?.population ?? 0);
  const baselineTreasury = prev ? prev.treasury : (world.history[0]?.treasury ?? 5400);

  const report: AnnualReport = {
    year: completedYear,
    grade,
    population: m.population,
    popDelta: m.population - baselinePop,
    treasury: m.treasury,
    treasuryDelta: m.treasury - baselineTreasury,
    greenModePct: greenMode,
    cleanEnergyPct: avgCleanEnergy,
    resilienceScore: avgResilience,
    activeNeighbors,
    highlight,
  };

  world.annualReports.push(report);
  if (world.annualReports.length > 25) {
    world.annualReports.shift();
  }
  world.unreadReport = report;
  world.annualStats = createEmptyAnnualStats();
  return report;
}
