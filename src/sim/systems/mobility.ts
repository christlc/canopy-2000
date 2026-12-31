import { CARDINAL_DIRS, coordsOf, idxOf, inBounds } from '../world';
import {
  DIFFICULTY_PROFILES,
  TOOL_CATALOG,
  type CommuteCorridor,
  type CommuteMode,
  type CommuteRoute,
  type InfraType,
  type RouteQueryResult,
  type WorldState,
} from '../types';

/** Binary min-heap for fast multi-source Dijkstra over 1024+ tiles. */
class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];

  get length(): number {
    return this.keys.length;
  }

  push(key: number, val: number): void {
    this.keys.push(key);
    this.vals.push(val);
    let i = this.keys.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      [this.keys[p], this.keys[i]] = [this.keys[i], this.keys[p]];
      [this.vals[p], this.vals[i]] = [this.vals[i], this.vals[p]];
      i = p;
    }
  }

  pop(): { key: number; val: number } {
    const key = this.keys[0];
    const val = this.vals[0];
    const lastK = this.keys.pop()!;
    const lastV = this.vals.pop()!;
    if (this.keys.length > 0) {
      this.keys[0] = lastK;
      this.vals[0] = lastV;
      let i = 0;
      const n = this.keys.length;
      while (true) {
        let smallest = i;
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        if (l < n && this.keys[l] < this.keys[smallest]) smallest = l;
        if (r < n && this.keys[r] < this.keys[smallest]) smallest = r;
        if (smallest === i) break;
        [this.keys[i], this.keys[smallest]] = [this.keys[smallest], this.keys[i]];
        [this.vals[i], this.vals[smallest]] = [this.vals[smallest], this.vals[i]];
        i = smallest;
      }
    }
    return { key, val };
  }
}

export function isPassableNetwork(world: WorldState, idx: number): boolean {
  const t = world.tiles[idx];
  return (
    !t.flooded &&
    (t.network !== 'none' ||
      t.infra === 'metro_station' ||
      t.infra === 'ferry_pier' ||
      t.infra === 'bike_hub' ||
      t.infra === 'sponge_park')
  );
}

const INTERCHANGE_INFRA = new Set<InfraType>([
  'bus_stop',
  'tram_stop',
  'metro_station',
  'ferry_pier',
  'grand_mobility_hub',
  'bike_hub',
]);

function noSheerCliffBetween(world: WorldState, idxA: number, idxB: number): boolean {
  const eA = world.elevation[idxA];
  const eB = world.elevation[idxB];
  return !(eA > 0 && eB > 0 && Math.abs(eA - eB) >= 2);
}

function isInterchangeMidPassable(world: WorldState, midIdx: number): boolean {
  const mt = world.tiles[midIdx];
  return (
    !mt.flooded &&
    (isPassableNetwork(world, midIdx) ||
      mt.infra === 'grand_mobility_hub' ||
      mt.infra === 'bus_stop' ||
      mt.infra === 'tram_stop')
  );
}

/**
 * Checks whether two tiles within Manhattan distance <= 2 have a valid pedestrian/transit
 * interchange connection (no sheer 2+ terrace cliff; at distance 2, at least one intermediate
 * tile must be a passable street, plaza, bikeway, tramway, park, or station—blocking ghost
 * interchanges across open water or unbridged gaps).
 */
export function isInterchangeLinkPassable(
  world: WorldState,
  xA: number,
  yA: number,
  xB: number,
  yB: number
): boolean {
  const { size } = world;
  const dx = xB - xA;
  const dy = yB - yA;
  const dist = Math.abs(dx) + Math.abs(dy);
  if (dist < 1 || dist > 2) return false;
  const idxA = idxOf(xA, yA, size);
  const idxB = idxOf(xB, yB, size);
  if (dist === 1) {
    return noSheerCliffBetween(world, idxA, idxB);
  }
  const mids: Array<[number, number]> =
    dx === 0
      ? [[xA, yA + dy / 2]]
      : dy === 0
        ? [[xA + dx / 2, yA]]
        : [
            [xA + dx, yA],
            [xA, yA + dy],
          ];
  for (const [mx, my] of mids) {
    if (!inBounds(mx, my, size)) continue;
    const mIdx = idxOf(mx, my, size);
    if (
      isInterchangeMidPassable(world, mIdx) &&
      noSheerCliffBetween(world, idxA, mIdx) &&
      noSheerCliffBetween(world, mIdx, idxB)
    ) {
      return true;
    }
  }
  return false;
}

export interface InterchangePartner {
  idx: number;
  x: number;
  y: number;
  infra: Exclude<InfraType, 'none'>;
  dist: 1 | 2;
}

/**
 * Returns all distinct-mode operational transit stations / hubs linked to tile `idx`
 * within Manhattan distance <= 2 across a passable link (mutually symmetric across
 * Bus, Tram, Metro, Ferry, Bike Hub, and Grand Mobility Hub).
 */
export function getStationInterchangePartners(
  world: WorldState,
  idx: number
): InterchangePartner[] {
  const { size, tiles } = world;
  if (idx < 0 || idx >= tiles.length) return [];
  const t = tiles[idx];
  if (!INTERCHANGE_INFRA.has(t.infra) || t.flooded || !t.powered) return [];
  const { x, y } = coordsOf(idx, size);
  const partners: InterchangePartner[] = [];
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const dist = Math.abs(dx) + Math.abs(dy);
      if (dist < 1 || dist > 2) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(nx, ny, size)) continue;
      const nIdx = idxOf(nx, ny, size);
      const nt = tiles[nIdx];
      if (
        nt.infra === 'none' ||
        nt.infra === t.infra ||
        !INTERCHANGE_INFRA.has(nt.infra) ||
        nt.flooded ||
        !nt.powered
      ) {
        continue;
      }
      if (isInterchangeLinkPassable(world, x, y, nx, ny)) {
        partners.push({ idx: nIdx, x: nx, y: ny, infra: nt.infra, dist: dist as 1 | 2 });
      }
    }
  }
  partners.sort((a, b) => a.dist - b.dist || a.idx - b.idx);
  return partners;
}

/**
 * Checks whether a tile has a powered last-mile bike hub linked within Manhattan distance <= 2
 * across a passable corridor to boost station catchment radius along connected bikeways.
 */
function findBoostedTransitTiles(world: WorldState): Uint8Array {
  const { size, tiles } = world;
  const boosted = new Uint8Array(size * size);
  const bikeHubs: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < size * size; i++) {
    if (tiles[i].infra === 'bike_hub' && tiles[i].powered && !tiles[i].flooded) {
      bikeHubs.push(coordsOf(i, size));
    }
  }

  for (let i = 0; i < size * size; i++) {
    const t = tiles[i];
    if (
      (t.infra === 'tram_stop' ||
        t.infra === 'metro_station' ||
        t.infra === 'bus_stop' ||
        t.infra === 'ferry_pier' ||
        t.infra === 'grand_mobility_hub') &&
      !t.flooded &&
      t.powered
    ) {
      const { x, y } = coordsOf(i, size);
      for (const hub of bikeHubs) {
        if (isInterchangeLinkPassable(world, x, y, hub.x, hub.y)) {
          // Mark tiles within 7 steps of this hub-boosted station as fast last-mile zone
          for (let dy = -7; dy <= 7; dy++) {
            for (let dx = -7; dx <= 7; dx++) {
              if (Math.abs(dx) + Math.abs(dy) > 7) continue;
              const nx = x + dx;
              const ny = y + dy;
              if (inBounds(nx, ny, size)) {
                boosted[idxOf(nx, ny, size)] = 1;
              }
            }
          }
          break;
        }
      }
    }
  }
  return boosted;
}

/**
 * Identifies drivable street corridors served by >= 2 operational Bus Stops so buses
 * accelerate travel on clear streets (0.82 min/tile) and visibly slow down in car gridlock!
 */
function findBusCorridorTiles(world: WorldState): Uint8Array {
  const { size, tiles } = world;
  const count = size * size;
  const corridor = new Uint8Array(count);
  const visited = new Uint8Array(count);

  const isDrivable = (idx: number) => {
    const t = tiles[idx];
    return !t.flooded && (t.network === 'complete_street' || Boolean(t.sharedStreet));
  };

  for (let i = 0; i < count; i++) {
    if (visited[i] || !isDrivable(i)) continue;
    const comp: number[] = [];
    let activeBusStops = 0;
    const q: number[] = [i];
    visited[i] = 1;
    let head = 0;
    while (head < q.length) {
      const cur = q[head++];
      comp.push(cur);
      const ct = tiles[cur];
      if (ct.infra === 'bus_stop' && ct.powered && !ct.flooded) {
        activeBusStops++;
      }
      const { x, y } = coordsOf(cur, size);
      for (const [dx, dy] of CARDINAL_DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(nx, ny, size)) continue;
        const nIdx = idxOf(nx, ny, size);
        if (!visited[nIdx] && isDrivable(nIdx)) {
          visited[nIdx] = 1;
          q.push(nIdx);
        }
      }
    }
    if (activeBusStops >= 2) {
      for (const idx of comp) {
        corridor[idx] = 1;
      }
    }
  }
  return corridor;
}

/**
 * Time-weighted shortest-route road Dijkstra backwards from destinations across drivable
 * streets & bridges. Jammed streets cost up to 3.6x more travel time so cars dynamically
 * reroute around gridlock onto faster parallel corridors!
 */
export function computeRoadTimeGraph(
  world: WorldState,
  destinations: number[],
  trafficSnapshot: Float32Array,
  maxMinutes: number = 48
): { dist: Float32Array; parent: Int32Array } {
  const { size, tiles } = world;
  const count = size * size;
  const dist = new Float32Array(count).fill(Infinity);
  const parent = new Int32Array(count).fill(-1);
  if (destinations.length === 0) return { dist, parent };

  const isRoad = (idx: number) => {
    const t = tiles[idx];
    return !t.flooded && (t.network === 'complete_street' || Boolean(t.sharedStreet));
  };

  const heap = new MinHeap();
  for (const d of destinations) {
    if (d >= 0 && d < count && !tiles[d].flooded) {
      dist[d] = 0;
      parent[d] = -1;
      heap.push(0, d);
    }
  }

  while (heap.length > 0) {
    const { key: curDist, val: u } = heap.pop();
    if (curDist > dist[u] + 1e-4 || curDist > maxMinutes) continue;
    const uIsRoad = isRoad(u);
    const { x, y } = coordsOf(u, size);

    for (const [dx, dy] of CARDINAL_DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(nx, ny, size)) continue;
      const v = idxOf(nx, ny, size);
      if (tiles[v].flooded) continue;

      let stepCost = Infinity;
      if (isRoad(v)) {
        const jam = trafficSnapshot[v] ?? 0;
        const jamTimeMult = 1.0 + Math.min(2.6, Math.max(0, (jam - 30) / 55) * 1.8);
        stepCost = uIsRoad ? 1.0 * jamTimeMult : 0.8 * jamTimeMult;
      } else if (tiles[v].zone !== 'none' || tiles[v].infra === 'eco_arcology') {
        if (uIsRoad) {
          stepCost = 0.8;
        } else if (parent[u] !== -1 && isRoad(parent[u])) {
          // Allow 2-tile-deep lots (e.g. interior of a 3x3 block) to reach their frontage street
          stepCost = 1.25;
        } else if (curDist === 0 && (tiles[u].zone !== 'none' || tiles[u].infra === 'eco_arcology')) {
          // Symmetric exit from a 2-deep origin lot through its frontage lot onto the street
          stepCost = 1.25;
        }
      }

      if (stepCost < Infinity) {
        const nd = curDist + stepCost;
        if (nd < dist[v] && nd <= maxMinutes) {
          dist[v] = nd;
          parent[v] = u;
          heap.push(nd, v);
        }
      }
    }
  }

  return { dist, parent };
}

interface MultimodalGraphCtx {
  boosted: Uint8Array;
  busCorridor: Uint8Array;
  bikeOrdinanceMult: number;
  transitOrdinanceMult: number;
  metroStations: number[];
  ferryPiers: number[];
}

function buildMultimodalGraphCtx(world: WorldState): MultimodalGraphCtx {
  const { size, tiles, ordinances } = world;
  const count = size * size;
  const boosted = findBoostedTransitTiles(world);
  const busCorridor = findBusCorridorTiles(world);
  const fundingRatio = Math.max(0.5, Math.min(1.2, (world.metrics.transitFunding ?? 100) / 100));
  // Lower funding slows headways (up to 1.225x cost at 50%); higher funding speeds service (0.91x at 120%)
  const fundingSpeedMult = 1.45 - fundingRatio * 0.45;
  const brownoutRatio = world.metrics.brownoutRatio ?? 0;
  // Severe rolling brownouts (>25%) force power-saving reduced headways on electric Trams, Metro, and Ferries
  const brownoutTransitDrag = brownoutRatio > 0.25 ? 1 + Math.min(0.45, (brownoutRatio - 0.2) * 0.9) : 1.0;
  const bikeOrdinanceMult = ordinances.bike_rebate ? 0.84 : 1.0;
  const transitOrdinanceMult = (ordinances.free_transit ? 0.85 : 1.0) * fundingSpeedMult * brownoutTransitDrag;

  const metroStations: number[] = [];
  const ferryPiers: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    if (t.infra === 'metro_station' && t.powered && !t.flooded) {
      metroStations.push(i);
    } else if (t.infra === 'ferry_pier' && t.powered && !t.flooded) {
      ferryPiers.push(i);
    }
  }

  return {
    boosted,
    busCorridor,
    bikeOrdinanceMult,
    transitOrdinanceMult,
    metroStations,
    ferryPiers,
  };
}

/**
 * Computes multimodal 15-minute travel time (in minutes) and parent pointers from a set of source tiles
 * across walk, bike, bus, tram, ferry, and metro networks, accounting for thermal comfort, transit funding,
 * bus corridor speed, street gridlock delay, and last-mile bike hubs.
 */
export function computeMultimodalGraph(
  world: WorldState,
  sources: number[],
  maxMinutes: number = 24,
  precomputedCtx?: MultimodalGraphCtx
): { dist: Float32Array; parent: Int32Array } {
  const { size, tiles, tileTemp } = world;
  const count = size * size;
  const dist = new Float32Array(count).fill(Infinity);
  const parent = new Int32Array(count).fill(-1);
  if (sources.length === 0) return { dist, parent };

  const {
    boosted,
    busCorridor,
    bikeOrdinanceMult,
    transitOrdinanceMult,
    metroStations,
    ferryPiers,
  } = precomputedCtx ?? buildMultimodalGraphCtx(world);

  const heap = new MinHeap();
  for (const s of sources) {
    if (s >= 0 && s < count) {
      dist[s] = 0;
      parent[s] = -1;
      heap.push(0, s);
    }
  }

  while (heap.length > 0) {
    const { key: curDist, val: u } = heap.pop();
    if (curDist > dist[u] + 1e-4 || curDist > maxMinutes) continue;

    const { x, y } = coordsOf(u, size);
    const uTile = tiles[u];

    // Underground Metro hop to all other operational metro stations
    if (uTile.infra === 'metro_station' && uTile.powered && !uTile.flooded) {
      for (const m of metroStations) {
        if (m === u) continue;
        const mc = coordsOf(m, size);
        const hopCost = (1.6 + Math.hypot(mc.x - x, mc.y - y) * 0.14) * transitOrdinanceMult;
        const nd = curDist + hopCost;
        if (nd < dist[m] && nd <= maxMinutes) {
          dist[m] = nd;
          parent[m] = u;
          heap.push(nd, m);
        }
      }
    }

    // Electric Ferry water-taxi hop to all other operational ferry piers
    if (uTile.infra === 'ferry_pier' && uTile.powered && !uTile.flooded) {
      for (const f of ferryPiers) {
        if (f === u) continue;
        const fc = coordsOf(f, size);
        const hopCost = (1.9 + Math.hypot(fc.x - x, fc.y - y) * 0.22) * transitOrdinanceMult;
        const nd = curDist + hopCost;
        if (nd < dist[f] && nd <= maxMinutes) {
          dist[f] = nd;
          parent[f] = u;
          heap.push(nd, f);
        }
      }
    }

    for (const [dx, dy] of CARDINAL_DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(nx, ny, size)) continue;
      const v = idxOf(nx, ny, size);
      const vTile = tiles[v];
      if (vTile.flooded) continue;

      // Determine best step cost between u and v
      let stepCost = Infinity;
      const temp = tileTemp[v];
      // Heat discomfort penalizes exposed walking/biking above 29.5°C
      const heatPenalty = temp > 29.5 ? 1 + (temp - 29.5) * 0.085 : 1.0;
      const shadeBonus = temp < 24.5 ? 0.88 : 1.0;

      // Street gridlock slows surface streets & buses, while dedicated Bikeways, Trams, Ferries & Metro bypass jams!
      const vTraffic = world.streetTraffic[v] ?? 0;
      const jamDelayMult = vTraffic > 35 ? 1 + Math.min(2.2, ((vTraffic - 35) / 65) * 1.45) : 1.0;

      // Grass-track tram traversal (dedicated right-of-way; slight friction on jammed street crossings or freight-saturated tracks)
      if (uTile.network === 'tram_avenue' && vTile.network === 'tram_avenue') {
        const sharedFriction = vTile.sharedStreet && vTraffic >= 75 ? 1.2 : 1.0;
        const tramLoad = world.tramFreightLoad?.[v] ?? 0;
        const cargoHeadway = tramLoad > 75 ? 1.0 + Math.min(0.25, ((tramLoad - 75) / 65) * 0.25) : 1.0;
        stepCost = Math.min(stepCost, 0.52 * transitOrdinanceMult * sharedFriction * cargoHeadway);
      }

      // Active Bus Corridor: cruises at 0.82 min/tile on clear streets, slows sharply when street gridlocks!
      if (busCorridor[v] === 1 && (busCorridor[u] === 1 || uTile.infra === 'bus_stop')) {
        stepCost = Math.min(stepCost, 0.82 * transitOrdinanceMult * jamDelayMult);
      }

      if (vTile.network === 'bike_greenway' || vTile.sharedBike) {
        const lastMileMult = boosted[v] ? 0.62 : 1.0;
        stepCost = Math.min(
          stepCost,
          0.9 * bikeOrdinanceMult * lastMileMult * heatPenalty * shadeBonus
        );
      }
      if (vTile.network === 'pedestrian_plaza') {
        stepCost = Math.min(stepCost, 1.25 * heatPenalty * shadeBonus);
      } else if (vTile.network === 'tram_avenue') {
        stepCost = Math.min(stepCost, 1.15 * heatPenalty * shadeBonus);
      } else if (vTile.network === 'complete_street') {
        const lastMileMult = boosted[v] ? 0.72 : 1.0;
        stepCost = Math.min(stepCost, 1.45 * bikeOrdinanceMult * lastMileMult * heatPenalty * jamDelayMult);
      } else if (vTile.infra === 'metro_station' || vTile.infra === 'bike_hub') {
        // Zero-friction seamless transfer when tram stop borders metro station
        const interchangeBonus =
          uTile.infra === 'tram_stop' && vTile.infra === 'metro_station' ? 0.45 : 1.0;
        stepCost = Math.min(stepCost, 1.1 * interchangeBonus);
      } else if (vTile.infra === 'sponge_park') {
        stepCost = Math.min(stepCost, 1.35 * shadeBonus);
      } else if (
        // Allow stepping 1 final tile from a street/tram/bikeway/plaza onto any adjacent buildable lot or facility
        isPassableNetwork(world, u) &&
        world.elevation[v] > 0
      ) {
        stepCost = Math.min(stepCost, 1.5);
      } else if (
        // Symmetric 2-deep zoned block access (e.g. interior of a 2-deep neighborhood block behind a frontage lot)
        (vTile.zone !== 'none' || vTile.infra === 'eco_arcology') &&
        (uTile.zone !== 'none' || uTile.infra === 'eco_arcology') &&
        (curDist === 0 || (parent[u] !== -1 && isPassableNetwork(world, parent[u])))
      ) {
        stepCost = Math.min(stepCost, 1.5);
      } else if (
        // Allow stepping out of a starting building or civic facility onto an adjacent street/transit stop
        (uTile.zone !== 'none' ||
          uTile.infra === 'eco_arcology' ||
          uTile.infra === 'cooling_clinic' ||
          uTile.infra === 'civic_school' ||
          uTile.infra === 'resilience_depot' ||
          uTile.infra === 'mayors_hall' ||
          uTile.infra === 'botanical_conservatory') &&
        isPassableNetwork(world, v)
      ) {
        stepCost = Math.min(stepCost, 1.3);
      }

      if (stepCost < Infinity) {
        const nd = curDist + stepCost;
        if (nd < dist[v] && nd <= maxMinutes) {
          dist[v] = nd;
          parent[v] = u;
          heap.push(nd, v);
        }
      }
    }
  }

  return { dist, parent };
}

export function computeMultimodalTimes(
  world: WorldState,
  sources: number[],
  maxMinutes: number = 24,
  precomputedCtx?: MultimodalGraphCtx
): Float32Array {
  return computeMultimodalGraph(world, sources, maxMinutes, precomputedCtx).dist;
}

