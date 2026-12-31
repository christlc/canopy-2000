import * as THREE from 'three';
import { coordsOf, idxOf, inBounds, PARCEL_GRID, validateToolPlacement } from '../sim/world';
import { computeIsochrone, getTileWealth, queryTileRoutes } from '../sim/systems/mobility';
import { isSunkenCanalTile } from '../sim/systems/hydrology';
import {
  BORDER_NEIGHBORS,
  TOOL_CATALOG,
  type BorderEdge,
  type CommuteMode,
  type LensType,
  type ToolId,
  type WorldState,
  type ZoneType,
} from '../sim/types';
import { TILE_SIZE, tileTopY, tileWorldCenter } from './TerrainMesh';

const ZONE_LENS_HEX: Record<Exclude<ZoneType, 'none'>, number> = {
  green_res: 0x16a34a,
  mixed_use: 0xea580c,
  commercial_hub: 0x2563eb,
  eco_industry: 0xca8a04,
};

const ZONE_EMPTY_HEX: Record<Exclude<ZoneType, 'none'>, number> = {
  green_res: 0x4ade80,
  mixed_use: 0xfb923c,
  commercial_hub: 0x60a5fa,
  eco_industry: 0xfacc15,
};

function isZoneToolId(tool: ToolId): tool is Exclude<ZoneType, 'none'> {
  return (
    tool === 'green_res' ||
    tool === 'mixed_use' ||
    tool === 'commercial_hub' ||
    tool === 'eco_industry'
  );
}

function createZoneFrameGeometry(): THREE.ShapeGeometry {
  const outer = (TILE_SIZE * 0.96) / 2;
  const inner = (TILE_SIZE * 0.76) / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-outer, -outer);
  shape.lineTo(outer, -outer);
  shape.lineTo(outer, outer);
  shape.lineTo(-outer, outer);
  shape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(-inner, -inner);
  hole.lineTo(inner, -inner);
  hole.lineTo(inner, inner);
  hole.lineTo(-inner, inner);
  hole.closePath();
  shape.holes.push(hole);

  const geom = new THREE.ShapeGeometry(shape);
  geom.rotateX(-Math.PI / 2);
  return geom;
}

function makeNeighborLabelTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 56;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(15, 36, 36, 0.88)';
    ctx.beginPath();
    ctx.roundRect(6, 6, 244, 44, 12);
    ctx.fill();
    ctx.strokeStyle = '#14b8a6';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#f0fdfa';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 29);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

const MODE_HEX: Record<CommuteMode, number> = {
  walk: 0xf59e0b,
  bike: 0x10b981,
  bus: 0x0ea5e9,
  tram: 0x06b6d4,
  metro: 0x3b82f6,
  ferry: 0x0284c7,
  car: 0xef4444,
  freight: 0xb45309,
};

const CIVIC_RING_SPEC: Record<'cooling_clinic' | 'civic_school' | 'resilience_depot', { color: number }> = {
  cooling_clinic: { color: 0xe11d48 },
  civic_school: { color: 0x4f46e5 },
  resilience_depot: { color: 0xd97706 },
};

interface RoutePulse {
  mesh: THREE.Mesh;
  curve: THREE.CatmullRomCurve3;
  t: number;
  speed: number;
}

type ZotKind = 'power' | 'flood' | 'road' | 'heat';

function makeZotTexture(kind: ZotKind): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const bg: Record<ZotKind, string> = {
      power: '#d97706',
      flood: '#0284c7',
      road: '#64748b',
      heat: '#dc2626',
    };
    const glyph: Record<ZotKind, string> = {
      power: '⚡',
      flood: '💧',
      road: '!',
      heat: '🔥',
    };
    ctx.beginPath();
    ctx.arc(32, 30, 22, 0, Math.PI * 2);
    ctx.fillStyle = bg[kind];
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph[kind], 32, 31);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function lerpColor(c1: THREE.Color, c2: THREE.Color, t: number, target: THREE.Color): THREE.Color {
  return target.copy(c1).lerp(c2, Math.max(0, Math.min(1, t)));
}

/**
 * Renders interactive data lenses (Thermal, Stormwater + Flow Arrows, 15-Min Isochrone + Metro Links,
 * Mobility & Traffic Congestion, Land Value, Civic Coverage), animated 3D SimCity-4-style Route Query
 * flow ribbons (including Metro & Ferry water arcs), rectangular drag-box previews, floating SC4 warning
 * zots, existing civic coverage discs, 3D regional map-edge arrows + neighbor nameplates,
 * dashed expansion parcel boundaries, and red/green cursor validation.
 */
export class OverlayRenderer {
  public readonly group = new THREE.Group();
  private lensMesh: THREE.InstancedMesh | null = null;
  private wealthRoofMesh: THREE.InstancedMesh | null = null;
  private zoneFrameMesh: THREE.InstancedMesh | null = null;
  private arrowGroup = new THREE.Group();
  private metroLineGroup = new THREE.Group();
  private routeGroup = new THREE.Group();
  private dragBoxGroup = new THREE.Group();
  private civicCoverageGroup = new THREE.Group();
  private regionalGroup = new THREE.Group();
  private parcelGroup = new THREE.Group();
  private districtGroup = new THREE.Group();
  private zotGroup = new THREE.Group();
  private zotBaseYs: Array<{ sprite: THREE.Sprite; baseY: number; phase: number }> = [];
  private zotMats: Partial<Record<ZotKind, THREE.SpriteMaterial>> = {};
  private lastZotSig = '';
  private lastCivicSig = '';
  private lastRegionalSig = '';
  private lastParcelSig = '';
  private lastDistrictSig = '';
  private routePulses: RoutePulse[] = [];
  private lastRouteSig = '';
  private hoverFrame: THREE.LineSegments;
  private selectFrame: THREE.LineSegments;
  private radiusRing: THREE.LineLoop;
  private elapsed = 0;

  private hoverTile: { x: number; y: number } | null = null;
  private selectedTile: { x: number; y: number } | null = null;

