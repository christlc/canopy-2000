export const GRID_SIZE = 32;
export type MapSize = 32 | 48 | 64;
export const DEFAULT_NEW_MAP_SIZE: MapSize = 64;

export type ZoneType =
  | 'none'
  | 'green_res'
  | 'mixed_use'
  | 'commercial_hub'
  | 'eco_industry';

export const ZONE_MAX_TIER: Record<Exclude<ZoneType, 'none'>, number> = {
  green_res: 3,
  mixed_use: 4,
  commercial_hub: 4,
  eco_industry: 3,
};

export type NetworkType =
  | 'none'
  | 'pedestrian_plaza'
  | 'bike_greenway'
  | 'complete_street'
  | 'tram_avenue';

export type InfraType =
  | 'none'
  | 'bus_stop'
  | 'tram_stop'
  | 'metro_station'
  | 'ferry_pier'
  | 'bike_hub'
  | 'cooling_clinic'
  | 'civic_school'
  | 'resilience_depot'
  | 'sponge_park'
  | 'retention_pond'
  | 'wetland'
  | 'seawall'
  | 'solar_array'
  | 'wind_turbine'
  | 'battery_bank'
  | 'geothermal_plant'
  | 'district_cooling'
  | 'mayors_hall'
  | 'botanical_conservatory'
  | 'grand_mobility_hub'
  | 'offshore_tidal_array'
  | 'eco_arcology';

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export type ClimateEventType =
  | 'clear'
  | 'heatwave'
  | 'cloudburst'
  | 'storm_surge';

export type WealthTier = 1 | 2 | 3;

export const WEALTH_LABELS: Record<WealthTier, string> = {
  1: '§ Working',
  2: '§§ Middle',
  3: '§§§ Affluent',
};

export type LensType =
  | 'none'
  | 'zones'
  | 'thermal'
  | 'stormwater'
  | 'reach'
  | 'mobility'
  | 'energy'
  | 'land_value'
  | 'civic'
  | 'wealth';

export type EmergencyDispatchId = 'cooling_shelters' | 'flood_pumps' | 'battery_boost';

export type FiscalDifficulty = 'cozy' | 'standard' | 'veteran';

export interface DifficultyProfile {
  id: FiscalDifficulty;
  label: string;
  subtitle: string;
  startingTreasury: number;
  demoTreasury: number;
  taxMult: number;
  upkeepMult: number;
  grantMult: number;
  parcelMult: number;
  emergencyMult: number;
  stormRepairPerTile: number;
}

export const DIFFICULTY_PROFILES: Record<FiscalDifficulty, DifficultyProfile> = {
  cozy: {
    id: 'cozy',
    label: 'Cozy',
    subtitle: 'Generous treasury & low upkeep for relaxed diorama design',
    startingTreasury: 6500,
    demoTreasury: 5400,
    taxMult: 1.35,
    upkeepMult: 0.72,
    grantMult: 1.35,
    parcelMult: 0.85,
    emergencyMult: 0.8,
    stormRepairPerTile: 6,
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    subtitle: 'Balanced SimCity cadence — real transit, civic & tax trade-offs',
    startingTreasury: 3400,
    demoTreasury: 4200,
    taxMult: 1.0,
    upkeepMult: 1.0,
    grantMult: 1.0,
    parcelMult: 1.0,
    emergencyMult: 1.0,
    stormRepairPerTile: 12,
  },
  veteran: {
    id: 'veteran',
    label: 'Veteran',
    subtitle: 'Tight SimCity 2000/4 margins — bonds, bus feeders & sliders matter',
    startingTreasury: 2200,
    demoTreasury: 3000,
    taxMult: 0.85,
    upkeepMult: 1.18,
    grantMult: 0.7,
    parcelMult: 1.15,
    emergencyMult: 1.25,
    stormRepairPerTile: 18,
  },
};

export type MapPresetId = 'river_delta' | 'coastal_bay' | 'twin_ridge' | 'demo_city';

export type ToolCategory = 'mobility' | 'zones' | 'civic' | 'climate' | 'energy' | 'landmarks' | 'tools';

export type BorderEdge = 'north' | 'east' | 'south' | 'west';

export type TradeContractId = 'power_export' | 'rail_pact' | 'flood_mutual_aid' | 'eco_freight';

export type ScenarioId = 'harbor_surge' | 'heat_dome' | 'transit_miracle';

export type ScenarioMedal = 'none' | 'bronze' | 'silver' | 'gold';

export type ToolId =
  | 'inspect'
  | 'bulldoze'
  | 'height_cap'
  | 'affordable_covenant'
  | 'raise_terrain'
  | 'lower_terrain'
  | NetworkType
  | ZoneType
  | InfraType;

export type OrdinanceId =
  | 'cool_roofs'
  | 'bike_rebate'
  | 'congestion_pricing'
  | 'free_transit'
  | 'canopy_protection'
  | 'smart_microgrid'
  | 'community_land_trust'
  | 'rent_stabilization'
  | 'luxury_levy';

export interface ToolSpec {
  id: Exclude<ToolId, 'none'>;
  name: string;
  shortName: string;
  category: ToolCategory;
  cost: number;
  upkeep: number;
  heatDelta: number;
  permeability: number;
  retentionCap: number;
  effectRadius: number;
  hotkey?: string;
  description: string;
  accentColor: string;
}

export interface OrdinanceSpec {
  id: OrdinanceId;
  name: string;
  monthlyCost: number;
  description: string;
  impactSummary: string;
}