const EXPECTED_POP: Record<string, number[]> = {
  green_res: [0, 14, 34, 64, 64],
  mixed_use: [0, 12, 32, 68, 118],
  commercial_hub: [0, 0, 4, 10, 18],
  eco_industry: [0, 0, 0, 0, 0],
};

const EXPECTED_JOBS: Record<string, number[]> = {
  green_res: [0, 2, 4, 6, 6],
  mixed_use: [0, 8, 22, 44, 72],
  commercial_hub: [0, 16, 42, 92, 165],
  eco_industry: [0, 18, 40, 74, 74],
};

function effectiveTilePop(t: WorldState['tiles'][number]): number {
  if (t.flooded) return 0;
  if (t.population > 0) return t.population;
  if (t.infra === 'eco_arcology') return 360;
  if (t.zone !== 'none' && t.tier > 0) return EXPECTED_POP[t.zone]?.[t.tier] ?? 0;
  return 0;
}

function effectiveTileJobs(t: WorldState['tiles'][number]): number {
  if (t.flooded) return 0;
  if (t.jobs > 0) return t.jobs;
  if (t.infra === 'eco_arcology') return 220;
  if (t.zone !== 'none' && t.tier > 0) return EXPECTED_JOBS[t.zone]?.[t.tier] ?? 0;
  return 0;
}

interface HuffDecayParams {
  minDistFloor: number;
  decayOffset: number;
  decayExp: number;
  maxMinutes: number;
}

const SHOPPER_HUFF_DECAY: HuffDecayParams = {
  minDistFloor: 2.0,
  decayOffset: 1.5,
  decayExp: 1.65,
  maxMinutes: 16,
};

const WORK_COMMUTE_HUFF_DECAY: HuffDecayParams = {
  minDistFloor: 4.5,
  decayOffset: 2.0,
  decayExp: 1.1,
  maxMinutes: 18,
};

export function getTileWealth(t: WorldState['tiles'][number]): 1 | 2 | 3 {
  if (t.wealth === 1 || t.wealth === 2 || t.wealth === 3) return t.wealth;
  if (t.zone === 'none' || t.tier <= 0) return 1;
  return t.tier >= 3 ? 2 : 1;
}

/**
 * SimCity 4-inspired workplace social-class job composition [§ Working, §§ Middle, §§§ Affluent].
 * Every workplace needs a mix of social classes — even §§§ flagship towers need § service & operations staff!
 */
export function getTileJobClassSplit(t: WorldState['tiles'][number]): [number, number, number] {
  if (t.infra === 'eco_arcology') return [0.3, 0.45, 0.25];
  if (t.zone === 'eco_industry') {
    if (t.tier >= 3) return [0.25, 0.45, 0.3];
    if (t.tier === 2) return [0.5, 0.4, 0.1];
    return [0.75, 0.25, 0.0];
  }
  if (t.zone === 'commercial_hub') {
    const w = getTileWealth(t);
    if (w === 3) return [0.2, 0.45, 0.35];
    if (w === 2) return [0.35, 0.45, 0.2];
    return [0.65, 0.3, 0.05];
  }
  if (t.zone === 'mixed_use') {
    return [0.45, 0.4, 0.15];
  }
  return [0.5, 0.35, 0.15];
}

export interface TileJobClassBreakdown {
  total: number;
  low: number;
  mid: number;
  high: number;
  pctLow: number;
  pctMid: number;
  pctHigh: number;
}

/**
 * Computes exact conserved integer job counts and percentage shares across
 * [§ Working, §§ Middle, §§§ Affluent] for any workplace tile.
 */
export function getTileJobClassBreakdown(t: WorldState['tiles'][number]): TileJobClassBreakdown | null {
  const total = t.jobs > 0 ? Math.round(t.jobs) : t.infra === 'eco_arcology' ? 220 : 0;
  if (total <= 0) return null;
  const [s0, s1, s2] = getTileJobClassSplit(t);
  const rawLow = total * s0;
  const rawMid = total * s1;
  const rawHigh = total * s2;
  let low = Math.floor(rawLow);
  let mid = Math.floor(rawMid);
  let high = Math.floor(rawHigh);
  let rem = total - (low + mid + high);
  const fracs: Array<{ key: 'low' | 'mid' | 'high'; frac: number }> = [
    { key: 'low', frac: rawLow - low },
    { key: 'mid', frac: rawMid - mid },
    { key: 'high', frac: rawHigh - high },
  ];
  fracs.sort((a, b) => b.frac - a.frac);
  for (let k = 0; k < rem; k++) {
    const target = fracs[k % 3].key;
    if (target === 'low') low++;
    else if (target === 'mid') mid++;
    else high++;
  }
  const pctLow = Math.round(s0 * 100);
  const pctMid = Math.round(s1 * 100);
  const pctHigh = Math.max(0, 100 - pctLow - pctMid);
  return { total, low, mid, high, pctLow, pctMid, pctHigh };
}

function huffDecayWeight(minutes: number, decay: HuffDecayParams): number {
  return 1 / Math.pow(Math.max(minutes, decay.minDistFloor) + decay.decayOffset, decay.decayExp);
}

type HuffFlowCallback = (
  originSources: number[],
  targets: number[],
  flows: Float32Array,
  len: number,
  classIdx?: number
) => void;

interface ClassMatchedHuffConfig {
  originByClass: [Float32Array, Float32Array, Float32Array];
  targetCapByClass: [Float32Array, Float32Array, Float32Array];
  outByClass: [Float32Array, Float32Array, Float32Array];
  weightScale: number;
  targets: number[];
  outsideAttr: number;
  decay: HuffDecayParams;
  maxCapRatio?: number;
  onFlow?: HuffFlowCallback;
}

interface SecondaryHuffTarget {
  targets: number[];
  capacity: Float32Array;
  defaultCap: number;
  weightScale: number;
  outsideAttr: number;
  decay: HuffDecayParams;
  out: Float32Array;
  maxCapRatio?: number;
  onFlow?: HuffFlowCallback;
  classMatched?: ClassMatchedHuffConfig;
}

interface HuffBucketCache {
  sources: number[];
  weight: number;
  dist: Float32Array;
  primarySlots: Int32Array;
  primaryDecay: Float32Array;
  secondarySlots: Int32Array | null;
  secondaryDecay: Float32Array | null;
}

function extractReachableTargets(
  dist: Float32Array,
  targets: number[],
  decay: HuffDecayParams
): { slots: Int32Array; decayW: Float32Array } {
  let len = 0;
  for (let k = 0; k < targets.length; k++) {
    if (dist[targets[k]] <= decay.maxMinutes) len++;
  }
  const slots = new Int32Array(len);
  const decayW = new Float32Array(len);
  let p = 0;
  for (let k = 0; k < targets.length; k++) {
    const d = dist[targets[k]];
    if (d <= decay.maxMinutes) {
      slots[p] = k;
      decayW[p] = huffDecayWeight(d, decay);
      p++;
    }
  }
  return { slots, decayW };
}

/**
 * Strictly conserved, capacity-capped Huff-Model spatial allocation across the exact multimodal network
 * (walk, bike, Bus Corridors, Trams, Ferries, Metro — slowed by street gridlock & brownouts).
 *
 * Uses a single Dijkstra pass per origin macro-cell followed by up to 3 lightweight Iterative
 * Proportional Fitting (IPF) passes (~0.5ms) so saturated destinations cap near `maxCapRatio * cap`
 * and cleanly spill excess supply to farther unsaturated neighborhoods—zero double-counting and
 * zero extra pathfinding cost. Optional `onFlow` callbacks emit the exact converged O-D flows for
 * downstream road traffic assignment.
 */
function projectConservedHuffField(
  world: WorldState,
  originWeights: Float32Array,
  destTargets: number[],
  destCapacity: Float32Array,
  defaultDestCap: number,
  outsideAttr: number,
  decay: HuffDecayParams,
  ctx: MultimodalGraphCtx,
  secondary?: SecondaryHuffTarget,
  primaryClassMatched?: ClassMatchedHuffConfig,
  maxCapRatio: number = 0,
  onPrimaryFlow?: HuffFlowCallback
): Float32Array {
  const { size, elevation } = world;
  const count = size * size;
  const out = new Float32Array(count);
  const cellSize = size <= 32 ? 3 : size <= 48 ? 4 : Math.max(5, Math.ceil(size / 13));
  const cellsPerRow = Math.ceil(size / cellSize);

  const buckets = new Map<number, { sources: number[]; weight: number }>();
  for (let i = 0; i < count; i++) {
    const w = originWeights[i];
    if (w <= 0) continue;
    const x = i % size;
    const y = Math.floor(i / size);
    const key = Math.floor(y / cellSize) * cellsPerRow + Math.floor(x / cellSize);
    let b = buckets.get(key);
    if (!b) {
      b = { sources: [], weight: 0 };
      buckets.set(key, b);
    }
    b.sources.push(i);
    b.weight += w;
  }

  const graphMaxMinutes = secondary
    ? Math.max(decay.maxMinutes, secondary.decay.maxMinutes)
    : decay.maxMinutes;

  // 1. Single Dijkstra pass per origin macro-cell; cache compact reachable target lists
  const entries: HuffBucketCache[] = [];
  const pushBucket = (sources: number[], weight: number) => {
    const { dist } = computeMultimodalGraph(world, sources, graphMaxMinutes, ctx);
    const prim = extractReachableTargets(dist, destTargets, decay);
    const sec = secondary ? extractReachableTargets(dist, secondary.targets, secondary.decay) : null;
    entries.push({
      sources,
      weight,
      dist,
      primarySlots: prim.slots,
      primaryDecay: prim.decayW,
      secondarySlots: sec ? sec.slots : null,
      secondaryDecay: sec ? sec.decayW : null,
    });
  };

  for (const [key, bucket] of buckets.entries()) {
    if (bucket.sources.length === 1) {
      pushBucket(bucket.sources, bucket.weight);
      continue;
    }
    const cx = (key % cellsPerRow) * cellSize;
    const cy = Math.floor(key / cellsPerRow) * cellSize;
    let hasWater = false;
    for (let dy = 0; dy < cellSize && !hasWater; dy++) {
      for (let dx = 0; dx < cellSize; dx++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < size && ny < size && elevation[ny * size + nx] === 0) {
          hasWater = true;
          break;
        }
      }
    }
    if (hasWater) {
      for (const s of bucket.sources) {
        pushBucket([s], originWeights[s]);
      }
    } else {
      pushBucket(bucket.sources, bucket.weight);
    }
  }

  // 2. Capacity-capped Iterative Proportional Fitting (up to 3 passes, early-exits if unsaturated)
  const solveField = (
    useSecondary: boolean,
    targets: number[],
    capacity: Float32Array,
    defaultCap: number,
    weightScale: number,
    targetOutsideAttr: number,
    targetDecay: HuffDecayParams,
    capRatio: number,
    targetOut: Float32Array,
    onFlow?: HuffFlowCallback
  ) => {
    const tLen = targets.length;
    const attrMult = new Float32Array(tLen).fill(1.0);
    const activeOut = new Float32Array(tLen);
    const bucketDenoms = new Float32Array(entries.length);
    const maxIters = capRatio > 0 ? 3 : 1;

    for (let iter = 0; iter < maxIters; iter++) {
      activeOut.fill(0);
      for (let b = 0; b < entries.length; b++) {
        const e = entries[b];
        const slots = useSecondary ? e.secondarySlots! : e.primarySlots;
        const decayW = useSecondary ? e.secondaryDecay! : e.primaryDecay;
        let baseTotalAttr = 0;
        let squeezedTotalAttr = 0;
        for (let p = 0; p < slots.length; p++) {
          const k = slots[p];
          const baseA = capacity[targets[k]] * decayW[p];
          baseTotalAttr += baseA;
          squeezedTotalAttr += attrMult[k] * baseA;
        }
        const baseDenom = baseTotalAttr + targetOutsideAttr;
        bucketDenoms[b] = baseDenom;
        if (baseTotalAttr > 0 && squeezedTotalAttr > 0) {
          const captured = e.weight * weightScale * (baseTotalAttr / baseDenom);
          for (let p = 0; p < slots.length; p++) {
            const k = slots[p];
            const a = attrMult[k] * capacity[targets[k]] * decayW[p];
            if (a > 0) {
              activeOut[k] += captured * (a / squeezedTotalAttr);
            }
          }
        }
      }

      if (capRatio <= 0 || iter === maxIters - 1) break;
      let anyOverflow = false;
      for (let k = 0; k < tLen; k++) {
        const capLimit = capacity[targets[k]] * capRatio;
        if (capLimit > 0 && activeOut[k] > capLimit * 1.02) {
          anyOverflow = true;
          // Damped proportional squeeze so saturated nearby lots spill excess to farther districts
          const ratio = capLimit / activeOut[k];
          attrMult[k] = Math.max(0.04, attrMult[k] * (0.85 * ratio + 0.15));
        }
      }
      if (!anyOverflow) break;
    }

    for (let k = 0; k < tLen; k++) {
      targetOut[targets[k]] = activeOut[k];
    }

    // Emit exact converged O-D flows per bucket if requested
    if (onFlow) {
      const flowTargets = new Array<number>(tLen);
      const flowVals = new Float32Array(tLen);
      for (let b = 0; b < entries.length; b++) {
        const e = entries[b];
        const slots = useSecondary ? e.secondarySlots! : e.primarySlots;
        const decayW = useSecondary ? e.secondaryDecay! : e.primaryDecay;
        let baseTotalAttr = 0;
        let squeezedTotalAttr = 0;
        for (let p = 0; p < slots.length; p++) {
          const k = slots[p];
          const baseA = capacity[targets[k]] * decayW[p];
          baseTotalAttr += baseA;
          squeezedTotalAttr += attrMult[k] * baseA;
        }
        if (baseTotalAttr <= 0 || squeezedTotalAttr <= 0) continue;
        const captured = e.weight * weightScale * (baseTotalAttr / (baseTotalAttr + targetOutsideAttr));
        let len = 0;
        for (let p = 0; p < slots.length; p++) {
          const k = slots[p];
          const a = attrMult[k] * capacity[targets[k]] * decayW[p];
          if (a > 0) {
            flowTargets[len] = targets[k];
            flowVals[len] = captured * (a / squeezedTotalAttr);
            len++;
          }
        }
        if (len > 0) onFlow(e.sources, flowTargets, flowVals, len);
      }
    }

    // Hypothetical unbuilt-tile previews using accessibility denominators
    for (let b = 0; b < entries.length; b++) {
      const e = entries[b];
      const dist = e.dist;
      const denom = bucketDenoms[b];
      const scaledW = e.weight * weightScale;
      for (let u = 0; u < count; u++) {
        if (capacity[u] > 0) continue;
        const d = dist[u];
        if (d <= targetDecay.maxMinutes) {
          const hypAttr = defaultCap * huffDecayWeight(d, targetDecay);
          targetOut[u] += scaledW * (hypAttr / (denom + hypAttr));
        }
      }
    }
  };

  // 3. Capacity-capped Class-Matched IPF (§ / §§ / §§§)
  const solveClassMatched = (useSecondary: boolean, cfg: ClassMatchedHuffConfig) => {
    const tLen = cfg.targets.length;
    const capRatio = cfg.maxCapRatio ?? 0;
    const maxIters = capRatio > 0 ? 3 : 1;
    const attrMult = new Float32Array(tLen);
    const activeOut = new Float32Array(tLen);
    const bucketMasses = new Float32Array(entries.length);
    const flowTargets = cfg.onFlow ? new Array<number>(tLen) : null;
    const flowVals = cfg.onFlow ? new Float32Array(tLen) : null;

    for (let c = 0; c < 3; c++) {
      const origArr = cfg.originByClass[c];
      let hasAnyMass = false;
      for (let b = 0; b < entries.length; b++) {
        const srcs = entries[b].sources;
        let m = 0;
        for (let s = 0; s < srcs.length; s++) m += origArr[srcs[s]];
        m *= cfg.weightScale;
        bucketMasses[b] = m;
        if (m > 0) hasAnyMass = true;
      }
      if (!hasAnyMass) continue;

      const capArr = cfg.targetCapByClass[c];
      const outArr = cfg.outByClass[c];
      attrMult.fill(1.0);

      for (let iter = 0; iter < maxIters; iter++) {
        activeOut.fill(0);
        for (let b = 0; b < entries.length; b++) {
          const mass = bucketMasses[b];
          if (mass <= 0) continue;
          const e = entries[b];
          const slots = useSecondary ? e.secondarySlots! : e.primarySlots;
          const decayW = useSecondary ? e.secondaryDecay! : e.primaryDecay;
          let baseTotalAttr = 0;
          let squeezedTotalAttr = 0;
          for (let p = 0; p < slots.length; p++) {
            const k = slots[p];
            const cap = capArr[cfg.targets[k]];
            if (cap > 0) {
              const baseA = cap * decayW[p];
              baseTotalAttr += baseA;
              squeezedTotalAttr += attrMult[k] * baseA;
            }
          }
          if (baseTotalAttr > 0 && squeezedTotalAttr > 0) {
            const captured = mass * (baseTotalAttr / (baseTotalAttr + cfg.outsideAttr));
            for (let p = 0; p < slots.length; p++) {
              const k = slots[p];
              const cap = capArr[cfg.targets[k]];
              if (cap > 0) {
                const a = attrMult[k] * cap * decayW[p];
                if (a > 0) activeOut[k] += captured * (a / squeezedTotalAttr);
              }
            }
          }
        }

        if (capRatio <= 0 || iter === maxIters - 1) break;
        let anyOverflow = false;
        for (let k = 0; k < tLen; k++) {
          const capLimit = capArr[cfg.targets[k]] * capRatio;
          if (capLimit > 0 && activeOut[k] > capLimit * 1.02) {
            anyOverflow = true;
            const ratio = capLimit / activeOut[k];
            attrMult[k] = Math.max(0.04, attrMult[k] * (0.85 * ratio + 0.15));
          }
        }
        if (!anyOverflow) break;
      }

      for (let k = 0; k < tLen; k++) {
        outArr[cfg.targets[k]] = activeOut[k];
      }

      if (cfg.onFlow && flowTargets && flowVals) {
        for (let b = 0; b < entries.length; b++) {
          const mass = bucketMasses[b];
          if (mass <= 0) continue;
          const e = entries[b];
          const slots = useSecondary ? e.secondarySlots! : e.primarySlots;
          const decayW = useSecondary ? e.secondaryDecay! : e.primaryDecay;
          let baseTotalAttr = 0;
          let squeezedTotalAttr = 0;
          for (let p = 0; p < slots.length; p++) {
            const k = slots[p];
            const cap = capArr[cfg.targets[k]];
            if (cap > 0) {
              const baseA = cap * decayW[p];
              baseTotalAttr += baseA;
              squeezedTotalAttr += attrMult[k] * baseA;
            }
          }
          if (baseTotalAttr <= 0 || squeezedTotalAttr <= 0) continue;
          const captured = mass * (baseTotalAttr / (baseTotalAttr + cfg.outsideAttr));
          let len = 0;
          for (let p = 0; p < slots.length; p++) {
            const k = slots[p];
            const cap = capArr[cfg.targets[k]];
            if (cap > 0) {
              const a = attrMult[k] * cap * decayW[p];
              if (a > 0) {
                flowTargets[len] = cfg.targets[k];
                flowVals[len] = captured * (a / squeezedTotalAttr);
                len++;
              }
            }
          }
          if (len > 0) cfg.onFlow(e.sources, flowTargets, flowVals, len, c);
        }
      }
    }
  };

  solveField(false, destTargets, destCapacity, defaultDestCap, 1.0, outsideAttr, decay, maxCapRatio, out, onPrimaryFlow);
  if (primaryClassMatched) {
    solveClassMatched(false, primaryClassMatched);
  }
  if (secondary) {
    solveField(
      true,
      secondary.targets,
      secondary.capacity,
      secondary.defaultCap,
      secondary.weightScale,
      secondary.outsideAttr,
      secondary.decay,
      secondary.maxCapRatio ?? 0,
      secondary.out,
      secondary.onFlow
    );
    if (secondary.classMatched) {
      solveClassMatched(true, secondary.classMatched);
    }
  }

  return out;
}

export const TRAM_FREIGHT_SOFT_CAP = 60;
export const TRAM_FREIGHT_SATURATION = 140;

/**
 * Headway congestion multiplier (1.0x .. 1.8x) on Cargo Tramway (`tram_avenue`) tiles
 * once per-tile freight volume exceeds the soft capacity cap (60 units/hr).
 */
export function getTramFreightHeadwayMult(load: number): number {
  if (load <= TRAM_FREIGHT_SOFT_CAP) return 1.0;
  return (
    1.0 +
    Math.min(
      0.8,
      ((load - TRAM_FREIGHT_SOFT_CAP) / (TRAM_FREIGHT_SATURATION - TRAM_FREIGHT_SOFT_CAP)) * 0.8
    )
  );
}

/**
 * Time-weighted end-to-end freight corridor Dijkstra along Complete Streets (slowed up to 3.6x by
 * traffic jams anywhere along the corridor!), dedicated Cargo Tramways (`tram_avenue`, bypassing car jams
 * with a headway soft-cap above 60 units/hr), paired Electric Ferry Piers, and capped short-range
 * e-cargo-bike last-mile bypasses on Bike Greenways and Pedestrian Plazas (up to 4 consecutive off-road
 * tiles, or 6 tiles via a Bike Hub micro-depot).
 * Used to compute `freightAccess` (factories -> buyers/border) and `goodsAccess` (factories/border -> commercial hubs).
 */
