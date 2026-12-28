import * as THREE from 'three';
import { CARDINAL_DIRS, idxOf, inBounds } from '../sim/world';
import type { Season, WorldState } from '../sim/types';
import { tileTopY, tileWorldCenter } from './TerrainMesh';

function hash2d(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function pineColor(season: Season, r: number): number {
  if (season === 'winter') return r > 0.65 ? 0x8ea9a4 : r > 0.3 ? 0x567c6f : 0x45695b;
  if (season === 'autumn') return r > 0.5 ? 0x3b6f47 : 0x4b7d50;
  return r > 0.5 ? 0x2f6e3e : 0x3a7d48;
}

function oakColor(season: Season, r: number): number {
  if (season === 'autumn') return r > 0.66 ? 0xd98a26 : r > 0.33 ? 0xc25e2a : 0x94943a;
  if (season === 'winter') return r > 0.5 ? 0x8da095 : 0x62776b;
  if (season === 'spring') return r > 0.72 ? 0xf4a8c0 : r > 0.42 ? 0x56b057 : 0x73bf64;
  return r > 0.5 ? 0x3f8f4b : 0x4fa357;
}

/**
 * Instanced natural wild landscapes rendered on empty undeveloped land tiles:
 * - Wild pine groves on higher ridges (L3-L5)
 * - Wild oak groves scattered organically across L1-L2 meadows
 * - Coastal sandstone boulders along L1 shorelines
 * - Subtle wildflower tufts on open sunny meadows
 * Auto-clears any tile the moment the player zones or builds on it, with <= 5 GPU draw calls even at 48x48!
 */
export class WildPropsRenderer {
  public readonly group = new THREE.Group();
  private lastSig = '';
  private meshes: THREE.InstancedMesh[] = [];

  private clearMeshes(): void {
    for (const m of this.meshes) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      this.group.remove(m);
    }
    this.meshes = [];
  }

  public sync(world: WorldState): void {
    const { size, tiles, elevation, seed, clock } = world;

    // Compact signature: season + count of empty tiles + XOR hash of empty indices
    let emptyCount = 0;
    let hash = 0;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      if (elevation[i] > 0 && t.zone === 'none' && t.network === 'none' && t.infra === 'none') {
        emptyCount++;
        hash = (hash * 31 + i) | 0;
      }
    }
    const sig = `${size}|${seed}|${clock.season}|${emptyCount}|${hash}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    this.clearMeshes();

    interface TreeEntry {
      wx: number;
      y: number;
      wz: number;
      scale: number;
      rot: number;
      hex: number;
      pine: boolean;
    }
    interface RockEntry {
      wx: number;
      y: number;
      wz: number;
      sx: number;
      sy: number;
      sz: number;
      rot: number;
    }
    interface FlowerEntry {
      wx: number;
      y: number;
      wz: number;
      hex: number;
    }

    const trees: TreeEntry[] = [];
    const rocks: RockEntry[] = [];
    const flowers: FlowerEntry[] = [];

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = idxOf(x, y, size);
        const elev = elevation[idx];
        if (elev === 0) continue;
        const t = tiles[idx];
        if (t.zone !== 'none' || t.network !== 'none' || t.infra !== 'none') continue;

        const { wx, wz } = tileWorldCenter(x, y, size);
        const topY = tileTopY(elev);

        // Smooth organic forest cluster field using low-frequency sin/cos + hash
        const cluster =
          Math.sin(x * 0.42 + seed * 0.01) * Math.cos(y * 0.42 - seed * 0.013) * 0.5 + 0.5;
        const h1 = hash2d(x, y, seed + 17);
        const h2 = hash2d(x, y, seed + 53);

        // Check coastal adjacency for boulders
        let coastal = false;
        if (elev === 1) {
          for (const [dx, dy] of CARDINAL_DIRS) {
            if (inBounds(x + dx, y + dy, size) && elevation[idxOf(x + dx, y + dy, size)] === 0) {
              coastal = true;
              break;
            }
          }
        }

        if (coastal && h1 < 0.42) {
          rocks.push({
            wx: wx + (h1 - 0.21) * 0.9,
            y: topY + 0.04,
            wz: wz + (h2 - 0.5) * 0.5,
            sx: 0.14 + h2 * 0.1,
            sy: 0.07 + h1 * 0.06,
            sz: 0.12 + h2 * 0.09,
            rot: h1 * Math.PI * 2,
          });
        }

        // Higher elevation hills & clustered meadows grow natural groves
        const treeChance = elev >= 3 ? 0.62 : elev === 2 ? 0.36 : coastal ? 0.14 : 0.24;
        if (cluster * 0.55 + h1 * 0.45 > 1 - treeChance) {
          const countInTile = elev >= 3 && h2 > 0.45 ? 2 : 1;
          for (let k = 0; k < countInTile; k++) {
            const ox = (hash2d(x + k * 7, y, seed + 91) - 0.5) * 0.58;
            const oz = (hash2d(x, y + k * 11, seed + 131) - 0.5) * 0.58;
            const isPine = elev >= 3 || (elev === 2 && h2 > 0.62);
            const scale = 0.78 + hash2d(x + k, y + k, seed + 211) * 0.45;
            trees.push({
              wx: wx + ox,
              y: topY,
              wz: wz + oz,
              scale,
              rot: h2 * Math.PI * 2,
              hex: isPine ? pineColor(clock.season, h1) : oakColor(clock.season, h2),
              pine: isPine,
            });
          }
        } else if (!coastal && h2 < 0.28 && clock.season !== 'winter') {
          // Subtle wildflower tufts on open sunny meadows
          const palette = clock.season === 'autumn' ? [0xeab308, 0xd97706] : [0xfef08a, 0xfbcfe8, 0xe0f2fe];
          flowers.push({
            wx: wx + (h1 - 0.5) * 0.5,
            y: topY + 0.025,
            wz: wz + (h2 - 0.5) * 0.5,
            hex: palette[Math.floor(h1 * palette.length) % palette.length],
          });
        }
      }
    }

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    // 1. Tree trunks (shared by pines & oaks)
    if (trees.length > 0) {
      const trunkGeom = new THREE.CylinderGeometry(0.025, 0.036, 0.14, 5);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4c35, roughness: 0.92 });
      const trunkMesh = new THREE.InstancedMesh(trunkGeom, trunkMat, trees.length);
      trunkMesh.castShadow = true;
      trunkMesh.receiveShadow = true;
      trees.forEach((tr, i) => {
        dummy.position.set(tr.wx, tr.y + 0.07 * tr.scale, tr.wz);
        dummy.rotation.set(0, tr.rot, 0);
        dummy.scale.set(tr.scale, tr.scale, tr.scale);
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);
      });
      trunkMesh.instanceMatrix.needsUpdate = true;
      this.group.add(trunkMesh);
      this.meshes.push(trunkMesh);
    }

    // 2. Pine crowns (conical layered evergreens)
    const pines = trees.filter((t) => t.pine);
    if (pines.length > 0) {
      const pineGeom = new THREE.ConeGeometry(0.115, 0.28, 6);
      const pineMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88 });
      const pineMesh = new THREE.InstancedMesh(pineGeom, pineMat, pines.length);
      pineMesh.castShadow = true;
      pineMesh.receiveShadow = true;
      pines.forEach((tr, i) => {
        dummy.position.set(tr.wx, tr.y + 0.22 * tr.scale, tr.wz);
        dummy.rotation.set(0, tr.rot, 0);
        dummy.scale.set(tr.scale, tr.scale, tr.scale);
        dummy.updateMatrix();
        pineMesh.setMatrixAt(i, dummy.matrix);
        pineMesh.setColorAt(i, col.setHex(tr.hex));
      });
      pineMesh.instanceMatrix.needsUpdate = true;
      if (pineMesh.instanceColor) pineMesh.instanceColor.needsUpdate = true;
      this.group.add(pineMesh);
      this.meshes.push(pineMesh);
    }

    // 3. Oak / broadleaf crowns
    const oaks = trees.filter((t) => !t.pine);
    if (oaks.length > 0) {
      const oakGeom = new THREE.DodecahedronGeometry(0.115, 0);
      const oakMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 });
      const oakMesh = new THREE.InstancedMesh(oakGeom, oakMat, oaks.length);
      oakMesh.castShadow = true;
      oakMesh.receiveShadow = true;
      oaks.forEach((tr, i) => {
        dummy.position.set(tr.wx, tr.y + 0.19 * tr.scale, tr.wz);
        dummy.rotation.set(0, tr.rot, 0);
        dummy.scale.set(tr.scale, tr.scale * 0.92, tr.scale);
        dummy.updateMatrix();
        oakMesh.setMatrixAt(i, dummy.matrix);
        oakMesh.setColorAt(i, col.setHex(tr.hex));
      });
      oakMesh.instanceMatrix.needsUpdate = true;
      if (oakMesh.instanceColor) oakMesh.instanceColor.needsUpdate = true;
      this.group.add(oakMesh);
      this.meshes.push(oakMesh);
    }

    // 4. Coastal sandstone boulders
    if (rocks.length > 0) {
      const rockGeom = new THREE.DodecahedronGeometry(0.85, 0);
      const rockMat = new THREE.MeshStandardMaterial({ color: 0x9c9284, roughness: 0.92 });
      const rockMesh = new THREE.InstancedMesh(rockGeom, rockMat, rocks.length);
      rockMesh.castShadow = true;
      rockMesh.receiveShadow = true;
      rocks.forEach((rk, i) => {
        dummy.position.set(rk.wx, rk.y, rk.wz);
        dummy.rotation.set(0.15, rk.rot, 0.1);
        dummy.scale.set(rk.sx, rk.sy, rk.sz);
        dummy.updateMatrix();
        rockMesh.setMatrixAt(i, dummy.matrix);
      });
      rockMesh.instanceMatrix.needsUpdate = true;
      this.group.add(rockMesh);
      this.meshes.push(rockMesh);
    }

    // 5. Wildflower tufts
    if (flowers.length > 0) {
      const flGeom = new THREE.BoxGeometry(0.055, 0.035, 0.055);
      const flMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const flMesh = new THREE.InstancedMesh(flGeom, flMat, flowers.length);
      flowers.forEach((fl, i) => {
        dummy.position.set(fl.wx, fl.y, fl.wz);
        dummy.rotation.set(0, i * 0.7, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        flMesh.setMatrixAt(i, dummy.matrix);
        flMesh.setColorAt(i, col.setHex(fl.hex));
      });
      flMesh.instanceMatrix.needsUpdate = true;
      if (flMesh.instanceColor) flMesh.instanceColor.needsUpdate = true;
      this.group.add(flMesh);
      this.meshes.push(flMesh);
    }
  }

  public dispose(): void {
    this.clearMeshes();
  }
}
