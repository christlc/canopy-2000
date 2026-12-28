import * as THREE from 'three';
import { CARDINAL_DIRS, idxOf, inBounds } from '../sim/world';
import type { Season, WorldState } from '../sim/types';
import { textureFactory } from './TextureFactory';

export const TILE_SIZE = 1.0;
export const ELEV_STEP = 0.34;

export function tileTopY(elev: number): number {
  return elev === 0 ? 0.02 : elev * ELEV_STEP;
}

export function tileWorldCenter(x: number, y: number, size: number): { wx: number; wz: number } {
  const half = size * 0.5;
  return {
    wx: (x - half + 0.5) * TILE_SIZE,
    wz: (y - half + 0.5) * TILE_SIZE,
  };
}

const SEASON_GRASS: Record<Season, [number, number, number]> = {
  spring: [0x6eb85f, 0x62ab56, 0x579e4f],
  summer: [0x66ad52, 0x5b9f48, 0x4f8e40],
  autumn: [0x9da34c, 0x8d9444, 0x7e833d],
  winter: [0x8ea38b, 0x81967f, 0x768976],
};

/**
 * Builds the stepped SimCity 2000-style terraced terrain mesh with painterly grain,
 * coastal sandy shore tinting, museum diorama plinth, shimmering animated bay water,
 * pale shoreline foam strips, and dynamic flood/retention pond layers.
 */
export class TerrainRenderer {
  public readonly group = new THREE.Group();
  private terrainMesh: THREE.Mesh | null = null;
  private plinthMesh: THREE.Mesh | null = null;
  private waterMesh: THREE.Mesh | null = null;
  private foamMesh: THREE.Mesh | null = null;
  private floodGroup = new THREE.Group();
  private floodMeshes: THREE.Mesh[] = [];
  private waterMat: THREE.MeshStandardMaterial;
  private foamMat: THREE.MeshBasicMaterial;
  private floodMat: THREE.MeshStandardMaterial;
  private pondMat: THREE.MeshStandardMaterial;
  private lastSeason: Season | null = null;