function computeFreightGraph(
  world: WorldState,
  destinations: number[],
  trafficSnapshot: Float32Array,
  maxMinutes: number = 34,
  tramLoadSnapshot?: Float32Array
): { dist: Float32Array; parent: Int32Array } {
  const { size, tiles } = world;
  const count = size * size;
  const dist = new Float32Array(count).fill(Infinity);
  const parent = new Int32Array(count).fill(-1);
  const offRoadHops = new Uint8Array(count);
  const hubBoosted = new Uint8Array(count);
  const effectiveTramLoad = tramLoadSnapshot ?? world.tramFreightLoad;
  if (destinations.length === 0) return { dist, parent };

  const isFreightLink = (idx: number) => {
    const t = tiles[idx];
    return (
      !t.flooded &&
      (t.network === 'complete_street' ||
        t.network === 'tram_avenue' ||
        Boolean(t.sharedStreet) ||
        (t.infra === 'ferry_pier' && t.powered))
    );
  };

  const isECargoLink = (idx: number) => {
    const t = tiles[idx];
    return (
      !t.flooded &&
      (t.network === 'pedestrian_plaza' ||
        t.network === 'bike_greenway' ||
        (t.infra === 'bike_hub' && t.powered))
    );
  };

  const ferryPiers: number[] = [];
  const nearBikeHub = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    if (t.flooded) continue;
    if (t.infra === 'ferry_pier' && t.powered) {
      ferryPiers.push(i);
    } else if (t.infra === 'bike_hub' && t.powered) {
      nearBikeHub[i] = 1;
      const hx = i % size;
      const hy = Math.floor(i / size);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const d = Math.abs(dx) + Math.abs(dy);
          if (d < 1 || d > 2) continue;
          const nx = hx + dx;
          const ny = hy + dy;
          if (inBounds(nx, ny, size) && isInterchangeLinkPassable(world, hx, hy, nx, ny)) {
            nearBikeHub[idxOf(nx, ny, size)] = 1;
          }
        }
      }
    }
  }

  const heap = new MinHeap();
  for (const d of destinations) {
    if (d >= 0 && d < count && !tiles[d].flooded) {
      dist[d] = 0;
      parent[d] = -1;
      offRoadHops[d] = 0;
      hubBoosted[d] = nearBikeHub[d];
      heap.push(0, d);
    }
  }

  while (heap.length > 0) {
    const { key: curDist, val: u } = heap.pop();
    if (curDist > dist[u] + 1e-4 || curDist > maxMinutes) continue;
    const uTile = tiles[u];
    const uIsFreight = isFreightLink(u);
    const uIsECargo = !uIsFreight && isECargoLink(u);
    const uHops = offRoadHops[u];
    const uHub = hubBoosted[u] || nearBikeHub[u];
    const { x, y } = coordsOf(u, size);

    // Coastal cargo barge / ferry hop between paired Ferry Piers
    if (uTile.infra === 'ferry_pier' && uTile.powered && !uTile.flooded && ferryPiers.length >= 2) {
      for (const f of ferryPiers) {
        if (f === u) continue;
        const fc = coordsOf(f, size);
        const hopCost = 2.4 + Math.hypot(fc.x - x, fc.y - y) * 0.22;
        const nd = curDist + hopCost;
        if (nd < dist[f] && nd <= maxMinutes) {
          dist[f] = nd;
          parent[f] = u;
          offRoadHops[f] = 0;
          hubBoosted[f] = nearBikeHub[f];
          heap.push(nd, f);
        }
      }
    }

    for (const [dx, dy] of CARDINAL_DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(nx, ny, size)) continue;
      const v = idxOf(nx, ny, size);
      const vTile = tiles[v];
      if (vTile.flooded) continue;

      let stepCost = Infinity;
      let nextHops = 0;
      let nextHub = nearBikeHub[v];

      if (isFreightLink(v)) {
        const jam = trafficSnapshot[v] ?? 0;
        const reloadPenalty = uIsECargo ? 0.9 : 0;
        if (vTile.network === 'tram_avenue') {
          // Dedicated light-cargo tramway bypasses car traffic, with headway soft-cap above 60 units/hr
          const sharedFriction = vTile.sharedStreet && jam >= 75 ? 1.18 : 1.0;
          const tramLoadMult = getTramFreightHeadwayMult(effectiveTramLoad?.[v] ?? 0);
          stepCost = 0.78 * sharedFriction * tramLoadMult + reloadPenalty;
        } else if (vTile.infra === 'ferry_pier') {
          stepCost = 1.0 + reloadPenalty;
        } else {
          // Surface truck freight on Complete Streets slows up to 3.6x in traffic jams!
          const jamTimeMult = 1.0 + Math.min(2.6, Math.max(0, (jam - 30) / 55) * 1.8);
          stepCost = (uIsFreight ? 1.0 : uIsECargo ? 1.0 : 0.8) * jamTimeMult + reloadPenalty;
        }
        nextHops = 0;
      } else if (
        isECargoLink(v) &&
        (uIsFreight || uIsECargo || (curDist === 0 && (uTile.zone !== 'none' || uTile.infra === 'eco_arcology')))
      ) {
        // Capped e-cargo-bike last-mile delivery & jam bypass along Bike Greenways & Pedestrian Plazas:
        // up to 4 consecutive off-road tiles (or 6 tiles when handed off via a Bike Hub micro-depot).
        const boosted = uHub || nearBikeHub[v] || vTile.infra === 'bike_hub' ? 1 : 0;
        const maxHops = boosted ? 6 : 4;
        const candHops = uIsECargo ? uHops + 1 : 1;
        if (candHops <= maxHops) {
          stepCost = vTile.network === 'pedestrian_plaza' ? 1.4 : 1.25;
          nextHops = candHops;
          nextHub = boosted;
        }
      } else if (vTile.zone !== 'none' || vTile.infra === 'eco_arcology') {
        if (uIsFreight || uIsECargo) {
          stepCost = 0.8;
          nextHops = uHops;
          nextHub = uHub;
        } else if (
          (curDist === 0 && (uTile.zone !== 'none' || uTile.infra === 'eco_arcology')) ||
          (parent[u] !== -1 && (isFreightLink(parent[u]) || isECargoLink(parent[u])))
        ) {
          // Allow 2-tile-deep blocks to send/receive last-mile freight deliveries symmetrically
          stepCost = 1.25;
          nextHops = uHops;
          nextHub = uHub;
        }
      }

      if (stepCost < Infinity) {
        const nd = curDist + stepCost;
        if (nd < dist[v] && nd <= maxMinutes) {
          dist[v] = nd;
          parent[v] = u;
          offRoadHops[v] = nextHops;
          hubBoosted[v] = nextHub;
          heap.push(nd, v);
        }
      }
    }
  }

  return { dist, parent };
}

export function computeFreightTimeGraph(
  world: WorldState,
  destinations: number[],
  trafficSnapshot: Float32Array,
  maxMinutes: number = 34,
  tramLoadSnapshot?: Float32Array
): Float32Array {
  return computeFreightGraph(world, destinations, trafficSnapshot, maxMinutes, tramLoadSnapshot).dist;
}

/** Interactive 15-minute isochrone query for a single selected/hovered tile. */
export function computeIsochrone(world: WorldState, originIdx: number): Float32Array {
  return computeMultimodalTimes(world, [originIdx], 18);
}

/** Computes local street gridlock around a tile (used to model buses stuck in car traffic). */
function localStreetTrafficAt(world: WorldState, idx: number): number {
  const { size, streetTraffic } = world;
  let peak = streetTraffic[idx] ?? 0;
  const { x, y } = coordsOf(idx, size);
  for (const [dx, dy] of CARDINAL_DIRS) {
    const nx = x + dx;
    const ny = y + dy;
    if (inBounds(nx, ny, size)) {
      const tr = streetTraffic[idxOf(nx, ny, size)] ?? 0;
      if (tr > peak) peak = tr;
    }
  }
  return peak;
}

/**
 * Computes per-tile transit access (0..100).
 * Rapid transit hubs (Tram Stop, Ferry Pier, Metro Station) unlock full 0..100 coverage (Tier 4)
 * and bypass car jams, while surface Bus Stops are affordable feeders (up to 48) that suffer
 * headway delays when their streets gridlock!
 */
function computeTransitAccess(world: WorldState): { scores: Float32Array; busDelayPct: number } {
  const { size, tiles } = world;
  const count = size * size;
  const rapidNodes: number[] = [];
  const busNodes: number[] = [];
  let delayedBuses = 0;

  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    if (!t.powered || t.flooded) continue;
    if (
      t.infra === 'tram_stop' ||
      t.infra === 'metro_station' ||
      t.infra === 'ferry_pier' ||
      t.infra === 'grand_mobility_hub'
    ) {
      rapidNodes.push(i);
    } else if (t.infra === 'bus_stop') {
      busNodes.push(i);
      if (localStreetTrafficAt(world, i) >= 55) {
        delayedBuses++;
      }
    }
  }

  const rapidTimes = computeMultimodalTimes(world, rapidNodes, 21);
  const busTimes = computeMultimodalTimes(world, busNodes, 16);
  const scores = new Float32Array(count);
  const avgBusPenalty = busNodes.length > 0 ? (delayedBuses / busNodes.length) * 0.42 : 0;

  for (let i = 0; i < count; i++) {
    const rapidScore = rapidTimes[i] < 20 ? Math.max(12, Math.min(100, (1 - rapidTimes[i] / 20) * 100)) : 0;
    const localJam = localStreetTrafficAt(world, i);
    const localBusDrag = localJam > 45 ? Math.max(0.35, 1 - ((localJam - 45) / 85) * 0.65) : 1.0;
    const busEff = Math.min(localBusDrag, 1 - avgBusPenalty);
    const busScore =
      busTimes[i] < 15 ? Math.max(8, Math.min(48, (1 - busTimes[i] / 15) * 48)) * busEff : 0;
    scores[i] = Math.max(rapidScore, busScore);
  }
  const busDelayPct = busNodes.length > 0 ? Math.round((delayedBuses / busNodes.length) * 100) : 0;
  return { scores, busDelayPct };
}

function sampleCommuteCorridors(world: WorldState): CommuteCorridor[] {
  const { size, tiles } = world;
  const corridors: CommuteCorridor[] = [];

  // 1. Sample Tram routes along contiguous tram_avenue segments
  const tramVisited = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) {
    if (tiles[i].network !== 'tram_avenue' || tramVisited[i] || tiles[i].flooded) continue;
    const path: number[] = [];
    let cur = i;
    const maxTramLen = Math.max(28, Math.floor(size * 0.75));
    while (cur >= 0 && path.length < maxTramLen) {
      tramVisited[cur] = 1;
      path.push(cur);
      const { x, y } = coordsOf(cur, size);
      let next = -1;
      for (const [dx, dy] of CARDINAL_DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(nx, ny, size)) continue;
        const nIdx = idxOf(nx, ny, size);
        if (tiles[nIdx].network === 'tram_avenue' && !tramVisited[nIdx] && !tiles[nIdx].flooded) {
          next = nIdx;
          break;
        }
      }
      cur = next;
    }
    if (path.length >= 3) {
      corridors.push({ mode: 'tram', path, intensity: 0.9 });
    }
  }

  // 2. Sample Bike Greenway & Complete Street cycling/car/walk paths
  const sampleModePaths = (
    mode: 'bike' | 'walk' | 'car',
    allowed: (idx: number) => boolean,
    maxPaths: number
  ) => {
    const visited = new Uint8Array(size * size);
    let count = 0;
    for (let i = 0; i < size * size && count < maxPaths; i += 3) {
      if (!allowed(i) || visited[i]) continue;
      const path: number[] = [];
      let cur = i;
      while (cur >= 0 && path.length < 18) {
        visited[cur] = 1;
        path.push(cur);
        const { x, y } = coordsOf(cur, size);
        let next = -1;
        for (const [dx, dy] of CARDINAL_DIRS) {
          const nx = x + dx;
          const ny = y + dy;
          if (!inBounds(nx, ny, size)) continue;
          const nIdx = idxOf(nx, ny, size);
          if (allowed(nIdx) && !visited[nIdx]) {
            next = nIdx;
            break;
          }
        }
        cur = next;
      }
      if (path.length >= 2) {
        corridors.push({ mode, path, intensity: 0.7 });
        count++;
      }
    }
  };

  sampleModePaths(
    'bike',
    (idx) =>
      !tiles[idx].flooded &&
      (tiles[idx].network === 'bike_greenway' || tiles[idx].network === 'complete_street'),
    10
  );
  sampleModePaths(
    'walk',
    (idx) =>
      !tiles[idx].flooded &&
      (tiles[idx].network === 'pedestrian_plaza' || tiles[idx].infra === 'sponge_park'),
    8
  );
  sampleModePaths(
    'car',
    (idx) => !tiles[idx].flooded && tiles[idx].network === 'complete_street',
    6
  );

  return corridors;
}

