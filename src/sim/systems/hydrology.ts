import { ALL_8_DIRS, CARDINAL_DIRS, idxOf, inBounds } from '../world';
import { TOOL_CATALOG, type WorldState } from '../types';

/**
 * Precomputes D8 steepest-descent flow direction and upstream flow accumulation
 * across stepped terraces. Call whenever elevation changes.
 */
export function recomputeFlowGraph(world: WorldState): void {
  const { size, elevation, flowDownIdx, flowAccumulation } = world;
  const count = size * size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = idxOf(x, y, size);
      const elev = elevation[idx];
      if (elev === 0) {
        flowDownIdx[idx] = -1;
        continue;
      }

      let bestIdx = -1;
      let bestSlope = 0;

      for (const [dx, dy] of ALL_8_DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(nx, ny, size)) continue;
        const nIdx = idxOf(nx, ny, size);
        const drop = elev - elevation[nIdx];
        if (drop > 0) {
          const dist = dx !== 0 && dy !== 0 ? 1.414 : 1.0;
          const slope = drop / dist;
          if (slope > bestSlope) {
            bestSlope = slope;
            bestIdx = nIdx;
          }
        }
      }

      // If on a flat terrace, gently drift toward nearest lower tile within 3 steps
      if (bestIdx === -1) {
        let bestDist = 999;
        for (const [dx, dy] of CARDINAL_DIRS) {
          for (let step = 1; step <= 4; step++) {
            const nx = x + dx * step;
            const ny = y + dy * step;
            if (!inBounds(nx, ny, size)) break;
            const nIdx = idxOf(nx, ny, size);
            if (elevation[nIdx] < elev) {
              if (step < bestDist) {
                bestDist = step;
                bestIdx = idxOf(x + dx, y + dy, size);
              }
              break;
            }
            if (elevation[nIdx] > elev) break;
          }
        }
      }

      flowDownIdx[idx] = bestIdx;
    }
  }

  // Resolve flat terrace tiles via BFS from tiles that already have a downhill exit,
  // preventing artificial water trapping along wide flat terraces.
  const queue: number[] = [];
  for (let i = 0; i < count; i++) {
    if (elevation[i] > 0 && flowDownIdx[i] >= 0) {
      queue.push(i);
    }
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const cx = cur % size;
    const cy = Math.floor(cur / size);
    const curElev = elevation[cur];
    for (const [dx, dy] of CARDINAL_DIRS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inBounds(nx, ny, size)) continue;
      const nIdx = idxOf(nx, ny, size);
      if (elevation[nIdx] === curElev && flowDownIdx[nIdx] === -1) {
        flowDownIdx[nIdx] = cur;
        queue.push(nIdx);
      }
    }
  }

  // Compute upstream flow accumulation in descending elevation order
  flowAccumulation.fill(1);
  const order = Array.from({ length: count }, (_, i) => i).sort(
    (a, b) => elevation[b] - elevation[a]
  );

  for (const idx of order) {
    if (elevation[idx] === 0) continue;
    const down = flowDownIdx[idx];
    if (down >= 0 && elevation[down] <= elevation[idx]) {
      flowAccumulation[down] += flowAccumulation[idx];
    }
  }
}