export interface TileEntity {
  zone: ZoneType;
  tier: number; // 0 = empty zoned lot, 1..4 = developed density tier
  wealth?: WealthTier; // 1 = § Working, 2 = §§ Middle, 3 = §§§ Affluent
  dilapidated?: boolean; // true when a higher-wealth lot slipped down from distress or neighbor clash
  affordableLock?: boolean; // per-lot Affordable Covenant (§) preventing gentrification
  gentrifyProgress?: number; // 0..100 gradual drift toward target wealth tier
  growthProgress: number; // 0..100
  constructionTicks?: number; // >0 renders active scaffolding/crane
  network: NetworkType;
  sharedBike?: boolean; // true when a bikeway crosses a street or tramway
  sharedStreet?: boolean; // true when a street crosses a tramway
  infra: InfraType;
  population: number;
  jobs: number;
  powered: boolean;
  flooded: boolean;
  floodedTicks: number;
  distressTicks?: number; // consecutive ticks of blackout / extreme heat / flooding distress
  variant: number; // 0..3 deterministic building style variation
  heightCap: number; // 1..4 player-configurable cap
  historical?: boolean; // preserves building tier against automatic upgrades
  bottleneck: string; // Primary human-readable explanation for tile inspector
  bottlenecks?: string[]; // All active prioritized blockers for multi-reason inspector
}

export interface DistrictSign {
  id: string;
  x: number;
  y: number;
  name: string;
}

export interface HistoryPoint {
  label: string;
  population: number;
  jobs: number;
  treasury: number;
  avgTempC: number;
  greenModePct: number;
  resilienceScore: number;
  cleanEnergyPct?: number;
  gridChargePct?: number;
  monthlyIncome?: number;
  monthlyUpkeep?: number;
  netCashflow?: number;
  happinessScore?: number;
  wealthLowPop?: number;
  wealthMidPop?: number;
  wealthHighPop?: number;
  affordabilityScore?: number;
  rentPressure?: number;
  avgReach15Min?: number;
  carPct?: number;
  avgStreetTraffic?: number;
  powerGenMW?: number;
  powerDemandMW?: number;
  spongeCapacityPct?: number;
  floodedTiles?: number;
}

export type CommuteMode = 'walk' | 'bike' | 'bus' | 'tram' | 'metro' | 'ferry' | 'car' | 'freight';

export interface CommuteCorridor {
  mode: 'walk' | 'bike' | 'tram' | 'car';
  path: number[]; // tile indices
  intensity: number; // 0..1
}

export interface CommuteRoute {
  fromIdx: number;
  toIdx: number;
  mode: CommuteMode;
  purpose?: 'commute' | 'shopper' | 'freight';
  legs?: string[]; // sequential multi-leg transfer chain (e.g. ['Bike', 'Tram', 'Metro'])
  riders: number;
  minutes: number;
  path: number[]; // ordered tile indices from origin to destination
}

export interface RouteQueryResult {
  originIdx: number;
  kind: 'building' | 'station' | 'street' | 'empty';
  totalTrips: number;
  summary?: string;
  byMode: Record<CommuteMode, number>;
  routes: CommuteRoute[];
}

export interface AdvisorMessage {
  id: string;
  advisor: 'climatologist' | 'mobility' | 'energy' | 'treasurer';
  name: string;
  role: string;
  severity: 'info' | 'warning' | 'critical' | 'positive';
  text: string;
  targetTile?: number;
}

export interface CitizenPost {
  id: string;
  handle: string;
  mood: 'happy' | 'neutral' | 'concerned';
  text: string;
  targetTile?: number;
  day: number;
}

export interface WeatherForecast {
  event: ClimateEventType;
  daysUntil: number;
  durationDays: number;
  label: string;
}

export interface BudgetLedger {
  resTax: number;
  mixedTax: number;
  commTax: number;
  indTax: number;
  transitFares: number;
  congestionPricing: number;
  powerExport: number;
  greenGrant: number;
  roadsUpkeep: number;
  transitUpkeep: number;
  civicUpkeep: number;
  climateUpkeep: number;
  energyUpkeep: number;
  ordinancesCost: number;
  tradeCost: number;
  bondPayment: number;
  stormRepairCost?: number;
  wealthTaxRev?: { low: number; mid: number; high: number };
}

export interface CityMetrics {
  population: number;
  jobs: number;
  treasury: number;
  monthlyIncome: number;
  monthlyUpkeep: number;
  netCashflow: number;
  bondDebt: number;
  bondPayment: number;
  transitFunding: number; // 50..120% classic SimCity department funding slider
  civicFunding: number; // 50..120% Eco-Civic Services (Clinics/Schools/Depots) funding
  budgetLedger?: BudgetLedger;
  regionalConnections: number; // active map-edge road/tram/bike/ferry links
  taxRates: Record<Exclude<ZoneType, 'none'>, number>;
  demand: Record<Exclude<ZoneType, 'none'>, number>; // -100..100
  ambientTempC: number;
  avgCityTempC: number;
  maxCityTempC: number;
  rainfallMmHr: number;
  floodedTiles: number;
  spongeCapacityPct: number;
  walkPct: number;
  bikePct: number;
  transitPct: number;
  carPct: number;
  avgReach15Min: number;
  congestedStreets: number;
  crowdedStops: number;
  busDelayPct?: number; // % of surface Bus Stops slowed by street gridlock
  avgStreetTraffic?: number; // average Complete Street traffic volume
  parkRideTrips?: number; // suburban car commuters intercepted at edge Park & Ride transit hubs
  powerDemandMW: number;
  powerGenMW: number;
  solarGenMW: number;
  windGenMW: number;
  rooftopSolarMW: number;
  batteryStoredMWh: number;
  batteryCapMWh: number;
  gridChargePct: number;
  cleanEnergyPct: number;
  brownoutRatio: number;
  resilienceScore: number; // 0..100
  happinessScore: number; // 0..100
  civicCoveragePct?: number; // 0..100 % of built zones covered by Clinic or Eco-School
  activeSynergies?: string[]; // Active ordinance + infrastructure combo bonuses
  wealthPop?: { low: number; mid: number; high: number }; // § / §§ / §§§ residents
  wealthJobs?: { low: number; mid: number; high: number }; // § / §§ / §§§ job openings
  wealthDemand?: { low: number; mid: number; high: number }; // -100..100 per-class residential demand
  wealthTaxRates?: { low: number; mid: number; high: number }; // 5..15% wealth bracket tax sliders
  affordabilityScore?: number; // 0..100 citywide housing affordability & class balance
  rentPressure?: number; // 0..100 housing scarcity / rent heat driving gentrification
  arcologyUnlocked: boolean;
}