export function stepMobility(world: WorldState): void {
  const {
    size,
    tiles,
    tileTemp,
    walkScore,
    bikeScore,
    transitScore,
    reach15Min,
    customerAccess,
    reachableShoppers,
    jobAccess,
    reachableJobs,
    serviceAccess,
    freightAccess,
    workerAccess,
    goodsAccess,
    clinicAccess,
    schoolAccess,
    depotAccess,
    ordinances,
  } = world;
  const count = size * size;

  const dailySources: number[] = [];
  const jobSources: number[] = [];
  const resSources: number[] = [];
  const shopSources: number[] = [];
  const indSources: number[] = [];
  const borderFreightLinks: number[] = [];
  const parkSources: number[] = [];
  const clinicSources: number[] = [];
  const schoolSources: number[] = [];
  const depotSources: number[] = [];

  const resWeights = new Float32Array(count);
  const retailCapWeights = new Float32Array(count);
  const jobWeights = new Float32Array(count);
  const resByClass: [Float32Array, Float32Array, Float32Array] = [
    new Float32Array(count),
    new Float32Array(count),
    new Float32Array(count),
  ];
  const jobByClass: [Float32Array, Float32Array, Float32Array] = [
    new Float32Array(count),
    new Float32Array(count),
    new Float32Array(count),
  ];
  const jobCapForWorker: [Float32Array, Float32Array, Float32Array] = [
    new Float32Array(count),
    new Float32Array(count),
    new Float32Array(count),
  ];
  const resCapForJob: [Float32Array, Float32Array, Float32Array] = [
    new Float32Array(count),
    new Float32Array(count),
    new Float32Array(count),
  ];

  let edgeConnections = 0;
  const connected = { north: false, east: false, south: false, west: false };

  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    if (t.flooded) continue;

    const x = i % size;
    const y = Math.floor(i / size);
    const isEdge = x === 0 || y === 0 || x === size - 1 || y === size - 1;
    if (
      isEdge &&
      (t.network === 'tram_avenue' ||
        t.network === 'complete_street' ||
        t.network === 'bike_greenway' ||
        t.infra === 'ferry_pier')
    ) {
      edgeConnections++;
      if (y === 0) connected.north = true;
      if (x === size - 1) connected.east = true;
      if (y === size - 1) connected.south = true;
      if (x === 0) connected.west = true;
    }
    // Coastal bay Ferry Pier connects to Pelagic Isles only when its water reaches the southern map border
    if (t.infra === 'ferry_pier' && !connected.south) {
      const waterVis = new Uint8Array(count);
      const q: number[] = [];
      for (const [dx, dy] of CARDINAL_DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(nx, ny, size)) continue;
        const nIdx = idxOf(nx, ny, size);
        if (world.elevation[nIdx] === 0 && !waterVis[nIdx]) {
          waterVis[nIdx] = 1;
          q.push(nIdx);
        }
      }
      let head = 0;
      while (head < q.length) {
        const cur = q[head++];
        const cx = cur % size;
        const cy = Math.floor(cur / size);
        if (cy === size - 1) {
          connected.south = true;
          break;
        }
        for (const [dx, dy] of CARDINAL_DIRS) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (!inBounds(nx, ny, size)) continue;
          const nIdx = idxOf(nx, ny, size);
          if (world.elevation[nIdx] === 0 && !waterVis[nIdx]) {
            waterVis[nIdx] = 1;
            q.push(nIdx);
          }
        }
      }
    }

    if (
      isEdge &&
      (t.network === 'complete_street' ||
        t.network === 'tram_avenue' ||
        Boolean(t.sharedStreet) ||
        (t.infra === 'ferry_pier' && t.powered))
    ) {
      borderFreightLinks.push(i);
    }

    const effPop = effectiveTilePop(t);
    const effJobs = effectiveTileJobs(t);

    if (t.zone === 'green_res' && t.tier > 0) {
      resSources.push(i);
      resWeights[i] = effPop;
    } else if (t.zone === 'mixed_use' && t.tier > 0) {
      dailySources.push(i);
      jobSources.push(i);
      resSources.push(i);
      shopSources.push(i);
      resWeights[i] = effPop;
      retailCapWeights[i] = t.tier * 14;
      jobWeights[i] = effJobs;
    } else if (t.zone === 'commercial_hub' && t.tier > 0) {
      jobSources.push(i);
      shopSources.push(i);
      if (effPop > 0) resWeights[i] = effPop;
      retailCapWeights[i] = t.tier * 45;
      jobWeights[i] = effJobs;
    } else if (t.zone === 'eco_industry' && t.tier > 0) {
      jobSources.push(i);
      indSources.push(i);
      jobWeights[i] = effJobs;
    } else if (t.infra === 'eco_arcology') {
      dailySources.push(i);
      jobSources.push(i);
      resSources.push(i);
      shopSources.push(i);
      resWeights[i] = effPop;
      retailCapWeights[i] = 80;
      jobWeights[i] = effJobs;
    } else if (t.infra === 'sponge_park' || t.network === 'pedestrian_plaza') {
      parkSources.push(i);
    }

    if (effPop > 0) {
      if (t.infra === 'eco_arcology') {
        resByClass[0][i] = effPop * 0.3;
        resByClass[1][i] = effPop * 0.45;
        resByClass[2][i] = effPop * 0.25;
      } else {
        const wIdx = getTileWealth(t) - 1;
        resByClass[wIdx][i] = effPop;
      }
      resCapForJob[0][i] = resByClass[0][i] + resByClass[1][i] * 0.25;
      resCapForJob[1][i] = resByClass[1][i] + resByClass[0][i] * 0.15 + resByClass[2][i] * 0.2;
      resCapForJob[2][i] = resByClass[2][i] + resByClass[1][i] * 0.2;
    }
    if (effJobs > 0) {
      const [s0, s1, s2] = getTileJobClassSplit(t);
      jobByClass[0][i] = effJobs * s0;
      jobByClass[1][i] = effJobs * s1;
      jobByClass[2][i] = effJobs * s2;
      // § workers fill § (+ slight §§); §§ flex into §/§§§; §§§ executives do NOT take § shifts!
      jobCapForWorker[0][i] = jobByClass[0][i] + jobByClass[1][i] * 0.15;
      jobCapForWorker[1][i] = jobByClass[1][i] + jobByClass[0][i] * 0.35 + jobByClass[2][i] * 0.25;
      jobCapForWorker[2][i] = jobByClass[2][i] + jobByClass[1][i] * 0.2;
    }

    if (t.powered) {
      if (t.infra === 'cooling_clinic') clinicSources.push(i);
      else if (t.infra === 'civic_school') schoolSources.push(i);
      else if (t.infra === 'resilience_depot') depotSources.push(i);
    }
  }
  world.connectedNeighbors = connected;
  world.metrics.regionalConnections = Math.min(6, edgeConnections);

  const prevTraffic = new Float32Array(world.streetTraffic);
  const prevFreightTraffic = new Float32Array(world.freightTraffic);
  const graphCtx = buildMultimodalGraphCtx(world);
  const dailyTimes = computeMultimodalTimes(world, dailySources, 20, graphCtx);
  const jobTimes = computeMultimodalTimes(world, jobSources, 20, graphCtx);
  const shopTimes = computeMultimodalTimes(world, shopSources, 18, graphCtx);
  const parkTimes = computeMultimodalTimes(world, parkSources, 16, graphCtx);
  const { scores: tScore, busDelayPct } = computeTransitAccess(world);
  transitScore.set(tScore);
  world.metrics.busDelayPct = busDelayPct;

  if (!world.tramFreightLoad || world.tramFreightLoad.length !== count) {
    world.tramFreightLoad = new Float32Array(count);
  }
  const prevTramLoad = new Float32Array(world.tramFreightLoad);
  world.tramFreightLoad.fill(0);

  // --- End-to-End Corridor Freight & Goods Supply Graphs (with Cargo Tramway Headway Soft-Cap) ---
  // Factories ship to Commercial/Mixed-Use buyers OR map-edge export links along roads (slowed by jams!)
  // or Cargo Tramways (soft-capped at 60 units/hr, ramping to 1.8x headway drag at 140+ so heavy industrial
  // hubs benefit from parallel tram lines, clear streets, or Ferry splits) & Ferry Piers.
  const freightSinks = [...shopSources, ...borderFreightLinks];
  const goodsSources = [...indSources, ...borderFreightLinks];

  const tramTiles: number[] = [];
  for (let i = 0; i < count; i++) {
    if (tiles[i].network === 'tram_avenue' && !tiles[i].flooded) {
      tramTiles.push(i);
    }
  }

  if (tramTiles.length > 0 && indSources.length > 0 && freightSinks.length > 0) {
    const assignTramFreightPass = (
      tramSnap: Float32Array,
      share: number,
      targetBuf: Float32Array
    ) => {
      const fGraph = computeFreightGraph(world, freightSinks, prevTraffic, 34, tramSnap);
      for (const indIdx of indSources) {
        const vol = tiles[indIdx].tier * 8 * share;
        if (vol <= 0 || fGraph.parent[indIdx] === -1) continue;
        let cur = fGraph.parent[indIdx];
        let steps = 0;
        while (cur !== -1 && steps < 64) {
          if (tiles[cur].network === 'tram_avenue') {
            targetBuf[cur] += vol;
          }
          cur = fGraph.parent[cur];
          steps++;
        }
      }
    };

    const pass1TramBuf = new Float32Array(count);
    assignTramFreightPass(prevTramLoad, 0.5, pass1TramBuf);

    const midTramLoad = new Float32Array(count);
    for (const tIdx of tramTiles) {
      const p1Full = pass1TramBuf[tIdx] * 2.0;
      const prev = prevTramLoad[tIdx] ?? 0;
      midTramLoad[tIdx] = prev > 0 ? Math.min(160, p1Full * 0.72 + prev * 0.28) : Math.min(160, p1Full);
      world.tramFreightLoad[tIdx] += pass1TramBuf[tIdx];
    }

    assignTramFreightPass(midTramLoad, 0.5, world.tramFreightLoad);

    for (const tIdx of tramTiles) {
      const raw = world.tramFreightLoad[tIdx];
      const prev = prevTramLoad[tIdx] ?? 0;
      const blended = prev > 0 ? raw * 0.65 + prev * 0.35 : raw;
      world.tramFreightLoad[tIdx] = Math.min(160, Math.round(blended));
    }
  }

  const freightTimes = computeFreightTimeGraph(world, freightSinks, prevTraffic, 34, world.tramFreightLoad);
  const goodsTimes = computeFreightTimeGraph(world, goodsSources, prevTraffic, 32, world.tramFreightLoad);

  // --- Strictly Conserved, Capacity-Capped Class-Matched Huff-Model Allocation ---
  // Single Dijkstra pass per macro-cell + up to 3 lightweight IPF passes so saturated blocks
  // spill surplus jobs/workers/shoppers to farther districts AND emit exact O-D district flows
  // for downstream road traffic assignment!
  const workersField = new Float32Array(count);
  const workersByClass: [Float32Array, Float32Array, Float32Array] = [
    new Float32Array(count),
    new Float32Array(count),
    new Float32Array(count),
  ];
  const jobsByClass: [Float32Array, Float32Array, Float32Array] = [
    new Float32Array(count),
    new Float32Array(count),
    new Float32Array(count),
  ];

  // Destination district grid (~6x6 districts) for fast Huff-aligned car & freight routing
  const odCellSize = Math.max(5, Math.ceil(size / 6));
  const odCols = Math.ceil(size / odCellSize);
  const odCount = odCols * odCols;
  const odKeyOf = (idx: number) =>
    Math.floor(Math.floor(idx / size) / odCellSize) * odCols + Math.floor((idx % size) / odCellSize);
  const tileOD = new Map<number, Float32Array>();
  const districtTargets = new Map<number, Set<number>>();

  const ensureTileOD = (originIdx: number): Float32Array => {
    let arr = tileOD.get(originIdx);
    if (!arr) {
      arr = new Float32Array(odCount);
      tileOD.set(originIdx, arr);
    }
    return arr;
  };

  const registerDistrictTarget = (targetIdx: number): number => {
    const dKey = odKeyOf(targetIdx);
    let tSet = districtTargets.get(dKey);
    if (!tSet) {
      tSet = new Set<number>();
      districtTargets.set(dKey, tSet);
    }
    tSet.add(targetIdx);
    return dKey;
  };

  // Pre-group bucket origin sums so O-D flow recording avoids O(sources * targets) Map thrashing
  const bucketDistrictBuf = new Float32Array(odCount);
  const flushBucketFlows = (
    originSources: number[],
    weightArr: Float32Array,
    distFlow: Float32Array,
    scale: number
  ) => {
    let sumW = 0;
    for (let s = 0; s < originSources.length; s++) sumW += weightArr[originSources[s]];
    if (sumW <= 0) return;
    for (let s = 0; s < originSources.length; s++) {
      const oIdx = originSources[s];
      const frac = (weightArr[oIdx] / sumW) * scale;
      if (frac <= 0) continue;
      const arr = ensureTileOD(oIdx);
      for (let d = 0; d < odCount; d++) {
        if (distFlow[d] > 0.01) arr[d] += distFlow[d] * frac;
      }
    }
  };

  const recordShopFlowsForBucket = (originSources: number[], targets: number[], flows: Float32Array, len: number) => {
    bucketDistrictBuf.fill(0);
    const originDKey = registerDistrictTarget(originSources[0]);
    for (let s = 1; s < originSources.length; s++) registerDistrictTarget(originSources[s]);
    for (let p = 0; p < len; p++) {
      const f = flows[p];
      if (f <= 0.01) continue;
      const shopIdx = targets[p];
      const dKey = registerDistrictTarget(shopIdx);
      bucketDistrictBuf[dKey] += f;
      if (tiles[shopIdx].zone === 'commercial_hub') {
        ensureTileOD(shopIdx)[originDKey] += f * 0.55;
      }
    }
    flushBucketFlows(originSources, resWeights, bucketDistrictBuf, 0.35);
  };

  const recordWorkFlowsForBucket = (
    originSources: number[],
    targets: number[],
    flows: Float32Array,
    len: number,
    classIdx?: number
  ) => {
    bucketDistrictBuf.fill(0);
    const originDKey = registerDistrictTarget(originSources[0]);
    for (let s = 1; s < originSources.length; s++) registerDistrictTarget(originSources[s]);
    for (let p = 0; p < len; p++) {
      const f = flows[p];
      if (f <= 0.01) continue;
      const jobIdx = targets[p];
      const dKey = registerDistrictTarget(jobIdx);
      bucketDistrictBuf[dKey] += f;
      const jobZone = tiles[jobIdx].zone;
      if (jobZone === 'commercial_hub') {
        ensureTileOD(jobIdx)[originDKey] += f * 0.25;
      } else if (jobZone === 'eco_industry') {
        ensureTileOD(jobIdx)[originDKey] += f * 0.15;
      }
    }
    const origArr = classIdx !== undefined ? resByClass[classIdx] : resWeights;
    flushBucketFlows(originSources, origArr, bucketDistrictBuf, 1.0);
  };

  const shoppersField = projectConservedHuffField(
    world,
    resWeights,
    shopSources,
    retailCapWeights,
    45,
    1.2,
    SHOPPER_HUFF_DECAY,
    graphCtx,
    {
      targets: jobSources,
      capacity: jobWeights,
      defaultCap: 24,
      weightScale: 0.68,
      outsideAttr: 1.0,
      decay: WORK_COMMUTE_HUFF_DECAY,
      out: workersField,
      maxCapRatio: 0.9,
      classMatched: {
        originByClass: resByClass,
        targetCapByClass: jobCapForWorker,
        outByClass: workersByClass,
        weightScale: 0.68,
        targets: jobSources,
        outsideAttr: 0.9,
        decay: WORK_COMMUTE_HUFF_DECAY,
        maxCapRatio: 0.9,
        onFlow: recordWorkFlowsForBucket,
      },
    },
    undefined,
    1.15,
    recordShopFlowsForBucket
  );
  const jobsField = projectConservedHuffField(
    world,
    jobWeights,
    resSources,
    resWeights,
    28,
    1.0,
    WORK_COMMUTE_HUFF_DECAY,
    graphCtx,
    undefined,
    {
      originByClass: jobByClass,
      targetCapByClass: resCapForJob,
      outByClass: jobsByClass,
      weightScale: 1.0,
      targets: resSources,
      outsideAttr: 0.9,
      decay: WORK_COMMUTE_HUFF_DECAY,
      maxCapRatio: 0.85,
    },
    0.85
  );
  reachableShoppers.set(shoppersField);
  reachableJobs.set(jobsField);

  // --- Transit & Road-Network Driven Civic Service Reach ---
  // Civic buildings reach via multimodal transit & clear streets (and contract when streets gridlock!),
  // plus immediate walk-in access (<= 2.5 tiles on land) for their home block.
  const civicMult = Math.max(0.5, Math.min(1.2, (world.metrics.civicFunding ?? 100) / 100));
  const clinicMaxMin = 10 + 4.5 * civicMult; // 14.5 min at 100% funding
  const schoolMaxMin = 10 + 4.5 * civicMult;
  const depotMaxMin = 11.5 + 5.0 * civicMult;
  const clinicTimes = computeMultimodalTimes(world, clinicSources, clinicMaxMin + 1, graphCtx);
  const schoolTimes = computeMultimodalTimes(world, schoolSources, schoolMaxMin + 1, graphCtx);
  const depotTimes = computeMultimodalTimes(world, depotSources, depotMaxMin + 1, graphCtx);

  clinicAccess.fill(0);
  schoolAccess.fill(0);
  depotAccess.fill(0);

  for (let i = 0; i < count; i++) {
    if (world.elevation[i] === 0) continue;
    if (clinicTimes[i] <= clinicMaxMin) {
      clinicAccess[i] = Math.max(28, Math.min(100, (1 - clinicTimes[i] / (clinicMaxMin + 2)) * 100));
    }
    if (schoolTimes[i] <= schoolMaxMin) {
      schoolAccess[i] = Math.max(28, Math.min(100, (1 - schoolTimes[i] / (schoolMaxMin + 2)) * 100));
    }
    if (depotTimes[i] <= depotMaxMin) {
      depotAccess[i] = Math.max(28, Math.min(100, (1 - depotTimes[i] / (depotMaxMin + 2)) * 100));
    }
  }
  const paintWalkIn = (sources: number[], arr: Float32Array) => {
    for (const src of sources) {
      const sc = coordsOf(src, size);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (Math.hypot(dx, dy) > 2.5) continue;
          const nx = sc.x + dx;
          const ny = sc.y + dy;
          if (!inBounds(nx, ny, size)) continue;
          const nIdx = idxOf(nx, ny, size);
          if (world.elevation[nIdx] > 0 && arr[nIdx] < 65) {
            arr[nIdx] = 65;
          }
        }
      }
    }
  };
  paintWalkIn(clinicSources, clinicAccess);
  paintWalkIn(schoolSources, schoolAccess);
  paintWalkIn(depotSources, depotAccess);

  const ecoFreightBonus = world.tradeContracts?.eco_freight && world.connectedNeighbors?.east ? 10 : 0;
  const regionalImportBonus = borderFreightLinks.length > 0 ? 8 : 0;
  const inclusiveStaffMult = world.metrics.activeSynergies?.includes('Inclusive 15-Minute City') ? 1.08 : 1.0;

  let walkWeight = 0;
  let bikeWeight = 0;
  let transitWeight = 0;
  let carWeight = 0;
  let reachSum = 0;
  let popTileCount = 0;

  for (let i = 0; i < count; i++) {
    const { x, y } = coordsOf(i, size);
    const t = tiles[i];
    const temp = tileTemp[i];

    // Check immediate street & greenway infrastructure around tile
    let nearPlaza = 0;
    let nearBike = 0;
    let nearStreet = 0;
    let adjTraffic = prevTraffic[i] ?? 0;

    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(nx, ny, size)) continue;
        const nIdx = idxOf(nx, ny, size);
        const nt = tiles[nIdx];
        if (nt.flooded) continue;
        if (nt.network === 'pedestrian_plaza' || nt.infra === 'sponge_park') nearPlaza++;
        if (nt.network === 'bike_greenway' || nt.infra === 'bike_hub') nearBike++;
        if (nt.network === 'complete_street') nearStreet++;
        if (Math.abs(dx) + Math.abs(dy) <= 1 && prevTraffic[nIdx] > adjTraffic) {
          adjTraffic = prevTraffic[nIdx];
        }
      }
    }

    // Comfort multiplier: scorching heat hurts walk & bike
    const heatComfort = temp > 30 ? Math.max(0.28, 1 - (temp - 30) * 0.08) : 1.0;

    const dailyScore = dailyTimes[i] <= 15 ? (1 - dailyTimes[i] / 16) * 100 : 0;
    const jobScore = jobTimes[i] <= 16 ? (1 - jobTimes[i] / 17) * 100 : 0;
    const parkScore = parkTimes[i] <= 12 ? (1 - parkTimes[i] / 13) * 100 : 0;

    const wScore = Math.min(
      100,
      (dailyScore * 0.45 + parkScore * 0.35 + Math.min(nearPlaza * 10, 30)) * heatComfort
    );
    const bScore = Math.min(
      100,
      (jobScore * 0.4 +
        dailyScore * 0.3 +
        Math.min(nearBike * 14, 42) +
        (ordinances.bike_rebate ? 14 : 0)) *
        heatComfort
    );

    walkScore[i] = wScore;
    bikeScore[i] = bScore;

    // 15-Minute Reach combines daily errands, jobs, parks, and transit
    const r15 = Math.min(
      100,
      dailyScore * 0.35 + jobScore * 0.35 + parkScore * 0.15 + tScore[i] * 0.25
    );
    reach15Min[i] = r15;

    // --- Strictly Conserved Huff-Model Spatial Supply & Demand Fields ---
    // 1. Customer Footfall Supply: conserved residents captured by this shop relative to its retail scale!
    const shoppers = shoppersField[i];
    const ownCap = Math.max(28, retailCapWeights[i] || 45);
    const footfallBonus = Math.min(24, tScore[i] * 0.22 + nearPlaza * 3.5 + nearBike * 2.5);
    const jamCustomerDrag =
      adjTraffic >= 55 && tScore[i] < 48 ? Math.min(24, ((adjTraffic - 50) / 70) * 24) : 0;
    let custVal = 0;
    if (shoppers > 0.5) {
      const volScore = (shoppers / (shoppers + 20)) * 80;
      const fillRatio = shoppers / (ownCap * 0.68);
      const fillMult = 0.48 + 0.52 * Math.min(1.22, fillRatio);
      const activeFootfall = footfallBonus * Math.min(1, shoppers / 20);
      custVal = Math.max(0, Math.min(100, volScore * fillMult + activeFootfall - jamCustomerDrag));
    } else {
      custVal = Math.max(0, Math.min(22, footfallBonus * 0.35 - jamCustomerDrag));
    }
    customerAccess[i] = custVal;

    // 2. Class-Matched Job Supply: conserved jobs matching this residential block's wealth class!
    const tileW = getTileWealth(t);
    const rawJobsReach = jobsField[i];
    let effectiveJobsReach = rawJobsReach;
    if (resWeights[i] > 0 && t.infra !== 'eco_arcology') {
      const classJobs =
        tileW === 1
          ? jobsByClass[0][i] + jobsByClass[1][i] * 0.15
          : tileW === 2
            ? jobsByClass[1][i] + jobsByClass[0][i] * 0.3 + jobsByClass[2][i] * 0.25
            : jobsByClass[2][i] + jobsByClass[1][i] * 0.22;
      effectiveJobsReach = rawJobsReach * 0.42 + classJobs * 0.58;
    }
    const ownWorkers = Math.max(12, (resWeights[i] || 24) * 0.58);
    const jamJobDrag =
      adjTraffic >= 60 && tScore[i] < 48 ? Math.min(20, ((adjTraffic - 55) / 70) * 20) : 0;
    let jobVal = 0;
    if (effectiveJobsReach > 0.5) {
      const jobFillRatio = effectiveJobsReach / ownWorkers;
      const jobCovScore = (jobFillRatio / (jobFillRatio + 0.55)) * 84;
      const jobMarketDepth = Math.min(1.0, 0.72 + 0.28 * (effectiveJobsReach / (effectiveJobsReach + 10)));
      const activeTransitJob = tScore[i] * 0.18 * Math.min(1, jobFillRatio / 0.7);
      jobVal = Math.max(0, Math.min(100, jobCovScore * jobMarketDepth + activeTransitJob - jamJobDrag));
    } else {
      jobVal = Math.max(0, Math.min(18, tScore[i] * 0.18 - jamJobDrag));
    }
    jobAccess[i] = jobVal;

    // 3. End-to-End Corridor Freight Access (Factories -> Commercial buyers / Regional export links)
    const fTime = freightTimes[i];
    freightAccess[i] =
      fTime <= 28 ? Math.max(0, Math.min(100, (1 - fTime / 30) * 96 + ecoFreightBonus)) : 0;

    // 4. Conserved Class-Matched Worker Staffing Access (Residents -> Factories & workplaces)
    const workers = workersField[i];
    const ownJobs = Math.max(14, jobWeights[i] || 24);
    const jamWorkerDrag =
      adjTraffic >= 60 && tScore[i] < 48 ? Math.min(18, ((adjTraffic - 55) / 70) * 18) : 0;
    if (workers > 0.5) {
      const rawFill = Math.min(1.25, workers / (ownJobs * 0.65));
      let effectiveFill = rawFill;
      if (jobWeights[i] > 0) {
        const [s0, s1, s2] = getTileJobClassSplit(t);
        const w0 = workersByClass[0][i] + workersByClass[1][i] * 0.28;
        const w1 = workersByClass[1][i] + workersByClass[2][i] * 0.15 + workersByClass[0][i] * 0.1;
        const w2 = workersByClass[2][i] + workersByClass[1][i] * 0.22;
        const n0 = ownJobs * s0 * 0.65;
        const n1 = ownJobs * s1 * 0.65;
        const n2 = ownJobs * s2 * 0.65;
        const f0 = n0 > 0.5 ? Math.min(1.25, w0 / n0) : 1.0;
        const f1 = n1 > 0.5 ? Math.min(1.25, w1 / n1) : 1.0;
        const f2 = n2 > 0.5 ? Math.min(1.25, w2 / n2) : 1.0;
        const classFill = s0 * f0 + s1 * f1 + s2 * f2;
        // Blend clamped aggregate reach (12%) with strict class-matched staffing (88%) so an all-§§§ city starves § shifts!
        effectiveFill = (rawFill * 0.12 + classFill * 0.88) * inclusiveStaffMult;
      }
      const wCov = (effectiveFill / (effectiveFill + 0.55)) * 84;
      const wDepth = Math.min(1.0, 0.72 + 0.28 * (workers / (workers + 10)));
      const activeTransitWork = tScore[i] * 0.16 * Math.min(1, effectiveFill / 0.7);
      workerAccess[i] = Math.max(0, Math.min(100, wCov * wDepth + activeTransitWork - jamWorkerDrag));
    } else {
      workerAccess[i] = 0;
    }

    // 5. Goods Supply Access (Eco-Industry / Regional border imports -> Commercial & Mixed-Use)
    const gTime = goodsTimes[i];
    goodsAccess[i] =
      gTime <= 28 ? Math.max(0, Math.min(100, (1 - gTime / 30) * 94 + regionalImportBonus)) : 0;

    // 6. Retail + Park + Transit-Civic Service Supply serving Residential blocks
    const shopReach = shopTimes[i] <= 15 ? (1 - shopTimes[i] / 16) * 48 : 0;
    const civicBest = Math.max(clinicAccess[i], schoolAccess[i]);
    serviceAccess[i] = Math.max(
      0,
      Math.min(100, shopReach + parkScore * 0.24 + civicBest * 0.32 + (tScore[i] >= 25 ? 8 : 0))
    );

    // Contribute to citywide modal split weighted by population + jobs & social-class preferences
    const activity = t.population + t.jobs * 0.7;
    if (activity > 0) {
      reachSum += r15;
      popTileCount++;

      const isResLot = t.zone === 'green_res' || t.zone === 'mixed_use';
      const wClass = isResLot ? getTileWealth(t) : 2;

      const wUtil = Math.max(4, wScore * (wClass === 1 ? 0.82 : 0.75));
      const bUtil = Math.max(
        3,
        bScore * (ordinances.bike_rebate ? 0.92 : 0.78) * (wClass === 1 ? 1.12 : wClass === 3 ? 0.88 : 1.0)
      );
      const transitClassMult =
        wClass === 1
          ? ordinances.free_transit
            ? 1.32
            : 1.06
          : wClass === 3
            ? tScore[i] >= 48
              ? 1.05
              : 0.72
            : 1.0;
      const trUtil = Math.max(0, tScore[i] * (ordinances.free_transit ? 1.18 : 0.92) * transitClassMult);

      // Cars fill the gap when heat is brutal, streets are car-oriented, reach is low, or affluent residents lack rapid transit
      let cUtil =
        Math.max(4, 58 - r15 * 0.45) +
        (temp > 31 ? (temp - 31) * 5.5 : 0) +
        (nearStreet > 0 && nearBike === 0 && tScore[i] < 15 ? 26 : 0);
      if (wClass === 1) cUtil *= 0.74;
      else if (wClass === 3) cUtil *= 1.34;
      if (ordinances.congestion_pricing) cUtil *= 0.72;
      // Fare-Free Transit pulls real drivers out of cars when transit coverage exists (strongest for § commuters!)
      if (ordinances.free_transit && tScore[i] >= 18) {
        cUtil *= wClass === 1 ? 0.68 : 0.78;
      }

      const total = wUtil + bUtil + trUtil + cUtil;
      walkWeight += (wUtil / total) * activity;
      bikeWeight += (bUtil / total) * activity;
      transitWeight += (trUtil / total) * activity;
      carWeight += (cUtil / total) * activity;
    }
  }

  const totalAct = walkWeight + bikeWeight + transitWeight + carWeight;
  if (totalAct > 0) {
    const walkPct = Math.round((walkWeight / totalAct) * 100);
    const bikePct = Math.round((bikeWeight / totalAct) * 100);
    const transitPct = Math.round((transitWeight / totalAct) * 100);
    const carPct = Math.max(0, 100 - walkPct - bikePct - transitPct);
    world.metrics.walkPct = walkPct;
    world.metrics.bikePct = bikePct;
    world.metrics.transitPct = transitPct;
    world.metrics.carPct = carPct;
  }

  world.metrics.avgReach15Min = popTileCount > 0 ? Math.round(reachSum / popTileCount) : 0;

  // --- Per-Stop Ridership, Crowding & Per-Tile Street Congestion ---
  const fundingRatio = Math.max(0.5, Math.min(1.2, (world.metrics.transitFunding ?? 100) / 100));
  world.stopRidership.fill(0);
  world.stopCapacity.fill(0);
  world.streetTraffic.fill(0);
  world.freightTraffic.fill(0);

  const stops: number[] = [];
  const completeStreets: number[] = [];
  let hasGrandHub = false;

  for (let i = 0; i < count; i++) {
    if (tiles[i].infra === 'grand_mobility_hub' && !tiles[i].flooded && tiles[i].powered) {
      hasGrandHub = true;
    }
  }

  const grandCapMult = hasGrandHub ? 1.2 : 1.0;
  const railPactMult = world.tradeContracts?.rail_pact && world.connectedNeighbors?.west ? 1.12 : 1.0;

  for (let i = 0; i < count; i++) {
    const t = tiles[i];

    if (t.network === 'complete_street' || t.sharedStreet) {
      completeStreets.push(i);
    }
    // Bike Hubs boost adjacent stations instead of soaking up standalone transit boardings
    if (
      (t.infra === 'tram_stop' ||
        t.infra === 'metro_station' ||
        t.infra === 'bus_stop' ||
        t.infra === 'ferry_pier' ||
        t.infra === 'grand_mobility_hub') &&
      !t.flooded &&
      t.powered
    ) {
      const hasInterchange = getStationInterchangePartners(world, i).length > 0;
      const baseCap =
        t.infra === 'grand_mobility_hub'
          ? 1200
          : t.infra === 'metro_station'
            ? 780
            : t.infra === 'tram_stop'
              ? 360
              : t.infra === 'ferry_pier'
                ? 320
                : 190;
      const bonus = hasInterchange ? 130 : 0;
      // Gridlocked Bus Stops suffer bus bunching & headway collapse (up to -45% effective throughput!)
      const stopJam = t.infra === 'bus_stop' ? prevTraffic[i] ?? 0 : 0;
      const busJamCapMult = stopJam >= 55 ? Math.max(0.55, 1 - ((stopJam - 50) / 80) * 0.45) : 1.0;
      world.stopCapacity[i] = Math.round(
        (baseCap + bonus) * fundingRatio * grandCapMult * railPactMult * busJamCapMult
      );
      stops.push(i);
    }
  }

  // Distribute transit riders to nearest operational stop and collect active car trips for two-pass Wardrop routing
  const carTrips: Array<{
    idx: number;
    zone: WorldState['tiles'][number]['zone'];
    x: number;
    y: number;
    cars: number;
    flow: number;
    freightShare: number;
  }> = [];

  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    const activity = t.population + t.jobs * 0.6;
    if (activity <= 0 || t.flooded) continue;

    const { x, y } = coordsOf(i, size);

    // Transit boardings -> nearest 1-2 stops within catchment
    if (stops.length > 0 && transitScore[i] > 5) {
      const transitRiders = activity * (world.metrics.transitPct / 100) * 1.05;
      let bestStop = -1;
      let bestD = 999;
      let secondStop = -1;
      let secondD = 999;

      for (const sIdx of stops) {
        const sc = coordsOf(sIdx, size);
        const d = Math.abs(sc.x - x) + Math.abs(sc.y - y);
        if (d < bestD) {
          secondStop = bestStop;
          secondD = bestD;
          bestStop = sIdx;
          bestD = d;
        } else if (d < secondD) {
          secondStop = sIdx;
          secondD = d;
        }
      }
      if (bestStop >= 0 && bestD <= 10) {
        if (secondStop >= 0 && secondD <= 9) {
          world.stopRidership[bestStop] += transitRiders * 0.68;
          world.stopRidership[secondStop] += transitRiders * 0.32;
        } else {
          world.stopRidership[bestStop] += transitRiders;
        }
      }
    }

    if (completeStreets.length > 0) {
      const freightAdd = t.zone === 'eco_industry' ? t.tier * 6 : t.zone === 'commercial_hub' ? t.tier * 2.5 : 0;
      const localCarShare = Math.max(
        0.04,
        (world.metrics.carPct / 100) * (1.28 - reach15Min[i] / 145)
      );
      const cars = activity * localCarShare * 0.92 + freightAdd;
      const freightShare = cars > 0 ? Math.min(1, freightAdd / cars) : 0;
      carTrips.push({ idx: i, zone: t.zone, x, y, cars, flow: cars * 0.42, freightShare });
    }
  }

  // Two-pass incremental shortest-time road assignment (50% + 50% Wardrop equilibrium)
  // aligned with the converged capacity-capped, class-matched Huff O-D matrix:
  // - green_res, mixed_use & eco_arcology split car trips across the actual job & retail districts they commute/shop to
  // - commercial_hub & eco_industry distribute customer/freight trips across real shopper/buyer districts & border links
  // - Pass 1 loads 50% using prevTraffic; Pass 2 recomputes routes on midTraffic so parallel bridges/bypasses balance evenly!
  if (completeStreets.length > 0 && carTrips.length > 0) {
    // Seed multi-buyer Eco-Industry freight O-D weights across commercial hubs & regional border export links
    if (indSources.length > 0 && (shopSources.length > 0 || borderFreightLinks.length > 0)) {
      const buyerDistrictCap = new Map<number, { cap: number; anchorIdx: number; cx: number; cy: number }>();
      for (let k = 0; k < shopSources.length; k++) {
        const sIdx = shopSources[k];
        const dKey = odKeyOf(sIdx);
        const cap = Math.max(20, retailCapWeights[sIdx] || 40);
        const prev = buyerDistrictCap.get(dKey);
        if (!prev) {
          buyerDistrictCap.set(dKey, { cap, anchorIdx: sIdx, cx: sIdx % size, cy: Math.floor(sIdx / size) });
        } else {
          prev.cap += cap;
        }
        let tSet = districtTargets.get(dKey);
        if (!tSet) {
          tSet = new Set<number>();
          districtTargets.set(dKey, tSet);
        }
        tSet.add(sIdx);
      }
      for (let k = 0; k < borderFreightLinks.length; k++) {
        const bIdx = borderFreightLinks[k];
        const dKey = odKeyOf(bIdx);
        const prev = buyerDistrictCap.get(dKey);
        if (!prev) {
          buyerDistrictCap.set(dKey, { cap: 75, anchorIdx: bIdx, cx: bIdx % size, cy: Math.floor(bIdx / size) });
        } else {
          prev.cap += 75;
        }
        let tSet = districtTargets.get(dKey);
        if (!tSet) {
          tSet = new Set<number>();
          districtTargets.set(dKey, tSet);
        }
        tSet.add(bIdx);
      }

      for (let m = 0; m < indSources.length; m++) {
        const indIdx = indSources[m];
        const ix = indIdx % size;
        const iy = Math.floor(indIdx / size);
        const od = ensureTileOD(indIdx);
        for (const [dKey, info] of buyerDistrictCap.entries()) {
          const d = Math.abs(info.cx - ix) + Math.abs(info.cy - iy);
          if (d > size * 0.95) continue;
          od[dKey] += (info.cap / Math.pow(d + 4, 1.15)) * 1.4;
        }
      }
    }

    // Build normalized per-origin legs (top 4 destination districts per tile, capped to top 12 districts citywide)
    const rawDistrictVol = new Map<number, number>();
    const rawLegsByOrigin = new Map<number, Array<{ dKey: number; legFlow: number; freightShare: number }>>();

    for (const trip of carTrips) {
      const od = tileOD.get(trip.idx);
      if (!od) continue;
      let totalW = 0;
      for (let d = 0; d < odCount; d++) totalW += od[d];
      if (totalW <= 0) continue;

      const pairs: Array<[number, number]> = [];
      const minW = totalW * 0.05;
      for (let d = 0; d < odCount; d++) {
        if (od[d] >= minW) pairs.push([d, od[d]]);
      }
      if (pairs.length === 0) continue;
      pairs.sort((a, b) => b[1] - a[1]);
      const sorted = pairs.length > 4 ? pairs.slice(0, 4) : pairs;

      let topSum = 0;
      for (let k = 0; k < sorted.length; k++) topSum += sorted[k][1];
      const legs: Array<{ dKey: number; legFlow: number; freightShare: number }> = [];
      for (let k = 0; k < sorted.length; k++) {
        const [dKey, w] = sorted[k];
        const legFlow = trip.flow * (w / topSum);
        legs.push({ dKey, legFlow, freightShare: trip.freightShare });
        rawDistrictVol.set(dKey, (rawDistrictVol.get(dKey) ?? 0) + legFlow);
      }
      rawLegsByOrigin.set(trip.idx, legs);
    }

    const MAX_OD_DISTRICTS = 12;
    const keptDistricts = new Set<number>(
      Array.from(rawDistrictVol.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_OD_DISTRICTS)
        .map(([dKey]) => dKey)
    );
    const keptList = Array.from(keptDistricts);
    const remapDistrict = (dKey: number): number => {
      if (keptDistricts.has(dKey) || keptList.length === 0) return dKey;
      const dx = dKey % odCols;
      const dy = Math.floor(dKey / odCols);
      let best = keptList[0];
      let bestDist = Infinity;
      for (let k = 0; k < keptList.length; k++) {
        const kd = keptList[k];
        const dist = Math.abs((kd % odCols) - dx) + Math.abs(Math.floor(kd / odCols) - dy);
        if (dist < bestDist) {
          bestDist = dist;
          best = kd;
        }
      }
      return best;
    };

    const legsByDistrict = new Map<number, Array<{ originIdx: number; legFlow: number; freightShare: number }>>();
    for (const [originIdx, legs] of rawLegsByOrigin.entries()) {
      for (let k = 0; k < legs.length; k++) {
        const targetKey = remapDistrict(legs[k].dKey);
        if (!districtTargets.has(targetKey)) continue;
        let arr = legsByDistrict.get(targetKey);
        if (!arr) {
          arr = [];
          legsByDistrict.set(targetKey, arr);
        }
        arr.push({ originIdx, legFlow: legs[k].legFlow, freightShare: legs[k].freightShare });
      }
    }

    // Park & Ride hubs: road-accessible rapid transit stops (>= 2 rapid stops citywide)
    // intercept outer suburban cars before they clog downtown streets & bridges!
    const parkRideStations: number[] = [];
    const districtHasRapidTransit = new Set<number>();
    const rapidStops: number[] = [];
    for (let s = 0; s < stops.length; s++) {
      const sIdx = stops[s];
      const st = tiles[sIdx];
      if (
        !st.powered ||
        st.flooded ||
        (st.infra !== 'metro_station' &&
          st.infra !== 'ferry_pier' &&
          st.infra !== 'tram_stop' &&
          st.infra !== 'grand_mobility_hub')
      ) {
        continue;
      }
      rapidStops.push(sIdx);
      districtHasRapidTransit.add(odKeyOf(sIdx));
      const sx = sIdx % size;
      const sy = Math.floor(sIdx / size);
      // Mark neighboring district if station sits near a district seam (within 2 tiles)
      for (const [dx, dy] of CARDINAL_DIRS) {
        const nx = sx + dx * 2;
        const ny = sy + dy * 2;
        if (inBounds(nx, ny, size)) districtHasRapidTransit.add(odKeyOf(idxOf(nx, ny, size)));
      }
      const roadAccessible =
        st.network === 'complete_street' ||
        Boolean(st.sharedStreet) ||
        CARDINAL_DIRS.some(([dx, dy]) => {
          const nx = sx + dx;
          const ny = sy + dy;
          if (!inBounds(nx, ny, size)) return false;
          const nt = tiles[idxOf(nx, ny, size)];
          return !nt.flooded && (nt.network === 'complete_street' || Boolean(nt.sharedStreet));
        });
      if (roadAccessible) {
        parkRideStations.push(sIdx);
      }
    }
    const canParkRide = rapidStops.length >= 2 && parkRideStations.length >= 1;
    const parkRideBoardings = new Float32Array(count);
    let totalParkRide = 0;

    const traceRoadFlow = (
      parent: Int32Array,
      originIdx: number,
      flowAmt: number,
      maxRouteSteps: number,
      targetBuf: Float32Array,
      freightFlowAmt = 0,
      freightBuf?: Float32Array
    ): { hitRoad: boolean; endIdx: number } => {
      let cur = parent[originIdx];
      let last = originIdx;
      let steps = 0;
      let hitRoad = false;
      while (cur !== -1 && steps < maxRouteSteps) {
        last = cur;
        const ct = tiles[cur];
        if (ct.network === 'complete_street' || ct.sharedStreet) {
          targetBuf[cur] += flowAmt;
          if (freightBuf && freightFlowAmt > 0) {
            freightBuf[cur] += freightFlowAmt;
          }
          hitRoad = true;
        }
        cur = parent[cur];
        steps++;
      }
      return { hitRoad, endIdx: last };
    };

    const routeCarPass = (
      trafficSnapshot: Float32Array,
      share: number,
      targetBuf: Float32Array,
      freightTargetBuf: Float32Array
    ) => {
      const roadMaxMin = Math.max(48, Math.round(size * 0.95));
      const roadSecMin = Math.max(44, Math.round(size * 0.85));
      const maxRouteSteps = Math.max(36, size);
      const routedOrigin = new Uint8Array(count);
      const prGraph = canParkRide
        ? computeRoadTimeGraph(world, parkRideStations, trafficSnapshot, roadMaxMin)
        : null;

      // Primary pass: route every origin along shortest-time roads to its converged Huff O-D destination districts
      for (const [dKey, legs] of legsByDistrict.entries()) {
        const targetSet = districtTargets.get(dKey);
        if (!targetSet || targetSet.size === 0) continue;
        const { dist: directDist, parent } = computeRoadTimeGraph(
          world,
          Array.from(targetSet),
          trafficSnapshot,
          roadMaxMin
        );
        const destHasTransit = districtHasRapidTransit.has(dKey);
        for (let l = 0; l < legs.length; l++) {
          const { originIdx, legFlow, freightShare } = legs[l];
          const ot = tiles[originIdx];
          const isCommuterOrigin =
            ot.zone === 'green_res' || ot.zone === 'mixed_use' || ot.infra === 'eco_arcology';

          // Park & Ride interception: suburban commuters drive to an edge transit hub & finish by rapid transit
          const dTime = directDist[originIdx];
          const prTime = prGraph ? prGraph.dist[originIdx] : Infinity;
          if (
            prGraph &&
            isCommuterOrigin &&
            destHasTransit &&
            Number.isFinite(dTime) &&
            dTime >= 8.0 &&
            prTime < dTime - 4.0
          ) {
            const savedMin = dTime - prTime;
            const prShare = Math.min(
              0.72,
              0.42 +
                Math.min(0.22, (savedMin - 4) * 0.025) +
                (world.ordinances.congestion_pricing ? 0.08 : 0)
            );
            const prRes = traceRoadFlow(
              prGraph.parent,
              originIdx,
              legFlow * prShare * share,
              maxRouteSteps,
              targetBuf
            );
            const dirRes = traceRoadFlow(
              parent,
              originIdx,
              legFlow * (1 - prShare) * share,
              maxRouteSteps,
              targetBuf
            );
            if (prRes.hitRoad || dirRes.hitRoad) routedOrigin[originIdx] = 1;
            const prRiders = legFlow * prShare * share * 1.45;
            if (prRes.endIdx >= 0 && prRes.endIdx < count && world.stopCapacity[prRes.endIdx] > 0) {
              parkRideBoardings[prRes.endIdx] += prRiders;
              totalParkRide += prRiders;
            }
            continue;
          }

          const res = traceRoadFlow(
            parent,
            originIdx,
            legFlow * share,
            maxRouteSteps,
            targetBuf,
            legFlow * freightShare * share,
            freightTargetBuf
          );
          if (res.hitRoad) routedOrigin[originIdx] = 1;
        }
      }

      // Fallback for outer car-sprawl suburbs (>18m beyond Huff cutoff) or unrouted lots
      let roadJobGraph: { dist: Float32Array; parent: Int32Array } | null = null;
      let roadShopGraph: { dist: Float32Array; parent: Int32Array } | null = null;
      let roadResGraph: { dist: Float32Array; parent: Int32Array } | null = null;
      let builtFallbacks = false;

      for (const trip of carTrips) {
        const { idx: i, zone, x, y, cars, flow, freightShare } = trip;
        if (routedOrigin[i]) continue;

        if (!builtFallbacks) {
          builtFallbacks = true;
          roadJobGraph =
            jobSources.length > 0 ? computeRoadTimeGraph(world, jobSources, trafficSnapshot, roadMaxMin) : null;
          roadShopGraph =
            shopSources.length > 0 ? computeRoadTimeGraph(world, shopSources, trafficSnapshot, roadSecMin) : null;
          roadResGraph =
            resSources.length > 0 ? computeRoadTimeGraph(world, resSources, trafficSnapshot, roadSecMin) : null;
        }

        const isCommuterOrigin =
          zone === 'green_res' || zone === 'mixed_use' || tiles[i].infra === 'eco_arcology';
        let parentMap: Int32Array | null = null;
        let directTime = Infinity;
        if (isCommuterOrigin && roadJobGraph && roadJobGraph.parent[i] !== -1) {
          parentMap = roadJobGraph.parent;
          directTime = roadJobGraph.dist[i];
        } else if (zone === 'eco_industry') {
          if (roadShopGraph && roadShopGraph.parent[i] !== -1) parentMap = roadShopGraph.parent;
          else if (roadResGraph && roadResGraph.parent[i] !== -1) parentMap = roadResGraph.parent;
        } else if (zone === 'commercial_hub' && roadResGraph && roadResGraph.parent[i] !== -1) {
          parentMap = roadResGraph.parent;
        }

        let routedTiles = 0;
        if (parentMap) {
          // Outer-suburb Park & Ride interception when driving past a rapid transit hub toward jobs
          const prTime = prGraph ? prGraph.dist[i] : Infinity;
          if (
            prGraph &&
            isCommuterOrigin &&
            Number.isFinite(directTime) &&
            directTime >= 9.0 &&
            prTime < directTime - 4.0
          ) {
            const prShare = Math.min(
              0.72,
              0.42 +
                Math.min(0.22, (directTime - prTime - 4) * 0.025) +
                (world.ordinances.congestion_pricing ? 0.08 : 0)
            );
            const prRes = traceRoadFlow(
              prGraph.parent,
              i,
              flow * prShare * share,
              maxRouteSteps,
              targetBuf
            );
            const dirRes = traceRoadFlow(
              parentMap,
              i,
              flow * (1 - prShare) * share,
              maxRouteSteps,
              targetBuf
            );
            if (prRes.hitRoad || dirRes.hitRoad) routedTiles = 1;
            const prRiders = flow * prShare * share * 1.45;
            if (prRes.endIdx >= 0 && prRes.endIdx < count && world.stopCapacity[prRes.endIdx] > 0) {
              parkRideBoardings[prRes.endIdx] += prRiders;
              totalParkRide += prRiders;
            }
          } else {
            const res = traceRoadFlow(
              parentMap,
              i,
              flow * share,
              maxRouteSteps,
              targetBuf,
              flow * freightShare * share,
              freightTargetBuf
            );
            if (res.hitRoad) routedTiles = 1;
          }
        }

        if (routedTiles === 0) {
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const dist = Math.abs(dx) + Math.abs(dy);
              if (dist === 0 || dist > 2) continue;
              const nx = x + dx;
              const ny = y + dy;
              if (!inBounds(nx, ny, size)) continue;
              const nIdx = idxOf(nx, ny, size);
              if (tiles[nIdx].network === 'complete_street' || tiles[nIdx].sharedStreet) {
                const spill = ((cars * (3 - dist)) / 4.2) * share;
                targetBuf[nIdx] += spill;
                if (freightShare > 0) freightTargetBuf[nIdx] += spill * freightShare;
              }
            }
          }
        }
      }
    };

    const pass1Buf = new Float32Array(count);
    const pass1FreightBuf = new Float32Array(count);
    routeCarPass(prevTraffic, 0.5, pass1Buf, pass1FreightBuf);

    // Build mid-tick congestion estimate reflecting Pass 1 choices (projected to full-load scale)
    const midTraffic = new Float32Array(count);
    for (const stIdx of completeStreets) {
      const p1Full = pass1Buf[stIdx] * 2.0;
      const prev = prevTraffic[stIdx] ?? 0;
      midTraffic[stIdx] = prev > 0 ? Math.min(160, p1Full * 0.72 + prev * 0.28) : Math.min(160, p1Full);
      world.streetTraffic[stIdx] += pass1Buf[stIdx];
      world.freightTraffic[stIdx] += pass1FreightBuf[stIdx];
    }

    routeCarPass(midTraffic, 0.5, world.streetTraffic, world.freightTraffic);

    // Add Park & Ride boardings into edge station ridership so hubs reflect real suburban transfer load
    for (let s = 0; s < parkRideStations.length; s++) {
      const sIdx = parkRideStations[s];
      if (parkRideBoardings[sIdx] > 0) {
        world.stopRidership[sIdx] += parkRideBoardings[sIdx];
      }
    }
    world.metrics.parkRideTrips = Math.round(totalParkRide);
  } else {
    world.metrics.parkRideTrips = 0;
  }

  // Cross-bay Electric Ferry ridership: when >= 2 operational Ferry Piers exist, commuters
  // ride electric water-taxis across the bay linking waterfront districts & islands
  const activeFerryPiers = stops.filter((sIdx) => tiles[sIdx].infra === 'ferry_pier');
  if (activeFerryPiers.length >= 2) {
    for (const pIdx of activeFerryPiers) {
      const pc = coordsOf(pIdx, size);
      let nearActivity = 0;
      for (let i = 0; i < count; i++) {
        const act = tiles[i].population + tiles[i].jobs * 0.7;
        if (act <= 0 || tiles[i].flooded) continue;
        const ic = coordsOf(i, size);
        const d = Math.abs(ic.x - pc.x) + Math.abs(ic.y - pc.y);
        if (d <= 8) nearActivity += act * (1 - d / 11);
      }
      const ferryBoardings = Math.max(
        world.metrics.population >= 60 ? 18 : 0,
        nearActivity * 0.34 * fundingRatio
      );
      world.stopRidership[pIdx] += ferryBoardings;
      const partnerShare = (ferryBoardings * 0.55) / (activeFerryPiers.length - 1);
      for (const otherIdx of activeFerryPiers) {
        if (otherIdx !== pIdx) {
          world.stopRidership[otherIdx] += partnerShare;
        }
      }
    }
  }

  let crowdedStops = 0;
  let totalOverload = 0;
  for (const sIdx of stops) {
    world.stopRidership[sIdx] = Math.round(world.stopRidership[sIdx]);
    if (world.stopCapacity[sIdx] > 0 && world.stopRidership[sIdx] > world.stopCapacity[sIdx]) {
      crowdedStops++;
      const overload = Math.min(
        1.0,
        (world.stopRidership[sIdx] - world.stopCapacity[sIdx]) / world.stopCapacity[sIdx]
      );
      totalOverload += overload;

      // Overcrowded transit stops spill frustrated riders back onto nearby streets & drag local transit quality
      const sc = coordsOf(sIdx, size);
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const dist = Math.abs(dx) + Math.abs(dy);
          if (dist > 3) continue;
          const nx = sc.x + dx;
          const ny = sc.y + dy;
          if (!inBounds(nx, ny, size)) continue;
          const nIdx = idxOf(nx, ny, size);
          if (tiles[nIdx].network === 'complete_street' || tiles[nIdx].sharedStreet) {
            world.streetTraffic[nIdx] += overload * 48 * (1 - dist / 4);
          }
          if (transitScore[nIdx] > 0) {
            transitScore[nIdx] *= 1 - overload * 0.28 * (1 - dist / 4.5);
          }
        }
      }
    }
  }

  // Citywide modal spillover when stops are chronically overcrowded -> pushes riders back into cars
  if (crowdedStops > 0 && world.metrics.transitPct > 2) {
    const shift = Math.min(
      world.metrics.transitPct - 2,
      Math.min(10, Math.round(totalOverload * 6 + crowdedStops * 1.5))
    );
    world.metrics.transitPct -= shift;
    world.metrics.carPct += shift;
  }

  let congestedStreets = 0;
  let trafficSum = 0;
  for (const stIdx of completeStreets) {
    // Gentle temporal smoothing prevents parallel-route ping-ponging while preserving rapid jam relief
    const raw = world.streetTraffic[stIdx];
    const prev = prevTraffic[stIdx] ?? 0;
    const blended = prev > 0 ? raw * 0.65 + prev * 0.35 : raw;
    world.streetTraffic[stIdx] = Math.min(160, Math.round(blended));
    const rawFreight = world.freightTraffic[stIdx];
    const prevFreight = prevFreightTraffic[stIdx] ?? 0;
    const blendedFreight = prevFreight > 0 ? rawFreight * 0.65 + prevFreight * 0.35 : rawFreight;
    world.freightTraffic[stIdx] = Math.min(world.streetTraffic[stIdx], Math.round(blendedFreight));
    trafficSum += world.streetTraffic[stIdx];
    if (world.streetTraffic[stIdx] >= 75) {
      congestedStreets++;
    }
  }

  world.metrics.crowdedStops = crowdedStops;
  world.metrics.congestedStreets = congestedStreets;
  world.metrics.avgStreetTraffic =
    completeStreets.length > 0 ? Math.round(trafficSum / completeStreets.length) : 0;

  // Refresh visual commute corridors every few ticks or if empty
  if (world.clock.tick % 4 === 0 || world.corridors.length === 0) {
    world.corridors = sampleCommuteCorridors(world);
  }
}

