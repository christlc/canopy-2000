import * as THREE from 'three';
import { coordsOf, idxOf } from '../sim/world';
import type { WorldState } from '../sim/types';
import { tileTopY, tileWorldCenter } from './TerrainMesh';
import { getNetworkTileRampInfo } from './BuildingFactory';
import { textureFactory } from './TextureFactory';

export type VisualAgentKind = 'tram' | 'bike' | 'walk' | 'car' | 'bus' | 'ferry';

function cardinalBitBetween(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === -1) return 0;
  if (dx === 1 && dy === 0) return 1;
  if (dx === 0 && dy === 1) return 2;
  if (dx === -1 && dy === 0) return 3;
  return -1;
}

function tileSurfaceAtOffset(
  world: WorldState,
  x: number,
  y: number,
  towardBit: number,
  u: number
): number {
  const info = getNetworkTileRampInfo(world, x, y);
  const elev = world.elevation[idxOf(x, y, world.size)];
  const base = tileTopY(elev) + info.deckY;
  const oppBit = (towardBit + 2) % 4;
  if (info.fullRampBit === towardBit) {
    return base + (0.5 + u) * info.riseByBit[towardBit];
  }
  if (info.fullRampBit === oppBit) {
    return base + (0.5 - u) * info.riseByBit[oppBit];
  }
  if (info.riseByBit[towardBit] > 0.02) {
    return base + (u / 0.5) * info.riseByBit[towardBit];
  }
  return base;
}

function sampleSegmentSurfaceY(
  world: WorldState,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  frac: number
): number {
  const bitAB = cardinalBitBetween(ax, ay, bx, by);
  if (bitAB < 0) {
    const eA = world.elevation[idxOf(ax, ay, world.size)];
    const eB = world.elevation[idxOf(bx, by, world.size)];
    const yA = tileTopY(eA) + (eA === 0 ? 0.18 : 0.015);
    const yB = tileTopY(eB) + (eB === 0 ? 0.18 : 0.015);
    return yA + (yB - yA) * frac;
  }
  if (frac <= 0.5) {
    return tileSurfaceAtOffset(world, ax, ay, bitAB, frac);
  }
  return tileSurfaceAtOffset(world, bx, by, (bitAB + 2) % 4, 1 - frac);
}

export interface FollowableAgentInfo {
  id: string;
  kind: VisualAgentKind;
  label: string;
  routeSummary: string;
  riders: number;
}

interface MovingAgent {
  id: string;
  mode: VisualAgentKind;
  label: string;
  routeSummary: string;
  riders: number;
  mesh: THREE.Object3D;
  path: number[];
  t: number; // progress 0..(path.length-1)
  dir: 1 | -1;
  speed: number;
  laneOffset: number;
}

interface SailingFerry {
  id: string;
  label: string;
  routeSummary: string;
  riders: number;
  group: THREE.Group;
  curve: THREE.QuadraticBezierCurve3;
  t: number;
  dir: 1 | -1;
  speed: number;
}

interface CloudShadow {
  mesh: THREE.Mesh;
  speedX: number;
  speedZ: number;
  baseOpacity: number;
}

interface Seabird {
  group: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  centerX: number;
  centerZ: number;
  altitude: number;
  radius: number;
  angle: number;
  speed: number;
  flapPhase: number;
}

interface DustPuff {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

interface FloatingPopup {
  sprite: THREE.Sprite;
  tex: THREE.CanvasTexture;
  life: number;
  maxLife: number;
}

/**
 * Renders animated micro-life (grass-track trams, electric buses, sailing bay ferries with wakes,
 * cyclists, pedestrians, sparse cars), drifting cloud shadows, coastal seabirds, build dust puffs,
 * floating 3D cost popups, and dynamic monsoon rain streaks. Also exposes pickable agents for Ride-Along Follow-Cam.
 */
export class AgentAndWeatherSystem {
  public readonly group = new THREE.Group();
  private agentsGroup = new THREE.Group();
  private ferryGroup = new THREE.Group();
  private cloudGroup = new THREE.Group();
  private birdGroup = new THREE.Group();
  private dustGroup = new THREE.Group();