  constructor() {
    this.waterMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textureFactory.getWaterAlbedo(),
      bumpMap: textureFactory.getWaterBump(),
      bumpScale: 0.032,
      roughness: 0.22,
      metalness: 0.14,
      transparent: true,
      opacity: 0.88,
    });

    this.foamMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.floodMat = new THREE.MeshStandardMaterial({
      color: 0x3b9ec9,
      roughness: 0.22,
      metalness: 0.08,
      transparent: true,
      opacity: 0.72,
    });

    this.pondMat = new THREE.MeshStandardMaterial({
      color: 0x1e8db3,
      roughness: 0.15,
      metalness: 0.1,
      transparent: true,
      opacity: 0.85,
    });

    this.group.add(this.floodGroup);
  }

  public rebuildTerrain(world: WorldState): void {
    const { size, elevation, clock } = world;
    this.lastSeason = clock.season;

    if (this.terrainMesh) {
      this.terrainMesh.geometry.dispose();
      (this.terrainMesh.material as THREE.Material).dispose();
      this.group.remove(this.terrainMesh);
    }
    if (this.plinthMesh) {
      this.plinthMesh.geometry.dispose();
      (this.plinthMesh.material as THREE.Material).dispose();
      this.group.remove(this.plinthMesh);
    }
    if (this.waterMesh) {
      this.waterMesh.geometry.dispose();
      this.group.remove(this.waterMesh);
    }
    if (this.foamMesh) {
      this.foamMesh.geometry.dispose();
      this.group.remove(this.foamMesh);
      this.foamMesh = null;
    }

    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const foamPositions: number[] = [];
    const tmpColor = new THREE.Color();
    const sandTint = new THREE.Color(0xcbc28a);

    const grassPalette = SEASON_GRASS[clock.season];
    const cliffColor = new THREE.Color(0x9b8c78);
    const cliffDark = new THREE.Color(0x7c6f5e);
    const bedColor = new THREE.Color(0x23556a);

    const pushQuad = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      d: [number, number, number],
      n: [number, number, number],
      col: THREE.Color,
      u0: number = 0,
      v0: number = 0,
      u1: number = 0.25,
      v1: number = 0.25
    ) => {
      positions.push(...a, ...b, ...c, ...a, ...c, ...d);
      normals.push(...n, ...n, ...n, ...n, ...n, ...n);
      colors.push(
        col.r, col.g, col.b,
        col.r, col.g, col.b,
        col.r, col.g, col.b,
        col.r, col.g, col.b,
        col.r, col.g, col.b,
        col.r, col.g, col.b
      );
      uvs.push(u0, v0, u0, v1, u1, v1, u0, v0, u1, v1, u1, v0);
    };

    const pushFoamStrip = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      d: [number, number, number]
    ) => {
      foamPositions.push(...a, ...b, ...c, ...a, ...c, ...d);
    };

    const half = size * 0.5;
    const baseBottom = -0.45;
    const foamW = 0.14;
    const foamY = 0.085;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = idxOf(x, y, size);
        const elev = elevation[idx];
        const topY = elev === 0 ? -0.14 : tileTopY(elev);

        const x0 = (x - half) * TILE_SIZE;
        const x1 = x0 + TILE_SIZE;
        const z0 = (y - half) * TILE_SIZE;
        const z1 = z0 + TILE_SIZE;

        if (elev === 0) {
          tmpColor.copy(bedColor);
          // Build crisp shoreline foam strips along any edge bordering land
          if (inBounds(x, y - 1, size) && elevation[idxOf(x, y - 1, size)] > 0) {
            pushFoamStrip([x0, foamY, z0], [x0, foamY, z0 + foamW], [x1, foamY, z0 + foamW], [x1, foamY, z0]);
          }
          if (inBounds(x, y + 1, size) && elevation[idxOf(x, y + 1, size)] > 0) {
            pushFoamStrip([x0, foamY, z1 - foamW], [x0, foamY, z1], [x1, foamY, z1], [x1, foamY, z1 - foamW]);
          }
          if (inBounds(x - 1, y, size) && elevation[idxOf(x - 1, y, size)] > 0) {
            pushFoamStrip([x0, foamY, z0], [x0, foamY, z1], [x0 + foamW, foamY, z1], [x0 + foamW, foamY, z0]);
          }
          if (inBounds(x + 1, y, size) && elevation[idxOf(x + 1, y, size)] > 0) {
            pushFoamStrip([x1 - foamW, foamY, z0], [x1 - foamW, foamY, z1], [x1, foamY, z1], [x1, foamY, z0]);
          }
        } else {
          // Subtle retro-modern checkerboard + terrace brightness gradation + sandy shore warmth
          const checker = (x + y) % 2 === 0 ? 1.0 : 0.96;
          const elevTint = 0.92 + Math.min(4, elev) * 0.035;
          const palHex = grassPalette[Math.min(2, Math.floor((elev - 1) / 2))];
          tmpColor.setHex(palHex).multiplyScalar(checker * elevTint);

          if (elev === 1) {
            let bordersWater = false;
            for (const [dx, dy] of CARDINAL_DIRS) {
              if (inBounds(x + dx, y + dy, size) && elevation[idxOf(x + dx, y + dy, size)] === 0) {
                bordersWater = true;
                break;
              }
            }
            if (bordersWater) {
              tmpColor.lerp(sandTint, 0.28);
            }
          }
        }

        const u0 = (x % 4) * 0.25;
        const v0 = (y % 4) * 0.25;
        pushQuad(
          [x0, topY, z0],
          [x0, topY, z1],
          [x1, topY, z1],
          [x1, topY, z0],
          [0, 1, 0],
          tmpColor,
          u0,
          v0,
          u0 + 0.25,
          v0 + 0.25
        );

        // Stepped cliff risers at map edges + gently chamfered hillside embankments on internal terraces
        const getNeighborInfo = (nx: number, ny: number): { top: number; isEdge: boolean; isWater: boolean } => {
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) {
            return { top: baseBottom, isEdge: true, isWater: false };
          }
          const ne = elevation[idxOf(nx, ny, size)];
          return { top: ne === 0 ? -0.14 : tileTopY(ne), isEdge: false, isWater: ne === 0 };
        };

        const embankLit = new THREE.Color(0x8a956d);
        const embankShade = new THREE.Color(0x6d7959);
        const bevel = 0.12;

        const nInfo = getNeighborInfo(x, y - 1);
        if (topY > nInfo.top) {
          if (!nInfo.isEdge && !nInfo.isWater && elev > 0) {
            const dy = topY - nInfo.top;
            const len = Math.hypot(dy, bevel) || 1;
            pushQuad(
              [x1, topY, z0],
              [x1, nInfo.top, z0 - bevel],
              [x0, nInfo.top, z0 - bevel],
              [x0, topY, z0],
              [0, bevel / len, -dy / len],
              embankShade
            );
          } else {
            pushQuad(
              [x1, topY, z0],
              [x1, nInfo.top, z0],
              [x0, nInfo.top, z0],
              [x0, topY, z0],
              [0, 0, -1],
              cliffDark
            );
          }
        }
        const sInfo = getNeighborInfo(x, y + 1);
        if (topY > sInfo.top) {
          if (!sInfo.isEdge && !sInfo.isWater && elev > 0) {
            const dy = topY - sInfo.top;
            const len = Math.hypot(dy, bevel) || 1;
            pushQuad(
              [x0, topY, z1],
              [x0, sInfo.top, z1 + bevel],
              [x1, sInfo.top, z1 + bevel],
              [x1, topY, z1],
              [0, bevel / len, dy / len],
              embankLit
            );
          } else {
            pushQuad(
              [x0, topY, z1],
              [x0, sInfo.top, z1],
              [x1, sInfo.top, z1],
              [x1, topY, z1],
              [0, 0, 1],
              cliffColor
            );
          }
        }
        const wInfo = getNeighborInfo(x - 1, y);
        if (topY > wInfo.top) {
          if (!wInfo.isEdge && !wInfo.isWater && elev > 0) {
            const dy = topY - wInfo.top;
            const len = Math.hypot(dy, bevel) || 1;
            pushQuad(
              [x0, topY, z0],
              [x0 - bevel, wInfo.top, z0],
              [x0 - bevel, wInfo.top, z1],
              [x0, topY, z1],
              [-dy / len, bevel / len, 0],
              embankShade
            );
          } else {
            pushQuad(
              [x0, topY, z0],
              [x0, wInfo.top, z0],
              [x0, wInfo.top, z1],
              [x0, topY, z1],
              [-1, 0, 0],
              cliffDark
            );
          }
        }
        const eInfo = getNeighborInfo(x + 1, y);
        if (topY > eInfo.top) {
          if (!eInfo.isEdge && !eInfo.isWater && elev > 0) {
            const dy = topY - eInfo.top;
            const len = Math.hypot(dy, bevel) || 1;
            pushQuad(
              [x1, topY, z1],
              [x1 + bevel, eInfo.top, z1],
              [x1 + bevel, eInfo.top, z0],
              [x1, topY, z0],
              [dy / len, bevel / len, 0],
              embankLit
            );
          } else {
            pushQuad(
              [x1, topY, z1],
              [x1, eInfo.top, z1],
              [x1, eInfo.top, z0],
              [x1, topY, z0],
              [1, 0, 0],
              cliffColor
            );
          }
        }
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: textureFactory.getTerrainGrain(),
      roughness: 0.9,
      metalness: 0.02,
    });

    this.terrainMesh = new THREE.Mesh(geom, mat);
    this.terrainMesh.receiveShadow = true;
    this.terrainMesh.castShadow = true;
    this.terrainMesh.name = 'terrain';
    this.group.add(this.terrainMesh);

    // Subtle dark-slate museum diorama base plinth underneath the whole map
    const plinthGeom = new THREE.BoxGeometry(size * TILE_SIZE + 0.35, 0.35, size * TILE_SIZE + 0.35);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x333c44,
      roughness: 0.82,
      metalness: 0.1,
    });
    this.plinthMesh = new THREE.Mesh(plinthGeom, plinthMat);
    this.plinthMesh.position.set(0, baseBottom - 0.17, 0);
    this.plinthMesh.receiveShadow = true;
    this.group.add(this.plinthMesh);

    // Shimmering animated water plane covering elevation=0 bay & river tiles
    const waterGeom = new THREE.PlaneGeometry(size * TILE_SIZE - 0.02, size * TILE_SIZE - 0.02);
    waterGeom.rotateX(-Math.PI / 2);
    const rep = Math.max(5, Math.round(size / 5));
    if (this.waterMat.map) this.waterMat.map.repeat.set(rep, rep);
    if (this.waterMat.bumpMap) this.waterMat.bumpMap.repeat.set(rep, rep);
    this.waterMesh = new THREE.Mesh(waterGeom, this.waterMat);
    this.waterMesh.position.set(0, 0.06, 0);
    this.waterMesh.receiveShadow = true;
    this.group.add(this.waterMesh);

    if (foamPositions.length > 0) {
      const foamGeom = new THREE.BufferGeometry();
      foamGeom.setAttribute('position', new THREE.Float32BufferAttribute(foamPositions, 3));
      this.foamMesh = new THREE.Mesh(foamGeom, this.foamMat);
      this.group.add(this.foamMesh);
    }
  }

  public syncDynamicWater(world: WorldState, elapsedSec: number): void {
    if (this.lastSeason !== world.clock.season) {
      this.rebuildTerrain(world);
    }

    // Gentle tide/wave animation + scrolling wave shimmer on bay water
    if (this.waterMesh) {
      const surgeBoost = world.activeEvent === 'storm_surge' ? 0.13 : 0;
      const tideY = 0.06 + surgeBoost + Math.sin(elapsedSec * 1.8) * 0.014;
      this.waterMesh.position.y = tideY;
      if (this.foamMesh) {
        this.foamMesh.position.y = surgeBoost + Math.sin(elapsedSec * 2.1) * 0.012;
        this.foamMat.opacity = 0.44 + Math.sin(elapsedSec * 2.4) * 0.14;
      }
      if (this.waterMat.map) {
        this.waterMat.map.offset.set(elapsedSec * 0.022, elapsedSec * 0.014);
      }
      if (this.waterMat.bumpMap) {
        this.waterMat.bumpMap.offset.set(-elapsedSec * 0.018, elapsedSec * 0.024);
      }
      this.waterMat.color.setHex(
        world.activeEvent === 'storm_surge' || world.activeEvent === 'cloudburst'
          ? 0x7fb4cc
          : 0xffffff
      );
    }

    // Clear old flood/pond overlays and rebuild lightweight meshes for active wet tiles
    for (const m of this.floodMeshes) {
      m.geometry.dispose();
      this.floodGroup.remove(m);
    }
    this.floodMeshes = [];

    const { size, elevation, waterDepth, retentionFill, tiles } = world;
    const tilePlane = new THREE.PlaneGeometry(TILE_SIZE * 0.92, TILE_SIZE * 0.92);
    tilePlane.rotateX(-Math.PI / 2);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = idxOf(x, y, size);
        const elev = elevation[idx];
        if (elev === 0) continue;

        const t = tiles[idx];
        const depth = waterDepth[idx];
        const fill = retentionFill[idx];

        if (t.infra === 'retention_pond' && fill > 0.08) {
          const { wx, wz } = tileWorldCenter(x, y, size);
          const geom = tilePlane.clone();
          const m = new THREE.Mesh(geom, this.pondMat);
          const fillH = Math.min(0.14, 0.04 + fill * 0.04);
          m.position.set(wx, tileTopY(elev) + fillH, wz);
          m.scale.set(0.76, 1, 0.76);
          this.floodGroup.add(m);
          this.floodMeshes.push(m);
        } else if (depth > 0.22) {
          const { wx, wz } = tileWorldCenter(x, y, size);
          const geom = tilePlane.clone();
          const m = new THREE.Mesh(geom, this.floodMat);
          const h = Math.min(0.18, 0.03 + depth * 0.12);
          m.position.set(wx, tileTopY(elev) + h, wz);
          this.floodGroup.add(m);
          this.floodMeshes.push(m);
        }
      }
    }

    tilePlane.dispose();
  }

  public getTerrainMesh(): THREE.Mesh | null {
    return this.terrainMesh;
  }

  public getWaterMesh(): THREE.Mesh | null {
    return this.waterMesh;
  }

  public dispose(): void {
    if (this.terrainMesh) {
      this.terrainMesh.geometry.dispose();
      (this.terrainMesh.material as THREE.Material).dispose();
    }
    if (this.plinthMesh) {
      this.plinthMesh.geometry.dispose();
      (this.plinthMesh.material as THREE.Material).dispose();
    }
    if (this.waterMesh) {
      this.waterMesh.geometry.dispose();
    }
    if (this.foamMesh) {
      this.foamMesh.geometry.dispose();
    }
    for (const m of this.floodMeshes) {
      m.geometry.dispose();
    }
    this.waterMat.dispose();
    this.foamMat.dispose();
    this.floodMat.dispose();
    this.pondMat.dispose();
  }
}