export interface WorldClock {
  tick: number;
  hour: number; // 0..23
  day: number; // 1..30 per season
  season: Season;
  year: number;
}

export interface MilestoneSpec {
  tier: 1 | 2 | 3 | 4 | 5;
  title: string;
  minPop: number;
  minGreenMode?: number;
  minCleanGrid?: number;
  minResilience?: number;
  unlocksTools: Array<Exclude<ToolId, 'none'>>;
  landmark: Exclude<InfraType, 'none'>;
  rewardGrant: number;
  summary: string;
}

export interface TradeContractSpec {
  id: TradeContractId;
  edge: BorderEdge;
  neighborName: string;
  name: string;
  monthlyCost: number;
  description: string;
  impactSummary: string;
}

export interface DilemmaOption {
  label: string;
  impactPreview: string;
  treasuryDelta?: number;
  happinessDelta?: number;
  resilienceDelta?: number;
  demandBoost?: number;
  enableOrdinance?: OrdinanceId;
}

export interface DilemmaEvent {
  id: string;
  title: string;
  sender: string;
  body: string;
  options: [DilemmaOption, DilemmaOption];
}

export type FiscalStatus = 'healthy' | 'warning' | 'receivership';

export type ChallengeMetricId =
  | 'clean_grid_streak'
  | 'reach_green_mode'
  | 'power_export_surplus'
  | 'zero_flood_storm';

export interface CivicChallenge {
  id: string;
  title: string;
  partner: string;
  description: string;
  metric: ChallengeMetricId;
  targetLabel: string;
  progressTicks: number;
  requiredTicks: number;
  rewardFunds: number;
  yearIssued: number;
  completed: boolean;
}

export interface AnnualReport {
  year: number;
  grade: 'A+' | 'A' | 'B+' | 'B' | 'C' | 'D' | 'F';
  population: number;
  popDelta: number;
  treasury: number;
  treasuryDelta: number;
  greenModePct: number;
  cleanEnergyPct: number;
  resilienceScore: number;
  activeNeighbors: string[];
  highlight: string;
}

export interface AnnualStatsAccumulator {
  ticks: number;
  cleanEnergySum: number;
  resilienceSum: number;
  greenModeSum: number;
  brownoutTicks: number;
  severeBrownoutTicks: number;
  maxBrownoutRatio: number;
  peakFloodedTiles: number;
}

export interface ScenarioObjective {
  id: string;
  label: string;
  current: string;
  target: string;
  met: boolean;
}

export interface ScenarioState {
  id: ScenarioId;
  title: string;
  subtitle: string;
  deadlineYear: number;
  status: 'active' | 'won' | 'lost' | 'freeplay';
  medal: ScenarioMedal;
  holdTicks: number;
  requiredHoldTicks: number;
  daytimePeakTempC?: number;
  objectives: ScenarioObjective[];
}

export interface WorldState {
  size: number;
  seed: number;
  mapPreset: MapPresetId;
  cityName: string;
  clock: WorldClock;
  activeEvent: ClimateEventType;
  eventTicksRemaining: number;
  emergencyCooldownHours?: number;
  coolingReliefHours?: number;
  floodPumpReliefHours?: number;
  forecast: WeatherForecast;
  ordinances: Record<OrdinanceId, boolean>;
  metrics: CityMetrics;
  // Pass B Progression, Expansion Parcels, Neighbors, Dilemmas, Reports & Scenarios
  ownedParcels: boolean[]; // 9 entries for 3x3 parcel grid (all true on 32x32 or All Open)
  sandboxMode: boolean;
  difficulty: FiscalDifficulty;
  terraformMode?: boolean;
  deficitStrikes?: number;
  fiscalStatus?: FiscalStatus;
  milestoneTier: 1 | 2 | 3 | 4 | 5;
  unlockedLandmarks: Array<Exclude<InfraType, 'none'>>;
  connectedNeighbors: Record<BorderEdge, boolean>;
  tradeContracts: Record<TradeContractId, boolean>;
  activeDilemma: DilemmaEvent | null;
  dilemmaCooldownTicks: number;
  dilemmaHistory: string[];
  activeChallenge?: CivicChallenge | null;
  completedChallenges?: string[];
  annualReports: AnnualReport[];
  unreadReport: AnnualReport | null;
  annualStats?: AnnualStatsAccumulator;
  scenario: ScenarioState | null;
  // Spatial TypedArrays (length = size * size)
  elevation: Uint8Array;
  heatOffset: Float32Array;
  tileTemp: Float32Array;
  thermalComfort: Float32Array;
  permeability: Float32Array;
  waterDepth: Float32Array;
  retentionFill: Float32Array;
  flowDownIdx: Int32Array;
  flowAccumulation: Float32Array;
  walkScore: Float32Array;
  bikeScore: Float32Array;
  transitScore: Float32Array;
  reach15Min: Float32Array;
  customerAccess: Float32Array; // 0..100 resident-weighted & competition-adjusted shopper access
  reachableShoppers: Float32Array; // time-decayed reachable resident headcount within ~16 min
  jobAccess: Float32Array; // 0..100 job-weighted & competition-adjusted employment access
  reachableJobs: Float32Array; // time-decayed reachable job headcount within ~16 min
  serviceAccess: Float32Array; // 0..100 retail + civic service access for residential blocks
  freightAccess: Float32Array; // 0..100 end-to-end road/cargo-tram/ferry freight corridor reach to buyers & border exports
  workerAccess: Float32Array; // 0..100 conserved reachable workforce staffing workplaces & factories
  goodsAccess: Float32Array; // 0..100 industrial/regional goods supply reaching commercial & mixed-use blocks
  clinicAccess: Float32Array; // 0..100 network/transit-based Cooling Clinic reach
  schoolAccess: Float32Array; // 0..100 network/transit-based Eco-School reach
  depotAccess: Float32Array; // 0..100 network/transit-based Resilience Depot reach
  landValue: Float32Array;
  gentrificationRisk: Float32Array; // 0..100 displacement pressure on §/§§ lots
  neighborWealthFriction: Float32Array; // 0..100 affluent NIMBY friction near § or dilapidated lots
  streetTraffic: Float32Array; // per-tile total street vehicle volume (cars + freight trucks, 0..160)
  freightTraffic: Float32Array; // per-tile freight truck volume (subset of streetTraffic, 0..160)
  tramFreightLoad: Float32Array; // per-tile Cargo Tramway freight volume (0..160; headway soft-cap at 60)
  stopRidership: Float32Array; // per-stop daily riders
  stopCapacity: Float32Array; // per-stop effective capacity
  // Tile structured entities
  tiles: TileEntity[];
  // Sampled paths for visual agents
  corridors: CommuteCorridor[];
  // Civic feedback
  advisors: AdvisorMessage[];
  citizenFeed: CitizenPost[];
  // SC2000-style historical time-series for Charts tab
  history: HistoryPoint[];
  // Custom & preset neighborhood district labels floating in 3D
  districts: DistrictSign[];
}