  private agents: MovingAgent[] = [];
  private ferries: SailingFerry[] = [];
  private clouds: CloudShadow[] = [];
  private birds: Seabird[] = [];
  private dustPuffs: DustPuff[] = [];
  private floatingPopups: FloatingPopup[] = [];
  private lastCorridorSig = '';
  private lastBirdSig = '';

  private rainLines: THREE.LineSegments;
  private rainMat: THREE.LineBasicMaterial;
  private rainPositions: Float32Array;
  private rainCount = 1100;
  private rainSpan = 64;

  private atmoPoints: THREE.Points;
  private atmoMat: THREE.PointsMaterial;
  private atmoPositions: Float32Array;
  private atmoCount = 240;
  private atmoElapsed = 0;

  private tramGeom = new THREE.BoxGeometry(0.18, 0.14, 0.56);
  private busGeom = new THREE.BoxGeometry(0.16, 0.13, 0.36);
  private bikeGeom = new THREE.BoxGeometry(0.07, 0.09, 0.14);
  private walkGeom = new THREE.CylinderGeometry(0.032, 0.035, 0.1, 5);
  private carGeom = new THREE.BoxGeometry(0.14, 0.09, 0.22);
  private dustGeom = new THREE.SphereGeometry(0.075, 6, 5);

  private tramMat = new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.35, metalness: 0.15 });
  private busMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.15 });
  private bikeMats = [
    new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.5 }),
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.5 }),
    new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.5 }),
    new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.5 }),
  ];
  private walkMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.65 });
  private carMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.4, metalness: 0.2 });
  private ferryHullMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.1 });
  private ferryCabinMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.3, metalness: 0.2 });
  private wakeMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.65 });
  private birdMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide });

  constructor() {
    this.group.add(this.agentsGroup);
    this.group.add(this.ferryGroup);
    this.group.add(this.cloudGroup);
    this.group.add(this.birdGroup);
    this.group.add(this.dustGroup);

    // 5 slow-drifting translucent cloud shadows across the diorama
    const cloudTex = textureFactory.getCloudShadow();
    const cloudConfigs = [
      { x: -12, z: -8, scale: 11, sx: 0.45, sz: 0.28, op: 0.72 },
      { x: 4, z: -14, scale: 9, sx: 0.38, sz: 0.24, op: 0.62 },
      { x: 14, z: 4, scale: 12, sx: 0.42, sz: 0.26, op: 0.68 },
      { x: -6, z: 11, scale: 10, sx: 0.5, sz: 0.3, op: 0.65 },
      { x: 2, z: 2, scale: 8.5, sx: 0.36, sz: 0.22, op: 0.58 },
    ];
    for (const cfg of cloudConfigs) {
      const geom = new THREE.PlaneGeometry(cfg.scale, cfg.scale * 0.78);
      geom.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        map: cloudTex,
        transparent: true,
        opacity: cfg.op,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(cfg.x, 3.6, cfg.z);
      this.cloudGroup.add(mesh);
      this.clouds.push({ mesh, speedX: cfg.sx, speedZ: cfg.sz, baseOpacity: cfg.op });
    }

    // Slanted 3D rain streaks (2 vertices per streak) covering up to 64x64 maps
    this.rainPositions = new Float32Array(this.rainCount * 6);
    for (let i = 0; i < this.rainCount; i++) {
      const rx = (Math.random() - 0.5) * this.rainSpan;
      const ry = Math.random() * 15 + 0.5;
      const rz = (Math.random() - 0.5) * this.rainSpan;
      const base = i * 6;
      this.rainPositions[base] = rx;
      this.rainPositions[base + 1] = ry;
      this.rainPositions[base + 2] = rz;
      this.rainPositions[base + 3] = rx + 0.14;
      this.rainPositions[base + 4] = ry - 0.72;
      this.rainPositions[base + 5] = rz + 0.04;
    }
    const rainGeom = new THREE.BufferGeometry();
    rainGeom.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeom, this.rainMat);
    this.rainLines.visible = false;
    this.rainLines.frustumCulled = false;
    this.group.add(this.rainLines);

    // Subtle seasonal & heatwave atmospheric particles (heat shimmer motes / winter snow flurries)
    this.atmoPositions = new Float32Array(this.atmoCount * 3);
    for (let i = 0; i < this.atmoCount; i++) {
      this.atmoPositions[i * 3] = (Math.random() - 0.5) * this.rainSpan;
      this.atmoPositions[i * 3 + 1] = Math.random() * 11 + 0.4;
      this.atmoPositions[i * 3 + 2] = (Math.random() - 0.5) * this.rainSpan;
    }
    const atmoGeom = new THREE.BufferGeometry();
    atmoGeom.setAttribute('position', new THREE.BufferAttribute(this.atmoPositions, 3));
    this.atmoMat = new THREE.PointsMaterial({
      color: 0xfef3c7,
      size: 0.16,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.atmoPoints = new THREE.Points(atmoGeom, this.atmoMat);
    this.atmoPoints.visible = false;
    this.atmoPoints.frustumCulled = false;
    this.group.add(this.atmoPoints);
  }

  private createFerryBoat(): THREE.Group {
    const boat = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.52), this.ferryHullMat);
    hull.position.y = 0.04;
    hull.castShadow = true;
    boat.add(hull);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.3), this.ferryCabinMat);
    cabin.position.set(0, 0.12, -0.02);
    cabin.castShadow = true;
    boat.add(cabin);

    // Subtle trailing white foam wake behind stern
    for (let w = 0; w < 3; w++) {
      const wake = new THREE.Mesh(
        new THREE.PlaneGeometry(0.14 + w * 0.05, 0.14),
        this.wakeMat
      );
      wake.rotation.x = -Math.PI / 2;
      wake.position.set(0, 0.015, -0.34 - w * 0.18);
      boat.add(wake);
    }
    return boat;
  }

  public spawnDustBurst(wx: number, wy: number, wz: number, colorHex: number = 0xede6d8): void {
    const count = 6;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const spd = 0.45 + Math.random() * 0.4;
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.dustGeom, mat);
      mesh.position.set(wx + Math.cos(angle) * 0.12, wy + 0.08, wz + Math.sin(angle) * 0.12);
      this.dustGroup.add(mesh);
      this.dustPuffs.push({
        mesh,
        vx: Math.cos(angle) * spd,
        vy: 0.75 + Math.random() * 0.45,
        vz: Math.sin(angle) * spd,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.16,
      });
    }
  }

  public syncCorridors(world: WorldState): void {
    const { size, tiles, elevation } = world;

    const ferryPiers: number[] = [];
    const busStops: number[] = [];
    const waterCentroids: Array<{ wx: number; wz: number }> = [];

    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      if (t.infra === 'ferry_pier' && !t.flooded) ferryPiers.push(i);
      if (t.infra === 'bus_stop' && !t.flooded) busStops.push(i);
      if ((t.infra === 'wetland' || elevation[i] === 0) && i % 23 === 0) {
        const c = coordsOf(i, size);
        waterCentroids.push(tileWorldCenter(c.x, c.y, size));
      }
    }

    const sig = `${size}|${world.corridors.length}|${world.metrics.carPct}|${ferryPiers.join(',')}|${busStops.join(',')}|${world.corridors
      .map((c) => `${c.mode}:${c.path[0]}:${c.path.length}`)
      .join(',')}`;

    if (sig !== this.lastCorridorSig) {
      this.lastCorridorSig = sig;

      while (this.agentsGroup.children.length > 0) {
        this.agentsGroup.remove(this.agentsGroup.children[0]);
      }
      this.agents = [];

      while (this.ferryGroup.children.length > 0) {
        const child = this.ferryGroup.children[0];
        child.traverse((obj) => {
          if (obj instanceof THREE.Mesh) obj.geometry.dispose();
        });
        this.ferryGroup.remove(child);
      }
      this.ferries = [];

      let colorIdx = 0;
      let agentSeq = 0;
      const hasBuses = busStops.length > 0;

      for (const c of world.corridors) {
        if (c.path.length < 2) continue;

        let count = 1;
        if (c.mode === 'tram') count = Math.min(3, Math.max(1, Math.floor(c.path.length / 7)));
        else if (c.mode === 'bike') count = Math.min(4, Math.max(2, Math.floor(c.path.length / 4)));
        else if (c.mode === 'walk') count = 3;
        else if (c.mode === 'car') {
          count = world.metrics.carPct < 12 ? 1 : Math.min(3, Math.ceil(world.metrics.carPct / 18));
        }

        const startC = coordsOf(c.path[0], size);
        const endC = coordsOf(c.path[c.path.length - 1], size);
        const summary = `(${startC.x},${startC.y}) ↔ (${endC.x},${endC.y})`;

        for (let k = 0; k < count; k++) {
          let visualKind: VisualAgentKind = c.mode;
          let geom: THREE.BufferGeometry;
          let mat: THREE.Material;
          let speed = 1.6;
          let lane = 0;
          let label = 'Commuter';
          let riders = 1;

          if (c.mode === 'tram') {
            geom = this.tramGeom;
            mat = this.tramMat;
            speed = 2.4;
            lane = 0;
            label = `Grass-Track Tram #${k + 1}`;
            riders = 34 + ((agentSeq * 7) % 28);
          } else if (c.mode === 'car' && hasBuses && k === 0) {
            // Spawn electric city buses along active street corridors when Bus Stops exist
            visualKind = 'bus';
            geom = this.busGeom;
            mat = this.busMat;
            speed = 1.85;
            lane = 0.12;
            label = `Electric Bus Line ${((agentSeq % 4) + 1)}`;
            riders = 18 + ((agentSeq * 5) % 16);
          } else if (c.mode === 'bike') {
            geom = this.bikeGeom;
            mat = this.bikeMats[colorIdx++ % this.bikeMats.length];
            speed = 1.55 + (k % 3) * 0.25;
            lane = k % 2 === 0 ? 0.1 : -0.1;
            label = 'Greenway Cyclist';
            riders = 1;
          } else if (c.mode === 'walk') {
            geom = this.walkGeom;
            mat = this.walkMat;
            speed = 0.65 + (k % 2) * 0.15;
            lane = (k - 1) * 0.14;
            label = 'Neighborhood Pedestrian';
            riders = 1;
          } else {
            geom = this.carGeom;
            mat = this.carMat;
            speed = 1.9;
            lane = k % 2 === 0 ? 0.13 : -0.13;
            label = 'EV Commuter Car';
            riders = 1;
          }

          const id = `agent-${agentSeq++}`;
          const mesh = new THREE.Mesh(geom, mat);
          mesh.castShadow = true;
          mesh.userData.agentId = id;
          this.agentsGroup.add(mesh);

          this.agents.push({
            id,
            mode: visualKind,
            label,
            routeSummary: summary,
            riders,
            mesh,
            path: c.path,
            t: (k / count) * (c.path.length - 1),
            dir: k % 2 === 0 ? 1 : -1,
            speed,
            laneOffset: lane,
          });
        }
      }

      // Spawn animated Electric Ferry catamarans sailing between operational Ferry Piers!
      if (ferryPiers.length >= 2) {
        const pairCount = Math.min(3, ferryPiers.length - 1);
        for (let p = 0; p < pairCount; p++) {
          const aIdx = ferryPiers[p];
          const bIdx = ferryPiers[(p + 1) % ferryPiers.length];
          const aC = coordsOf(aIdx, size);
          const bC = coordsOf(bIdx, size);
          const aW = tileWorldCenter(aC.x, aC.y, size);
          const bW = tileWorldCenter(bC.x, bC.y, size);

          // Curve gently seaward into the bay water
          const midX = (aW.wx + bW.wx) * 0.5;
          const midZ = (aW.wz + bW.wz) * 0.5 + 1.85;
          const curve = new THREE.QuadraticBezierCurve3(
            new THREE.Vector3(aW.wx, 0.08, aW.wz + 0.55),
            new THREE.Vector3(midX, 0.08, midZ),
            new THREE.Vector3(bW.wx, 0.08, bW.wz + 0.55)
          );

          const id = `ferry-${p}`;
          const boat = this.createFerryBoat();
          boat.userData.agentId = id;
          boat.traverse((obj) => {
            obj.userData.agentId = id;
          });
          this.ferryGroup.add(boat);

          const riders = Math.max(12, Math.round((world.stopRidership[aIdx] || 28) * 0.45));
          this.ferries.push({
            id,
            label: `Electric Ferry Catamaran #${p + 1}`,
            routeSummary: `Pier (${aC.x},${aC.y}) ↔ Pier (${bC.x},${bC.y})`,
            riders,
            group: boat,
            curve,
            t: p * 0.35,
            dir: p % 2 === 0 ? 1 : -1,
            speed: 0.085,
          });
        }
      }
    }

    // Coastal seabirds circling lazily above wetlands & bay
    const birdSig = `${size}|${waterCentroids.length > 0 ? 1 : 0}`;
    if (birdSig !== this.lastBirdSig) {
      this.lastBirdSig = birdSig;
      while (this.birdGroup.children.length > 0) {
        const ch = this.birdGroup.children[0];
        ch.traverse((obj) => {
          if (obj instanceof THREE.Mesh) obj.geometry.dispose();
        });
        this.birdGroup.remove(ch);
      }
      this.birds = [];

      const anchors =
        waterCentroids.length > 0
          ? waterCentroids.slice(0, 4)
          : [{ wx: -4, wz: 6 }, { wx: 5, wz: 4 }];
      anchors.forEach((anc, idx) => {
        for (let k = 0; k < 2; k++) {
          const g = new THREE.Group();
          const wingGeom = new THREE.PlaneGeometry(0.14, 0.045);
          wingGeom.rotateX(-Math.PI / 2);
          const leftWing = new THREE.Mesh(wingGeom, this.birdMat);
          leftWing.position.x = -0.06;
          const rightWing = new THREE.Mesh(wingGeom.clone(), this.birdMat);
          rightWing.position.x = 0.06;
          g.add(leftWing, rightWing);
          this.birdGroup.add(g);
          this.birds.push({
            group: g,
            leftWing,
            rightWing,
            centerX: anc.wx,
            centerZ: anc.wz,
            altitude: 2.4 + (idx % 3) * 0.45 + k * 0.25,
            radius: 1.8 + k * 0.7,
            angle: idx * 1.4 + k * 2.5,
            speed: 0.42 + k * 0.12,
            flapPhase: idx + k * 1.8,
          });
        }
      });
    }
  }

  public getPickableObjects(): THREE.Object3D[] {
    return [...this.agentsGroup.children, ...this.ferryGroup.children];
  }

  public getAgentInfo(agentId: string): FollowableAgentInfo | null {
    const a = this.agents.find((x) => x.id === agentId);
    if (a) {
      return { id: a.id, kind: a.mode, label: a.label, routeSummary: a.routeSummary, riders: a.riders };
    }
    const f = this.ferries.find((x) => x.id === agentId);
    if (f) {
      return { id: f.id, kind: 'ferry', label: f.label, routeSummary: f.routeSummary, riders: f.riders };
    }
    return null;
  }

  public getAgentPosition(agentId: string, out: THREE.Vector3): boolean {
    const a = this.agents.find((x) => x.id === agentId);
    if (a) {
      out.copy(a.mesh.position);
      return true;
    }
    const f = this.ferries.find((x) => x.id === agentId);
    if (f) {
      out.copy(f.group.position);
      return true;
    }
    return false;
  }

  public animate(world: WorldState, deltaSec: number, paused: boolean): void {
    const dt = paused ? 0 : deltaSec;
    const { size, clock } = world;
    const halfBound = size * 0.62;

    // 1. Move road/tram/bike/pedestrian/bus agents smoothly along flat roads, ramps, bridges, and stairs
    for (const a of this.agents) {
      const maxIdx = a.path.length - 1;
      a.t += a.dir * a.speed * dt;
      if (a.t >= maxIdx) {
        a.t = maxIdx;
        a.dir = -1;
      } else if (a.t <= 0) {
        a.t = 0;
        a.dir = 1;
      }

      const seg = Math.min(maxIdx - 1, Math.floor(a.t));
      const frac = a.t - seg;
      const idxA = a.path[seg];
      const idxB = a.path[seg + 1];

      const cA = coordsOf(idxA, size);
      const cB = coordsOf(idxB, size);
      const pA = tileWorldCenter(cA.x, cA.y, size);
      const pB = tileWorldCenter(cB.x, cB.y, size);

      const surfaceY = sampleSegmentSurfaceY(world, cA.x, cA.y, cB.x, cB.y, frac);
      const clearance = a.mode === 'tram' || a.mode === 'bus' ? 0.085 : 0.065;

      const wx = pA.wx + (pB.wx - pA.wx) * frac;
      const wz = pA.wz + (pB.wz - pA.wz) * frac;
      const wy = surfaceY + clearance;

      const dx = pB.wx - pA.wx;
      const dz = pB.wz - pA.wz;
      const len = Math.hypot(dx, dz) || 1;
      const ox = (-dz / len) * a.laneOffset;
      const oz = (dx / len) * a.laneOffset;

      // Pitch vehicles along uphill/downhill ramp slope; keep walkers naturally upright on stairs
      let dyLook = 0;
      if (a.mode !== 'walk') {
        const f0 = Math.max(0, frac - 0.04);
        const f1 = Math.min(1, frac + 0.04);
        const y0 = sampleSegmentSurfaceY(world, cA.x, cA.y, cB.x, cB.y, f0);
        const y1 = sampleSegmentSurfaceY(world, cA.x, cA.y, cB.x, cB.y, f1);
        dyLook = ((y1 - y0) / (f1 - f0)) * a.dir;
      }

      a.mesh.position.set(wx + ox, wy, wz + oz);
      a.mesh.lookAt(wx + ox + dx * a.dir, wy + dyLook, wz + oz + dz * a.dir);
    }

    // 2. Sail Electric Ferry catamarans across bay curves
    const ferryPos = new THREE.Vector3();
    const ferryLook = new THREE.Vector3();
    for (const f of this.ferries) {
      f.t += f.dir * f.speed * dt;
      if (f.t >= 0.98) {
        f.t = 0.98;
        f.dir = -1;
      } else if (f.t <= 0.02) {
        f.t = 0.02;
        f.dir = 1;
      }
      f.curve.getPointAt(f.t, ferryPos);
      const lookT = Math.max(0.001, Math.min(0.999, f.t + f.dir * 0.04));
      f.curve.getPointAt(lookT, ferryLook);
      f.group.position.copy(ferryPos);
      f.group.lookAt(ferryLook);
    }

    // 3. Drift soft daytime cloud shadows across the diorama
    const isDaytime = clock.hour >= 7 && clock.hour <= 18 && world.activeEvent !== 'cloudburst';
    this.cloudGroup.visible = isDaytime;
    if (isDaytime) {
      for (const cl of this.clouds) {
        cl.mesh.position.x += cl.speedX * deltaSec;
        cl.mesh.position.z += cl.speedZ * deltaSec;
        if (cl.mesh.position.x > halfBound) cl.mesh.position.x = -halfBound;
        if (cl.mesh.position.z > halfBound) cl.mesh.position.z = -halfBound;
      }
    }

    // 4. Circle coastal seabirds lazily overhead
    const birdsVisible = clock.hour >= 6 && clock.hour <= 19 && world.activeEvent === 'clear';
    this.birdGroup.visible = birdsVisible;
    if (birdsVisible) {
      for (const b of this.birds) {
        b.angle += b.speed * deltaSec;
        b.flapPhase += deltaSec * 9.5;
        const bx = b.centerX + Math.cos(b.angle) * b.radius;
        const bz = b.centerZ + Math.sin(b.angle) * b.radius;
        b.group.position.set(bx, b.altitude + Math.sin(b.angle * 2) * 0.14, bz);
        b.group.rotation.y = -b.angle;
        const flap = Math.sin(b.flapPhase) * 0.48;
        b.leftWing.rotation.z = flap;
        b.rightWing.rotation.z = -flap;
      }
    }

    // 5. Update build/bulldoze dust puff particles
    for (let i = this.dustPuffs.length - 1; i >= 0; i--) {
      const p = this.dustPuffs[i];
      p.life += deltaSec;
      if (p.life >= p.maxLife) {
        (p.mesh.material as THREE.Material).dispose();
        this.dustGroup.remove(p.mesh);
        this.dustPuffs.splice(i, 1);
      } else {
        const k = p.life / p.maxLife;
        p.mesh.position.x += p.vx * deltaSec;
        p.mesh.position.y += p.vy * deltaSec;
        p.mesh.position.z += p.vz * deltaSec;
        const s = 1 + k * 1.4;
        p.mesh.scale.set(s, s * 0.75, s);
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.72 * (1 - k);
      }
    }

    // 5b. Update rising 3D floating cost/action popups
    for (let i = this.floatingPopups.length - 1; i >= 0; i--) {
      const fp = this.floatingPopups[i];
      fp.life += deltaSec;
      if (fp.life >= fp.maxLife) {
        fp.tex.dispose();
        (fp.sprite.material as THREE.Material).dispose();
        this.dustGroup.remove(fp.sprite);
        this.floatingPopups.splice(i, 1);
      } else {
        const k = fp.life / fp.maxLife;
        fp.sprite.position.y += deltaSec * 1.15;
        (fp.sprite.material as THREE.SpriteMaterial).opacity = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8;
      }
    }

    // 6. Slanted 3D rain streaks (storms + spring drizzle) scaled to full map size
    const span = Math.max(48, size * 1.15);
    if (Math.abs(span - this.rainSpan) > 1) {
      this.rainSpan = span;
      for (let i = 0; i < this.rainCount; i++) {
        const rx = (Math.random() - 0.5) * span;
        const ry = Math.random() * 15 + 0.5;
        const rz = (Math.random() - 0.5) * span;
        const base = i * 6;
        this.rainPositions[base] = rx;
        this.rainPositions[base + 1] = ry;
        this.rainPositions[base + 2] = rz;
        this.rainPositions[base + 3] = rx + 0.14;
        this.rainPositions[base + 4] = ry - 0.72;
        this.rainPositions[base + 5] = rz + 0.04;
      }
      for (let i = 0; i < this.atmoCount; i++) {
        this.atmoPositions[i * 3] = (Math.random() - 0.5) * span;
        this.atmoPositions[i * 3 + 1] = Math.random() * 11 + 0.4;
        this.atmoPositions[i * 3 + 2] = (Math.random() - 0.5) * span;
      }
      this.atmoPoints.geometry.attributes.position.needsUpdate = true;
    }

    const isCloudburst = world.activeEvent === 'cloudburst';
    const isSurge = world.activeEvent === 'storm_surge';
    const isDrizzle = !isCloudburst && !isSurge && world.metrics.rainfallMmHr > 0;
    const raining = isCloudburst || isSurge || isDrizzle;
    this.rainLines.visible = raining;
    if (raining) {
      const activeCount = isDrizzle ? Math.min(this.rainCount, 360) : this.rainCount;
      this.rainLines.geometry.setDrawRange(0, activeCount * 2);

      const fallSpeed = isCloudburst ? 19 : isSurge ? 15 : 11;
      const windX = isSurge ? 6.2 : isCloudburst ? 2.6 : 1.1;
      const windZ = isSurge ? 2.4 : isCloudburst ? 0.9 : 0.35;
      const streakDur = isSurge ? 0.062 : isCloudburst ? 0.048 : 0.046;
      const dx = windX * streakDur;
      const dy = fallSpeed * streakDur;
      const dz = windZ * streakDur;

      this.rainMat.color.setHex(isSurge ? 0x93c5fd : isCloudburst ? 0xbae6fd : 0xe0f2fe);
      this.rainMat.opacity = isSurge ? 0.66 : isCloudburst ? 0.62 : 0.38;

      const halfSpan = span * 0.5;
      for (let i = 0; i < activeCount; i++) {
        const base = i * 6;
        let x = this.rainPositions[base] + windX * deltaSec;
        let y = this.rainPositions[base + 1] - fallSpeed * deltaSec;
        let z = this.rainPositions[base + 2] + windZ * deltaSec;
        if (y < 0.1 || x > halfSpan || x < -halfSpan || z > halfSpan || z < -halfSpan) {
          x = (Math.random() - 0.5) * span;
          y = 13.5 + Math.random() * 4;
          z = (Math.random() - 0.5) * span;
        }
        this.rainPositions[base] = x;
        this.rainPositions[base + 1] = y;
        this.rainPositions[base + 2] = z;
        this.rainPositions[base + 3] = x + dx;
        this.rainPositions[base + 4] = y - dy;
        this.rainPositions[base + 5] = z + dz;
      }
      this.rainLines.geometry.attributes.position.needsUpdate = true;
    }

    // 7. Subtle atmospheric motes: heatwave rising shimmer & clear winter snow flurries
    this.atmoElapsed += deltaSec;
    const isHeatwave = !raining && world.activeEvent === 'heatwave';
    const isWinterFlurry = !raining && !isHeatwave && world.clock.season === 'winter';
    this.atmoPoints.visible = isHeatwave || isWinterFlurry;
    if (this.atmoPoints.visible) {
      this.atmoMat.color.setHex(isHeatwave ? 0xfbbf24 : 0xf8fafc);
      this.atmoMat.opacity = isHeatwave ? 0.36 : 0.55;
      this.atmoMat.size = isHeatwave ? 0.17 : 0.18;

      const halfSpan = span * 0.5;
      for (let i = 0; i < this.atmoCount; i++) {
        const idx = i * 3;
        let x = this.atmoPositions[idx];
        let y = this.atmoPositions[idx + 1];
        let z = this.atmoPositions[idx + 2];
        if (isHeatwave) {
          y += (0.85 + (i % 5) * 0.14) * deltaSec;
          x += Math.sin(this.atmoElapsed * 1.8 + i) * 0.25 * deltaSec;
          if (y > 11.5) {
            y = 0.3 + Math.random() * 1.2;
            x = (Math.random() - 0.5) * span;
            z = (Math.random() - 0.5) * span;
          }
        } else {
          // Gentle winter snow flurry
          y -= (1.1 + (i % 4) * 0.22) * deltaSec;
          x += (0.45 + Math.sin(this.atmoElapsed * 1.2 + i * 0.7) * 0.35) * deltaSec;
          z += Math.cos(this.atmoElapsed * 0.9 + i * 0.5) * 0.2 * deltaSec;
          if (y < 0.15 || x > halfSpan || x < -halfSpan || z > halfSpan || z < -halfSpan) {
            y = 10.5 + Math.random() * 3.5;
            x = (Math.random() - 0.5) * span;
            z = (Math.random() - 0.5) * span;
          }
        }
        this.atmoPositions[idx] = x;
        this.atmoPositions[idx + 1] = y;
        this.atmoPositions[idx + 2] = z;
      }
      this.atmoPoints.geometry.attributes.position.needsUpdate = true;
    }
  }

  public spawnFloatingText(wx: number, topY: number, wz: number, text: string, accentHex: string = '#0f766e'): void {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 44;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(6, 6, 148, 32, 16);
    ctx.fill();
    ctx.stroke();

    ctx.font = '800 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(text, 80, 23);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(wx, topY + 0.65, wz);
    sprite.scale.set(1.45, 0.4, 1);
    this.dustGroup.add(sprite);
    this.floatingPopups.push({ sprite, tex, life: 0, maxLife: 1.05 });
  }

  public dispose(): void {
    this.tramGeom.dispose();
    this.busGeom.dispose();
    this.bikeGeom.dispose();
    this.walkGeom.dispose();
    this.carGeom.dispose();
    this.dustGeom.dispose();
    this.tramMat.dispose();
    this.busMat.dispose();
    this.bikeMats.forEach((m) => m.dispose());
    this.walkMat.dispose();
    this.carMat.dispose();
    this.ferryHullMat.dispose();
    this.ferryCabinMat.dispose();
    this.wakeMat.dispose();
    this.birdMat.dispose();
    for (const cl of this.clouds) {
      cl.mesh.geometry.dispose();
      (cl.mesh.material as THREE.Material).dispose();
    }
    for (const p of this.dustPuffs) {
      (p.mesh.material as THREE.Material).dispose();
    }
    for (const fp of this.floatingPopups) {
      fp.tex.dispose();
      (fp.sprite.material as THREE.Material).dispose();
    }
    this.rainLines.geometry.dispose();
    this.rainMat.dispose();
    this.atmoPoints.geometry.dispose();
    this.atmoMat.dispose();
  }
}