function reconstructPath(parent: Int32Array, originIdx: number, destIdx: number): number[] {
  const path: number[] = [];
  let cur = destIdx;
  let guard = 0;
  while (cur !== -1 && guard < 120) {
    path.push(cur);
    if (cur === originIdx) break;
    cur = parent[cur];
    guard++;
  }
  if (path[path.length - 1] !== originIdx) return [];
  path.reverse();
  return path;
}

function classifyRouteMode(world: WorldState, path: number[], busCorridor?: Uint8Array): CommuteMode {
  if (path.length <= 1) return 'walk';
  const { tiles, tileTemp, streetTraffic } = world;
  let metroCount = 0;
  let ferryCount = 0;
  let tramCount = 0;
  let busStopCount = 0;
  let busCorridorCount = 0;
  let bikeCount = 0;
  let streetCount = 0;
  let plazaCount = 0;
  let peakStreetTraffic = 0;
  let avgTemp = 0;

  for (const idx of path) {
    const t = tiles[idx];
    avgTemp += tileTemp[idx];
    if (t.infra === 'metro_station') metroCount++;
    if (t.infra === 'ferry_pier') ferryCount++;
    if (t.network === 'tram_avenue') tramCount++;
    if (t.infra === 'bus_stop' && t.powered && !t.flooded) busStopCount++;
    if (busCorridor && busCorridor[idx] === 1) busCorridorCount++;
    if (t.network === 'bike_greenway' || t.sharedBike || t.infra === 'bike_hub') bikeCount++;
    if (t.network === 'complete_street' || t.sharedStreet) {
      streetCount++;
      const tr = streetTraffic[idx] ?? 0;
      if (tr > peakStreetTraffic) peakStreetTraffic = tr;
    }
    if (t.network === 'pedestrian_plaza' || t.infra === 'sponge_park') plazaCount++;
  }
  avgTemp /= path.length;

  if (ferryCount >= 2) return 'ferry';
  if (metroCount >= 2) return 'metro';
  if (tramCount >= 2) return 'tram';
  if (busStopCount >= 2 || (busStopCount >= 1 && busCorridorCount >= 2)) return 'bus';
  if (bikeCount >= 1) return 'bike';
  if (
    busCorridorCount >= 3 &&
    path.length >= 4 &&
    (busStopCount >= 1 || (world.metrics.transitPct >= world.metrics.carPct && peakStreetTraffic < 25))
  ) {
    return 'bus';
  }
  if (path.length <= 4 && plazaCount > 0 && peakStreetTraffic < 20) return 'walk';
  if (
    streetCount >= 2 &&
    (peakStreetTraffic >= 12 || avgTemp > 30.5 || path.length > 6 || world.metrics.carPct >= 18)
  ) {
    return 'car';
  }
  if (path.length <= 5 && (plazaCount > 0 || avgTemp <= 31)) return 'walk';
  return path.length <= 6 ? 'walk' : 'bike';
}

