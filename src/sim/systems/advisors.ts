import { MILESTONE_TIERS, type AdvisorMessage, type CitizenPost, type WorldState } from '../types';

export function stepAdvisorsAndFeed(world: WorldState): void {
  const { tiles, tileTemp, waterDepth, reach15Min, metrics, activeEvent, forecast, clock } = world;
  const count = world.size * world.size;
  const advisors: AdvisorMessage[] = [];

  // Find hotspots for actionable Jump-to-Tile alerts
  let hottestIdx = -1;
  let hottestTemp = -99;
  let worstFloodIdx = -1;
  let worstFlood = 0;
  let disconnectedZoneIdx = -1;
  let coolestBikeIdx = -1;
  let worstStopIdx = -1;
  let worstStopRatio = 0;
  let unusedStopIdx = -1;
  let worstJamIdx = -1;
  let worstJam = 0;
  let worstNimbyIdx = -1;
  let worstNimby = 0;
  let worstGentrifyIdx = -1;
  let worstGentrify = 0;
  let lowWorkerShortageIdx = -1;
  let lowestWorkerAcc = 999;

  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    if (t.zone !== 'none' || t.network !== 'none' || t.infra !== 'none') {
      if (tileTemp[i] > hottestTemp && world.elevation[i] > 0) {
        hottestTemp = tileTemp[i];
        hottestIdx = i;
      }
    }
    if (t.flooded && waterDepth[i] > worstFlood) {
      worstFlood = waterDepth[i];
      worstFloodIdx = i;
    }
    if (t.zone !== 'none' && t.tier === 0 && reach15Min[i] < 10 && disconnectedZoneIdx === -1) {
      disconnectedZoneIdx = i;
    }
    if (t.network === 'bike_greenway' && tileTemp[i] < metrics.avgCityTempC - 0.5 && coolestBikeIdx === -1) {
      coolestBikeIdx = i;
    }
    if (world.stopCapacity[i] > 0) {
      const ratio = world.stopRidership[i] / world.stopCapacity[i];
      if (ratio > worstStopRatio) {
        worstStopRatio = ratio;
        worstStopIdx = i;
      }
      if (world.stopRidership[i] === 0 && unusedStopIdx === -1 && metrics.population >= 80) {
        unusedStopIdx = i;
      }
    }
    if (world.streetTraffic[i] > worstJam) {
      worstJam = world.streetTraffic[i];
      worstJamIdx = i;
    }
    if (t.zone !== 'none' && t.tier > 0 && t.wealth === 3 && (world.neighborWealthFriction[i] ?? 0) > worstNimby) {
      worstNimby = world.neighborWealthFriction[i];
      worstNimbyIdx = i;
    }
    if (
      (t.zone === 'green_res' || t.zone === 'mixed_use') &&
      t.tier > 0 &&
      (world.gentrificationRisk[i] ?? 0) > worstGentrify
    ) {
      worstGentrify = world.gentrificationRisk[i];
      worstGentrifyIdx = i;
    }
    if (
      (t.zone === 'eco_industry' || t.zone === 'commercial_hub') &&
      t.tier > 0 &&
      (world.workerAccess[i] ?? 100) < lowestWorkerAcc
    ) {
      lowestWorkerAcc = world.workerAccess[i] ?? 100;
      lowWorkerShortageIdx = i;
    }
  }

  // 1. Dr. Lin — Urban Climatologist
  if (worstFloodIdx >= 0) {
    advisors.push({
      id: 'adv-flood',
      advisor: 'climatologist',
      name: 'Dr. Lin',
      role: 'Urban Climatologist',
      severity: 'critical',
      text: `${metrics.floodedTiles} tile(s) flooding! Open the Stormwater Lens and place Sponge Parks or a Retention Basin uphill.`,
      targetTile: worstFloodIdx,
    });
  } else if (activeEvent === 'heatwave' || hottestTemp > 33) {
    advisors.push({
      id: 'adv-heat',
      advisor: 'climatologist',
      name: 'Dr. Lin',
      role: 'Urban Climatologist',
      severity: hottestTemp > 36 ? 'critical' : 'warning',
      text: `Urban heat hotspot hit ${hottestTemp.toFixed(1)}°C. Plant Sponge Parks, Greenways, or a Cooling Clinic nearby.`,
      targetTile: hottestIdx >= 0 ? hottestIdx : undefined,
    });
  } else if (forecast.daysUntil <= 2 && activeEvent === 'clear') {
    advisors.push({
      id: 'adv-forecast',
      advisor: 'climatologist',
      name: 'Dr. Lin',
      role: 'Urban Climatologist',
      severity: 'info',
      text: `Forecast alert: ${forecast.label} arrives in ${forecast.daysUntil} day(s). Check your Thermal & Stormwater lenses now.`,
    });
  } else if (metrics.population >= 250 && (metrics.civicCoveragePct ?? 100) < 45) {
    advisors.push({
      id: 'adv-civic-gap',
      advisor: 'climatologist',
      name: 'Dr. Lin',
      role: 'Urban Climatologist',
      severity: 'warning',
      text: `Only ${metrics.civicCoveragePct ?? 0}% of blocks have Cooling Clinic or Eco-School coverage — add Civic services to boost Happiness & unlock Tier 3+ growth.`,
    });
  } else {
    advisors.push({
      id: 'adv-climate-ok',
      advisor: 'climatologist',
      name: 'Dr. Lin',
      role: 'Urban Climatologist',
      severity: 'positive',
      text: `Microclimate looks balanced (${metrics.avgCityTempC.toFixed(1)}°C avg) with ${metrics.spongeCapacityPct}% sponge retention headroom.`,
    });
  }

  // 2. Mateo — Mobility Planner
  if ((metrics.busDelayPct ?? 0) >= 35 && worstJamIdx >= 0) {
    advisors.push({
      id: 'adv-bus-delay',
      advisor: 'mobility',
      name: 'Mateo',
      role: 'Mobility Planner',
      severity: 'warning',
      text: `Street gridlock is delaying ${metrics.busDelayPct}% of Bus Stops and dragging down demand! Upgrade jammed arterials to Grass-Track Tramways or Bikeways.`,
      targetTile: worstJamIdx,
    });
  } else if (worstStopRatio >= 1.0 && worstStopIdx >= 0) {
    advisors.push({
      id: 'adv-crowd',
      advisor: 'mobility',
      name: 'Mateo',
      role: 'Mobility Planner',
      severity: 'warning',
      text: `Transit stop overcrowded (${Math.round(worstStopRatio * 100)}% load)! Spillover is jamming nearby streets — upgrade to Tram/Metro or raise Transit Funding.`,
      targetTile: worstStopIdx,
    });
  } else if (worstJam >= 75 && worstJamIdx >= 0) {
    advisors.push({
      id: 'adv-jam',
      advisor: 'mobility',
      name: 'Mateo',
      role: 'Mobility Planner',
      severity: 'warning',
      text: `Traffic congestion building on Complete Street (${Math.round(worstJam)} cars/hr). Click it for Route Query and add a Bikeway or Tram Stop!`,
      targetTile: worstJamIdx,
    });
  } else if (metrics.carPct > 35 && metrics.population > 0) {
    advisors.push({
      id: 'adv-cars',
      advisor: 'mobility',
      name: 'Mateo',
      role: 'Mobility Planner',
      severity: 'warning',
      text: `Car share climbed to ${metrics.carPct}%. Connect neighborhoods with shaded Bikeways, Grass Trams, and Last-Mile Bike Hubs.`,
      targetTile: hottestIdx >= 0 ? hottestIdx : undefined,
    });
  } else if (unusedStopIdx >= 0) {
    const uInfra = tiles[unusedStopIdx].infra;
    const isStop = uInfra === 'bus_stop' || uInfra === 'tram_stop' || uInfra === 'ferry_pier';
    advisors.push({
      id: 'adv-unused-stop',
      advisor: 'mobility',
      name: 'Mateo',
      role: 'Mobility Planner',
      severity: 'info',
      text: isStop
        ? `A transit stop has 0 daily riders — add a 2nd Bus/Tram Stop or Ferry Pier along the corridor to open a two-way route!`
        : `A transit hub has 0 daily riders. Link it to nearby housing or a Bikeway corridor!`,
      targetTile: unusedStopIdx,
    });
  } else if (disconnectedZoneIdx >= 0) {
    advisors.push({
      id: 'adv-disconn',
      advisor: 'mobility',
      name: 'Mateo',
      role: 'Mobility Planner',
      severity: 'info',
      text: `Some zoned lots lack street or bikeway access. Connect them to kickstart organic 15-minute growth.`,
      targetTile: disconnectedZoneIdx,
    });
  } else {
    advisors.push({
      id: 'adv-mob-ok',
      advisor: 'mobility',
      name: 'Mateo',
      role: 'Mobility Planner',
      severity: 'positive',
      text:
        metrics.population > 0
          ? `${100 - metrics.carPct}% of trips are Walk/Bike/Transit (Funding ${metrics.transitFunding ?? 100}%). Click any building or station for Route Query!`
          : `Ready for mobility planning! Lay Complete Streets, shaded Bikeways, and Bus Stops to link your first neighborhood.`,
    });
  }

  // 3. Priya — Grid Engineer
  if (metrics.brownoutRatio > 0.05) {
    advisors.push({
      id: 'adv-brownout',
      advisor: 'energy',
      name: 'Priya',
      role: 'Grid Engineer',
      severity: 'critical',
      text: `Rolling brownouts (${Math.round(metrics.brownoutRatio * 100)}%)! Add Wind Turbines on high ridges or Grid Battery Banks for evening peaks.`,
    });
  } else if (metrics.batteryCapMWh === 0 && metrics.solarGenMW > 0) {
    advisors.push({
      id: 'adv-nobatt',
      advisor: 'energy',
      name: 'Priya',
      role: 'Grid Engineer',
      severity: 'warning',
      text: `Your Solar Arrays have no Grid Battery Bank to store midday surplus for evening peaks.`,
    });
  } else {
    advisors.push({
      id: 'adv-grid-ok',
      advisor: 'energy',
      name: 'Priya',
      role: 'Grid Engineer',
      severity: 'positive',
      text: `Clean grid at ${metrics.cleanEnergyPct}% renewable supply (Storage ${metrics.gridChargePct}%).`,
    });
  }

  // 4. Arthur — City Treasurer
  const lowWorkforceTight =
    metrics.population >= 100 &&
    (metrics.wealthJobs?.low ?? 0) >= 20 &&
    (metrics.wealthPop?.low ?? 0) * 0.68 < (metrics.wealthJobs?.low ?? 0) * 0.78;

  if (world.fiscalStatus === 'receivership') {
    advisors.push({
      id: 'adv-receivership',
      advisor: 'treasurer',
      name: 'Arthur',
      role: 'City Treasurer',
      severity: 'critical',
      text: `MUNICIPAL RECEIVERSHIP! Paid construction frozen while treasury is negative (-§${Math.abs(metrics.treasury)}). Cut funding/ordinances or raise taxes until funds recover above §0.`,
    });
  } else if (world.fiscalStatus === 'warning') {
    advisors.push({
      id: 'adv-fiscal-warn',
      advisor: 'treasurer',
      name: 'Arthur',
      role: 'City Treasurer',
      severity: 'critical',
      text: `Deficit Strike 1/2! Treasury at -§${Math.abs(metrics.treasury)} — balance the budget before next payday or enter Municipal Receivership!`,
    });
  } else if (metrics.treasury < 300) {
    advisors.push({
      id: 'adv-funds',
      advisor: 'treasurer',
      name: 'Arthur',
      role: 'City Treasurer',
      severity: 'warning',
      text: `Treasury is low (§${metrics.treasury}). Consider growing Mixed-Use/Commerce or issuing a low-interest Green Bond.`,
    });
  } else if (metrics.netCashflow < 0) {
    advisors.push({
      id: 'adv-deficit',
      advisor: 'treasurer',
      name: 'Arthur',
      role: 'City Treasurer',
      severity: 'warning',
      text: `Monthly deficit of -§${Math.abs(metrics.netCashflow)}. Upgrade transit-served Mixed-Use & Commercial blocks or tune funding sliders.`,
    });
  } else if ((metrics.civicFunding ?? 100) < 75) {
    advisors.push({
      id: 'adv-civic-cut',
      advisor: 'treasurer',
      name: 'Arthur',
      role: 'City Treasurer',
      severity: 'warning',
      text: `Eco-Civic Services funding is down to ${metrics.civicFunding}% — Clinic, Eco-School & Depot coverage radii are shrinking!`,
    });
  } else if (worstNimby >= 45 && worstNimbyIdx >= 0) {
    advisors.push({
      id: 'adv-nimby-clash',
      advisor: 'treasurer',
      name: 'Arthur',
      role: 'City Treasurer',
      severity: 'warning',
      text: `Affluent (§§§) block is losing Land Value next to a § / dilapidated neighbor! Buffer with §§ Mixed-Use or Sponge Parks, or pass a Community Land Trust.`,
      targetTile: worstNimbyIdx,
    });
  } else if ((metrics.affordabilityScore ?? 82) < 48 && metrics.population >= 100) {
    advisors.push({
      id: 'adv-affordability',
      advisor: 'treasurer',
      name: 'Arthur',
      role: 'City Treasurer',
      severity: 'warning',
      text: `Housing affordability fell to ${metrics.affordabilityScore}/100! Protect § lots with Affordable Covenants, pass Community Land Trust, or lower § taxes.`,
      targetTile: worstGentrifyIdx >= 0 ? worstGentrifyIdx : undefined,
    });
  } else if (lowWorkforceTight && lowWorkerShortageIdx >= 0 && lowestWorkerAcc < 45) {
    advisors.push({
      id: 'adv-low-workers',
      advisor: 'treasurer',
      name: 'Arthur',
      role: 'City Treasurer',
      severity: 'warning',
      text: `Workplaces are short on § Working-Class staff (${Math.round(lowestWorkerAcc)}/100)! Keep affordable § housing linked by transit so essential shifts stay staffed.`,
      targetTile: lowWorkerShortageIdx,
    });
  } else {
    let goalHint = 'Canopy Arcology unlocked!';
    if (!metrics.arcologyUnlocked) {
      const nextTier = !world.sandboxMode ? MILESTONE_TIERS.find((t) => t.tier > world.milestoneTier) : undefined;
      if (nextTier && nextTier.tier < 5 && metrics.population < 650) {
        goalHint = `Grow to ${nextTier.minPop.toLocaleString()} pop for Tier ${nextTier.tier}: ${nextTier.title} (+§${nextTier.rewardGrant} base grant).`;
      } else {
        const missing: string[] = [];
        if (metrics.population < 2200) missing.push('2,200 pop');
        if (100 - metrics.carPct < 72) missing.push('72% green mode');
        if (metrics.cleanEnergyPct < 85) missing.push('85% clean grid');
        if (metrics.resilienceScore < 72) missing.push('72 resilience');
        goalHint = `Reach ${missing.join(', ')} to unlock Canopy Arcology.`;
      }
    }
    advisors.push({
      id: 'adv-budget-ok',
      advisor: 'treasurer',
      name: 'Arthur',
      role: 'City Treasurer',
      severity: 'positive',
      text: `Healthy surplus of +§${metrics.netCashflow}/mo. ${goalHint}`,
    });
  }

  world.advisors = advisors;

  // Periodically append charming SC2000-inspired Citizen Pulse micro-posts (state-gated & deduplicated)
  if (clock.tick % 6 === 0 || world.citizenFeed.length === 0) {
    const feed = [...world.citizenFeed];
    const postId = `post-${clock.tick}`;
    let hasTram = false;
    let hasBikeway = false;
    for (let i = 0; i < count; i++) {
      if (tiles[i].network === 'tram_avenue') hasTram = true;
      if (tiles[i].network === 'bike_greenway' || tiles[i].sharedBike) hasBikeway = true;
    }

    let newPost: CitizenPost | null = null;

    if (metrics.population < 15) {
      newPost = {
        id: postId,
        handle: '@city_surveyor',
        mood: 'neutral',
        text: `Site survey complete for ${world.cityName}! Your starter wind & battery microgrid is online—lay a street or bikeway and zone your first Mixed-Use blocks.`,
        day: clock.day,
      };
    } else if (worstFloodIdx >= 0) {
      newPost = {
        id: postId,
        handle: '@kayak_commuter',
        mood: 'concerned',
        text: `Standing storm water on my route home (${metrics.floodedTiles} flooded tiles). A Retention Basin or Sponge Park uphill would save the block!`,
        targetTile: worstFloodIdx,
        day: clock.day,
      };
    } else if (activeEvent === 'heatwave' && coolestBikeIdx >= 0 && hasBikeway) {
      newPost = {
        id: postId,
        handle: '@shady_pedals',
        mood: 'happy',
        text: `Biking down the shaded greenway during a ${metrics.ambientTempC.toFixed(0)}°C heatwave and it feels noticeably cooler under the trees!`,
        targetTile: coolestBikeIdx,
        day: clock.day,
      };
    } else if (metrics.brownoutRatio > 0.05) {
      newPost = {
        id: postId,
        handle: '@evening_barista',
        mood: 'concerned',
        text: 'Lights flickered during dinner rush — we need Grid Batteries or Ridge Wind Turbines!',
        day: clock.day,
      };
    } else if (metrics.arcologyUnlocked) {
      newPost = {
        id: postId,
        handle: '@urbanist_weekly',
        mood: 'happy',
        text: `${world.cityName} just qualified for a Canopy Arcology! Architects worldwide are taking notes.`,
        day: clock.day,
      };
    } else if (hasTram && metrics.bikePct + metrics.walkPct >= 55) {
      newPost = {
        id: postId,
        handle: '@cargobike_sam',
        mood: 'happy',
        text: 'Zero car trips all week — coffee, groceries, and the grass-track tram are all within 10 minutes!',
        targetTile: coolestBikeIdx >= 0 ? coolestBikeIdx : undefined,
        day: clock.day,
      };
    } else if (hasBikeway && metrics.bikePct + metrics.walkPct >= 55) {
      newPost = {
        id: postId,
        handle: '@cargobike_sam',
        mood: 'happy',
        text: 'Loving the protected bikeway! Add a Grass-Track Tramway next to connect new districts.',
        targetTile: coolestBikeIdx >= 0 ? coolestBikeIdx : undefined,
        day: clock.day,
      };
    } else {
      newPost = {
        id: postId,
        handle: '@terrace_watcher',
        mood: 'neutral',
        text: 'Neighborhood is taking shape! Pairing Mixed-Use shops with Sponge Parks keeps streets cool and lively.',
        day: clock.day,
      };
    }

    const recentDup = feed
      .slice(0, 5)
      .some((p) => p.handle === newPost?.handle || p.text === newPost?.text);
    if (newPost && !recentDup) {
      feed.unshift(newPost);
      world.citizenFeed = feed.slice(0, 12);
    }
  }
}