export const TOOL_CATALOG: Record<Exclude<ToolId, 'none'>, ToolSpec> = {
  inspect: {
    id: 'inspect',
    name: 'Inspect & Route Query',
    shortName: 'Inspect',
    category: 'tools',
    cost: 0,
    upkeep: 0,
    heatDelta: 0,
    permeability: 0,
    retentionCap: 0,
    effectRadius: 0,
    hotkey: '1',
    description: 'Click any building, station, or street for 3D Commute Route Query arrows, stop crowding, and climate stats.',
    accentColor: '#3b82f6',
  },
  bulldoze: {
    id: 'bulldoze',
    name: 'Bulldoze',
    shortName: 'Clear',
    category: 'tools',
    cost: 5,
    upkeep: 0,
    heatDelta: 0,
    permeability: 0.75,
    retentionCap: 0,
    effectRadius: 0,
    hotkey: 'X',
    description: 'Clears buildings, zones, or streets back to natural permeable earth.',
    accentColor: '#dc2626',
  },
  height_cap: {
    id: 'height_cap',
    name: 'Height Cap Brush',
    shortName: 'Height Cap',
    category: 'tools',
    cost: 0,
    upkeep: 0,
    heatDelta: 0,
    permeability: 0,
    retentionCap: 0,
    effectRadius: 0,
    hotkey: 'H',
    description: 'Limit maximum building tier (1-4) on zoned tiles to preserve low-rise character and wind corridors.',
    accentColor: '#6366f1',
  },
  affordable_covenant: {
    id: 'affordable_covenant',
    name: 'Affordable Covenant Brush',
    shortName: 'Covenant §',
    category: 'tools',
    cost: 0,
    upkeep: 0,
    heatDelta: 0,
    permeability: 0,
    retentionCap: 0,
    effectRadius: 0,
    description: 'Drag-paint Affordable Covenants (§) onto Green Residential or Mixed-Use blocks to lock or unlock working-class housing.',
    accentColor: '#16a34a',
  },
  raise_terrain: {
    id: 'raise_terrain',
    name: 'Raise Terrace',
    shortName: 'Raise',
    category: 'tools',
    cost: 40,
    upkeep: 0,
    heatDelta: 0,
    permeability: 0.75,
    retentionCap: 0,
    effectRadius: 0,
    description: 'Raises tile elevation by 1 terrace level (creates hills, levees, and wind-rich ridges).',
    accentColor: '#92400e',
  },
  lower_terrain: {
    id: 'lower_terrain',
    name: 'Lower Terrace',
    shortName: 'Lower',
    category: 'tools',
    cost: 40,
    upkeep: 0,
    heatDelta: 0,
    permeability: 0.75,
    retentionCap: 0,
    effectRadius: 0,
    description: 'Lowers tile elevation by 1 terrace level (carve canals, waterways, or flood basins).',
    accentColor: '#0369a1',
  },

  // Mobility
  pedestrian_plaza: {
    id: 'pedestrian_plaza',
    name: 'Pedestrian Plaza',
    shortName: 'Plaza',
    category: 'mobility',
    cost: 25,
    upkeep: 1,
    heatDelta: -0.9,
    permeability: 0.55,
    retentionCap: 0.25,
    effectRadius: 2,
    hotkey: 'P',
    description: 'Car-free shaded stone promenade with trees. Boosts adjacent Mixed-Use & Commercial vitality.',
    accentColor: '#d97706',
  },
  bike_greenway: {
    id: 'bike_greenway',
    name: 'Protected Bikeway',
    shortName: 'Bikeway',
    category: 'mobility',
    cost: 20,
    upkeep: 1,
    heatDelta: -1.4,
    permeability: 0.65,
    retentionCap: 0.35,
    effectRadius: 2,
    hotkey: 'B',
    description: 'Tree-lined permeable cycling corridor. Fast, cool, extends transit reach, and supports 4-tile e-cargo last-mile freight bypasses.',
    accentColor: '#059669',
  },
  complete_street: {
    id: 'complete_street',
    name: 'Complete Street',
    shortName: 'Street',
    category: 'mobility',
    cost: 30,
    upkeep: 3,
    heatDelta: 1.9,
    permeability: 0.38,
    retentionCap: 0.22,
    effectRadius: 0,
    hotkey: 'R',
    description: 'Balanced street with sidewalks, bike lane, deliveries, and buses. Required for Eco-Industry freight.',
    accentColor: '#475569',
  },
  tram_avenue: {
    id: 'tram_avenue',
    name: 'Grass-Track Tramway',
    shortName: 'Tramway',
    category: 'mobility',
    cost: 55,
    upkeep: 5,
    heatDelta: -0.7,
    permeability: 0.58,
    retentionCap: 0.3,
    effectRadius: 0,
    hotkey: 'T',
    description: 'Lush vegetated tram corridor. High capacity, quiet, cools streets, carries jam-free cargo trams, unlocks Tier 3-4 growth.',
    accentColor: '#0d9488',
  },
  bus_stop: {
    id: 'bus_stop',
    name: 'Electric Bus Stop',
    shortName: 'Bus Stop',
    category: 'mobility',
    cost: 65,
    upkeep: 4,
    heatDelta: -0.2,
    permeability: 0.25,
    retentionCap: 0.1,
    effectRadius: 4,
    description: 'Low-cost electric bus shelter (auto-lays a Street underneath if placed on open land). Great early transit bridge.',
    accentColor: '#0284c7',
  },
  tram_stop: {
    id: 'tram_stop',
    name: 'Tram Stop',
    shortName: 'Tram Stop',
    category: 'mobility',
    cost: 110,
    upkeep: 10,
    heatDelta: -0.4,
    permeability: 0.45,
    retentionCap: 0.2,
    effectRadius: 4,
    description: 'Shaded boarding shelter on Tramways. Links rapid transit & intercepts suburban Park & Ride cars when adjacent to streets.',
    accentColor: '#0f766e',
  },
  metro_station: {
    id: 'metro_station',
    name: 'Metro Station',
    shortName: 'Metro',
    category: 'mobility',
    cost: 420,
    upkeep: 42,
    heatDelta: 0.3,
    permeability: 0.2,
    retentionCap: 0.05,
    effectRadius: 5,
    description: 'Auto-links underground with all Metro Stations. Road-linked edge stations act as Park & Ride hubs relieving downtown jams!',
    accentColor: '#1d4ed8',
  },
  ferry_pier: {
    id: 'ferry_pier',
    name: 'Electric Ferry Pier',
    shortName: 'Ferry Pier',
    category: 'mobility',
    cost: 180,
    upkeep: 16,
    heatDelta: -0.5,
    permeability: 0.75,
    retentionCap: 0.3,
    effectRadius: 5,
    description: 'Clean water-taxi & cargo barge pier on shoreline water. Links bays & Park & Ride commuters without expensive bridges!',
    accentColor: '#0369a1',
  },
  bike_hub: {
    id: 'bike_hub',
    name: 'Last-Mile Bike Hub',
    shortName: 'Bike Hub',
    category: 'mobility',
    cost: 90,
    upkeep: 5,
    heatDelta: -0.6,
    permeability: 0.5,
    retentionCap: 0.2,
    effectRadius: 6,
    description: 'Solar bike-share & e-cargo micro-depot. Boosts transit stations within 2 tiles (+130 cap & faster cycling) and extends e-cargo bike/plaza freight to 6 tiles!',
    accentColor: '#10b981',
  },

  // Eco-Civic Services
  cooling_clinic: {
    id: 'cooling_clinic',
    name: 'Community Cooling Clinic',
    shortName: 'Clinic',
    category: 'civic',
    cost: 220,
    upkeep: 30,
    heatDelta: -1.6,
    permeability: 0.52,
    retentionCap: 0.35,
    effectRadius: 6,
    description: 'Neighborhood health & heatwave cooling shelter. Protects happiness and productivity during 36°C+ heat.',
    accentColor: '#059669',
  },
  civic_school: {
    id: 'civic_school',
    name: 'Civic Library & Eco-School',
    shortName: 'Eco-School',
    category: 'civic',
    cost: 240,
    upkeep: 34,
    heatDelta: -1.1,
    permeability: 0.6,
    retentionCap: 0.4,
    effectRadius: 6,
    description: 'Public school & community library. Boosts Land Value and unlocks Tier 4 civic vitality.',
    accentColor: '#4f46e5',
  },
  resilience_depot: {
    id: 'resilience_depot',
    name: 'Resilience & Microgrid Depot',
    shortName: 'Resil Depot',
    category: 'civic',
    cost: 210,
    upkeep: 28,
    heatDelta: 0.2,
    permeability: 0.35,
    retentionCap: 0.25,
    effectRadius: 7,
    description: 'Emergency flood, fire & grid-repair hub. Shields nearby blocks from storm degradation and brownouts.',
    accentColor: '#dc2626',
  },

  // Zones
  green_res: {
    id: 'green_res',
    name: 'Green Residential',
    shortName: 'Green Res',
    category: 'zones',
    cost: 35,
    upkeep: 0,
    heatDelta: -0.8,
    permeability: 0.62,
    retentionCap: 0.28,
    effectRadius: 0,
    hotkey: 'G',
    description: 'Quiet courtyard townhouses & garden flats (Tier 1-3). High tree canopy and sponge soil.',
    accentColor: '#16a34a',
  },
  mixed_use: {
    id: 'mixed_use',
    name: 'Mixed-Use Block',
    shortName: 'Mixed-Use',
    category: 'zones',
    cost: 45,
    upkeep: 0,
    heatDelta: 0.7,
    permeability: 0.35,
    retentionCap: 0.14,
    effectRadius: 0,
    hotkey: 'M',
    description: 'Ground-floor cafes/groceries + apartments above (Tier 1-4). Backbone of 15-minute cities.',
    accentColor: '#ea580c',
  },
  commercial_hub: {
    id: 'commercial_hub',
    name: 'Commercial & Civic',
    shortName: 'Commerce',
    category: 'zones',
    cost: 60,
    upkeep: 0,
    heatDelta: 2.1,
    permeability: 0.16,
    retentionCap: 0.06,
    effectRadius: 0,
    hotkey: 'C',
    description: 'Offices, markets & cultural hubs (Tier 1-4). High tax revenue & midday solar synergy; needs transit.',
    accentColor: '#2563eb',
  },
  eco_industry: {
    id: 'eco_industry',
    name: 'Eco-Industry',
    shortName: 'Eco-Ind',
    category: 'zones',
    cost: 50,
    upkeep: 0,
    heatDelta: 1.5,
    permeability: 0.28,
    retentionCap: 0.12,
    effectRadius: 0,
    hotkey: 'I',
    description: 'Vertical farms, clean makerspaces & cargo-bike depots (Tier 1-3). Needs street freight access.',
    accentColor: '#ca8a04',
  },

  // Climate & Sponge City
  sponge_park: {
    id: 'sponge_park',
    name: 'Sponge Park & Canopy',
    shortName: 'Sponge Park',
    category: 'climate',
    cost: 75,
    upkeep: 5,
    heatDelta: -3.6,
    permeability: 0.94,
    retentionCap: 2.4,
    effectRadius: 3,
    hotkey: 'S',
    description: 'Dense urban forest + rain gardens. Strongly cools nearby blocks and absorbs downhill runoff.',
    accentColor: '#15803d',
  },
  retention_pond: {
    id: 'retention_pond',
    name: 'Retention Basin',
    shortName: 'Basin',
    category: 'climate',
    cost: 120,
    upkeep: 8,
    heatDelta: -2.8,
    permeability: 0.96,
    retentionCap: 4.8,
    effectRadius: 2,
    description: 'Terraced stormwater pond that visibly fills during monsoons to protect lowlands from flash floods.',
    accentColor: '#0284c7',
  },
  wetland: {
    id: 'wetland',
    name: 'Coastal Wetland',
    shortName: 'Wetland',
    category: 'climate',
    cost: 130,
    upkeep: 5,
    heatDelta: -3.0,
    permeability: 0.98,
    retentionCap: 2.8,
    effectRadius: 3,
    description: 'Living mangrove/marsh buffer. Absorbs 80% of coastal storm surges while boosting waterfront value.',
    accentColor: '#0d9488',
  },
  seawall: {
    id: 'seawall',
    name: 'Concrete Seawall',
    shortName: 'Seawall',
    category: 'climate',
    cost: 150,
    upkeep: 12,
    heatDelta: 1.6,
    permeability: 0.05,
    retentionCap: 0.02,
    effectRadius: 1,
    description: 'Hard coastal barrier blocking 95% of storm surges, but adds heat and lowers scenic charm.',
    accentColor: '#64748b',
  },
  eco_arcology: {
    id: 'eco_arcology',
    name: 'Canopy Arcology',
    shortName: 'Arcology',
    category: 'landmarks',
    cost: 1600,
    upkeep: 55,
    heatDelta: -2.5,
    permeability: 0.85,
    retentionCap: 2.0,
    effectRadius: 5,
    description: 'Tier 5 Landmark: Self-cooling vertical biome housing 360 residents + 220 jobs.',
    accentColor: '#047857',
  },
  mayors_hall: {
    id: 'mayors_hall',
    name: "Mayor's Timber Hall",
    shortName: "Mayor's Hall",
    category: 'landmarks',
    cost: 320,
    upkeep: 10,
    heatDelta: -1.0,
    permeability: 0.65,
    retentionCap: 0.6,
    effectRadius: 7,
    description: 'Tier 1 Landmark (Pop ≥ 80): Civic centerpiece boosting Land Value +14 and neighborhood pride within 7 tiles.',
    accentColor: '#b45309',
  },
  botanical_conservatory: {
    id: 'botanical_conservatory',
    name: 'Botanical Conservatory',
    shortName: 'Conservatory',
    category: 'landmarks',
    cost: 480,
    upkeep: 18,
    heatDelta: -3.8,
    permeability: 0.96,
    retentionCap: 4.5,
    effectRadius: 8,
    description: 'Tier 2 Landmark (Pop ≥ 250): Glass biome dome providing powerful -3.8°C cooling & watershed absorption across 8 tiles.',
    accentColor: '#059669',
  },
  grand_mobility_hub: {
    id: 'grand_mobility_hub',
    name: 'Grand Central Mobility Hub',
    shortName: 'Grand Hub',
    category: 'landmarks',
    cost: 750,
    upkeep: 32,
    heatDelta: -0.6,
    permeability: 0.45,
    retentionCap: 0.5,
    effectRadius: 9,
    description: 'Tier 3 Landmark (Pop ≥ 650, 62% Green): Iconic transit concourse raising city-wide station capacity by +20% and transit speed.',
    accentColor: '#1d4ed8',
  },
  offshore_tidal_array: {
    id: 'offshore_tidal_array',
    name: 'Offshore Tidal Array',
    shortName: 'Tidal Array',
    category: 'landmarks',
    cost: 950,
    upkeep: 26,
    heatDelta: -0.5,
    permeability: 0.9,
    retentionCap: 1.0,
    effectRadius: 3,
    description: 'Tier 4 Landmark (Pop ≥ 1,200, 68 Resil): Coastal hydro-turbine array generating 240 MW of constant 24/7 clean baseload power.',
    accentColor: '#0284c7',
  },

  // Clean Energy
  solar_array: {
    id: 'solar_array',
    name: 'Solar Canopy Array',
    shortName: 'Solar',
    category: 'energy',
    cost: 160,
    upkeep: 8,
    heatDelta: -0.4,
    permeability: 0.55,
    retentionCap: 0.2,
    effectRadius: 0,
    description: 'Generates up to 75 MW at midday (agrivoltaic shade). Drops overnight and during heavy storms.',
    accentColor: '#eab308',
  },
  wind_turbine: {
    id: 'wind_turbine',
    name: 'Wind Turbine',
    shortName: 'Wind',
    category: 'energy',
    cost: 220,
    upkeep: 12,
    heatDelta: -0.2,
    permeability: 0.8,
    retentionCap: 0.3,
    effectRadius: 0,
    description: 'Steady 24h clean power (45–95 MW). Place on high ridges (+22%/level), shorelines (+25%), or offshore water (§280, +35% breeze, 0 land).',
    accentColor: '#0ea5e9',
  },
  battery_bank: {
    id: 'battery_bank',
    name: 'Grid Battery Bank',
    shortName: 'Battery',
    category: 'energy',
    cost: 200,
    upkeep: 10,
    heatDelta: 0.6,
    permeability: 0.25,
    retentionCap: 0.05,
    effectRadius: 0,
    description: 'Stores 450 MWh of midday solar surplus to prevent evening brownouts and heatwave AC spikes.',
    accentColor: '#14b8a6',
  },
  geothermal_plant: {
    id: 'geothermal_plant',
    name: 'Geothermal Plant',
    shortName: 'Geothermal',
    category: 'energy',
    cost: 520,
    upkeep: 26,
    heatDelta: 0.5,
    permeability: 0.4,
    retentionCap: 0.15,
    effectRadius: 0,
    description: 'Compact 24/7 clean baseload (110–176 MW, immune to night & storms). +15% per highland terrace level.',
    accentColor: '#f97316',
  },
  district_cooling: {
    id: 'district_cooling',
    name: 'District Cooling Hub',
    shortName: 'Cooling Hub',
    category: 'energy',
    cost: 260,
    upkeep: 24,
    heatDelta: -2.4,
    permeability: 0.35,
    retentionCap: 0.2,
    effectRadius: 4,
    description: 'Thermal chilled-water plant that cools dense districts within 4 tiles and cuts AC load by 35%.',
    accentColor: '#06b6d4',
  },
};