export function getTileHydrologyProps(
  world: WorldState,
  idx: number
): { permeability: number; retentionCap: number } {
  const t = world.tiles[idx];
  const canopyBonus = world.ordinances.canopy_protection ? 0.08 : 0;

  if (world.elevation[idx] === 0) {
    if (t.infra === 'wetland') return { permeability: 0.98, retentionCap: 2.8 };
    if (t.infra === 'seawall') return { permeability: 0.05, retentionCap: 0.02 };
    return { permeability: 1.0, retentionCap: 10.0 };
  }

  if (t.infra !== 'none') {
    const spec = TOOL_CATALOG[t.infra];
    return {
      permeability: Math.min(0.99, spec.permeability + canopyBonus),
      retentionCap: spec.retentionCap,
    };
  }

  if (t.network !== 'none') {
    const spec = TOOL_CATALOG[t.network];
    const bonus = t.network === 'bike_greenway' || t.network === 'tram_avenue' ? canopyBonus : 0;
    return {
      permeability: Math.min(0.98, spec.permeability + bonus),
      retentionCap: spec.retentionCap,
    };
  }

  if (t.zone !== 'none') {
    const spec = TOOL_CATALOG[t.zone];
    // Higher density slightly lowers raw ground permeability unless green_res
    const tierPenalty = t.zone === 'green_res' ? 0 : Math.max(0, t.tier - 1) * 0.04;
    return {
      permeability: Math.max(0.08, Math.min(0.95, spec.permeability - tierPenalty + canopyBonus * 0.5)),
      retentionCap: spec.retentionCap,
    };
  }

  return { permeability: Math.min(0.95, 0.78 + canopyBonus), retentionCap: 0.35 };
}

