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

/**
 * Returns true when a Bike Greenway, Pedestrian Plaza, or Sponge Park is recessed lower
 * than at least one orthogonal land neighbor—acting as an engineered Sunken Cloudburst Canal
 * that captures adjacent runoff and conveys it rapidly downhill toward water or ponds.
 */
export function isSunkenCanalTile(world: WorldState, idx: number): boolean {
  const { size, elevation, tiles } = world;
  if (idx < 0 || idx >= tiles.length) return false;
  const elev = elevation[idx];
  if (elev <= 0) return false;
  const t = tiles[idx];
  if (t.network !== 'bike_greenway' && t.network !== 'pedestrian_plaza' && t.infra !== 'sponge_park') {
    return false;
  }
  const x = idx % size;
  const y = Math.floor(idx / size);
  for (const [dx, dy] of CARDINAL_DIRS) {
    const nx = x + dx;
    const ny = y + dy;
    if (!inBounds(nx, ny, size)) continue;
    if (elevation[idxOf(nx, ny, size)] > elev) {
      return true;
    }
  }
  return false;
}

export function stepHydrology(world: WorldState): void {
  const { size, elevation, tiles, permeability, waterDepth, retentionFill } = world;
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
  const sunkenCanal = new Uint8Array(count);
  const flatCond = new Float32Array(count);
  const dropCond = new Float32Array(count);
  let totalRetentionCap = 0;
  let totalRetentionUsed = 0;

  // Step 1: Update permeability, surface roughness, continuous sponge outflow & direct rainfall
  for (let i = 0; i < count; i++) {
    const props = getTileHydrologyProps(world, i);
    permeability[i] = props.permeability;
    retentionCaps[i] = props.retentionCap;

    if (elevation[i] === 0) {
      waterDepth[i] = 0;
      retentionFill[i] = 0;
      continue;
    }

    const t = tiles[i];
    const isCanal = isSunkenCanalTile(world, i);
    if (isCanal) sunkenCanal[i] = 1;

    // Hydraulic conductance (inverse Manning roughness):
    // - Sunken canals convey water fast along the channel
    // - Impervious roads & concrete shed sheet runoff rapidly downhill
    // - Vegetated ground & green residential slow and buffer runoff
    if (isCanal) {
      flatCond[i] = 0.82;
      dropCond[i] = 0.94;
    } else if (
      t.network === 'complete_street' ||
      t.network === 'pedestrian_plaza' ||
      t.network === 'tram_avenue' ||
      t.network === 'bike_greenway' ||
      t.zone === 'commercial_hub' ||
      t.zone === 'eco_industry' ||
      t.zone === 'mixed_use' ||
      t.infra === 'seawall'
    ) {
      flatCond[i] = 0.38;
      dropCond[i] = 0.88;
    } else {
      flatCond[i] = 0.24;
      dropCond[i] = 0.66;
    }

    if (props.retentionCap >= 1.0) {
      totalRetentionCap += props.retentionCap;
    }

    const pumpActive = (world.floodPumpReliefHours ?? 0) > 0;
    const isBuilt = t.zone !== 'none' || t.network !== 'none' || t.infra !== 'none';

    // Engineered sponge buffers continuously discharge via fill-proportional weir/underdrain outflow
    // (gentle at low fill so ponds visibly store runoff; strong near capacity so they don't plug up!)
    const baseStormOutflow =
      t.infra === 'retention_pond'
        ? retentionFill[i] * 0.14
        : t.infra === 'wetland'
          ? retentionFill[i] * 0.12
          : t.infra === 'sponge_park'
            ? retentionFill[i] * 0.1
            : 0;
    const stormOutflow = baseStormOutflow > 0 && pumpActive ? baseStormOutflow + 0.22 : baseStormOutflow;
    if (stormOutflow > 0 && retentionFill[i] > 0) {
      retentionFill[i] = Math.max(0, retentionFill[i] - stormOutflow);
    }

    // Add rainfall
    let surface = waterDepth[i] + rainInput;

    // Natural soil infiltration + baseline urban storm drainage + elevation vadose-zone groundwater bonus:
    // Permeable highlands (E3-4) drain deeply into groundwater, while impervious concrete still sheds runoff downhill!
    const elevVadoseBonus = (elevation[i] >= 3 ? 0.16 : elevation[i] === 2 ? 0.08 : 0) * props.permeability;
    const infiltrate = Math.min(surface, props.permeability * 0.72 + 0.16 + elevVadoseBonus);
    surface -= infiltrate;

    // Active Emergency Flood Pumps provide sustained 12h mobile dewatering on built streets & districts
    if (pumpActive && isBuilt && surface > 0) {
      surface = Math.max(0, surface - 0.16);
    }

    // Sponge / retention storage captures remaining runoff
    if (surface > 0 && props.retentionCap > 0) {
      const room = Math.max(0, props.retentionCap - retentionFill[i]);
      const absorbed = Math.min(surface, room);
      retentionFill[i] += absorbed;
      surface -= absorbed;
    }

    // Dry-weather drainage & evaporation clears standing puddles cleanly after storms
    if (rainfallMmHr < 10) {
      retentionFill[i] = Math.max(0, retentionFill[i] - 0.26);
      surface = Math.max(0, surface - (0.32 + props.permeability * 0.42));
    }

    waterDepth[i] = Math.min(2.4, surface);
  }

  // Propagate Sunken Cloudburst Canal status downstream along contiguous Bikeways, Plazas,
  // and Sponge Parks (at same or lower elevation) so a recessed canal's riverbank outfall
  // carries water all the way into the river/bay (elev=0) or a downstream Retention Pond.
  {
    const canalQ: number[] = [];
    for (let i = 0; i < count; i++) {
      if (sunkenCanal[i] === 1) canalQ.push(i);
    }
    let head = 0;
    while (head < canalQ.length) {
      const cur = canalQ[head++];
      const curE = elevation[cur];
      const cx = cur % size;
      const cy = (cur - cx) / size;
      for (let d = 0; d < 4; d++) {
        const nx = cx + CARDINAL_DIRS[d][0];
        const ny = cy + CARDINAL_DIRS[d][1];
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const nIdx = ny * size + nx;
        if (sunkenCanal[nIdx] === 1) continue;
        const nE = elevation[nIdx];
        if (nE <= 0 || nE > curE) continue;
        const nt = tiles[nIdx];
        if (
          nt.network === 'bike_greenway' ||
          nt.network === 'pedestrian_plaza' ||
          nt.infra === 'sponge_park'
        ) {
          sunkenCanal[nIdx] = 1;
          flatCond[nIdx] = 0.82;
          dropCond[nIdx] = 0.94;
          canalQ.push(nIdx);
        }
      }
    }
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

  // Check whether any land tile actually has mobile surface water before running gravity sub-steps
  const MIN_FILM = 0.04;
  let hasMobileWater = false;
  for (let i = 0; i < count; i++) {
    if (elevation[i] > 0 && waterDepth[i] > MIN_FILM + 1e-4) {
      hasMobileWater = true;
      break;
    }
  }

  // Step 3: Hydraulic-Head Multi-Substep Gravity Runoff Relaxation
  // effElev(i) = elevation(i) * H_SCALE + microSlope(distToLowerTerrace)
  // H(i) = effElev(i) + waterDepth(i)
  // Runs 5 mass-conserving sub-steps per 2-hour tick:
  // - Highland terraces gently slope toward drop-offs & sunken canals so plateaus shed cleanly downhill
  // - Enclosed valleys/basins (no downhill exit) stay flat (dist=0) and pool water naturally
  // - Sunken Bikeways/Plazas/Sponge Parks convey water rapidly like stormwater canals toward water/ponds
  if (hasMobileWater) {
    const SUBSTEPS = 5;
    const H_SCALE = 1.5;
    const MAX_MICRO = 0.45; // strictly << H_SCALE so a full >1.0 terrace cliff prevents lower-terrace backflow
    const MICRO_STEP = 0.06;

    // Fast BFS distance across same-elevation tiles to nearest lower terrace (or water elev=0)
    const distToDrop = new Int16Array(count).fill(-1);
    const bfsQ = new Int32Array(count);
    let qHead = 0;
    let qTail = 0;

    for (let y = 0; y < size; y++) {
      const rowOff = y * size;
      for (let x = 0; x < size; x++) {
        const i = rowOff + x;
        const e = elevation[i];
        if (e === 0) continue;
        // Seed Retention Ponds & Wetlands with available storage headroom as distance-0 drainage sinks
        // so same-elevation Sunken Canals and terraces flow cleanly into engineered basins!
        const ti = tiles[i].infra;
        if (
          (ti === 'retention_pond' || ti === 'wetland') &&
          !tiles[i].flooded &&
          retentionFill[i] < retentionCaps[i] * 0.98
        ) {
          distToDrop[i] = 0;
          bfsQ[qTail++] = i;
          continue;
        }
        // Seed tiles directly bordering a lower elevation (including river/bay water=0 or a sunken canal!)
        let touchesLower = false;
        if (x > 0 && elevation[i - 1] < e) touchesLower = true;
        else if (x + 1 < size && elevation[i + 1] < e) touchesLower = true;
        else if (y > 0 && elevation[i - size] < e) touchesLower = true;
        else if (y + 1 < size && elevation[i + size] < e) touchesLower = true;
        if (touchesLower) {
          distToDrop[i] = 1;
          bfsQ[qTail++] = i;
        }
      }
    }

    while (qHead < qTail) {
      const cur = bfsQ[qHead++];
      const curE = elevation[cur];
      const nextD = distToDrop[cur] + 1;
      const cx = cur % size;
      const cy = (cur - cx) / size;
      if (cx > 0) {
        const n = cur - 1;
        if (elevation[n] === curE && distToDrop[n] === -1) {
          distToDrop[n] = nextD;
          bfsQ[qTail++] = n;
        }
      }
      if (cx + 1 < size) {
        const n = cur + 1;
        if (elevation[n] === curE && distToDrop[n] === -1) {
          distToDrop[n] = nextD;
          bfsQ[qTail++] = n;
        }
      }
      if (cy > 0) {
        const n = cur - size;
        if (elevation[n] === curE && distToDrop[n] === -1) {
          distToDrop[n] = nextD;
          bfsQ[qTail++] = n;
        }
      }
      if (cy + 1 < size) {
        const n = cur + size;
        if (elevation[n] === curE && distToDrop[n] === -1) {
          distToDrop[n] = nextD;
          bfsQ[qTail++] = n;
        }
      }
    }

    const effElev = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const e = elevation[i];
      if (e === 0) continue;
      const d = distToDrop[i];
      // Enclosed depressions (d === -1) have 0 micro-slope -> pool flat; drained terraces grade smoothly downhill
      const micro = d > 0 ? Math.min(MAX_MICRO, d * MICRO_STEP) : 0;
      effElev[i] = e * H_SCALE + micro;
    }

    // Pre-sort Sunken Cloudburst Canal tiles upstream-to-downstream once so each gravity substep
    // can immediately convey captured runoff toward the river/bay (elev=0) or Retention Basin
    // without mid-tick depth spikes backflowing onto higher adjacent districts.
    const canalTiles: number[] = [];
    for (let i = 0; i < count; i++) {
      if (sunkenCanal[i] === 1) canalTiles.push(i);
    }
    if (canalTiles.length > 0) {
      canalTiles.sort((a, b) => {
        const eDiff = elevation[b] - elevation[a];
        if (eDiff !== 0) return eDiff;
        return distToDrop[b] - distToDrop[a];
      });
    }

    const delta = new Float32Array(count);
    const nIdxBuf = new Int32Array(4);
    const nFluxBuf = new Float32Array(4);

    for (let step = 0; step < SUBSTEPS; step++) {
      delta.fill(0);

      for (let y = 0; y < size; y++) {
        const rowOff = y * size;
        for (let x = 0; x < size; x++) {
          const u = rowOff + x;
          const elevU = elevation[u];
          if (elevU === 0) continue;

          const depthU = waterDepth[u];
          const excess = depthU - MIN_FILM;
          if (excess <= 1e-4) continue;

          const hU = effElev[u] + depthU;
          const uCanal = sunkenCanal[u] === 1;
          const uFlat = flatCond[u];
          const uDrop = dropCond[u];
          let nCount = 0;
          let totalDesired = 0;

          for (let d = 0; d < 4; d++) {
            const nx = x + CARDINAL_DIRS[d][0];
            const ny = y + CARDINAL_DIRS[d][1];
            if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
            const v = ny * size + nx;
            const elevV = elevation[v];
            let flux = 0;

            if (elevV === 0) {
              // Direct gravity outfall into river/bay water sink (damped on E1 shoreline during high-tide storm_surge!)
              const outfallMult = tiles[v].infra === 'seawall' ? 0.65 : 1.0;
              const surgeBackpressure =
                world.activeEvent === 'storm_surge' && elevU === 1 ? 0.15 : 1.0;
              flux = excess * Math.min(0.48, uDrop * 0.52) * outfallMult * surgeBackpressure;
            } else if (elevV < elevU) {
              // Gravity terrace drop-off: fast downhill sheet flow (CFL-safe <= 0.48)
              const diff = hU - (effElev[v] + waterDepth[v]);
              if (diff > 1e-4) {
                flux = Math.min(excess * 0.48, diff * 0.35 * uDrop);
              }
            } else {
              const hV = effElev[v] + waterDepth[v];
              const diff = hU - hV;
              if (diff > 1e-4) {
                const vCanal = sunkenCanal[v] === 1;
                const dU = distToDrop[u];
                const dV = distToDrop[v];
                const isDownGrade = elevV === elevU && dU > 0 && dV >= 0 && dU > dV;
                if (isDownGrade) {
                  // Gravity sheet flow along a drained terrace or sunken canal (strictly < 0.5 for CFL stability):
                  // Highlands shed faster than flat lowland floodplains, while sunken canals convey swiftly!
                  const elevSlope = elevU >= 3 ? 0.38 : elevU === 2 ? 0.28 : 0.14;
                  const gradeRate = uCanal || vCanal ? 0.44 : elevSlope * uDrop;
                  flux = Math.min(excess * 0.46, Math.max(diff * 0.25, excess * gradeRate));
                } else {
                  // Pure flat-basin water-surface leveling (viscous & non-oscillatory so valleys/puddles pool naturally)
                  const cond = uCanal || vCanal ? Math.max(uFlat, flatCond[v]) : (uFlat + flatCond[v]) * 0.5;
                  flux = diff * 0.18 * cond;
                }
              }
            }

            if (flux > 1e-5) {
              nIdxBuf[nCount] = v;
              nFluxBuf[nCount] = flux;
              totalDesired += flux;
              nCount++;
            }
          }

          if (nCount > 0 && totalDesired > 1e-6) {
            const scale = totalDesired > excess ? excess / totalDesired : 1.0;
            delta[u] -= totalDesired * scale;
            for (let k = 0; k < nCount; k++) {
              const v = nIdxBuf[k];
              if (elevation[v] > 0) {
                delta[v] += nFluxBuf[k] * scale;
              }
            }
          }
        }
      }

      // Apply sub-step flux and allow retention basins/sponge parks/wetlands to absorb arriving runoff
      // in transit (keeping their waterDepth low so hydraulic head naturally draws water into them!)
      for (let i = 0; i < count; i++) {
        if (elevation[i] === 0) continue;
        let d = waterDepth[i] + delta[i];
        if (d < 0) d = 0;
        else if (d > 2.4) d = 2.4;

        if (d > MIN_FILM && retentionCaps[i] >= 1.0) {
          const room = Math.max(0, retentionCaps[i] - retentionFill[i]);
          if (room > 0) {
            const captured = Math.min(d - MIN_FILM, room);
            retentionFill[i] += captured;
            d -= captured;
          }
        }
        waterDepth[i] = d;
      }

      // Open-channel conveyance sweep along Sunken Cloudburst Canals (upstream-to-downstream Gauss-Seidel):
      // drains captured stormwater swiftly along lowered Bikeways/Plazas/Sponge Parks every substep
      // so the canal channel never backs up mid-tick and spills onto higher adjacent blocks.
      if (canalTiles.length > 0) {
        for (let k = 0; k < canalTiles.length; k++) {
          const u = canalTiles[k];
          const excess = waterDepth[u] - MIN_FILM;
          if (excess <= 1e-4) continue;
          const elevU = elevation[u];
          const dU = distToDrop[u];
          const ux = u % size;
          const uy = (u - ux) / size;

          let bestV = -1;
          let bestScore = -1;
          for (let d = 0; d < 4; d++) {
            const nx = ux + CARDINAL_DIRS[d][0];
            const ny = uy + CARDINAL_DIRS[d][1];
            if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
            const v = ny * size + nx;
            const elevV = elevation[v];
            if (elevV === 0) {
              bestV = v;
              bestScore = 1000;
              break;
            }
            const vInfra = tiles[v].infra;
            const vRoom =
              (vInfra === 'retention_pond' || vInfra === 'wetland')
                ? Math.max(0, retentionCaps[v] - retentionFill[v])
                : 0;
            if (vRoom > 0.05 && elevV <= elevU) {
              const score = 500 + vRoom;
              if (score > bestScore) {
                bestScore = score;
                bestV = v;
              }
            } else if (elevV < elevU) {
              const score = 200 + (elevU - elevV) * 20 + (sunkenCanal[v] ? 40 : 0);
              if (score > bestScore) {
                bestScore = score;
                bestV = v;
              }
            } else if (elevV === elevU && dU > 0 && distToDrop[v] >= 0 && distToDrop[v] < dU) {
              const score = 100 + (sunkenCanal[v] ? 50 : 0) + (dU - distToDrop[v]);
              if (score > bestScore) {
                bestScore = score;
                bestV = v;
              }
            }
          }

          if (bestV >= 0) {
            const surgeMult =
              world.activeEvent === 'storm_surge' && elevU === 1 && elevation[bestV] === 0 ? 0.25 : 1.0;
            const moved = excess * 0.72 * surgeMult;
            waterDepth[u] -= moved;
            if (elevation[bestV] > 0) {
              const vCap = retentionCaps[bestV];
              if (vCap >= 1.0) {
                const room = Math.max(0, vCap - retentionFill[bestV]);
                const captured = Math.min(moved, room);
                retentionFill[bestV] += captured;
                waterDepth[bestV] = Math.min(2.4, waterDepth[bestV] + (moved - captured));
              } else {
                waterDepth[bestV] = Math.min(2.4, waterDepth[bestV] + moved);
              }
            }
          }
        }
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

    // Sunken Cloudburst Canals (lowered Bikeways, Plazas, Sponge Parks) act as intentional floodways
    // and tolerate deeper stormwater conveyance (up to 0.85) without shutting down or billing flood damage.
    const isBuilt = t.zone !== 'none' || t.network !== 'none' || t.infra !== 'none';
    const floodThreshold = sunkenCanal[i] === 1 ? 0.85 : 0.42;
    const isFlooded =
      waterDepth[i] > floodThreshold && t.infra !== 'retention_pond' && t.infra !== 'wetland';
    t.flooded = isFlooded;
    if (isFlooded) {
      t.floodedTicks++;
      // Only count built/infrastructure tiles in citywide flood damage & Resilience penalties;
      // empty wilderness meadows still display pooling in the Stormwater lens without tanking city Resilience!
      if (isBuilt) {
        floodedTiles++;
      }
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
