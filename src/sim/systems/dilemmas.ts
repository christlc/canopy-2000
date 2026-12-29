import type { DilemmaEvent, WorldState } from '../types';

export const DILEMMA_CATALOG: DilemmaEvent[] = [
  {
    id: 'wetland_resort',
    title: 'Waterfront Resort Proposal',
    sender: 'Harborview Developers',
    body: 'A coastal consortium offers §1,800 up front to develop luxury condos along the marshland buffer. Environmentalists warn it will weaken storm surge resilience.',
    options: [
      {
        label: 'Accept §1,800 Development Fee',
        impactPreview: '+§1,800 Treasury · -6 Resilience · +10 Commercial Demand',
        treasuryDelta: 1800,
        resilienceDelta: -6,
        demandBoost: 10,
      },
      {
        label: 'Protect Coastal Marshland',
        impactPreview: '+5 Resilience · +6 Happiness · Activates Canopy Protection',
        resilienceDelta: 5,
        happinessDelta: 6,
        enableOrdinance: 'canopy_protection',
      },
    ],
  },
  {
    id: 'solar_coop',
    title: 'Neighborhood Solar Co-op Grant',
    sender: 'Priya (Grid Engineer)',
    body: 'Local housing co-ops will co-fund rooftop solar panels citywide if City Hall chips in §450 for inverter hookups.',
    options: [
      {
        label: 'Co-Fund Solar Co-op (-§450)',
        impactPreview: '-§450 Treasury · Activates Rooftop Solar Grant · +5 Happiness',
        treasuryDelta: -450,
        happinessDelta: 5,
        enableOrdinance: 'smart_microgrid',
      },
      {
        label: 'Save Municipal Cash',
        impactPreview: '+§250 Reserve Rebate · No ordinance change',
        treasuryDelta: 250,
      },
    ],
  },
  {
    id: 'ebike_festival',
    title: 'Car-Free Sunday & E-Bike Expo',
    sender: 'Mateo (Mobility Planner)',
    body: 'Merchants along the main corridor want to host a citywide Car-Free Festival and e-bike rebate kickoff for §350.',
    options: [
      {
        label: 'Sponsor Car-Free Expo (-§350)',
        impactPreview: '-§350 Treasury · Activates E-Bike Rebate · +12 Mixed-Use Demand',
        treasuryDelta: -350,
        happinessDelta: 6,
        demandBoost: 12,
        enableOrdinance: 'bike_rebate',
      },
      {
        label: 'Keep Streets Standard',
        impactPreview: '§0 cost · +3 Commercial stability',
        demandBoost: 3,
      },
    ],
  },
  {
    id: 'cool_roof_alliance',
    title: 'Summer Heatwave Readiness Pact',
    sender: 'Dr. Lin (Urban Climatologist)',
    body: 'Architects offer discounted reflective roof coatings for every apartment block if City Hall signs the Cool Roof Mandate.',
    options: [
      {
        label: 'Sign Cool Roof Mandate (-§250)',
        impactPreview: '-§250 Treasury · Activates Cool Roofs · +6 Resilience',
        treasuryDelta: -250,
        resilienceDelta: 6,
        enableOrdinance: 'cool_roofs',
      },
      {
        label: 'Voluntary Guidelines Only',
        impactPreview: '§0 cost · -3 Happiness during heatwaves',
        happinessDelta: -3,
      },
    ],
  },
  {
    id: 'regional_tech_campus',
    title: 'Clean-Tech Makerspace Bid',
    sender: 'Solara Port Chamber',
    body: 'A regional cargo-bike & battery startup wants to relocate here in exchange for a §500 site-prep incentive.',
    options: [
      {
        label: 'Approve §500 Site Incentive',
        impactPreview: '-§500 Treasury · +18 Eco-Industry & Commercial Demand',
        treasuryDelta: -500,
        demandBoost: 18,
      },
      {
        label: 'Require Full Zoning Fees (+§450)',
        impactPreview: '+§450 Treasury · -8 Zone Demand (startup passes)',
        treasuryDelta: 450,
        demandBoost: -8,
      },
    ],
  },
  {
    id: 'fare_free_trial',
    title: 'Students Petition for Fare-Free Transit',
    sender: 'Veridia Youth Council',
    body: 'Eco-School students gathered 1,400 signatures asking City Hall to make trams, buses, and metros fare-free.',
    options: [
      {
        label: 'Pass Fare-Free Transit',
        impactPreview: 'Activates Fare-Free Transit · +8 Happiness · +10 Demand',
        happinessDelta: 8,
        demandBoost: 10,
        enableOrdinance: 'free_transit',
      },
      {
        label: 'Keep Low Standard Fares (+§400)',
        impactPreview: '+§400 Fare Reserve · -2 Happiness',
        treasuryDelta: 400,
        happinessDelta: -2,
      },
    ],
  },
  {
    id: 'tenant_land_trust',
    title: 'Workers Coalition Seeks Community Land Trust',
    sender: 'Veridia Housing Co-op',
    body: 'Rising waterfront land values are pushing working-class (§) families out of downtown. Tenant organizers ask City Hall to charter a Community Land Trust for §400 to slow gentrification and soften neighborhood wealth friction.',
    options: [
      {
        label: 'Charter Community Land Trust (-§400)',
        impactPreview: '-§400 Treasury · Activates Community Land Trust · +7 Happiness',
        treasuryDelta: -400,
        happinessDelta: 7,
        enableOrdinance: 'community_land_trust',
      },
      {
        label: 'Let Market Rents Settle (+§350)',
        impactPreview: '+§350 Permit Fees · -3 Happiness',
        treasuryDelta: 350,
        happinessDelta: -3,
      },
    ],
  },
  {
    id: 'luxury_speculation_boom',
    title: 'Penthouse Speculation Wave',
    sender: 'Arthur (City Treasurer)',
    body: 'Affluent (§§§) buyers are bidding up downtown towers faster than transit can handle. Passing a Luxury Land Value Levy will cool over-gentrification and fund public works.',
    options: [
      {
        label: 'Enact Luxury Land Value Levy',
        impactPreview: 'Activates Luxury Levy (+18% §§§ tax, cools gentrification) · +4 Happiness',
        happinessDelta: 4,
        enableOrdinance: 'luxury_levy',
      },
      {
        label: 'Welcome Luxury Capital (+§900)',
        impactPreview: '+§900 Stamp Duty · +10 Commercial Demand · -3 Happiness',
        treasuryDelta: 900,
        demandBoost: 10,
        happinessDelta: -3,
      },
    ],
  },
];