export function stepHydrology(world: WorldState): void {
  const { size, elevation, tiles, permeability, waterDepth, retentionFill, flowDownIdx } = world;
  const count = size * size;

  const yearOffset = Math.min(4, Math.max(0, world.clock.year - 2026));
  const stormEsc = 1 + yearOffset * 0.08;
  let rainfallMmHr = 0;
  if (world.activeEvent === 'cloudburst') rainfallMmHr = Math.round(44 * stormEsc);
  else if (world.activeEvent === 'storm_surge') rainfallMmHr = Math.round(24 * stormEsc);
  else if (world.clock.season === 'spring' && world.clock.day % 5 === 0) rainfallMmHr = 9;

  world.metrics.rainfallMmHr = rainfallMmHr;
  const mutualAidMult =
    world.tradeContracts?.flood_mutual_aid && world.connectedNeighbors?.south ? 0.75 : 1.0;
  const rainInput = (rainfallMmHr / 64) * mutualAidMult;

  const retentionCaps = new Float32Array(count);
  let totalRetentionCap = 0;
  let totalRetentionUsed = 0;

  // Step 1: Update permeability & add direct rainfall
  for (let i = 0; i < count; i++) {
    const props = getTileHydrologyProps(world, i);
    permeability[i] = props.permeability;
    retentionCaps[i] = props.retentionCap;

    if (elevation[i] === 0) {
      waterDepth[i] = 0;
      retentionFill[i] = 0;
      continue;
    }

    if (props.retentionCap >= 1.0) {
      totalRetentionCap += props.retentionCap;
    }

    // Add rainfall
    let surface = waterDepth[i] + rainInput;

    // Natural soil infiltration + baseline urban storm drainage
    const infiltrate = Math.min(surface, props.permeability * 0.72 + 0.16);
    surface -= infiltrate;

    // Sponge / retention storage captures remaining runoff
    if (surface > 0 && props.retentionCap > 0) {
      const room = Math.max(0, props.retentionCap - retentionFill[i]);
      const absorbed = Math.min(surface, room);
      retentionFill[i] += absorbed;
      surface -= absorbed;
    }

    // Dry-weather drainage & evaporation clears standing puddles cleanly after storms
    if (rainfallMmHr < 10) {
      retentionFill[i] = Math.max(0, retentionFill[i] - 0.24);
      surface = Math.max(0, surface - (0.3 + props.permeability * 0.4));
    }

    waterDepth[i] = Math.min(2.4, surface);
  }

  // Step 2: Coastal Storm Surge (stronger on coastal maps; milder river crest on inland maps)
  if (world.activeEvent === 'storm_surge') {
    const isCoastal = world.mapPreset === 'coastal_bay' || world.mapPreset === 'demo_city';
    const baseSurge = isCoastal ? 0.85 : 0.42;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = idxOf(x, y, size);
        if (elevation[idx] !== 1) continue;

        let touchesWater = false;
        let hasShoreWetland = tiles[idx].infra === 'wetland';
        let hasShoreSeawall = tiles[idx].infra === 'seawall';

        for (const [dx, dy] of CARDINAL_DIRS) {
          const nx = x + dx;
          const ny = y + dy;
          if (!inBounds(nx, ny, size)) continue;
          const nIdx = idxOf(nx, ny, size);
          if (elevation[nIdx] === 0) {
            touchesWater = true;
            if (tiles[nIdx].infra === 'wetland') hasShoreWetland = true;
            if (tiles[nIdx].infra === 'seawall') hasShoreSeawall = true;
          }
        }

        if (touchesWater) {
          let surge = baseSurge;
          if (hasShoreSeawall) surge *= 0.05;
          else if (hasShoreWetland) surge *= 0.2;
          waterDepth[idx] = Math.min(2.4, waterDepth[idx] + surge);
        }
      }
    }
  }

  // Step 3: Downhill runoff cascade in topological descending elevation order
  const order = Array.from({ length: count }, (_, i) => i).sort(
    (a, b) => elevation[b] - elevation[a]
  );

  for (const idx of order) {
    if (elevation[idx] === 0) continue;
    const excess = waterDepth[idx] - 0.08;
    if (excess <= 0) continue;

    const down = flowDownIdx[idx];
    if (down >= 0) {
      const moved = excess * 0.54;
      waterDepth[idx] -= moved;
      if (elevation[down] > 0) {
        const downCap = retentionCaps[down];
        const room = Math.max(0, downCap - retentionFill[down]);
        const captured = Math.min(moved, room);
        retentionFill[down] += captured;
        waterDepth[down] = Math.min(2.4, waterDepth[down] + (moved - captured));
      }
    }
  }

  // Step 3b: Watershed Sponge Capture — retention basins (radius 3) & sponge parks/wetlands (radius 2)
  // actively draw excess surface runoff from neighboring blocks into their storage buffers!
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = idxOf(x, y, size);
      const infra = tiles[idx].infra;
      if (infra !== 'retention_pond' && infra !== 'sponge_park' && infra !== 'wetland') continue;

      const cap = retentionCaps[idx];
      let room = Math.max(0, cap - retentionFill[idx]);
      if (room <= 0.01) continue;

      const radius = infra === 'retention_pond' ? 3 : 2;
      for (let dy = -radius; dy <= radius && room > 0.01; dy++) {
        for (let dx = -radius; dx <= radius && room > 0.01; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (Math.hypot(dx, dy) > radius + 0.25) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (!inBounds(nx, ny, size)) continue;
          const nIdx = idxOf(nx, ny, size);
          if (elevation[nIdx] === 0 || waterDepth[nIdx] <= 0.14) continue;

          const draw = Math.min(waterDepth[nIdx] - 0.08, room * 0.5);
          if (draw > 0) {
            waterDepth[nIdx] -= draw;
            retentionFill[idx] += draw;
            room -= draw;
          }
        }
      }
    }
  }

  // Step 4: Evaluate flooding and sponge capacity telemetry
  let floodedTiles = 0;
  for (let i = 0; i < count; i++) {
    const t = tiles[i];
    if (elevation[i] === 0) {
      t.flooded = false;
      t.floodedTicks = 0;
      continue;
    }

    if (retentionCaps[i] >= 1.0) {
      totalRetentionUsed += Math.min(retentionFill[i], retentionCaps[i]);
    }

    const isFlooded = waterDepth[i] > 0.42 && t.infra !== 'retention_pond' && t.infra !== 'wetland';
    t.flooded = isFlooded;
    if (isFlooded) {
      t.floodedTicks++;
      floodedTiles++;
    } else {
      t.floodedTicks = Math.max(0, t.floodedTicks - 1);
    }
  }

  world.metrics.floodedTiles = floodedTiles;
  world.metrics.spongeCapacityPct =
    totalRetentionCap > 0
      ? Math.max(0, Math.round((1 - totalRetentionUsed / totalRetentionCap) * 100))
      : 100;
}