  constructor() {
    this.group.add(this.arrowGroup);
    this.group.add(this.metroLineGroup);
    this.group.add(this.routeGroup);
    this.group.add(this.dragBoxGroup);
    this.group.add(this.civicCoverageGroup);
    this.group.add(this.regionalGroup);
    this.group.add(this.parcelGroup);
    this.group.add(this.districtGroup);
    this.group.add(this.zotGroup);

    const box = new THREE.EdgesGeometry(new THREE.BoxGeometry(TILE_SIZE * 1.02, 0.08, TILE_SIZE * 1.02));
    this.hoverFrame = new THREE.LineSegments(
      box,
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 })
    );
    this.hoverFrame.visible = false;
    this.group.add(this.hoverFrame);

    this.selectFrame = new THREE.LineSegments(
      box.clone(),
      new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 1.0 })
    );
    this.selectFrame.visible = false;
    this.group.add(this.selectFrame);

    // Effect radius preview ring
    const ringPts: THREE.Vector3[] = [];
    const segs = 48;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
    }
    const ringGeom = new THREE.BufferGeometry().setFromPoints(ringPts);
    this.radiusRing = new THREE.LineLoop(
      ringGeom,
      new THREE.LineBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.9 })
    );
    this.radiusRing.visible = false;
    this.group.add(this.radiusRing);
  }

  public updateCursor(
    world: WorldState,
    hover: { x: number; y: number } | null,
    selected: { x: number; y: number } | null,
    activeTool: Exclude<ToolId, 'none'>
  ): void {
    this.hoverTile = hover;
    this.selectedTile = selected;

    if (hover) {
      const idx = idxOf(hover.x, hover.y, world.size);
      const { wx, wz } = tileWorldCenter(hover.x, hover.y, world.size);
      const y = tileTopY(world.elevation[idx]) + 0.06;
      this.hoverFrame.position.set(wx, y, wz);
      this.hoverFrame.visible = true;

      // Red / Green (or Zone-accent) placement validation ghost tint
      const hoverMat = this.hoverFrame.material as THREE.LineBasicMaterial;
      if (activeTool === 'inspect') {
        hoverMat.color.setHex(0xffffff);
      } else {
        const check = validateToolPlacement(world, hover.x, hover.y, activeTool);
        if (!check.valid) {
          hoverMat.color.setHex(0xef4444);
        } else if (isZoneToolId(activeTool)) {
          hoverMat.color.setHex(ZONE_LENS_HEX[activeTool]);
        } else {
          hoverMat.color.setHex(0x10b981);
        }
      }

      const spec = TOOL_CATALOG[activeTool];
      if (spec.effectRadius > 0) {
        this.radiusRing.position.set(wx, y + 0.05, wz);
        this.radiusRing.scale.set(spec.effectRadius * TILE_SIZE, 1, spec.effectRadius * TILE_SIZE);
        (this.radiusRing.material as THREE.LineBasicMaterial).color.set(spec.accentColor);
        this.radiusRing.visible = true;
      } else {
        this.radiusRing.visible = false;
      }
    } else {
      this.hoverFrame.visible = false;
      this.radiusRing.visible = false;
    }

    if (selected) {
      const idx = idxOf(selected.x, selected.y, world.size);
      const { wx, wz } = tileWorldCenter(selected.x, selected.y, world.size);
      const y = tileTopY(world.elevation[idx]) + 0.08;
      this.selectFrame.position.set(wx, y, wz);
      this.selectFrame.visible = true;
    } else {
      this.selectFrame.visible = false;
    }
  }

  private clearGroup(g: THREE.Group): void {
    while (g.children.length > 0) {
      const child = g.children[0];
      g.remove(child);
      if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
        child.geometry.dispose();
        if (child.material instanceof THREE.Material) child.material.dispose();
      }
    }
  }

  public syncLens(
    world: WorldState,
    lens: LensType,
    xraySpotlight: boolean,
    activeTool: Exclude<ToolId, 'none'> = 'inspect'
  ): void {
    const { size, elevation, tileTemp, permeability, waterDepth, reach15Min, landValue, flowDownIdx } =
      world;
    const count = size * size;

    this.clearGroup(this.arrowGroup);
    this.clearGroup(this.metroLineGroup);

    if (lens === 'none') {
      if (this.lensMesh) this.lensMesh.visible = false;
      if (this.wealthRoofMesh) this.wealthRoofMesh.visible = false;
      if (this.zoneFrameMesh) this.zoneFrameMesh.visible = false;
      return;
    }

    const zoningActive = isZoneToolId(activeTool);
    const showRoofCaps = lens === 'wealth' || lens === 'zones' || zoningActive;
    const showZoneFrames = lens !== 'zones';

    if (!this.lensMesh || this.lensMesh.count !== count) {
      if (this.lensMesh) {
        this.lensMesh.geometry.dispose();
        (this.lensMesh.material as THREE.Material).dispose();
        this.group.remove(this.lensMesh);
      }
      const geom = new THREE.PlaneGeometry(TILE_SIZE * 0.96, TILE_SIZE * 0.96);
      geom.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
      });
      this.lensMesh = new THREE.InstancedMesh(geom, mat, count);
      this.group.add(this.lensMesh);
    }

    if (showRoofCaps) {
      if (!this.wealthRoofMesh || this.wealthRoofMesh.count !== count) {
        if (this.wealthRoofMesh) {
          this.wealthRoofMesh.geometry.dispose();
          (this.wealthRoofMesh.material as THREE.Material).dispose();
          this.group.remove(this.wealthRoofMesh);
        }
        const roofGeom = new THREE.BoxGeometry(TILE_SIZE * 0.68, 0.055, TILE_SIZE * 0.68);
        const roofMat = new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0.86,
          depthWrite: false,
        });
        this.wealthRoofMesh = new THREE.InstancedMesh(roofGeom, roofMat, count);
        this.group.add(this.wealthRoofMesh);
      }
      this.wealthRoofMesh.visible = true;
    } else if (this.wealthRoofMesh) {
      this.wealthRoofMesh.visible = false;
    }

    if (showZoneFrames) {
      if (!this.zoneFrameMesh || this.zoneFrameMesh.count !== count) {
        if (this.zoneFrameMesh) {
          this.zoneFrameMesh.geometry.dispose();
          (this.zoneFrameMesh.material as THREE.Material).dispose();
          this.group.remove(this.zoneFrameMesh);
        }
        const frameGeom = createZoneFrameGeometry();
        const frameMat = new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0.92,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        this.zoneFrameMesh = new THREE.InstancedMesh(frameGeom, frameMat, count);
        this.group.add(this.zoneFrameMesh);
      }
      this.zoneFrameMesh.visible = true;
    } else if (this.zoneFrameMesh) {
      this.zoneFrameMesh.visible = false;
    }

    this.lensMesh.visible = true;

    // Interactive isochrone origin: hovered tile, else selected tile, else map center
    let isoTimes: Float32Array | null = null;
    if (lens === 'reach') {
      const origin = this.hoverTile ?? this.selectedTile ?? { x: Math.floor(size / 2), y: Math.floor(size / 2) };
      isoTimes = computeIsochrone(world, idxOf(origin.x, origin.y, size));
    }

    const dummy = new THREE.Object3D();
    const roofDummy = new THREE.Object3D();
    const frameDummy = new THREE.Object3D();
    const col = new THREE.Color();
    const zoneCol = new THREE.Color();
    const cCool = new THREE.Color(0x0ea5e9);
    const cGreen = new THREE.Color(0x10b981);
    const cYellow = new THREE.Color(0xfbbf24);
    const cHot = new THREE.Color(0xef4444);
    const cBlueDeep = new THREE.Color(0x1d4ed8);

    const spotCenter = this.hoverTile ?? this.selectedTile;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = idxOf(x, y, size);
        const elev = elevation[idx];
        const t = world.tiles[idx];
        const { wx, wz } = tileWorldCenter(x, y, size);

        // Always render crisp zone-type border frames over other data lenses on empty zoned lots
        // (and on all zoned lots while a zone brush is active) so zoning stays unmistakable!
        if (showZoneFrames && this.zoneFrameMesh) {
          if (elev > 0 && t.zone !== 'none' && (zoningActive || t.tier === 0)) {
            zoneCol.setHex(t.tier === 0 ? ZONE_EMPTY_HEX[t.zone] : ZONE_LENS_HEX[t.zone]);
            frameDummy.position.set(wx, tileTopY(elev) + 0.075, wz);
            frameDummy.scale.set(1, 1, 1);
            frameDummy.updateMatrix();
            this.zoneFrameMesh.setMatrixAt(idx, frameDummy.matrix);
            this.zoneFrameMesh.setColorAt(idx, zoneCol);
          } else {
            frameDummy.scale.set(0, 0, 0);
            frameDummy.updateMatrix();
            this.zoneFrameMesh.setMatrixAt(idx, frameDummy.matrix);
          }
        }

        let visible = elev > 0;
        if (visible && xraySpotlight && spotCenter) {
          const d = Math.hypot(x - spotCenter.x, y - spotCenter.y);
          if (d > 6.5) visible = false;
        }

        let lensPainted = visible;
        if (!visible) {
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          this.lensMesh.setMatrixAt(idx, dummy.matrix);
        } else if (lens === 'zones') {
          if (t.zone === 'none') {
            lensPainted = false;
          } else {
            col.setHex(t.tier === 0 ? ZONE_EMPTY_HEX[t.zone] : ZONE_LENS_HEX[t.zone]);
          }
        } else if (lens === 'thermal') {
          // 18°C cool blue -> 25°C green -> 31°C amber -> 38°C+ crimson
          const temp = tileTemp[idx];
          if (temp <= 25) {
            lerpColor(cCool, cGreen, (temp - 18) / 7, col);
          } else if (temp <= 31) {
            lerpColor(cGreen, cYellow, (temp - 25) / 6, col);
          } else {
            lerpColor(cYellow, cHot, (temp - 31) / 7, col);
          }
        } else if (lens === 'stormwater') {
          if (waterDepth[idx] > 0.35) {
            col.copy(cBlueDeep);
          } else if (isSunkenCanalTile(world, idx)) {
            col.setHex(0x06b6d4);
          } else {
            // High permeability = lush teal/green; low impervious asphalt = warning orange/red
            const p = permeability[idx];
            if (p >= 0.5) lerpColor(cYellow, cGreen, (p - 0.5) * 2, col);
            else lerpColor(cHot, cYellow, p * 2, col);
          }
        } else if (lens === 'reach' && isoTimes) {
          const mins = isoTimes[idx];
          if (mins <= 5) col.setHex(0x10b981);
          else if (mins <= 10) col.setHex(0x14b8a6);
          else if (mins <= 15) col.setHex(0x38bdf8);
          else lensPainted = false;
        } else if (lens === 'mobility') {
          const cap = world.stopCapacity[idx];
          const riders = world.stopRidership[idx];
          const traffic = world.streetTraffic[idx];
          const isBuilt = t.zone !== 'none' || t.network !== 'none' || t.infra !== 'none';
          if (!isBuilt && traffic < 35 && cap === 0) {
            lensPainted = false;
          } else if (cap > 0 && riders >= cap * 0.95) {
            // Overcrowded transit stop pulses red/orange
            col.setHex(riders > cap * 1.1 ? 0xdc2626 : 0xf97316);
          } else if (traffic >= 60) {
            // Congested Complete Street glows classic SimCity Traffic Jam red/amber
            lerpColor(cYellow, cHot, (traffic - 60) / 55, col);
          } else {
            const r = reach15Min[idx] / 100;
            if (r >= 0.5) lerpColor(cYellow, cGreen, (r - 0.5) * 2, col);
            else lerpColor(cHot, cYellow, r * 2, col);
          }
        } else if (lens === 'energy') {
          if (
            t.infra === 'solar_array' ||
            t.infra === 'wind_turbine' ||
            t.infra === 'geothermal_plant' ||
            t.infra === 'offshore_tidal_array' ||
            t.infra === 'eco_arcology'
          ) {
            col.setHex(0xfacc15); // Bright clean generator gold
          } else if (t.infra === 'battery_bank' || t.infra === 'district_cooling') {
            col.setHex(0x06b6d4); // Storage / district cooling cyan
          } else if (t.zone !== 'none' || t.infra !== 'none') {
            col.setHex(t.powered ? 0x10b981 : 0xef4444); // Powered emerald vs brownout crimson
          } else {
            lensPainted = false;
          }
        } else if (lens === 'civic') {
          // True transit & road-network Civic Reach (Clinic, Eco-School, Resilience Depot)
          const hasClinic = world.clinicAccess[idx] >= 25;
          const hasSchool = world.schoolAccess[idx] >= 25;
          const hasDepot = world.depotAccess[idx] >= 25;
          const covCount = (hasClinic ? 1 : 0) + (hasSchool ? 1 : 0) + (hasDepot ? 1 : 0);
          const isBuilt = t.zone !== 'none' || t.infra !== 'none' || t.network !== 'none';
          if (covCount === 0 && !isBuilt) {
            lensPainted = false;
          } else if (covCount >= 3) col.setHex(0x10b981);
          else if (covCount === 2) col.setHex(0x0ea5e9);
          else if (covCount === 1) col.setHex(hasSchool ? 0x6366f1 : 0xf59e0b);
          else col.setHex(0xef4444);
        } else if (lens === 'wealth') {
          if (t.zone === 'none') {
            lensPainted = false;
          } else if (t.tier === 0) {
            col.setHex(0x94a3b8);
          } else {
            const w = getTileWealth(t);
            const gRisk = world.gentrificationRisk[idx] ?? 0;
            const nFric = world.neighborWealthFriction[idx] ?? 0;
            if (t.dilapidated || gRisk >= 65 || (w === 3 && nFric >= 45)) {
              col.setHex(0xef4444); // Crimson: dilapidated, high gentrification risk, or §§§ NIMBY clash
            } else if (w === 1) {
              col.setHex(0xf59e0b); // Amber: § Working / Affordable
            } else if (w === 2) {
              col.setHex(0x14b8a6); // Teal: §§ Middle
            } else {
              col.setHex(0x6366f1); // Indigo: §§§ Affluent
            }
          }
        } else {
          // land_value
          const lv = landValue[idx] / 100;
          if (lv >= 0.5) lerpColor(cYellow, cCool, (lv - 0.5) * 2, col);
          else lerpColor(cHot, cYellow, lv * 2, col);
        }

        if (lensPainted) {
          const boldLens = lens === 'wealth' || lens === 'zones';
          dummy.position.set(wx, tileTopY(elev) + (boldLens ? 0.068 : 0.055), wz);
          const s = boldLens ? 1.04 : 1;
          dummy.scale.set(s, 1, s);
          dummy.updateMatrix();
          this.lensMesh.setMatrixAt(idx, dummy.matrix);
          this.lensMesh.setColorAt(idx, col);
        } else {
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          this.lensMesh.setMatrixAt(idx, dummy.matrix);
        }

        if (showRoofCaps && this.wealthRoofMesh) {
          if (elev > 0 && t.zone !== 'none' && t.tier > 0 && (visible || zoningActive)) {
            const roofH =
              t.zone === 'commercial_hub'
                ? 0.68 + t.tier * 0.42
                : t.zone === 'mixed_use'
                  ? 0.56 + t.tier * 0.28
                  : t.zone === 'eco_industry'
                    ? 0.42 + t.tier * 0.18
                    : 0.42 + t.tier * 0.22;
            const isFullCap = lens === 'wealth' || lens === 'zones';
            const capScale = isFullCap ? (t.tier >= 3 ? 1.08 : 0.92) : 0.56;
            const capColor = lens === 'wealth' ? col : zoneCol.setHex(ZONE_LENS_HEX[t.zone]);
            roofDummy.position.set(wx, tileTopY(elev) + roofH + 0.08, wz);
            roofDummy.scale.set(capScale, 1, capScale);
            roofDummy.updateMatrix();
            this.wealthRoofMesh.setMatrixAt(idx, roofDummy.matrix);
            this.wealthRoofMesh.setColorAt(idx, capColor);
          } else {
            roofDummy.scale.set(0, 0, 0);
            roofDummy.updateMatrix();
            this.wealthRoofMesh.setMatrixAt(idx, roofDummy.matrix);
          }
        }
      }
    }

    (this.lensMesh.material as THREE.MeshBasicMaterial).opacity =
      lens === 'wealth' || lens === 'zones' ? 0.78 : 0.62;
    this.lensMesh.instanceMatrix.needsUpdate = true;
    if (this.lensMesh.instanceColor) this.lensMesh.instanceColor.needsUpdate = true;
    if (showRoofCaps && this.wealthRoofMesh) {
      this.wealthRoofMesh.instanceMatrix.needsUpdate = true;
      if (this.wealthRoofMesh.instanceColor) this.wealthRoofMesh.instanceColor.needsUpdate = true;
    }
    if (showZoneFrames && this.zoneFrameMesh) {
      this.zoneFrameMesh.instanceMatrix.needsUpdate = true;
      if (this.zoneFrameMesh.instanceColor) this.zoneFrameMesh.instanceColor.needsUpdate = true;
    }

    // Stormwater lens: draw clean downhill runoff arrows on active runoff, major watershed channels,
    // and Sunken Cloudburst Canals (hiding dry-meadow clutter so flow paths stand out clearly!)
    if (lens === 'stormwater') {
      const isRaining =
        world.activeEvent === 'cloudburst' ||
        world.activeEvent === 'storm_surge' ||
        world.metrics.rainfallMmHr > 5;
      const arrowMat = new THREE.MeshBasicMaterial({
        color: isRaining ? 0x38bdf8 : 0xe0f2fe,
        transparent: true,
        opacity: isRaining ? 0.96 : 0.85,
      });
      const canalArrowMat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.98,
      });
      const outlineMat = new THREE.MeshBasicMaterial({
        color: 0x0c4a6e,
        transparent: true,
        opacity: 0.82,
      });
      // Sleek elongated directional pointer (clearly reads as a flow arrow rather than a droplet!)
      const coneGeom = new THREE.ConeGeometry(0.11, 0.44, 4);
      coneGeom.rotateX(Math.PI / 2);
      const baseGeom = new THREE.ConeGeometry(0.145, 0.49, 4);
      baseGeom.rotateX(Math.PI / 2);

      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const idx = idxOf(x, y, size);
          if (elevation[idx] === 0) continue;
          const isCanal = isSunkenCanalTile(world, idx);
          const activeRunoff = waterDepth[idx] > 0.1;
          const majorChannel = world.flowAccumulation[idx] >= 6;
          const t = world.tiles[idx];
          const isBuilt = t.zone !== 'none' || t.network !== 'none' || t.infra !== 'none';
          const down = flowDownIdx[idx];
          if (down < 0) continue;
          const isBuiltDrop = isBuilt && isRaining && elevation[down] < elevation[idx];

          // Skip dry low-accumulation flat grass tiles to eliminate visual noise
          if (!isCanal && !activeRunoff && !majorChannel && !isBuiltDrop) continue;
          if (!isCanal && !activeRunoff && !isBuiltDrop && (x + y) % 2 !== 0) continue;

          const dc = coordsOf(down, size);
          const { wx, wz } = tileWorldCenter(x, y, size);
          const { wx: dx, wz: dz } = tileWorldCenter(dc.x, dc.y, size);
          const ay = tileTopY(elevation[idx]) + 0.19;
          const scale = isCanal || activeRunoff ? 1.15 : 0.92;

          const bg = new THREE.Mesh(baseGeom.clone(), outlineMat.clone());
          bg.position.set(wx, ay - 0.02, wz);
          bg.scale.setScalar(scale);
          bg.lookAt(dx, ay - 0.02, dz);
          this.arrowGroup.add(bg);

          const arrow = new THREE.Mesh(coneGeom.clone(), (isCanal ? canalArrowMat : arrowMat).clone());
          arrow.position.set(wx, ay, wz);
          arrow.scale.setScalar(scale);
          arrow.lookAt(dx, ay, dz);
          this.arrowGroup.add(arrow);
        }
      }
      coneGeom.dispose();
      baseGeom.dispose();
      arrowMat.dispose();
      canalArrowMat.dispose();
      outlineMat.dispose();
    }

    // Reach & Mobility lenses: visualize underground Metro trunk links between operational stations
    if (lens === 'reach' || lens === 'mobility') {
      const stations: Array<{ wx: number; y: number; wz: number }> = [];
      for (let i = 0; i < count; i++) {
        if (world.tiles[i].infra === 'metro_station' && !world.tiles[i].flooded) {
          const c = coordsOf(i, size);
          const { wx, wz } = tileWorldCenter(c.x, c.y, size);
          stations.push({ wx, y: tileTopY(elevation[i]) + 0.35, wz });
        }
      }
      for (let i = 0; i < stations.length; i++) {
        for (let j = i + 1; j < stations.length; j++) {
          const a = stations[i];
          const b = stations[j];
          const mid = new THREE.Vector3((a.wx + b.wx) * 0.5, Math.max(a.y, b.y) + 0.9, (a.wz + b.wz) * 0.5);
          const curve = new THREE.QuadraticBezierCurve3(
            new THREE.Vector3(a.wx, a.y, a.wz),
            mid,
            new THREE.Vector3(b.wx, b.y, b.wz)
          );
          const pts = curve.getPoints(18);
          const geom = new THREE.BufferGeometry().setFromPoints(pts);
          const mat = new THREE.LineBasicMaterial({ color: 0x3b82f6, linewidth: 2 });
          this.metroLineGroup.add(new THREE.Line(geom, mat));
        }
      }
    }
  }

  /**
   * Draws SimCity 4-style glowing 3D commute flow ribbons & animated directional chevrons
   * whenever a building, transit stop, or street tile is selected.
   */
  public syncRouteQuery(world: WorldState, selected: { x: number; y: number } | null): void {
    if (!selected) {
      if (this.lastRouteSig !== '') {
        this.clearGroup(this.routeGroup);
        this.routePulses = [];
        this.lastRouteSig = '';
      }
      return;
    }

    const originIdx = idxOf(selected.x, selected.y, world.size);
    const result = queryTileRoutes(world, originIdx);
    const sig = `${originIdx}|${result.totalTrips}|${result.routes
      .map((r) => `${r.mode}:${r.fromIdx}-${r.toIdx}:${r.riders}`)
      .join(',')}`;

    if (sig === this.lastRouteSig) return;
    this.lastRouteSig = sig;

    this.clearGroup(this.routeGroup);
    this.routePulses = [];

    if (result.routes.length === 0) return;

    const { size, elevation, tiles } = world;
    const coneGeom = new THREE.ConeGeometry(0.11, 0.28, 6);
    coneGeom.rotateX(Math.PI / 2);
    const ringGeom = new THREE.RingGeometry(0.24, 0.36, 16);
    ringGeom.rotateX(-Math.PI / 2);

    result.routes.forEach((route, rIdx) => {
      if (route.path.length < 2) return;
      const colorHex = MODE_HEX[route.mode];

      // Build smooth elevated 3D control points along the route path
      const pts: THREE.Vector3[] = [];
      const laneShift = ((rIdx % 3) - 1) * 0.09;

      for (let p = 0; p < route.path.length; p++) {
        const curIdx = route.path[p];
        const c = coordsOf(curIdx, size);
        const { wx, wz } = tileWorldCenter(c.x, c.y, size);
        const baseH = tileTopY(elevation[curIdx]);
        const lift = route.mode === 'metro' ? 0.58 : route.mode === 'ferry' ? 0.42 : 0.36 + (rIdx % 2) * 0.06;

        // Add soaring arch for Metro hops or graceful bay-skimming arc for Electric Ferry hops!
        if (p > 0) {
          const prevIdx = route.path[p - 1];
          if (tiles[prevIdx].infra === 'metro_station' && tiles[curIdx].infra === 'metro_station') {
            const prevPt = pts[pts.length - 1];
            const midPt = new THREE.Vector3(
              (prevPt.x + wx) * 0.5,
              Math.max(prevPt.y, baseH + lift) + 1.15,
              (prevPt.z + wz) * 0.5
            );
            pts.push(midPt);
          } else if (tiles[prevIdx].infra === 'ferry_pier' && tiles[curIdx].infra === 'ferry_pier') {
            const prevPt = pts[pts.length - 1];
            // Curve slightly seaward into the bay for unmistakable ferry water-taxi trajectory
            const midPt = new THREE.Vector3(
              (prevPt.x + wx) * 0.5,
              Math.max(prevPt.y, baseH + lift) + 0.45,
              (prevPt.z + wz) * 0.5 + 1.1
            );
            pts.push(midPt);
          }
        }

        pts.push(new THREE.Vector3(wx + laneShift, baseH + lift, wz + laneShift));
      }

      if (pts.length < 2) return;
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.35);
      const radius = Math.min(0.085, 0.04 + route.riders * 0.0009);
      const segments = Math.max(16, pts.length * 6);
      const tubeGeom = new THREE.TubeGeometry(curve, segments, radius, 6, false);
      const tubeMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.88,
      });
      const tubeMesh = new THREE.Mesh(tubeGeom, tubeMat);
      this.routeGroup.add(tubeMesh);

      // Endpoint marker ring at destination tile
      const destPt = pts[pts.length - 1];
      const endRing = new THREE.Mesh(
        ringGeom.clone(),
        new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
      );
      endRing.position.set(destPt.x, destPt.y - 0.22, destPt.z);
      this.routeGroup.add(endRing);

      // Spawn 2 animated glowing directional chevrons gliding along the ribbon
      const pulseCount = route.path.length > 7 ? 3 : 2;
      for (let k = 0; k < pulseCount; k++) {
        const pulseMesh = new THREE.Mesh(
          coneGeom.clone(),
          new THREE.MeshBasicMaterial({ color: 0xffffff })
        );
        this.routeGroup.add(pulseMesh);
        this.routePulses.push({
          mesh: pulseMesh,
          curve,
          t: k / pulseCount,
          speed: route.mode === 'metro' ? 0.55 : route.mode === 'tram' ? 0.44 : 0.34,
        });
      }
    });

    coneGeom.dispose();
    ringGeom.dispose();
  }

  public updateDragBox(
    world: WorldState,
    rect: { minX: number; minY: number; maxX: number; maxY: number } | null,
    activeTool: Exclude<ToolId, 'none'>
  ): void {
    this.clearGroup(this.dragBoxGroup);
    if (!rect) return;

    const spec = TOOL_CATALOG[activeTool];
    const planeGeom = new THREE.PlaneGeometry(TILE_SIZE * 0.92, TILE_SIZE * 0.92);
    planeGeom.rotateX(-Math.PI / 2);

    const validMat = new THREE.MeshBasicMaterial({
      color: spec.accentColor,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    });
    const invalidMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });

    for (let y = rect.minY; y <= rect.maxY; y++) {
      for (let x = rect.minX; x <= rect.maxX; x++) {
        const idx = idxOf(x, y, world.size);
        const check = validateToolPlacement(world, x, y, activeTool, { free: true });
        const { wx, wz } = tileWorldCenter(x, y, world.size);
        const m = new THREE.Mesh(planeGeom.clone(), (check.valid ? validMat : invalidMat).clone());
        m.position.set(wx, tileTopY(world.elevation[idx]) + 0.09, wz);
        this.dragBoxGroup.add(m);
      }
    }
    planeGeom.dispose();
    validMat.dispose();
    invalidMat.dispose();
  }

  public updateDragPath(
    world: WorldState,
    path: Array<{ x: number; y: number }> | null,
    activeTool: Exclude<ToolId, 'none'>
  ): void {
    this.clearGroup(this.dragBoxGroup);
    if (!path || path.length === 0) return;

    const spec = TOOL_CATALOG[activeTool];
    const planeGeom = new THREE.PlaneGeometry(TILE_SIZE * 0.88, TILE_SIZE * 0.88);
    planeGeom.rotateX(-Math.PI / 2);

    const validMat = new THREE.MeshBasicMaterial({
      color: spec.accentColor,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    const invalidMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });

    for (const pt of path) {
      const idx = idxOf(pt.x, pt.y, world.size);
      const check = validateToolPlacement(world, pt.x, pt.y, activeTool, { free: true });
      const { wx, wz } = tileWorldCenter(pt.x, pt.y, world.size);
      const m = new THREE.Mesh(planeGeom.clone(), (check.valid ? validMat : invalidMat).clone());
      m.position.set(wx, tileTopY(world.elevation[idx]) + 0.1, wz);
      this.dragBoxGroup.add(m);
    }
    planeGeom.dispose();
    validMat.dispose();
    invalidMat.dispose();
  }

  /**
   * Renders classic SimCity 4 floating warning "Zots" above troubled buildings
   * (flood, power brownout, missing road access, or extreme >36.5°C heat stress).
   */
  public syncZots(world: WorldState): void {
    const { size, tiles, elevation, tileTemp } = world;
    const zotEntries: Array<{ idx: number; kind: ZotKind; lift: number }> = [];

    for (let i = 0; i < tiles.length && zotEntries.length < 28; i++) {
      const t = tiles[i];
      if (elevation[i] === 0) continue;
      if (t.zone === 'none' && t.infra === 'none') continue;

      let kind: ZotKind | null = null;
      if (t.flooded) {
        kind = 'flood';
      } else if (!t.powered && (t.zone !== 'none' || t.infra === 'metro_station' || t.infra === 'tram_stop' || t.infra === 'cooling_clinic')) {
        kind = 'power';
      } else if (t.zone !== 'none' && t.tier === 0 && t.bottleneck.includes('Needs adjacent')) {
        kind = 'road';
      } else if (t.zone !== 'none' && t.tier > 0 && tileTemp[i] > 36.5) {
        kind = 'heat';
      }

      if (kind) {
        const lift = 0.65 + (t.zone !== 'none' ? t.tier * 0.28 : 0.35);
        zotEntries.push({ idx: i, kind, lift });
      }
    }

    const sig = zotEntries.map((z) => `${z.idx}:${z.kind}`).join(',');
    if (sig === this.lastZotSig) return;
    this.lastZotSig = sig;

    while (this.zotGroup.children.length > 0) {
      this.zotGroup.remove(this.zotGroup.children[0]);
    }
    this.zotBaseYs = [];

    for (const z of zotEntries) {
      let mat = this.zotMats[z.kind];
      if (!mat) {
        mat = new THREE.SpriteMaterial({
          map: makeZotTexture(z.kind),
          transparent: true,
          depthTest: false,
        });
        this.zotMats[z.kind] = mat;
      }
      const sprite = new THREE.Sprite(mat);
      const c = coordsOf(z.idx, size);
      const { wx, wz } = tileWorldCenter(c.x, c.y, size);
      const baseY = tileTopY(elevation[z.idx]) + z.lift;
      sprite.position.set(wx, baseY, wz);
      sprite.scale.set(0.54, 0.54, 1);
      this.zotGroup.add(sprite);
      this.zotBaseYs.push({ sprite, baseY, phase: (z.idx % 7) * 0.9 });
    }
  }

  /**
   * SimCity 4-style existing civic coverage discs: auto-illuminates every placed Eco-School,
   * Cooling Clinic, or Resilience Depot radius whenever a Civic tool or Civic lens is active.
   */
  public syncCivicCoverage(
    world: WorldState,
    activeTool: Exclude<ToolId, 'none'>,
    activeLens: LensType
  ): void {
    const isCivicTool =
      activeTool === 'cooling_clinic' ||
      activeTool === 'civic_school' ||
      activeTool === 'resilience_depot';
    const show = isCivicTool || activeLens === 'civic';

    const { size, tiles, elevation } = world;
    const entries: Array<{ idx: number; kind: 'cooling_clinic' | 'civic_school' | 'resilience_depot' }> = [];
    if (show) {
      for (let i = 0; i < tiles.length; i++) {
        const inf = tiles[i].infra;
        if (inf !== 'cooling_clinic' && inf !== 'civic_school' && inf !== 'resilience_depot') continue;
        if (tiles[i].flooded) continue;
        if (isCivicTool && activeLens !== 'civic' && inf !== activeTool) continue;
        entries.push({ idx: i, kind: inf });
      }
    }

    const sig = `${show}|${entries.map((e) => `${e.idx}:${e.kind}`).join(',')}`;
    if (sig === this.lastCivicSig) return;
    this.lastCivicSig = sig;

    this.clearGroup(this.civicCoverageGroup);
    if (entries.length === 0) return;

    // Compact walk-in halo (2.4 tiles) + crisp hub pin ring (0.75 tiles) highlight each Civic facility
    // without contradicting the transit-extended Civic heatmap underneath.
    const walkInR = 2.4 * TILE_SIZE;
    const hubRingOuter = 0.75 * TILE_SIZE;
    const hubRingInner = 0.62 * TILE_SIZE;

    for (const e of entries) {
      const spec = CIVIC_RING_SPEC[e.kind];
      const c = coordsOf(e.idx, size);
      const { wx, wz } = tileWorldCenter(c.x, c.y, size);
      const y = tileTopY(elevation[e.idx]) + 0.1;

      const discGeom = new THREE.CircleGeometry(walkInR, 32);
      discGeom.rotateX(-Math.PI / 2);
      const discMat = new THREE.MeshBasicMaterial({
        color: spec.color,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
      });
      const disc = new THREE.Mesh(discGeom, discMat);
      disc.position.set(wx, y, wz);
      this.civicCoverageGroup.add(disc);

      const ringGeom = new THREE.RingGeometry(hubRingInner, hubRingOuter, 32);
      ringGeom.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: spec.color,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeom, ringMat);
      ring.position.set(wx, y + 0.01, wz);
      this.civicCoverageGroup.add(ring);
    }
  }

  /**
   * Renders crisp 3D emerald/teal regional arrow portals + named neighbor signposts
   * at every active map-edge street, tramway, bikeway, or coastal ferry connection.
   */
  public syncRegionalMarkers(world: WorldState): void {
    const { size, tiles, elevation } = world;
    const links: Array<{ x: number; y: number; dx: number; dz: number; elev: number; edge: BorderEdge }> = [];

    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      if (t.flooded) continue;
      if (
        t.network !== 'tram_avenue' &&
        t.network !== 'complete_street' &&
        t.network !== 'bike_greenway' &&
        t.infra !== 'ferry_pier'
      ) {
        continue;
      }
      const x = i % size;
      const y = Math.floor(i / size);
      let dx = 0;
      let dz = 0;
      let edge: BorderEdge | null = null;
      if (x === 0) {
        dx = -1;
        edge = 'west';
      } else if (x === size - 1) {
        dx = 1;
        edge = 'east';
      } else if (y === 0) {
        dz = -1;
        edge = 'north';
      } else if (y === size - 1) {
        dz = 1;
        edge = 'south';
      } else {
        continue;
      }

      links.push({ x, y, dx, dz, elev: elevation[i], edge });
    }

    const sig = `${size}|${links.map((l) => `${l.x},${l.y},${l.elev}`).join('|')}`;
    if (sig === this.lastRegionalSig) return;
    this.lastRegionalSig = sig;

    this.clearGroup(this.regionalGroup);
    if (links.length === 0) return;

    const coneGeom = new THREE.ConeGeometry(0.24, 0.56, 4);
    coneGeom.rotateX(Math.PI / 2);
    const stemGeom = new THREE.BoxGeometry(0.16, 0.1, 0.36);
    const labeledEdges = new Set<BorderEdge>();

    for (const l of links) {
      const { wx, wz } = tileWorldCenter(l.x, l.y, size);
      const yPos = tileTopY(l.elev) + 0.36;
      const group = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: 0x14b8a6 });
      const head = new THREE.Mesh(coneGeom.clone(), mat);
      head.position.set(0, 0, 0.3);
      const stem = new THREE.Mesh(stemGeom.clone(), mat.clone());
      stem.position.set(0, 0, -0.08);
      group.add(head, stem);
      group.position.set(wx + l.dx * (TILE_SIZE * 0.62), yPos, wz + l.dz * (TILE_SIZE * 0.62));
      group.lookAt(wx + l.dx * (TILE_SIZE * 2.2), yPos, wz + l.dz * (TILE_SIZE * 2.2));
      this.regionalGroup.add(group);

      // Show one clean floating neighbor nameplate per connected border edge
      if (!labeledEdges.has(l.edge)) {
        labeledEdges.add(l.edge);
        const labelTex = makeNeighborLabelTexture(`→ ${BORDER_NEIGHBORS[l.edge].name}`);
        const sprMat = new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false });
        const spr = new THREE.Sprite(sprMat);
        spr.position.set(wx + l.dx * 1.15, yPos + 0.68, wz + l.dz * 1.15);
        spr.scale.set(2.35, 0.52, 1);
        this.regionalGroup.add(spr);
      }
    }

    coneGeom.dispose();
    stemGeom.dispose();
  }

  /**
   * Renders crisp dashed golden-white boundaries around owned 16x16 parcels on 48x48 maps
   * whenever outer expansion parcels remain locked, plus a glowing 16x16 teal highlight
   * around any sector currently previewed for purchase.
   */
  public syncParcelBorders(
    world: WorldState,
    pendingParcel?: { px: number; py: number } | null
  ): void {
    const owned = world.ownedParcels;
    const allOwned = !owned || owned.length < 9 || owned.every(Boolean);
    const pendingSig = pendingParcel ? `${pendingParcel.px},${pendingParcel.py}` : 'none';
    const sig = allOwned
      ? 'all'
      : `${world.size}|${owned.map((b) => (b ? '1' : '0')).join('')}|${pendingSig}`;
    if (sig === this.lastParcelSig) return;
    this.lastParcelSig = sig;

    this.clearGroup(this.parcelGroup);
    if (allOwned) return;

    const { size } = world;
    const span = size / PARCEL_GRID;
    const half = size * 0.5;
    const lineMat = new THREE.LineDashedMaterial({
      color: 0xfef3c7,
      dashSize: 0.48,
      gapSize: 0.28,
      transparent: true,
      opacity: 0.92,
    });

    for (let py = 0; py < PARCEL_GRID; py++) {
      for (let px = 0; px < PARCEL_GRID; px++) {
        if (!owned[py * PARCEL_GRID + px]) continue;

        const x0 = (px * span - half) * TILE_SIZE;
        const x1 = ((px + 1) * span - half) * TILE_SIZE;
        const z0 = (py * span - half) * TILE_SIZE;
        const z1 = ((py + 1) * span - half) * TILE_SIZE;
        const yH = 1.65;

        const pts = [
          new THREE.Vector3(x0, yH, z0),
          new THREE.Vector3(x1, yH, z0),
          new THREE.Vector3(x1, yH, z1),
          new THREE.Vector3(x0, yH, z1),
          new THREE.Vector3(x0, yH, z0),
        ];
        const geom = new THREE.BufferGeometry().setFromPoints(pts);
        const line = new THREE.Line(geom, lineMat.clone());
        line.computeLineDistances();
        this.parcelGroup.add(line);
      }
    }
    lineMat.dispose();

    // Highlight the entire 16x16 target sector when Expansion Charter modal is open
    if (pendingParcel && !owned[pendingParcel.py * PARCEL_GRID + pendingParcel.px]) {
      const { px, py } = pendingParcel;
      const x0 = (px * span - half) * TILE_SIZE;
      const x1 = ((px + 1) * span - half) * TILE_SIZE;
      const z0 = (py * span - half) * TILE_SIZE;
      const z1 = ((py + 1) * span - half) * TILE_SIZE;
      const yH = 1.78;
      const sectorW = x1 - x0;
      const sectorD = z1 - z0;

      const fillGeom = new THREE.PlaneGeometry(sectorW, sectorD);
      fillGeom.rotateX(-Math.PI / 2);
      const fillMat = new THREE.MeshBasicMaterial({
        color: 0x14b8a6,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      });
      const fillMesh = new THREE.Mesh(fillGeom, fillMat);
      fillMesh.position.set((x0 + x1) * 0.5, yH - 0.05, (z0 + z1) * 0.5);
      this.parcelGroup.add(fillMesh);

      const borderPts = [
        new THREE.Vector3(x0, yH, z0),
        new THREE.Vector3(x1, yH, z0),
        new THREE.Vector3(x1, yH, z1),
        new THREE.Vector3(x0, yH, z1),
        new THREE.Vector3(x0, yH, z0),
      ];
      const borderGeom = new THREE.BufferGeometry().setFromPoints(borderPts);
      const borderMat = new THREE.LineBasicMaterial({ color: 0x2dd4bf });
      this.parcelGroup.add(new THREE.Line(borderGeom, borderMat));
    }
  }

  public syncDistrictSigns(world: WorldState): void {
    const list = world.districts ?? [];
    const sig = `${world.size}|${list.map((d) => `${d.x},${d.y}:${d.name}`).join('|')}`;
    if (sig === this.lastDistrictSig) return;
    this.lastDistrictSig = sig;

    this.clearGroup(this.districtGroup);
    if (list.length === 0) return;

    for (const d of list) {
      if (!inBounds(d.x, d.y, world.size)) continue;
      const idx = idxOf(d.x, d.y, world.size);
      const { wx, wz } = tileWorldCenter(d.x, d.y, world.size);
      const yBase = tileTopY(world.elevation[idx]);

      const c = document.createElement('canvas');
      c.width = 320;
      c.height = 68;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.strokeStyle = 'rgba(253, 230, 138, 0.85)';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.roundRect(6, 6, 308, 56, 28);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 24px "Space Grotesk", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(d.name.slice(0, 20), 160, 35);

      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const sprMat = new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: false,
        opacity: 0.96,
      });
      const spr = new THREE.Sprite(sprMat);
      spr.position.set(wx, yBase + 2.3, wz);
      spr.scale.set(2.55, 0.54, 1);
      this.districtGroup.add(spr);
    }
  }

  public animateRoutes(deltaSec: number): void {
    this.elapsed += deltaSec;
    const pos = new THREE.Vector3();
    const look = new THREE.Vector3();
    for (const p of this.routePulses) {
      p.t = (p.t + deltaSec * p.speed) % 1;
      p.curve.getPointAt(p.t, pos);
      const nextT = Math.min(0.999, p.t + 0.03);
      p.curve.getPointAt(nextT, look);
      p.mesh.position.copy(pos);
      p.mesh.lookAt(look);
    }
    for (const z of this.zotBaseYs) {
      z.sprite.position.y = z.baseY + Math.sin(this.elapsed * 3.0 + z.phase) * 0.07;
    }
  }

  public dispose(): void {
    this.clearGroup(this.arrowGroup);
    this.clearGroup(this.metroLineGroup);
    this.clearGroup(this.routeGroup);
    this.clearGroup(this.dragBoxGroup);
    this.clearGroup(this.civicCoverageGroup);
    this.clearGroup(this.regionalGroup);
    this.clearGroup(this.parcelGroup);
    this.clearGroup(this.districtGroup);
    for (const mat of Object.values(this.zotMats)) {
      mat?.map?.dispose();
      mat?.dispose();
    }
    this.zotMats = {};
    if (this.lensMesh) {
      this.lensMesh.geometry.dispose();
      (this.lensMesh.material as THREE.Material).dispose();
    }
    if (this.wealthRoofMesh) {
      this.wealthRoofMesh.geometry.dispose();
      (this.wealthRoofMesh.material as THREE.Material).dispose();
    }
    if (this.zoneFrameMesh) {
      this.zoneFrameMesh.geometry.dispose();
      (this.zoneFrameMesh.material as THREE.Material).dispose();
    }
    this.hoverFrame.geometry.dispose();
    (this.hoverFrame.material as THREE.Material).dispose();
    this.selectFrame.geometry.dispose();
    (this.selectFrame.material as THREE.Material).dispose();
    this.radiusRing.geometry.dispose();
    (this.radiusRing.material as THREE.Material).dispose();
  }
}