/**
 * Periodically queues a non-blocking Mayor's Desk Dilemma once the city has active residents.
 */
export function stepDilemmas(world: WorldState): void {
  if (world.activeDilemma) return;
  if (world.metrics.population < 50) return;

  if (world.dilemmaCooldownTicks > 0) {
    world.dilemmaCooldownTicks--;
    return;
  }

  const hasTransitStops = world.tiles.some(
    (t) =>
      t.infra === 'bus_stop' ||
      t.infra === 'tram_stop' ||
      t.infra === 'metro_station' ||
      t.infra === 'ferry_pier'
  );
  const pop = world.metrics.population;
  const rentPressure = world.metrics.rentPressure ?? 0;
  const affordability = world.metrics.affordabilityScore ?? 80;
  const highWealthPop = world.metrics.wealthPop?.high ?? 0;

  const isEligible = (d: DilemmaEvent) => {
    if (d.options.some((opt) => opt.enableOrdinance && world.ordinances[opt.enableOrdinance])) {
      return false;
    }
    if (d.id === 'cool_roof_alliance') {
      return world.clock.season === 'spring' || world.clock.season === 'summer';
    }
    if (d.id === 'fare_free_trial') {
      return hasTransitStops || pop >= 180;
    }
    if (d.id === 'tenant_land_trust') {
      return pop >= 200 && (rentPressure >= 55 || affordability <= 65);
    }
    if (d.id === 'luxury_speculation_boom') {
      return pop >= 350 && (highWealthPop > 0 || rentPressure >= 68);
    }
    return true;
  };

  const unseen = DILEMMA_CATALOG.filter((d) => !world.dilemmaHistory.includes(d.id) && isEligible(d));
  const fallback = DILEMMA_CATALOG.filter(isEligible);
  const pool = unseen.length > 0 ? unseen : fallback;
  if (pool.length === 0) {
    world.dilemmaCooldownTicks = 96;
    return;
  }
  const pick = pool[(world.clock.day + world.clock.year + world.dilemmaHistory.length) % pool.length];
  world.activeDilemma = pick;
  world.dilemmaCooldownTicks = 96; // ~8 in-game days between dilemmas
}

export function resolveDilemma(world: WorldState, optionIdx: 0 | 1): string | null {
  const d = world.activeDilemma;
  if (!d) return null;
  const opt = d.options[optionIdx];
  if (!opt) return null;

  if (opt.treasuryDelta) {
    world.metrics.treasury += opt.treasuryDelta;
  }
  if (opt.happinessDelta) {
    world.metrics.happinessScore = Math.max(
      0,
      Math.min(100, world.metrics.happinessScore + opt.happinessDelta)
    );
  }
  if (opt.resilienceDelta) {
    world.metrics.resilienceScore = Math.max(
      0,
      Math.min(100, world.metrics.resilienceScore + opt.resilienceDelta)
    );
  }
  if (opt.demandBoost) {
    const clampDem = (v: number) => Math.max(-100, Math.min(100, v));
    world.metrics.demand.green_res = clampDem(world.metrics.demand.green_res + opt.demandBoost);
    world.metrics.demand.mixed_use = clampDem(world.metrics.demand.mixed_use + opt.demandBoost);
    world.metrics.demand.commercial_hub = clampDem(world.metrics.demand.commercial_hub + opt.demandBoost);
    world.metrics.demand.eco_industry = clampDem(world.metrics.demand.eco_industry + opt.demandBoost);
  }
  if (opt.enableOrdinance) {
    world.ordinances[opt.enableOrdinance] = true;
  }

  if (!world.dilemmaHistory.includes(d.id)) {
    world.dilemmaHistory.push(d.id);
  }
  world.activeDilemma = null;
  world.dilemmaCooldownTicks = 108;
  return `${d.title}: ${opt.label}`;
}