export const MILESTONE_TIERS: MilestoneSpec[] = [
  {
    tier: 1,
    title: 'Garden Settlement',
    minPop: 80,
    unlocksTools: [],
    landmark: 'mayors_hall',
    rewardGrant: 250,
    summary: "Reach 80 residents to unlock the Mayor's Timber Hall (+§250 base Civic Grant).",
  },
  {
    tier: 2,
    title: 'Eco-Town',
    minPop: 250,
    unlocksTools: ['tram_avenue', 'tram_stop', 'ferry_pier', 'civic_school', 'geothermal_plant'],
    landmark: 'botanical_conservatory',
    rewardGrant: 450,
    summary: 'Reach 250 residents to unlock Trams, Ferries, Eco-School, Geothermal & Botanical Conservatory (+§450 base).',
  },
  {
    tier: 3,
    title: 'Transit Hub',
    minPop: 650,
    minGreenMode: 62,
    unlocksTools: ['metro_station', 'district_cooling'],
    landmark: 'grand_mobility_hub',
    rewardGrant: 750,
    summary: 'Reach 650 pop & 62% Green Mode to unlock Metro, District Cooling & Grand Central Hub (+§750 base).',
  },
  {
    tier: 4,
    title: 'Sponge City',
    minPop: 1200,
    minResilience: 68,
    unlocksTools: [],
    landmark: 'offshore_tidal_array',
    rewardGrant: 1000,
    summary: 'Reach 1,200 pop & 68 Resilience to unlock the 240 MW Offshore Tidal Array (+§1,000 base).',
  },
  {
    tier: 5,
    title: 'Climate Metropolis',
    minPop: 2200,
    minGreenMode: 72,
    minCleanGrid: 85,
    minResilience: 72,
    unlocksTools: [],
    landmark: 'eco_arcology',
    rewardGrant: 1500,
    summary: 'Reach 2,200 pop, 72% Green Mode, 85% Clean Grid & 72 Resilience to unlock Canopy Arcology!',
  },
];