function extractRouteLegs(
  world: WorldState,
  path: number[],
  primaryMode: CommuteMode,
  purpose?: 'commute' | 'shopper' | 'freight',
  busCorridor?: Uint8Array
): string[] {
  const { tiles, size } = world;
  if (path.length <= 1) return [purpose === 'freight' ? 'Truck' : 'Walk'];

  const raw: string[] = [];
  const pushLeg = (label: string) => {
    if (raw.length === 0 || raw[raw.length - 1] !== label) raw.push(label);
  };

  if (purpose === 'freight' || primaryMode === 'freight') {
    for (let k = 1; k < path.length; k++) {
      const uIdx = path[k - 1];
      const vIdx = path[k];
      const u = tiles[uIdx];
      const v = tiles[vIdx];
      const dist =
        Math.abs((uIdx % size) - (vIdx % size)) + Math.abs(Math.floor(uIdx / size) - Math.floor(vIdx / size));
      if (u.infra === 'ferry_pier' && v.infra === 'ferry_pier' && dist > 1) {
        pushLeg('Cargo Ferry');
      } else if (v.network === 'tram_avenue' || (u.network === 'tram_avenue' && v.zone !== 'none')) {
        pushLeg('Cargo Tram');
      } else if (v.network === 'complete_street' || v.sharedStreet) {
        pushLeg('Truck');
      } else if (
        v.network === 'bike_greenway' ||
        v.network === 'pedestrian_plaza' ||
        v.infra === 'bike_hub'
      ) {
        pushLeg('E-Cargo');
      }
    }
    return raw.length > 0 ? raw : ['Truck'];
  }

  let streetRun = 0;
  let hasRapidTransit = false;
  for (let k = 1; k < path.length; k++) {
    const u = tiles[path[k - 1]];
    const v = tiles[path[k]];
    const dist =
      Math.abs((path[k - 1] % size) - (path[k] % size)) +
      Math.abs(Math.floor(path[k - 1] / size) - Math.floor(path[k] / size));
    if (
      (u.infra === 'metro_station' && v.infra === 'metro_station' && dist > 1) ||
      (u.infra === 'ferry_pier' && v.infra === 'ferry_pier' && dist > 1) ||
      (u.network === 'tram_avenue' && v.network === 'tram_avenue')
    ) {
      hasRapidTransit = true;
      break;
    }
  }

  if (primaryMode === 'car' && !hasRapidTransit) {
    return ['Car'];
  }

  const flushStreetRun = () => {
    if (streetRun <= 0) return;
    if (primaryMode === 'car' || (hasRapidTransit && streetRun >= 3)) {
      pushLeg('Car');
    } else {
      pushLeg('Walk');
    }
    streetRun = 0;
  };

  for (let k = 1; k < path.length; k++) {
    const uIdx = path[k - 1];
    const vIdx = path[k];
    const u = tiles[uIdx];
    const v = tiles[vIdx];
    const dist =
      Math.abs((uIdx % size) - (vIdx % size)) + Math.abs(Math.floor(uIdx / size) - Math.floor(vIdx / size));

    if (u.infra === 'metro_station' && v.infra === 'metro_station' && dist > 1) {
      flushStreetRun();
      pushLeg('Metro');
    } else if (u.infra === 'ferry_pier' && v.infra === 'ferry_pier' && dist > 1) {
      flushStreetRun();
      pushLeg('Ferry');
    } else if (u.network === 'tram_avenue' && v.network === 'tram_avenue') {
      flushStreetRun();
      pushLeg('Tram');
    } else if (
      (busCorridor && busCorridor[vIdx] === 1 && (busCorridor[uIdx] === 1 || u.infra === 'bus_stop')) ||
      (v.infra === 'bus_stop' && v.powered && !v.flooded && primaryMode === 'bus')
    ) {
      flushStreetRun();
      pushLeg('Bus');
    } else if (v.network === 'bike_greenway' || v.sharedBike || v.infra === 'bike_hub') {
      flushStreetRun();
      pushLeg('Bike');
    } else if (v.network === 'complete_street') {
      streetRun++;
    } else if (v.network === 'pedestrian_plaza' || v.infra === 'sponge_park') {
      flushStreetRun();
      pushLeg('Walk');
    } else {
      flushStreetRun();
    }
  }
  flushStreetRun();

  const trimmed = raw.length >= 2 ? raw.filter((l) => l !== 'Walk') : raw;
  const deduped: string[] = [];
  for (const leg of trimmed) {
    if (deduped.length === 0 || deduped[deduped.length - 1] !== leg) deduped.push(leg);
  }
  const finalLegs = deduped.length > 0 ? deduped : raw;
  if (finalLegs.length > 0) return finalLegs;

  const fallbackLabel: Record<CommuteMode, string> = {
    walk: 'Walk',
    bike: 'Bike',
    bus: 'Bus',
    tram: 'Tram',
    metro: 'Metro',
    ferry: 'Ferry',
    car: 'Car',
    freight: 'Truck',
  };
  return [fallbackLabel[primaryMode]];
}

export function isTileOnBusCorridor(world: WorldState, idx: number): boolean {
  if (idx < 0 || idx >= world.tiles.length) return false;
  return findBusCorridorTiles(world)[idx] === 1;
}

/**
 * Classic SimCity 4-inspired Route Query: given any clicked tile (home, mixed-use, job hub,
 * transit station, bike hub, or street), computes concrete commute routes with exact tile paths
 * and rider counts by mode for 3D flow arrow rendering and Tile Inspector display.
 */