export const BORDER_NEIGHBORS: Record<BorderEdge, { name: string; specialty: string }> = {
  north: { name: 'Pinecrest Ridge', specialty: 'Clean Energy Interconnect' },
  east: { name: 'Solara Port', specialty: 'Eco-Freight & Solar Trade' },
  south: { name: 'Pelagic Isles', specialty: 'Bay Ferry & Flood Aid' },
  west: { name: 'Meadowbrook Rail', specialty: 'Regional Commuter Rail' },
};

export const TRADE_CONTRACTS: TradeContractSpec[] = [
  {
    id: 'power_export',
    edge: 'north',
    neighborName: 'Pinecrest Ridge',
    name: 'Surplus Clean Power Export',
    monthlyCost: 0,
    description: 'Sells excess clean grid generation to Pinecrest Ridge whenever generation exceeds demand.',
    impactSummary: '+§60–§320/mo when clean grid has surplus MW',
  },
  {
    id: 'eco_freight',
    edge: 'east',
    neighborName: 'Solara Port',
    name: 'Solara Green Freight Corridor',
    monthlyCost: 20,
    description: 'Links your Eco-Industry workshops to Solara Port zero-emission cargo ships.',
    impactSummary: '+12% Eco-Industry & Commercial tax revenue',
  },
  {
    id: 'flood_mutual_aid',
    edge: 'south',
    neighborName: 'Pelagic Isles',
    name: 'Pelagic Coastal Mutual Aid',
    monthlyCost: 35,
    description: 'Emergency pump boats & coastal surge forecasting shared across the bay.',
    impactSummary: '-25% storm flood buildup & +5 Resilience',
  },
  {
    id: 'rail_pact',
    edge: 'west',
    neighborName: 'Meadowbrook Rail',
    name: 'Meadowbrook Commuter Rail Pact',
    monthlyCost: 45,
    description: 'Through-running regional electric rail boosts regional jobs & transit capacity.',
    impactSummary: '+12% station capacity & +10 R/M/C demand',
  },
];

export const ORDINANCE_CATALOG: OrdinanceSpec[] = [
  {
    id: 'cool_roofs',
    name: 'Cool Roof & Facade Mandate',
    monthlyCost: 45,
    description: 'Requires reflective surfaces and planted roofs on all developed blocks.',
    impactSummary: '-0.9°C on all buildings, -12% AC demand',
  },
  {
    id: 'bike_rebate',
    name: 'E-Bike & Cargo Commute Rebate',
    monthlyCost: 55,
    description: 'Subsidizes e-bikes and cargo bikes for households and local shops.',
    impactSummary: '+18% cycling comfort & modal share',
  },
  {
    id: 'congestion_pricing',
    name: 'Clean-Air Congestion Pricing',
    monthlyCost: 15,
    description: 'Charges private car trips entering dense cores and reinvests in transit.',
    impactSummary: '-25% car trips, +§45-§160/mo revenue',
  },
  {
    id: 'free_transit',
    name: 'Fare-Free Trams & Metro',
    monthlyCost: 85,
    description: 'Eliminates transit fares across all grass-track trams and metro lines.',
    impactSummary: '+22% transit ridership, +6 Happiness, no fare income',
  },
  {
    id: 'canopy_protection',
    name: 'Urban Canopy Protection Act',
    monthlyCost: 40,
    description: 'Funds street-tree maintenance and mature tree preservation citywide.',
    impactSummary: '+25% tree & park cooling, +8% permeability',
  },
  {
    id: 'smart_microgrid',
    name: 'Rooftop Solar Microgrid Grant',
    monthlyCost: 60,
    description: 'Equips Tier 2+ mixed-use, residential, and commercial roofs with solar.',
    impactSummary: '+3.0 to +5.2 MW midday solar per Tier 2–4 block',
  },
  {
    id: 'community_land_trust',
    name: 'Community Land Trust',
    monthlyCost: 45,
    description: 'Co-funds architectural mixed-income social housing across high-value transit hubs.',
    impactSummary: '-55% gentrification speed, ×0.5 NIMBY friction, +6 §/§§ Happiness',
  },
  {
    id: 'rent_stabilization',
    name: 'Rent Stabilization Act',
    monthlyCost: 0,
    description: 'Freezes involuntary displacement of existing §/§§ tenants at zero treasury cost.',
    impactSummary: 'Halts displacement · -25% private Tier 3–4 upgrade speed',
  },
  {
    id: 'luxury_levy',
    name: 'Luxury Penthouse Levy',
    monthlyCost: 0,
    description: 'Levies a +18% surcharge on affluent §§§ villas, penthouses, and flagship towers.',
    impactSummary: '+18% §§§ tax revenue · cools luxury speculation (-6 §§§ demand)',
  },
];