export function queryTileRoutes(world: WorldState, originIdx: number): RouteQueryResult {
  const empty: RouteQueryResult = {
    originIdx,
    kind: 'empty',
    totalTrips: 0,
    byMode: { walk: 0, bike: 0, bus: 0, tram: 0, metro: 0, ferry: 0, car: 0, freight: 0 },
    routes: [],
  };
  if (originIdx < 0 || originIdx >= world.tiles.length) return empty;

  const { tiles, size } = world;
  const originTile = tiles[originIdx];
  if (originTile.flooded) {
    return { ...empty, summary: 'Tile is flooded — routes suspended' };
  }
  const routes: CommuteRoute[] = [];
  let summary: string | undefined;

  const isStation =
    originTile.infra === 'tram_stop' ||
    originTile.infra === 'metro_station' ||
    originTile.infra === 'bus_stop' ||
    originTile.infra === 'ferry_pier' ||
    originTile.infra === 'grand_mobility_hub' ||
    originTile.infra === 'bike_hub';
  const isCommercial = originTile.zone === 'commercial_hub' && originTile.tier > 0;
  const isIndustry = originTile.zone === 'eco_industry' && originTile.tier > 0;
  const isResOrigin = !isCommercial && !isIndustry && originTile.population > 0;
  const isJobOnly = !isCommercial && !isIndustry && originTile.jobs > 0 && originTile.population === 0;
  const isStreet = originTile.network !== 'none' && !isStation;

  if (!isStation && !isCommercial && !isIndustry && !isResOrigin && !isJobOnly && !isStreet) {
    return empty;
  }

  const invShopHuff = (d: number) => huffDecayWeight(d, SHOPPER_HUFF_DECAY);
  const invWorkHuff = (d: number) => huffDecayWeight(d, WORK_COMMUTE_HUFF_DECAY);
  const invHuff = invShopHuff;
  const busCorridor = findBusCorridorTiles(world);
  const { dist, parent } = computeMultimodalGraph(world, [originIdx], 22);
  const oc = coordsOf(originIdx, size);

  const nearbyRoadTrafficAt = (idx: number, maxDist: number = 2): number => {
    const tx = idx % size;
    const ty = Math.floor(idx / size);
    let peak = world.streetTraffic[idx] ?? 0;
    for (let dy = -maxDist; dy <= maxDist; dy++) {
      for (let dx = -maxDist; dx <= maxDist; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > maxDist) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (!inBounds(nx, ny, size)) continue;
        const tr = world.streetTraffic[idxOf(nx, ny, size)] ?? 0;
        if (tr > peak) peak = tr;
      }
    }
    return peak;
  };

  // In a shortest-path tree rooted at rootIdx, two nodes u and v form a simple, zero-U-turn
  // through-path across rootIdx iff they belong to distinct child subtrees (branch[u] !== branch[v]).
  const computeBranchRoots = (treeParent: Int32Array, rootIdx: number): Int32Array => {
    const branch = new Int32Array(treeParent.length).fill(-1);
    for (let i = 0; i < treeParent.length; i++) {
      if (i === rootIdx || treeParent[i] === -1) continue;
      let cur = i;
      let guard = 0;
      while (cur !== -1 && treeParent[cur] !== rootIdx && guard < 256) {
        if (branch[cur] !== -1) {
          cur = branch[cur];
          break;
        }
        cur = treeParent[cur];
        guard++;
      }
      if (cur !== -1 && cur !== rootIdx && treeParent[cur] === rootIdx) {
        branch[i] = cur;
      }
    }
    return branch;
  };

  const isBorderFreight = (idx: number) => {
    const x = idx % size;
    const y = Math.floor(idx / size);
    const isEdge = x === 0 || y === 0 || x === size - 1 || y === size - 1;
    if (!isEdge) return false;
    const t = tiles[idx];
    return (
      !t.flooded &&
      (t.network === 'complete_street' ||
        t.network === 'tram_avenue' ||
        Boolean(t.sharedStreet) ||
        (t.infra === 'ferry_pier' && t.powered))
    );
  };

  if (isCommercial) {
    // Commercial Hub: incoming conserved Shoppers + staffed Workers (Huff-weighted) + incoming Freight Goods!
    const conservedShoppers = Math.round(world.reachableShoppers[originIdx] ?? 0);
    const workerRatio = Math.min(1.0, (world.workerAccess[originIdx] ?? 0) / 70);
    const staffedWorkers = Math.round(originTile.jobs * workerRatio);
    const totalPeople = conservedShoppers + staffedWorkers;

    const candidates: Array<{ idx: number; score: number; mins: number }> = [];
    if (totalPeople > 0) {
      for (let i = 0; i < tiles.length; i++) {
        if (i === originIdx || dist[i] >= 18 || !Number.isFinite(dist[i])) continue;
        const pop = effectiveTilePop(tiles[i]);
        if (pop > 0) {
          candidates.push({ idx: i, score: pop * invHuff(dist[i]), mins: dist[i] });
        }
      }
      candidates.sort((a, b) => b.score - a.score);
      const chosen = candidates.slice(0, 4);
      const scoreSum = chosen.reduce((acc, c) => acc + c.score, 0) || 1;

      for (const c of chosen) {
        const revPath = reconstructPath(parent, originIdx, c.idx);
        if (revPath.length < 2) continue;
        revPath.reverse(); // flow direction: neighborhood -> commercial hub
        const mode = classifyRouteMode(world, revPath, busCorridor);
        const riders = Math.max(2, Math.round((c.score / scoreSum) * totalPeople));
        routes.push({
          fromIdx: c.idx,
          toIdx: originIdx,
          mode,
          purpose: 'shopper',
          riders,
          minutes: Math.round(c.mins * 10) / 10,
          path: revPath,
        });
      }
    }

    // Surface incoming Car shoppers/workers when street car traffic serves this Commercial Hub (even on Bus corridors)
    if (
      totalPeople > 0 &&
      !routes.some((r) => r.mode === 'car') &&
      nearbyRoadTrafficAt(originIdx, 2) >= 4 &&
      world.metrics.carPct >= 6
    ) {
      const rGraph = computeRoadTimeGraph(
        world,
        [originIdx],
        world.streetTraffic,
        Math.max(36, Math.round(size * 0.85))
      );
      let bestCarOrigin: { idx: number; score: number; mins: number } | null = null;
      for (let i = 0; i < tiles.length; i++) {
        if (i === originIdx || !Number.isFinite(rGraph.dist[i])) continue;
        const pop = effectiveTilePop(tiles[i]);
        if (pop <= 0) continue;
        const carPropensity = Math.max(0.15, 1.28 - (world.reach15Min[i] ?? 50) / 145);
        const score = (pop * carPropensity) / Math.pow(Math.max(rGraph.dist[i], 3) + 2, 1.05);
        if (!bestCarOrigin || score > bestCarOrigin.score) {
          bestCarOrigin = { idx: i, score, mins: rGraph.dist[i] };
        }
      }
      if (bestCarOrigin) {
        const carPath = reconstructPath(rGraph.parent, originIdx, bestCarOrigin.idx);
        if (carPath.length >= 2) {
          carPath.reverse();
          const carRiders = Math.max(2, Math.round(totalPeople * (world.metrics.carPct / 100)));
          routes.push({
            fromIdx: bestCarOrigin.idx,
            toIdx: originIdx,
            mode: 'car',
            purpose: 'shopper',
            riders: carRiders,
            minutes: Math.round(bestCarOrigin.mins * 10) / 10,
            path: carPath,
          });
        }
      }
    }

    // Incoming Freight / Goods deliveries from Eco-Industry or Regional Border links (e.g. Solara Port)
    let freightTrips = 0;
    const goodsAcc = world.goodsAccess[originIdx] ?? 0;
    if (goodsAcc >= 15) {
      const fGraph = computeFreightGraph(world, [originIdx], world.streetTraffic, 30);
      const fCands: Array<{ idx: number; score: number; mins: number }> = [];
      for (let i = 0; i < tiles.length; i++) {
        if (i === originIdx || fGraph.dist[i] >= 28 || !Number.isFinite(fGraph.dist[i])) continue;
        const t = tiles[i];
        if (t.zone === 'eco_industry' && t.tier > 0 && !t.flooded) {
          fCands.push({ idx: i, score: (t.tier * 45) * invHuff(fGraph.dist[i]), mins: fGraph.dist[i] });
        } else if (isBorderFreight(i)) {
          fCands.push({ idx: i, score: 85 * invHuff(fGraph.dist[i]), mins: fGraph.dist[i] });
        }
      }
      fCands.sort((a, b) => b.score - a.score);
      const fChosen = fCands.slice(0, 1);
      if (fChosen.length > 0) {
        const fc = fChosen[0];
        const fPath = reconstructPath(fGraph.parent, originIdx, fc.idx);
        if (fPath.length >= 2) {
          fPath.reverse(); // supplier/border -> commercial hub
          freightTrips = Math.max(4, Math.round(originTile.tier * 5 * (goodsAcc / 75)));
          routes.push({
            fromIdx: fc.idx,
            toIdx: originIdx,
            mode: 'freight',
            purpose: 'freight',
            riders: freightTrips,
            minutes: Math.round(fc.mins * 10) / 10,
            path: fPath,
          });
        }
      }
    }

    const parts: string[] = [];
    if (conservedShoppers > 0) parts.push(`${conservedShoppers} shoppers`);
    if (staffedWorkers > 0) parts.push(`${staffedWorkers} workers`);
    if (freightTrips > 0) parts.push(`${freightTrips} freight`);
    summary = parts.join(' · ') || 'No reachable shoppers or freight';
  } else if (isIndustry) {
    // Eco-Industry: incoming staffed Workers (scaled by workerAccess) + outbound Freight corridor deliveries!
    const workerRatio = Math.min(1.0, (world.workerAccess[originIdx] ?? 0) / 70);
    const staffedWorkers = Math.round(originTile.jobs * workerRatio);

    if (staffedWorkers > 0) {
      const candidates: Array<{ idx: number; score: number; mins: number }> = [];
      for (let i = 0; i < tiles.length; i++) {
        if (i === originIdx || dist[i] >= 18 || !Number.isFinite(dist[i])) continue;
        const pop = effectiveTilePop(tiles[i]);
        if (pop > 0) {
          candidates.push({ idx: i, score: pop * invWorkHuff(dist[i]), mins: dist[i] });
        }
      }
      candidates.sort((a, b) => b.score - a.score);
      const chosen = candidates.slice(0, 3);
      const scoreSum = chosen.reduce((acc, c) => acc + c.score, 0) || 1;

      for (const c of chosen) {
        const revPath = reconstructPath(parent, originIdx, c.idx);
        if (revPath.length < 2) continue;
        revPath.reverse(); // neighborhood -> factory
        const mode = classifyRouteMode(world, revPath, busCorridor);
        const riders = Math.max(2, Math.round((c.score / scoreSum) * staffedWorkers));
        routes.push({
          fromIdx: c.idx,
          toIdx: originIdx,
          mode,
          purpose: 'commute',
          riders,
          minutes: Math.round(c.mins * 10) / 10,
          path: revPath,
        });
      }

      // Surface incoming Car shift workers when street car traffic serves this Eco-Industry block
      if (
        !routes.some((r) => r.mode === 'car') &&
        nearbyRoadTrafficAt(originIdx, 2) >= 4 &&
        world.metrics.carPct >= 6
      ) {
        const rGraph = computeRoadTimeGraph(
          world,
          [originIdx],
          world.streetTraffic,
          Math.max(36, Math.round(size * 0.85))
        );
        let bestCarOrigin: { idx: number; score: number; mins: number } | null = null;
        for (let i = 0; i < tiles.length; i++) {
          if (i === originIdx || !Number.isFinite(rGraph.dist[i])) continue;
          const pop = effectiveTilePop(tiles[i]);
          if (pop <= 0) continue;
          const carPropensity = Math.max(0.15, 1.28 - (world.reach15Min[i] ?? 50) / 145);
          const score = (pop * carPropensity) / Math.pow(Math.max(rGraph.dist[i], 3) + 2, 1.05);
          if (!bestCarOrigin || score > bestCarOrigin.score) {
            bestCarOrigin = { idx: i, score, mins: rGraph.dist[i] };
          }
        }
        if (bestCarOrigin) {
          const carPath = reconstructPath(rGraph.parent, originIdx, bestCarOrigin.idx);
          if (carPath.length >= 2) {
            carPath.reverse();
            const carRiders = Math.max(2, Math.round(staffedWorkers * (world.metrics.carPct / 100)));
            routes.push({
              fromIdx: bestCarOrigin.idx,
              toIdx: originIdx,
              mode: 'car',
              purpose: 'commute',
              riders: carRiders,
              minutes: Math.round(bestCarOrigin.mins * 10) / 10,
              path: carPath,
            });
          }
        }
      }
    }

    // Outbound Freight deliveries along road / Cargo Tramway / Ferry corridor to buyers & regional exports
    let freightTotal = 0;
    const freightAcc = world.freightAccess[originIdx] ?? 0;
    if (freightAcc >= 12) {
      const fGraph = computeFreightGraph(world, [originIdx], world.streetTraffic, 32);
      const fCands: Array<{ idx: number; score: number; mins: number }> = [];
      for (let i = 0; i < tiles.length; i++) {
        if (i === originIdx || fGraph.dist[i] >= 28 || !Number.isFinite(fGraph.dist[i])) continue;
        const t = tiles[i];
        if ((t.zone === 'commercial_hub' || t.zone === 'mixed_use') && t.tier > 0 && !t.flooded) {
          const cap = t.zone === 'commercial_hub' ? t.tier * 45 : t.tier * 16;
          fCands.push({ idx: i, score: cap * invHuff(fGraph.dist[i]), mins: fGraph.dist[i] });
        } else if (isBorderFreight(i)) {
          fCands.push({ idx: i, score: 110 * invHuff(fGraph.dist[i]), mins: fGraph.dist[i] });
        }
      }
      fCands.sort((a, b) => b.score - a.score);
      const fChosen = fCands.slice(0, 2);
      const fSum = fChosen.reduce((acc, c) => acc + c.score, 0) || 1;
      const targetFreight = Math.max(5, Math.round(originTile.tier * 10 * (freightAcc / 75)));

      for (const fc of fChosen) {
        const fPath = reconstructPath(fGraph.parent, originIdx, fc.idx);
        if (fPath.length < 2) continue; // factory -> buyer/border
        const riders = Math.max(3, Math.round((fc.score / fSum) * targetFreight));
        freightTotal += riders;
        routes.push({
          fromIdx: originIdx,
          toIdx: fc.idx,
          mode: 'freight',
          purpose: 'freight',
          riders,
          minutes: Math.round(fc.mins * 10) / 10,
          path: fPath,
        });
      }
    }

    const parts: string[] = [];
    const lowStaffTight =
      getTileJobClassSplit(originTile)[0] >= 0.25 &&
      (world.metrics.wealthJobs?.low ?? 0) >= 12 &&
      (world.metrics.wealthPop?.low ?? 0) * 0.68 < (world.metrics.wealthJobs?.low ?? 0) * 0.85;
    if (staffedWorkers > 0) {
      parts.push(`${staffedWorkers} workers${lowStaffTight ? ' (§ short)' : ''}`);
    }
    if (freightTotal > 0) parts.push(`${freightTotal} freight`);
    summary = parts.join(' · ') || 'No reachable workers or freight buyers';
  } else if (isResOrigin) {
    // Residential / Mixed-Use / Arcology: outbound commuters (scaled by jobAccess) + incoming Mixed-Use shoppers
    const jobFill = Math.min(1.0, Math.max(0.15, (world.jobAccess[originIdx] ?? 50) / 68));
    const outboundCommuters = Math.round(originTile.population * 0.68 * jobFill);

    const candidates: Array<{ idx: number; score: number; mins: number }> = [];
    const originW = originTile.infra === 'eco_arcology' ? 0 : getTileWealth(originTile);
    for (let i = 0; i < tiles.length; i++) {
      if (i === originIdx || dist[i] >= 18 || !Number.isFinite(dist[i])) continue;
      const jobs = effectiveTileJobs(tiles[i]);
      if (jobs > 0) {
        let classWeight = 1.0;
        if (originW > 0) {
          const [s0, s1, s2] = getTileJobClassSplit(tiles[i]);
          const matchShare =
            originW === 1
              ? s0 + s1 * 0.15
              : originW === 2
                ? s1 + s0 * 0.35 + s2 * 0.25
                : s2 + s1 * 0.2;
          classWeight = Math.max(0.08, matchShare);
        }
        candidates.push({ idx: i, score: jobs * classWeight * invWorkHuff(dist[i]), mins: dist[i] });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const chosen = candidates.slice(0, originTile.zone === 'mixed_use' ? 3 : 5);
    const scoreSum = chosen.reduce((acc, c) => acc + c.score, 0) || 1;

    let commuterTotal = 0;
    for (const c of chosen) {
      const path = reconstructPath(parent, originIdx, c.idx);
      if (path.length < 2) continue;
      const mode = classifyRouteMode(world, path, busCorridor);
      const riders = Math.max(2, Math.round((c.score / scoreSum) * Math.max(4, outboundCommuters)));
      commuterTotal += riders;
      routes.push({
        fromIdx: originIdx,
        toIdx: c.idx,
        mode,
        purpose: 'commute',
        riders,
        minutes: Math.round(c.mins * 10) / 10,
        path,
      });
    }

    // If residents drive cars onto nearby streets (including 2-deep lots & outer 64x64 commutes > 18m), surface a real Car flow
    const adjRoadTraffic = nearbyRoadTrafficAt(originIdx, 2);
    const hasCarCommute = routes.some((r) => r.mode === 'car');
    if (!hasCarCommute && adjRoadTraffic >= 4 && world.metrics.carPct >= 6) {
      const roadGraph = computeRoadTimeGraph(
        world,
        [originIdx],
        world.streetTraffic,
        Math.max(36, Math.round(size * 0.85))
      );
      let bestCarDest: { idx: number; score: number; mins: number } | null = null;
      for (let i = 0; i < tiles.length; i++) {
        if (i === originIdx || !Number.isFinite(roadGraph.dist[i])) continue;
        const jobs = effectiveTileJobs(tiles[i]);
        if (jobs <= 0) continue;
        const score = jobs / Math.pow(Math.max(roadGraph.dist[i], 3) + 2, 1.1);
        if (!bestCarDest || score > bestCarDest.score) {
          bestCarDest = { idx: i, score, mins: roadGraph.dist[i] };
        }
      }
      if (bestCarDest) {
        const carPath = reconstructPath(roadGraph.parent, originIdx, bestCarDest.idx);
        if (carPath.length >= 2) {
          const carRiders = Math.max(
            2,
            Math.round(Math.max(6, outboundCommuters || originTile.population * 0.4) * (world.metrics.carPct / 100))
          );
          commuterTotal += carRiders;
          routes.push({
            fromIdx: originIdx,
            toIdx: bestCarDest.idx,
            mode: 'car',
            purpose: 'commute',
            riders: carRiders,
            minutes: Math.round(bestCarDest.mins * 10) / 10,
            path: carPath,
          });
        }
      }
    }

    let mixedShoppers = 0;
    let mixedFreight = 0;
    if (originTile.zone === 'mixed_use' && (world.reachableShoppers[originIdx] ?? 0) >= 8) {
      const shopCount = Math.round(world.reachableShoppers[originIdx]);
      const shopCands: Array<{ idx: number; score: number; mins: number }> = [];
      for (let i = 0; i < tiles.length; i++) {
        if (i === originIdx || dist[i] >= 16 || !Number.isFinite(dist[i])) continue;
        const pop = effectiveTilePop(tiles[i]);
        if (pop > 0) shopCands.push({ idx: i, score: pop * invHuff(dist[i]), mins: dist[i] });
      }
      shopCands.sort((a, b) => b.score - a.score);
      const sChosen = shopCands.slice(0, 2);
      const sSum = sChosen.reduce((acc, c) => acc + c.score, 0) || 1;
      for (const sc of sChosen) {
        const revPath = reconstructPath(parent, originIdx, sc.idx);
        if (revPath.length < 2) continue;
        revPath.reverse();
        const mode = classifyRouteMode(world, revPath, busCorridor);
        const riders = Math.max(2, Math.round((sc.score / sSum) * shopCount));
        mixedShoppers += riders;
        routes.push({
          fromIdx: sc.idx,
          toIdx: originIdx,
          mode,
          purpose: 'shopper',
          riders,
          minutes: Math.round(sc.mins * 10) / 10,
          path: revPath,
        });
      }
    }

    // Incoming Freight / E-Cargo goods deliveries for Mixed-Use ground-floor shops & cafes
    const mixedGoodsAcc = world.goodsAccess[originIdx] ?? 0;
    if (originTile.zone === 'mixed_use' && mixedGoodsAcc >= 15) {
      const fGraph = computeFreightGraph(world, [originIdx], world.streetTraffic, 30);
      const fCands: Array<{ idx: number; score: number; mins: number }> = [];
      for (let i = 0; i < tiles.length; i++) {
        if (i === originIdx || fGraph.dist[i] >= 28 || !Number.isFinite(fGraph.dist[i])) continue;
        const t = tiles[i];
        if (t.zone === 'eco_industry' && t.tier > 0 && !t.flooded) {
          fCands.push({ idx: i, score: t.tier * 45 * invHuff(fGraph.dist[i]), mins: fGraph.dist[i] });
        } else if (isBorderFreight(i)) {
          fCands.push({ idx: i, score: 85 * invHuff(fGraph.dist[i]), mins: fGraph.dist[i] });
        }
      }
      fCands.sort((a, b) => b.score - a.score);
      if (fCands.length > 0) {
        const fc = fCands[0];
        const fPath = reconstructPath(fGraph.parent, originIdx, fc.idx);
        if (fPath.length >= 2) {
          fPath.reverse(); // supplier/border -> mixed-use block
          mixedFreight = Math.max(3, Math.round(originTile.tier * 3.5 * (mixedGoodsAcc / 75)));
          routes.push({
            fromIdx: fc.idx,
            toIdx: originIdx,
            mode: 'freight',
            purpose: 'freight',
            riders: mixedFreight,
            minutes: Math.round(fc.mins * 10) / 10,
            path: fPath,
          });
        }
      }
    }

    const parts: string[] = [];
    if (commuterTotal > 0) parts.push(`${commuterTotal} commuters`);
    if (mixedShoppers > 0) parts.push(`${mixedShoppers} shoppers`);
    if (mixedFreight > 0) parts.push(`${mixedFreight} freight`);
    summary = parts.length > 0 ? parts.join(' · ') : undefined;
  } else if (isJobOnly) {
    // Fallback for non-zoned job landmarks
    const candidates: Array<{ idx: number; score: number; mins: number }> = [];
    for (let i = 0; i < tiles.length; i++) {
      if (i === originIdx || dist[i] >= 18 || !Number.isFinite(dist[i])) continue;
      const pop = effectiveTilePop(tiles[i]);
      if (pop > 0) {
        candidates.push({ idx: i, score: pop * invHuff(dist[i]), mins: dist[i] });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const chosen = candidates.slice(0, 4);
    const scoreSum = chosen.reduce((acc, c) => acc + c.score, 0) || 1;
    const baseTrips = Math.max(8, Math.round(originTile.jobs * 0.75));

    for (const c of chosen) {
      const revPath = reconstructPath(parent, originIdx, c.idx);
      if (revPath.length < 2) continue;
      revPath.reverse();
      const mode = classifyRouteMode(world, revPath, busCorridor);
      const riders = Math.max(2, Math.round((c.score / scoreSum) * baseTrips));
      routes.push({
        fromIdx: c.idx,
        toIdx: originIdx,
        mode,
        purpose: 'commute',
        riders,
        minutes: Math.round(c.mins * 10) / 10,
        path: revPath,
      });
    }
  } else if (isStation) {
    // Station Route Query: feeder streams from nearby homes + outbound trunk rides scaled by stopRidership
    const feeders: Array<{ idx: number; score: number; mins: number }> = [];
    const trunks: Array<{ idx: number; score: number; mins: number }> = [];

    for (let i = 0; i < tiles.length; i++) {
      if (i === originIdx || dist[i] >= 18 || !Number.isFinite(dist[i])) continue;
      const t = tiles[i];
      const ic = coordsOf(i, size);
      const manhattan = Math.abs(ic.x - oc.x) + Math.abs(ic.y - oc.y);

      if (t.population > 0 && manhattan <= 8) {
        feeders.push({ idx: i, score: t.population * invHuff(dist[i]), mins: dist[i] });
      }
      if (
        (t.infra === 'metro_station' ||
          t.infra === 'tram_stop' ||
          t.infra === 'bus_stop' ||
          t.infra === 'ferry_pier' ||
          (t.zone === 'commercial_hub' && t.tier >= 2)) &&
        manhattan >= 3
      ) {
        const ferryBoost = originTile.infra === 'ferry_pier' && t.infra === 'ferry_pier' ? 220 : 0;
        const busBoost = originTile.infra === 'bus_stop' && t.infra === 'bus_stop' ? 200 : 0;
        trunks.push({ idx: i, score: (t.jobs + 40 + ferryBoost + busBoost) * invHuff(dist[i]), mins: dist[i] });
      }
    }

    feeders.sort((a, b) => b.score - a.score);
    trunks.sort((a, b) => b.score - a.score);

    const stopTotal = Math.max(24, Math.round(world.stopRidership[originIdx] || 40));

    for (const f of feeders.slice(0, 3)) {
      const path = reconstructPath(parent, originIdx, f.idx);
      if (path.length < 2) continue;
      path.reverse(); // home -> station
      const mode: CommuteMode = path.length <= 4 ? 'walk' : 'bike';
      routes.push({
        fromIdx: f.idx,
        toIdx: originIdx,
        mode,
        purpose: 'commute',
        riders: Math.max(6, Math.round(stopTotal * 0.22)),
        minutes: Math.round(f.mins * 10) / 10,
        path,
      });
    }

    for (const tr of trunks.slice(0, 3)) {
      const path = reconstructPath(parent, originIdx, tr.idx);
      if (path.length < 2) continue;
      const mode: CommuteMode =
        originTile.infra === 'ferry_pier' && tiles[tr.idx].infra === 'ferry_pier'
          ? 'ferry'
          : originTile.infra === 'metro_station' && tiles[tr.idx].infra === 'metro_station'
            ? 'metro'
            : originTile.infra === 'tram_stop'
              ? 'tram'
              : originTile.infra === 'bus_stop' && (tiles[tr.idx].infra === 'bus_stop' || busCorridor[originIdx] === 1)
                ? 'bus'
                : classifyRouteMode(world, path, busCorridor);
      routes.push({
        fromIdx: originIdx,
        toIdx: tr.idx,
        mode,
        purpose: 'commute',
        riders: Math.max(10, Math.round(stopTotal * 0.34)),
        minutes: Math.round(tr.mins * 10) / 10,
        path,
      });
    }

    if (originTile.infra === 'bus_stop') {
      const activeBusLine = busCorridor[originIdx] === 1;
      const riders = Math.round(world.stopRidership[originIdx] ?? 0);
      const jam = Math.round(world.streetTraffic[originIdx] ?? 0);
      if (!activeBusLine) {
        summary = 'Add a 2nd Bus Stop along this street to open an active bus line';
      } else if (jam >= 55) {
        summary = `Active bus line · ${riders} boardings/day · Delayed by traffic (${jam} cars/hr)`;
      } else {
        summary = `Active electric bus corridor · ${riders} boardings/day`;
      }
    }
  } else if (isStreet) {
    // Street / Bikeway / Tramway Query: pair origins & destinations on OPPOSITE sides of originIdx
    // (distinct shortest-path subtrees -> guaranteed zero-U-turn simple path passing through this tile!).
    const mmBranch = computeBranchRoots(parent, originIdx);
    const nearHomes: Array<{ idx: number; mins: number; branch: number }> = [];
    const nearJobs: Array<{ idx: number; mins: number; branch: number }> = [];

    for (let i = 0; i < tiles.length; i++) {
      if (i === originIdx || dist[i] >= 20 || !Number.isFinite(dist[i])) continue;
      const b = mmBranch[i];
      if (b === -1) continue;
      if (tiles[i].population > 0) nearHomes.push({ idx: i, mins: dist[i], branch: b });
      if (tiles[i].jobs > 0) nearJobs.push({ idx: i, mins: dist[i], branch: b });
    }
    nearHomes.sort((a, b) => a.mins - b.mins);
    nearJobs.sort((a, b) => a.mins - b.mins);

    const usedJobs = new Set<number>();
    let commuteTotal = 0;
    let commuteFlows = 0;
    const onBusCorridor = busCorridor[originIdx] === 1;
    const tileRoadTraffic = world.streetTraffic[originIdx] ?? 0;
    const isDrivableStreet = originTile.network === 'complete_street' || Boolean(originTile.sharedStreet);
    const tileFreightTraffic = isDrivableStreet
      ? Math.min(tileRoadTraffic, Math.round(world.freightTraffic?.[originIdx] ?? 0))
      : 0;
    const passengerCarLoad = Math.max(0, Math.round(tileRoadTraffic - tileFreightTraffic));
    const maxMultimodalFlows = isDrivableStreet && passengerCarLoad >= 4 ? 2 : 3;

    // First pass: strictly opposite-branch through-routes (no U-turns at originIdx!)
    for (const h of nearHomes) {
      if (commuteFlows >= maxMultimodalFlows) break;
      const j =
        nearJobs.find((cand) => cand.idx !== h.idx && cand.branch !== h.branch && !usedJobs.has(cand.idx)) ??
        nearJobs.find((cand) => cand.idx !== h.idx && cand.branch !== h.branch);
      if (!j) continue;
      const toOrigin = reconstructPath(parent, originIdx, h.idx).reverse();
      const fromOrigin = reconstructPath(parent, originIdx, j.idx);
      if (toOrigin.length < 2 || fromOrigin.length < 2) continue;
      const fullPath = [...toOrigin, ...fromOrigin.slice(1)];
      let mode = classifyRouteMode(world, fullPath, busCorridor);
      if (originTile.network === 'tram_avenue' && !originTile.sharedStreet) mode = 'tram';
      else if (originTile.network === 'bike_greenway') mode = 'bike';
      else if (isDrivableStreet && onBusCorridor && commuteFlows === 0) mode = 'bus';
      // Defer passenger 'car' routes to the dedicated opposite-branch Car block below so cars aren't
      // duplicated or fabricated on pure-freight corridors!
      if (mode === 'car') continue;
      usedJobs.add(j.idx);
      const riders = Math.max(8, Math.round((tiles[h.idx].population + tileRoadTraffic) * 0.4));
      commuteTotal += riders;
      commuteFlows++;
      routes.push({
        fromIdx: h.idx,
        toIdx: j.idx,
        mode,
        purpose: 'commute',
        riders,
        minutes: Math.round((h.mins + j.mins) * 10) / 10,
        path: fullPath,
      });
    }

    // Dead-end cul-de-sac fallback ONLY if a home or job directly fronts this dead-end tile
    if (commuteFlows === 0 && nearHomes.length > 0 && nearJobs.length > 0) {
      const h = nearHomes[0];
      const j = nearJobs.find((cand) => cand.idx !== h.idx);
      if (j && (h.mins <= 3.5 || j.mins <= 3.5)) {
        const toOrigin = reconstructPath(parent, originIdx, h.idx).reverse();
        const fromOrigin = reconstructPath(parent, originIdx, j.idx);
        if (toOrigin.length >= 2 && fromOrigin.length >= 2) {
          const fullPath = [...toOrigin, ...fromOrigin.slice(1)];
          let mode = classifyRouteMode(world, fullPath, busCorridor);
          if (originTile.network === 'tram_avenue' && !originTile.sharedStreet) mode = 'tram';
          else if (originTile.network === 'bike_greenway') mode = 'bike';
          else if (isDrivableStreet && onBusCorridor) mode = 'bus';
          if (mode !== 'car') {
            const riders = Math.max(8, Math.round((tiles[h.idx].population + tileRoadTraffic) * 0.4));
            commuteTotal += riders;
            commuteFlows++;
            routes.push({
              fromIdx: h.idx,
              toIdx: j.idx,
              mode,
              purpose: 'commute',
              riders,
              minutes: Math.round((h.mins + j.mins) * 10) / 10,
              path: fullPath,
            });
          }
        }
      }
    }

    // Compute corridor Freight delivery flow on Complete Streets & Cargo Tramways using exact per-tile
    // routed freightTraffic so industrial trucks aren't double-counted as passenger Cars in Route Query!
    let freightTotal = 0;
    const isFreightCorridor =
      originTile.network === 'complete_street' ||
      originTile.network === 'tram_avenue' ||
      Boolean(originTile.sharedStreet);
    if (isFreightCorridor) {
      const fMaxMin = Math.max(48, Math.round(size * 0.95));
      const fGraph = computeFreightGraph(world, [originIdx], world.streetTraffic, fMaxMin);
      const fBranch = computeBranchRoots(fGraph.parent, originIdx);
      const suppliers: Array<{ idx: number; mins: number; branch: number }> = [];
      const buyers: Array<{ idx: number; mins: number; branch: number }> = [];
      for (let i = 0; i < tiles.length; i++) {
        const d = fGraph.dist[i];
        const b = fBranch[i];
        if (i === originIdx || b === -1 || !Number.isFinite(d)) continue;
        const t = tiles[i];
        if (t.zone === 'eco_industry' && t.tier > 0 && !t.flooded) {
          suppliers.push({ idx: i, mins: d, branch: b });
        }
        if (((t.zone === 'commercial_hub' || t.zone === 'mixed_use') && t.tier > 0 && !t.flooded) || isBorderFreight(i)) {
          buyers.push({ idx: i, mins: d, branch: b });
        }
      }
      suppliers.sort((a, b) => a.mins - b.mins);
      buyers.sort((a, b) => a.mins - b.mins);

      let chosenSupplier: (typeof suppliers)[number] | null = null;
      let chosenBuyer: (typeof buyers)[number] | null = null;
      for (const s of suppliers.slice(0, 8)) {
        const b = buyers.find((cand) => cand.idx !== s.idx && cand.branch !== s.branch);
        if (b) {
          chosenSupplier = s;
          chosenBuyer = b;
          break;
        }
      }
      if (!chosenSupplier && suppliers.length > 0 && buyers.length > 0) {
        const s0 = suppliers[0];
        const b0 = buyers.find((cand) => cand.idx !== s0.idx) ?? null;
        if (b0 && (tileFreightTraffic >= 2 || s0.mins <= 3.5 || b0.mins <= 3.5)) {
          chosenSupplier = s0;
          chosenBuyer = b0;
        }
      }

      if (chosenSupplier && chosenBuyer && chosenSupplier.idx !== chosenBuyer.idx) {
        const toOrigin = reconstructPath(fGraph.parent, originIdx, chosenSupplier.idx).reverse();
        const fromOrigin = reconstructPath(fGraph.parent, originIdx, chosenBuyer.idx);
        if (toOrigin.length >= 2 && fromOrigin.length >= 2) {
          const fullPath = [...toOrigin, ...fromOrigin.slice(1)];
          freightTotal =
            isDrivableStreet && tileFreightTraffic > 0
              ? tileFreightTraffic
              : Math.max(6, Math.round(tiles[chosenSupplier.idx].tier * 7));
          routes.push({
            fromIdx: chosenSupplier.idx,
            toIdx: chosenBuyer.idx,
            mode: 'freight',
            purpose: 'freight',
            riders: freightTotal,
            minutes: Math.round((chosenSupplier.mins + chosenBuyer.mins) * 10) / 10,
            path: fullPath,
          });
        }
      }
    }

    // Dedicated Car through-corridor trace on active Complete Streets & bridges:
    // subtract exact routed freightTraffic so pure-freight corridors don't fabricate passenger cars,
    // and pair the highest car-generating Origin -> Destination across opposite sides of originIdx!
    if (isDrivableStreet && passengerCarLoad >= 4 && !routes.some((r) => r.mode === 'car')) {
      const rGraph = computeRoadTimeGraph(
        world,
        [originIdx],
        world.streetTraffic,
        Math.max(40, Math.round(size * 0.9))
      );
      const roadBranch = computeBranchRoots(rGraph.parent, originIdx);
      const carOrigins: Array<{ idx: number; mins: number; score: number; branch: number }> = [];
      const carDests: Array<{ idx: number; mins: number; score: number; branch: number }> = [];

      for (let i = 0; i < tiles.length; i++) {
        const d = rGraph.dist[i];
        const b = roadBranch[i];
        if (i === originIdx || b === -1 || !Number.isFinite(d)) continue;
        const pop = effectiveTilePop(tiles[i]);
        const jobs = effectiveTileJobs(tiles[i]);
        if (pop > 0) {
          const carPropensity = Math.max(0.15, 1.28 - (world.reach15Min[i] ?? 50) / 145);
          carOrigins.push({
            idx: i,
            mins: d,
            score: (pop * carPropensity) / Math.pow(d + 4, 0.85),
            branch: b,
          });
        }
        if (jobs > 0) {
          carDests.push({
            idx: i,
            mins: d,
            score: jobs / Math.pow(d + 4, 0.85),
            branch: b,
          });
        }
      }
      carOrigins.sort((a, b) => b.score - a.score);
      carDests.sort((a, b) => b.score - a.score);

      // Pick the highest combined-score opposite-branch pair so the red car ribbon runs cleanly end-to-end
      let bestPair: { o: (typeof carOrigins)[number]; d: (typeof carDests)[number]; combined: number } | null = null;
      const topOrigins = carOrigins.slice(0, 12);
      const topDests = carDests.slice(0, 12);
      for (const o of topOrigins) {
        for (const d of topDests) {
          if (o.idx === d.idx || o.branch === d.branch) continue;
          const combined = o.score * d.score;
          if (!bestPair || combined > bestPair.combined) {
            bestPair = { o, d, combined };
          }
        }
      }
      // Graceful cul-de-sac fallback only if all buildings sit on a single branch
      if (!bestPair && topOrigins.length > 0 && topDests.length > 0) {
        const o = topOrigins[0];
        const d = topDests.find((cand) => cand.idx !== o.idx);
        if (d) bestPair = { o, d, combined: o.score * d.score };
      }

      if (bestPair) {
        const toOrigin = reconstructPath(rGraph.parent, originIdx, bestPair.o.idx).reverse();
        const fromOrigin = reconstructPath(rGraph.parent, originIdx, bestPair.d.idx);
        if (toOrigin.length >= 2 && fromOrigin.length >= 2) {
          const fullPath = [...toOrigin, ...fromOrigin.slice(1)];
          const carRiders = Math.max(4, passengerCarLoad);
          commuteTotal += carRiders;
          routes.push({
            fromIdx: bestPair.o.idx,
            toIdx: bestPair.d.idx,
            mode: 'car',
            purpose: 'commute',
            riders: carRiders,
            minutes: Math.round((bestPair.o.mins + bestPair.d.mins) * 10) / 10,
            path: fullPath,
          });
        }
      }
    }

    const parts: string[] = [];
    if (commuteTotal > 0) parts.push(`${commuteTotal} commuters`);
    if (freightTotal > 0) parts.push(`${freightTotal} freight`);
    if (onBusCorridor) parts.push('Bus corridor');
    if (parts.length > 0) summary = parts.join(' · ');
  }

  const byMode: Record<CommuteMode, number> = {
    walk: 0,
    bike: 0,
    bus: 0,
    tram: 0,
    metro: 0,
    ferry: 0,
    car: 0,
    freight: 0,
  };
  let totalTrips = 0;
  for (const r of routes) {
    if (!r.legs || r.legs.length === 0) {
      r.legs = extractRouteLegs(world, r.path, r.mode, r.purpose, busCorridor);
    }
    byMode[r.mode] += r.riders;
    totalTrips += r.riders;
  }

  return {
    originIdx,
    kind: isStation ? 'station' : isStreet ? 'street' : 'building',
    totalTrips,
    summary,
    byMode,
    routes,
  };
}

export interface CivicTileInfo {
  kind: 'cooling_clinic' | 'civic_school' | 'resilience_depot' | 'mayors_hall' | 'botanical_conservatory';
  operational: boolean;
  fundingPct: number;
  monthlyUpkeep: number;
  reachMinutes: number;
  auraRadius?: number;
  coolingRadius?: number;
  coolingStrengthC?: number;
  networkConnected: boolean;
  servedBlocks: number;
  servedPop: number;
  servedJobs: number;
  servedUsers: number;
  servedCityUsersPct: number;
  servedUsersByClass: { low: number; mid: number; high: number };
  cityCoveragePct: number;
  effects: string[];
}

/**
 * Computes live per-building coverage, users served, reach, funding, and active effects for
 * Civic buildings (Cooling Clinic, Eco-School, Resilience Depot) and Civic Landmarks
 * (Mayor's Hall, Botanical Conservatory) using the exact multimodal transit graph or aura radius.
 */
export function inspectCivicTile(world: WorldState, idx: number): CivicTileInfo | null {
  if (idx < 0 || idx >= world.tiles.length) return null;
  const tile = world.tiles[idx];
  if (
    tile.infra !== 'cooling_clinic' &&
    tile.infra !== 'civic_school' &&
    tile.infra !== 'resilience_depot' &&
    tile.infra !== 'mayors_hall' &&
    tile.infra !== 'botanical_conservatory'
  ) {
    return null;
  }

  const { size, tiles, elevation } = world;
  const { x, y } = coordsOf(idx, size);
  const isAuraLandmark = tile.infra === 'mayors_hall' || tile.infra === 'botanical_conservatory';
  const operational =
    tile.infra === 'botanical_conservatory' ? !tile.flooded : tile.powered && !tile.flooded;
  const fundingPct = world.metrics.civicFunding ?? 100;
  const civicMult = Math.max(0.5, Math.min(1.2, fundingPct / 100));
  const profile = DIFFICULTY_PROFILES[world.difficulty ?? 'standard'];
  const monthlyUpkeep = Math.round(
    TOOL_CATALOG[tile.infra].upkeep * profile.upkeepMult * (tile.infra === 'botanical_conservatory' ? 1.0 : civicMult)
  );
  const auraRadius =
    tile.infra === 'mayors_hall'
      ? 7
      : tile.infra === 'botanical_conservatory'
        ? 8
        : tile.infra === 'cooling_clinic'
          ? Math.max(3, Math.round(6 * Math.sqrt(civicMult)))
          : undefined;
  const reachMinutes = isAuraLandmark
    ? 0
    : Math.round((tile.infra === 'resilience_depot' ? 11.5 + 5.0 * civicMult : 10 + 4.5 * civicMult) * 10) / 10;

  let networkConnected = false;
  for (const [dx, dy] of CARDINAL_DIRS) {
    const nx = x + dx;
    const ny = y + dy;
    if (!inBounds(nx, ny, size)) continue;
    const nt = tiles[idxOf(nx, ny, size)];
    if (
      nt.network !== 'none' ||
      nt.infra === 'metro_station' ||
      nt.infra === 'bike_hub' ||
      nt.infra === 'ferry_pier' ||
      nt.infra === 'grand_mobility_hub'
    ) {
      networkConnected = true;
      break;
    }
  }

  let servedBlocks = 0;
  let servedPop = 0;
  let servedJobs = 0;
  let servedLow = 0;
  let servedMid = 0;
  let servedHigh = 0;
  let totalBuiltBlocks = 0;
  let totalCityUsers = 0;
  let cityCoveredBlocks = 0;
  const cityAccessArr =
    tile.infra === 'cooling_clinic'
      ? world.clinicAccess
      : tile.infra === 'civic_school'
        ? world.schoolAccess
        : tile.infra === 'resilience_depot'
          ? world.depotAccess
          : null;

  const times =
    !isAuraLandmark && operational
      ? computeMultimodalTimes(world, [idx], reachMinutes + 1, buildMultimodalGraphCtx(world))
      : null;

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const isArcology = t.infra === 'eco_arcology';
    const isBuiltZone = t.zone !== 'none' && t.tier > 0;
    if ((!isBuiltZone && !isArcology) || elevation[i] === 0) continue;

    const tilePop = t.population > 0 ? t.population : isArcology ? 360 : 0;
    const tileJobs = t.jobs > 0 ? t.jobs : isArcology ? 220 : 0;
    totalBuiltBlocks++;
    totalCityUsers += tilePop + tileJobs;
    if (cityAccessArr && cityAccessArr[i] >= 25) cityCoveredBlocks++;
    if (!operational) continue;

    const c = coordsOf(i, size);
    const euclid = Math.hypot(c.x - x, c.y - y);
    const isServed = isAuraLandmark
      ? euclid <= (auraRadius ?? 7)
      : euclid <= 2.5 || (times !== null && times[i] <= reachMinutes);

    if (isServed) {
      servedBlocks++;
      servedPop += tilePop;
      servedJobs += tileJobs;
      if (isArcology) {
        servedLow += Math.round(tilePop * 0.3);
        servedMid += Math.round(tilePop * 0.45);
        servedHigh += Math.max(0, tilePop - Math.round(tilePop * 0.3) - Math.round(tilePop * 0.45));
      } else if (tilePop > 0) {
        const tw = getTileWealth(t);
        if (tw === 1) servedLow += tilePop;
        else if (tw === 2) servedMid += tilePop;
        else servedHigh += tilePop;
      }
    }
  }

  const servedUsers = servedPop + servedJobs;
  const servedCityUsersPct =
    totalCityUsers > 0 ? Math.min(100, Math.round((servedUsers / totalCityUsers) * 100)) : 0;
  const cityCoveragePct = isAuraLandmark
    ? totalBuiltBlocks > 0
      ? Math.round((servedBlocks / totalBuiltBlocks) * 100)
      : 0
    : totalBuiltBlocks > 0
      ? Math.round((cityCoveredBlocks / totalBuiltBlocks) * 100)
      : 0;
  const servedUsersByClass = { low: servedLow, mid: servedMid, high: servedHigh };

  if (tile.infra === 'cooling_clinic') {
    const coolingRadius = auraRadius ?? 6;
    const coolingStrengthC = Math.round(1.5 * civicMult * 10) / 10;
    const transitCoolC = Math.round(1.1 * civicMult * 10) / 10;
    return {
      kind: tile.infra,
      operational,
      fundingPct,
      monthlyUpkeep,
      reachMinutes,
      auraRadius: coolingRadius,
      coolingRadius,
      coolingStrengthC,
      networkConnected,
      servedBlocks,
      servedPop,
      servedJobs,
      servedUsers,
      servedCityUsersPct,
      servedUsersByClass,
      cityCoveragePct,
      effects: [
        `-${coolingStrengthC}°C local cooling aura (r=${coolingRadius}) & up to -${transitCoolC}°C via transit`,
        'Blocks ≥33.5°C severe heat stress & grants +12 Happiness on >32°C blocks',
        `+${Math.round(3.5 * civicMult * 10) / 10}–${Math.round(6 * civicMult * 10) / 10} Land Value · Unlocks Tier 3 growth`,
      ],
    };
  }

  if (tile.infra === 'civic_school') {
    return {
      kind: tile.infra,
      operational,
      fundingPct,
      monthlyUpkeep,
      reachMinutes,
      networkConnected,
      servedBlocks,
      servedPop,
      servedJobs,
      servedUsers,
      servedCityUsersPct,
      servedUsersByClass,
      cityCoveragePct,
      effects: [
        `+${Math.round(6 * civicMult * 10) / 10}–${Math.round(10 * civicMult * 10) / 10} Land Value · +5 Happiness on covered blocks`,
        'Required to unlock Tier 4 density & §§§ Affluent development',
        `Reach scales with Civic Funding (${fundingPct}%) & clear transit links`,
      ],
    };
  }

  if (tile.infra === 'mayors_hall') {
    return {
      kind: tile.infra,
      operational,
      fundingPct,
      monthlyUpkeep,
      reachMinutes: 0,
      auraRadius: 7,
      coolingRadius: 7,
      coolingStrengthC: 1.0,
      networkConnected,
      servedBlocks,
      servedPop,
      servedJobs,
      servedUsers,
      servedCityUsersPct,
      servedUsersByClass,
      cityCoveragePct,
      effects: [
        '+14 Land Value prestige aura across r=7 tiles',
        '-1.0°C shaded civic plaza microclimate relief',
        `Serves ${servedUsers.toLocaleString()} nearby residents & workers (${servedBlocks} blocks)`,
      ],
    };
  }

  if (tile.infra === 'botanical_conservatory') {
    return {
      kind: tile.infra,
      operational,
      fundingPct,
      monthlyUpkeep,
      reachMinutes: 0,
      auraRadius: 8,
      coolingRadius: 8,
      coolingStrengthC: 3.8,
      networkConnected,
      servedBlocks,
      servedPop,
      servedJobs,
      servedUsers,
      servedCityUsersPct,
      servedUsersByClass,
      cityCoveragePct,
      effects: [
        '-3.8°C glass biome dome cooling & +10 Land Value across r=8 tiles',
        '96% sponge absorption reduces surrounding storm runoff',
        `Shelters ${servedUsers.toLocaleString()} nearby residents & workers (${servedBlocks} blocks)`,
      ],
    };
  }

  return {
    kind: tile.infra,
    operational,
    fundingPct,
    monthlyUpkeep,
    reachMinutes,
    networkConnected,
    servedBlocks,
    servedPop,
    servedJobs,
    servedUsers,
    servedCityUsersPct,
    servedUsersByClass,
    cityCoveragePct,
    effects: [
      'Microgrid backup keeps covered blocks powered during <35% brownouts',
      'Extends flood tolerance (18→34 ticks) & outage/heat tolerance (20→32 ticks)',
      'Cuts citywide storm repair bills by 28% when active Depot is powered',
    ],
  };
}