export interface MapPresetInfo {
  id: MapPresetId;
  name: string;
  subtitle: string;
  seed: number;
}

export const MAP_PRESETS: MapPresetInfo[] = [
  {
    id: 'demo_city',
    name: 'Veridia Bay (Showcase City)',
    subtitle: 'Pre-built 15-minute eco-city with tramways, bikeways, sponge parks, and metro.',
    seed: 2042,
  },
  {
    id: 'river_delta',
    name: 'River Delta Valley',
    subtitle: 'Winding valley river framed by terraced hillsides and fertile floodplains.',
    seed: 1088,
  },
  {
    id: 'coastal_bay',
    name: 'Coastal Terrace Bay',
    subtitle: 'Sunlit amphitheater harbor exposed to seasonal coastal storm surges.',
    seed: 3141,
  },
  {
    id: 'twin_ridge',
    name: 'Twin Ridge Basin',
    subtitle: 'Wind-rich high plateaus overlooking a runoff-sensitive central basin.',
    seed: 7712,
  },
];

export const ZONE_TYPES: Exclude<ZoneType, 'none'>[] = [
  'green_res',
  'mixed_use',
  'commercial_hub',
  'eco_industry',
];

export const NETWORK_TYPES: Exclude<NetworkType, 'none'>[] = [
  'pedestrian_plaza',
  'bike_greenway',
  'complete_street',
  'tram_avenue',
];

export const INFRA_TYPES: Exclude<InfraType, 'none'>[] = [
  'bus_stop',
  'tram_stop',
  'metro_station',
  'ferry_pier',
  'bike_hub',
  'cooling_clinic',
  'civic_school',
  'resilience_depot',
  'sponge_park',
  'retention_pond',
  'wetland',
  'seawall',
  'solar_array',
  'wind_turbine',
  'battery_bank',
  'geothermal_plant',
  'district_cooling',
  'mayors_hall',
  'botanical_conservatory',
  'grand_mobility_hub',
  'offshore_tidal_array',
  'eco_arcology',
];
