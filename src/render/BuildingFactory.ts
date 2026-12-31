import * as THREE from 'three';
import { CARDINAL_DIRS, idxOf, inBounds } from '../sim/world';
import type { Season, TileEntity, WorldState } from '../sim/types';
import { ELEV_STEP, TILE_SIZE, tileTopY, tileWorldCenter } from './TerrainMesh';
import { textureFactory, type FacadeStyle, type StoryCount } from './TextureFactory';

const AWNING_COLORS = [0xd95b38, 0x168374, 0xd49626, 0x3569a0, 0xb84b62];
const RES_ROOF_COLORS = [0xb85639, 0x3d7061, 0x9c6543, 0x4e6478, 0x8f4738];
const WALL_WARM_COLORS = [0xffffff, 0xfcf5ea, 0xf6eee2, 0xf9f1e6];
/** Yaw around Y mapping canonical +Z uphill ramp to CARDINAL_DIRS [N, E, S, W]. */
const RAMP_YAW_BY_BIT = [Math.PI, Math.PI / 2, 0, -Math.PI / 2];

export interface NetworkRampInfo {
  mask: number;
  deckY: number;
  upBits: number[];
  riseByBit: [number, number, number, number];
  /** Non-null when the entire tile forms a smooth continuous ramp toward this cardinal bit. */
  fullRampBit: number | null;
}

export function getNetworkTileRampInfo(world: WorldState, x: number, y: number): NetworkRampInfo {
  const { size, tiles, elevation } = world;
  const idx = idxOf(x, y, size);
  const tile = tiles[idx];
  const elev = elevation[idx];
  const deckY = elev === 0 ? 0.18 : 0.015;
  const baseSurfaceY = tileTopY(elev) + deckY;

  let mask = 0;
  const upBits: number[] = [];
  const riseByBit: [number, number, number, number] = [0, 0, 0, 0];

  for (let bit = 0; bit < 4; bit++) {
    const [dx, dy] = CARDINAL_DIRS[bit];
    const nx = x + dx;
    const ny = y + dy;
    if (!inBounds(nx, ny, size)) continue;
    const nIdx = idxOf(nx, ny, size);
    const nt = tiles[nIdx];
    if (nt.network !== 'none' || nt.infra === 'metro_station' || nt.infra === 'bike_hub') {
      mask |= 1 << bit;
      const ne = elevation[nIdx];
      const neighborDeckY = ne === 0 ? 0.18 : 0.015;
      const neighborSurfaceY = tileTopY(ne) + neighborDeckY;
      const rise = neighborSurfaceY - baseSurfaceY;
      if (rise > 0.02) {
        upBits.push(bit);
        riseByBit[bit] = rise;
      }
    }
  }

  let fullRampBit: number | null = null;
  if (elev > 0 && upBits.length === 1 && tile.infra !== 'tram_stop' && tile.infra !== 'bus_stop') {
    const upBit = upBits[0];
    const rise = riseByBit[upBit];
    const perpA = (upBit + 1) % 4;
    const perpB = (upBit + 3) % 4;
    const hasPerp = (mask & (1 << perpA)) !== 0 || (mask & (1 << perpB)) !== 0;
    if (!hasPerp && rise <= ELEV_STEP + 0.02) {
      fullRampBit = upBit;
    }
  }

  return { mask, deckY, upBits, riseByBit, fullRampBit };
}

function getTreeFoliageHex(season: Season, variant: number): number {
  if (season === 'autumn') {
    return [0xc76c2a, 0xd99b26, 0x8f8e38, 0xb5532b][variant % 4];
  }
  if (season === 'winter') {
    return [0x4c735e, 0x5d816d, 0x6b8b7a, 0x446655][variant % 4];
  }
  if (season === 'spring') {
    if (variant % 5 === 0) return 0xf2a7bb; // Cherry blossom pink pop!
    return [0x4ba354, 0x5cb85c, 0x3d8f4b, 0x7ac26b][variant % 4];
  }
  return [0x358245, 0x419450, 0x2d733e, 0x4ea358][variant % 4];
}

function storiesForHeight(h: number): StoryCount {
  if (h < 0.45) return 2;
  if (h < 0.85) return 4;
  if (h < 1.35) return 6;
  return 8;
}

/**
 * Procedural retro-modern 3D diorama building & auto-tiled street factory.
 * Features multi-volume architectural archetypes per zone, 90° lot rotation,
 * story-matched 256×256 facades, crisp roof parapets, true pitched gables,
 * rooftop storytelling, contact AO decals, pop-in animations, and twinkling night windows.
 */
export class CityMeshRenderer {
  public readonly group = new THREE.Group();
  private tileGroups = new Map<number, THREE.Group>();
  private tileSignatures = new Map<number, string>();
  private spinners: THREE.Object3D[] = [];
  private popIns: Array<{ group: THREE.Group; t: number }> = [];
  private initialized = false;
  private windowMat: THREE.MeshStandardMaterial;
  private lampMat: THREE.MeshStandardMaterial;
  private batteryLedMat: THREE.MeshStandardMaterial;
  private roadSurfaceMat: THREE.MeshStandardMaterial;
  private plazaStoneMat: THREE.MeshStandardMaterial;
  private contactAoMat: THREE.MeshBasicMaterial;
  private matCache = new Map<string, THREE.MeshStandardMaterial>();
  private facadeMatCache = new Map<string, THREE.MeshStandardMaterial>();
  private lastSeason: Season | null = null;

  constructor() {
    this.windowMat = new THREE.MeshStandardMaterial({
      color: 0x6ba6ca,
      emissive: 0xffd27d,
      emissiveIntensity: 0.0,
      roughness: 0.22,
      metalness: 0.34,
    });
    this.lampMat = new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: 0xffd670,
      emissiveIntensity: 0.0,
      roughness: 0.2,
    });
    this.batteryLedMat = new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      emissive: 0x14b8a6,
      emissiveIntensity: 0.85,
      roughness: 0.25,
    });
    this.roadSurfaceMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textureFactory.getRoadSurface(),
      roughness: 0.88,
      metalness: 0.04,
    });
    this.plazaStoneMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textureFactory.getPlazaStone(),
      roughness: 0.84,
      metalness: 0.03,
    });
    this.contactAoMat = new THREE.MeshBasicMaterial({
      map: textureFactory.getContactAO(),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
  }

  private getMat(
    hex: number,
    roughness: number = 0.78,
    metalness: number = 0.05,
    transparent: boolean = false,
    opacity: number = 1
  ): THREE.MeshStandardMaterial {
    const key = `${hex}-${roughness}-${metalness}-${transparent}-${opacity}`;
    let m = this.matCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color: hex,
        roughness,
        metalness,
        transparent,
        opacity,
      });
      this.matCache.set(key, m);
    }
    return m;
  }

  /** Cached story-matched architectural facade material with per-window night emissive map. */
  private getFacadeMat(
    style: FacadeStyle,
    tintHex: number = 0xffffff,
    roughness: number = 0.74,
    stories: StoryCount = 4
  ): THREE.MeshStandardMaterial {
    const key = `${style}-${stories}-${tintHex}-${roughness}`;
    let m = this.facadeMatCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color: tintHex,
        map: textureFactory.getFacadeMap(style, stories),
        emissive: 0xffd98a,
        emissiveMap: textureFactory.getNightEmissiveMap(style, stories),
        emissiveIntensity: 0.0,
        roughness,
        metalness: style === 'glass' ? 0.3 : style === 'retail_podium' ? 0.16 : 0.05,
      });
      this.facadeMatCache.set(key, m);
    }
    return m;
  }

  /** Adds a building volume with facade texture ONLY on the 4 vertical walls (clean cap on roof!). */
  private addFacadeBox(
    parent: THREE.Group,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    style: FacadeStyle,
    tintHex: number = 0xffffff,
    topHex: number = 0xd6cfc2,
    roughness: number = 0.74
  ): THREE.Mesh {
    const stories = storiesForHeight(h);
    const sideMat = this.getFacadeMat(style, tintHex, roughness, stories);
    const topMat = this.getMat(topHex, 0.82);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      [sideMat, sideMat, topMat, topMat, sideMat, sideMat]
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  /** Crisp raised parapet rim framing a recessed rooftop garden or gravel deck (2 meshes). */
  private addParapetRoof(
    parent: THREE.Group,
    w: number,
    d: number,
    topY: number,
    x: number = 0,
    z: number = 0,
    parapetHex: number = 0xe4dccd,
    deckHex: number = 0x4ea358
  ): void {
    const lipH = 0.036;
    const parapet = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.02, lipH, d + 0.02),
      this.getMat(parapetHex, 0.72, 0.08)
    );
    parapet.position.set(x, topY + lipH * 0.5, z);
    parent.add(parapet);

    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.08, w - 0.055), 0.024, Math.max(0.08, d - 0.055)),
      this.getMat(deckHex, 0.88)
    );
    deck.position.set(x, topY + lipH - 0.004, z);
    deck.receiveShadow = true;
    parent.add(deck);
  }

  /** True triangular pitched gable roof with subtle overhang. */
  private addGableRoof(
    parent: THREE.Group,
    w: number,
    d: number,
    ridgeH: number,
    baseY: number,
    x: number,
    z: number,
    roofHex: number,
    ridgeAlongX: boolean = false
  ): void {
    const span = (ridgeAlongX ? d : w) + 0.05;
    const len = (ridgeAlongX ? w : d) + 0.05;
    const shape = new THREE.Shape();
    shape.moveTo(-span * 0.5, 0);
    shape.lineTo(span * 0.5, 0);
    shape.lineTo(0, ridgeH);
    shape.closePath();

    const geom = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: false });
    geom.translate(0, 0, -len * 0.5);
    const mesh = new THREE.Mesh(geom, this.getMat(roofHex, 0.72, 0.06));
    mesh.position.set(x, baseY, z);
    if (ridgeAlongX) mesh.rotation.y = Math.PI / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  }

  /** Classic SC2000 & Solarpunk rooftop micro-life (water towers, greenhouses, HVAC, solar pergolas, helipads). */
  private addRooftopStory(
    parent: THREE.Group,
    tier: number,
    v: number,
    topY: number,
    w: number,
    d: number,
    season: Season
  ): void {
    const style = v % 4;
    if (style === 0 && tier >= 2 && w >= 0.42) {
      // Classic SC2000 wooden rooftop water tower on stilts!
      const ox = w * 0.2;
      const oz = -d * 0.18;
      const legMat = this.getMat(0x5b4636, 0.85);
      for (const [lx, lz] of [[-0.04, -0.04], [0.04, -0.04], [-0.04, 0.04], [0.04, 0.04]]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.08, 0.015), legMat);
        leg.position.set(ox + lx, topY + 0.04, oz + lz);
        parent.add(leg);
      }
      const tank = new THREE.Mesh(
        new THREE.CylinderGeometry(0.068, 0.072, 0.11, 8),
        this.getMat(0x9b6e46, 0.8)
      );
      tank.position.set(ox, topY + 0.125, oz);
      tank.castShadow = true;
      parent.add(tank);
      const cap = new THREE.Mesh(
        new THREE.ConeGeometry(0.078, 0.055, 8),
        this.getMat(0x475569, 0.65)
      );
      cap.position.set(ox, topY + 0.205, oz);
      parent.add(cap);
    } else if (style === 1 && w >= 0.44) {
      // Sunlit rooftop glass greenhouse
      const gh = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(0.28, w * 0.46), 0.11, Math.min(0.22, d * 0.4)),
        this.getMat(0xbbe8f2, 0.2, 0.2, true, 0.72)
      );
      gh.position.set(-w * 0.12, topY + 0.06, -d * 0.1);
      parent.add(gh);
      const plants = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(0.22, w * 0.36), 0.055, Math.min(0.16, d * 0.3)),
        this.getMat(0x2f8548, 0.9)
      );
      plants.position.set(-w * 0.12, topY + 0.035, -d * 0.1);
      parent.add(plants);
    } else if (style === 2 && w >= 0.4) {
      // Rooftop solar canopy + compact HVAC box
      const hvac = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.07, 0.12),
        this.getMat(0xcbd5e1, 0.55, 0.2)
      );
      hvac.position.set(-w * 0.2, topY + 0.04, -d * 0.18);
      parent.add(hvac);
      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(0.28, w * 0.45), 0.02, Math.min(0.2, d * 0.34)),
        this.getMat(0x1e3a6d, 0.24, 0.52)
      );
      panel.position.set(w * 0.14, topY + 0.07, d * 0.12);
      panel.rotation.x = 0.22;
      parent.add(panel);
    } else if (w >= 0.38) {
      // Miniature rooftop pocket tree & timber pergola
      this.addTree(parent, w * 0.18, d * 0.16, 0.56, season, v + 2, topY);
      const pergola = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(0.24, w * 0.4), 0.02, Math.min(0.22, d * 0.36)),
        this.getMat(0x9a6b42, 0.75)
      );
      pergola.position.set(-w * 0.14, topY + 0.09, -d * 0.12);
      parent.add(pergola);
    }
  }

  private addContactAO(parent: THREE.Group, sx: number = 0.92, sz: number = 0.92, ox: number = 0, oz: number = 0): void {
    const ao = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), this.contactAoMat);
    ao.rotation.x = -Math.PI / 2;
    ao.position.set(ox, 0.014, oz);
    parent.add(ao);
  }

  private computeNetworkMask(world: WorldState, x: number, y: number): number {
    let mask = 0;
    for (let bit = 0; bit < 4; bit++) {
      const [dx, dy] = CARDINAL_DIRS[bit];
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(nx, ny, world.size)) continue;
      const nt = world.tiles[idxOf(nx, ny, world.size)];
      if (nt.network !== 'none' || nt.infra === 'metro_station' || nt.infra === 'bike_hub') {
        mask |= 1 << bit;
      }
    }
    return mask;
  }

  private addTree(
    parent: THREE.Group,
    x: number,
    z: number,
    scale: number,
    season: Season,
    variant: number,
    baseY: number = 0
  ): void {
    const kind = variant % 3;
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022 * scale, 0.032 * scale, 0.13 * scale, 5),
      this.getMat(0x6e4e37, 0.9)
    );
    trunk.position.set(x, baseY + 0.065 * scale, z);
    trunk.castShadow = true;
    parent.add(trunk);

    const foliageMat = this.getMat(getTreeFoliageHex(season, variant), 0.85);
    if (kind === 1) {
      // Layered coastal pine silhouette
      const c1 = new THREE.Mesh(new THREE.ConeGeometry(0.115 * scale, 0.18 * scale, 6), foliageMat);
      c1.position.set(x, baseY + 0.17 * scale, z);
      c1.castShadow = true;
      const c2 = new THREE.Mesh(new THREE.ConeGeometry(0.085 * scale, 0.15 * scale, 6), foliageMat);
      c2.position.set(x, baseY + 0.27 * scale, z);
      c2.castShadow = true;
      parent.add(c1, c2);
    } else if (kind === 2) {
      // Slender Mediterranean cypress / poplar
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.072 * scale, 0.28 * scale, 7), foliageMat);
      spire.position.set(x, baseY + 0.22 * scale, z);
      spire.castShadow = true;
      parent.add(spire);
    } else {
      // Organic two-puff rounded oak / spring cherry blossom
      const c1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.105 * scale, 0), foliageMat);
      c1.position.set(x, baseY + 0.18 * scale, z);
      c1.castShadow = true;
      const c2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.075 * scale, 0), foliageMat);
      c2.position.set(x + 0.045 * scale, baseY + 0.22 * scale, z - 0.03 * scale);
      parent.add(c1, c2);
    }
  }

  /** Extruded right-trapezoid masonry/retaining wedge rising linearly along local +Z. */
  private addSlopeWedge(
    parent: THREE.Group,
    width: number,
    zStart: number,
    zEnd: number,
    yBottom: number,
    yStartTop: number,
    yEndTop: number,
    mat: THREE.Material,
    xOffset: number = 0
  ): THREE.Mesh {
    const shape = new THREE.Shape();
    shape.moveTo(zStart, yBottom);
    shape.lineTo(zEnd, yBottom);
    shape.lineTo(zEnd, yEndTop);
    shape.lineTo(zStart, yStartTop);
    shape.closePath();

    const geom = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
    geom.translate(0, 0, -width * 0.5);
    geom.rotateY(-Math.PI / 2);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.x = xOffset;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  /**
   * Builds a sloped network segment oriented with uphill toward local +Z.
   * Supports both full-tile ramps (z: -0.5 -> +0.5) and half-tile junction/bridge ramps (z: -0.02 -> +0.5).
   */
  private buildSlopedRampSegment(
    tile: TileEntity,
    deckY: number,
    rise: number,
    isFullTile: boolean,
    season: Season,
    isWaterBridge: boolean
  ): THREE.Group {
    const r = new THREE.Group();
    const z0 = isFullTile ? -0.5 : -0.02;
    const z1 = 0.506;
    const run = z1 - z0;
    const zMid = (z0 + z1) * 0.5;
    const yMid = deckY + rise * 0.5;
    const rampLen = Math.hypot(run, rise);
    const slopeAngle = Math.atan2(rise, run);
    const yFloor = isWaterBridge ? deckY - 0.14 : -0.03;

    // 1. Pedestrian Plaza -> Monumental Sandstone Steps + Stone/Timber Handrails
    if (tile.network === 'pedestrian_plaza') {
      const steps = isFullTile ? 6 : 4;
      const riserMat = this.getMat(0xc4b9a6, 0.86);
      const stepD = run / steps;
      for (let i = 0; i < steps; i++) {
        const zCenter = z0 + (i + 0.5) * stepD;
        const stepTop = deckY + ((i + 1) / steps) * rise;
        const riserH = Math.max(0.03, stepTop - yFloor - 0.014);
        const riser = new THREE.Mesh(
          new THREE.BoxGeometry(0.84, riserH, stepD + 0.012),
          riserMat
        );
        riser.position.set(0, yFloor + riserH * 0.5, zCenter);
        riser.castShadow = true;
        riser.receiveShadow = true;
        r.add(riser);

        const tread = new THREE.Mesh(
          new THREE.BoxGeometry(0.86, 0.02, stepD + 0.018),
          this.plazaStoneMat
        );
        tread.position.set(0, stepTop - 0.008, zCenter);
        tread.receiveShadow = true;
        r.add(tread);
      }

      // Flanking sandstone balustrade walls & tilted warm timber handrails
      const wallMat = this.getMat(0xd6cec0, 0.82);
      const railMat = this.getMat(0x7d5a3b, 0.72, 0.08);
      for (const sx of [-0.44, 0.44]) {
        this.addSlopeWedge(
          r,
          0.075,
          z0,
          z1,
          yFloor,
          deckY + 0.075,
          deckY + rise + 0.075,
          wallMat,
          sx
        );
        const rail = new THREE.Mesh(
          new THREE.BoxGeometry(0.052, 0.024, rampLen + 0.02),
          railMat
        );
        rail.position.set(sx, yMid + 0.088, zMid);
        rail.rotation.x = -slopeAngle;
        r.add(rail);
      }
      return r;
    }

    // 2. Solid stone-masonry retaining foundation wedge + raised side curb parapets
    const retainingMat = this.getMat(0xb0a798, 0.86);
    const parapetMat = this.getMat(0xd7cfc1, 0.8);
    this.addSlopeWedge(
      r,
      0.92,
      z0,
      z1,
      yFloor,
      deckY - 0.004,
      deckY + rise - 0.004,
      retainingMat,
      0
    );
    for (const sx of [-0.46, 0.46]) {
      this.addSlopeWedge(
        r,
        0.065,
        z0,
        z1,
        yFloor,
        deckY + 0.042,
        deckY + rise + 0.042,
        parapetMat,
        sx
      );
    }

    // 3. Bike Greenway Ramp
    if (tile.network === 'bike_greenway') {
      const verge = new THREE.Mesh(
        new THREE.BoxGeometry(0.88, 0.024, rampLen),
        this.getMat(0x529b59, 0.88)
      );
      verge.position.set(0, yMid, zMid);
      verge.rotation.x = -slopeAngle;
      verge.receiveShadow = true;
      r.add(verge);

      const cycle = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.034, rampLen + 0.01),
        this.getMat(0x1f9d78, 0.65)
      );
      cycle.position.set(0, yMid + 0.008, zMid);
      cycle.rotation.x = -slopeAngle;
      cycle.receiveShadow = true;
      r.add(cycle);

      const curbMat = this.getMat(0x9a6d45, 0.78);
      for (const cx of [-0.195, 0.195]) {
        const edge = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.038, rampLen), curbMat);
        edge.position.set(cx, yMid + 0.01, zMid);
        edge.rotation.x = -slopeAngle;
        r.add(edge);
      }

      if (isFullTile) {
        this.addTree(r, -0.34, zMid - 0.06, 0.72, season, tile.variant, yMid - 0.02);
      }
      return r;
    }

    // 4. Grass-Track Tramway Ramp
    if (tile.network === 'tram_avenue') {
      const sidewalk = new THREE.Mesh(
        new THREE.BoxGeometry(0.88, 0.024, rampLen),
        this.getMat(0xd4ccbe, 0.85)
      );
      sidewalk.position.set(0, yMid, zMid);
      sidewalk.rotation.x = -slopeAngle;
      sidewalk.receiveShadow = true;
      r.add(sidewalk);

      const grassBed = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 0.032, rampLen + 0.01),
        this.getMat(0x52a84e, 0.88)
      );
      grassBed.position.set(0, yMid + 0.008, zMid);
      grassBed.rotation.x = -slopeAngle;
      grassBed.receiveShadow = true;
      r.add(grassBed);

      const railMat = this.getMat(0x8e9aa3, 0.35, 0.7);
      for (const rx of [-0.14, 0.14]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.04, rampLen + 0.015), railMat);
        rail.position.set(rx, yMid + 0.014, zMid);
        rail.rotation.x = -slopeAngle;
        r.add(rail);
      }
      return r;
    }

    // 5. Complete Street Ramp (textured asphalt + tilted dashed centerline + hillside lamp)
    const curb = new THREE.Mesh(
      new THREE.BoxGeometry(0.88, 0.024, rampLen),
      this.getMat(0xcac4b8, 0.86)
    );
    curb.position.set(0, yMid, zMid);
    curb.rotation.x = -slopeAngle;
    curb.receiveShadow = true;
    r.add(curb);

    const asphalt = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 0.032, rampLen + 0.01),
      this.roadSurfaceMat
    );
    asphalt.position.set(0, yMid + 0.006, zMid);
    asphalt.rotation.x = -slopeAngle;
    asphalt.receiveShadow = true;
    r.add(asphalt);

    const stripeMat = this.getMat(0xe8e4da, 0.72);
    const dashFracs = isFullTile ? [0.28, 0.72] : [0.52];
    for (const f of dashFracs) {
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.036, 0.2), stripeMat);
      dash.position.set(0, deckY + rise * f + 0.008, z0 + run * f);
      dash.rotation.x = -slopeAngle;
      r.add(dash);
    }

    if (isFullTile) {
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.015, 0.02, 0.28, 5),
        this.getMat(0x334155, 0.5, 0.5)
      );
      pole.position.set(0.4, yMid + 0.15, zMid);
      r.add(pole);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 6), this.lampMat);
      bulb.position.set(0.4, yMid + 0.3, zMid);
      r.add(bulb);
    }

    return r;
  }

  private buildNetworkMesh(
    world: WorldState,
    tile: TileEntity,
    x: number,
    y: number,
    elev: number
  ): THREE.Group {
    const g = new THREE.Group();
    const rampInfo = getNetworkTileRampInfo(world, x, y);
    const { mask, deckY, upBits, riseByBit, fullRampBit } = rampInfo;
    const season = world.clock.season;

    // Clean single-direction terrace climb on land -> full-tile continuous ramp / monumental staircase!
    if (fullRampBit !== null) {
      const ramp = this.buildSlopedRampSegment(
        tile,
        deckY,
        riseByBit[fullRampBit],
        true,
        season,
        false
      );
      ramp.rotation.y = RAMP_YAW_BY_BIT[fullRampBit];
      g.add(ramp);
      return g;
    }

    // Bridge deck & piers if crossing water (elev === 0)
    if (elev === 0) {
      const deck = new THREE.Mesh(
        new THREE.BoxGeometry(TILE_SIZE, 0.06, TILE_SIZE),
        this.getMat(0xb8aea0, 0.8)
      );
      deck.position.y = deckY - 0.03;
      deck.castShadow = true;
      deck.receiveShadow = true;
      g.add(deck);

      const pier = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.1, 0.24, 6),
        this.getMat(0x7c766d, 0.85)
      );
      pier.position.y = 0.04;
      g.add(pier);
    }

    const attachHalfRamps = () => {
      for (const bit of upBits) {
        const ramp = this.buildSlopedRampSegment(
          tile,
          deckY,
          riseByBit[bit],
          false,
          season,
          elev === 0
        );
        ramp.rotation.y = RAMP_YAW_BY_BIT[bit];
        g.add(ramp);
      }
    };

    if (tile.network === 'pedestrian_plaza') {
      const stone = new THREE.Mesh(
        new THREE.BoxGeometry(TILE_SIZE * 0.96, 0.03, TILE_SIZE * 0.96),
        this.plazaStoneMat
      );
      stone.position.y = deckY;
      stone.receiveShadow = true;
      g.add(stone);

      // Center stone planter & shade tree (skip center tree if multiple half-stairs meet here)
      if (upBits.length <= 1) {
        const planter = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.18, 0.07, 8),
          this.getMat(0xb09f88, 0.85)
        );
        planter.position.y = deckY + 0.035;
        g.add(planter);

        this.addTree(g, 0, 0, 1.05, season, tile.variant, deckY + 0.03);
        if (tile.variant % 2 === 0 && upBits.length === 0) {
          // Colorful café parasol + stem
          const stem = new THREE.Mesh(
            new THREE.CylinderGeometry(0.012, 0.012, 0.14, 5),
            this.getMat(0x64748b, 0.5)
          );
          stem.position.set(0.28, deckY + 0.08, 0.26);
          g.add(stem);
          const umbrella = new THREE.Mesh(
            new THREE.ConeGeometry(0.13, 0.065, 7),
            this.getMat(AWNING_COLORS[tile.variant % 5], 0.65)
          );
          umbrella.position.set(0.28, deckY + 0.16, 0.26);
          umbrella.castShadow = true;
          g.add(umbrella);
        }
      }
      attachHalfRamps();
      return g;
    }

    if (tile.network === 'bike_greenway') {
      const bed = new THREE.Mesh(
        new THREE.BoxGeometry(TILE_SIZE * 0.96, 0.025, TILE_SIZE * 0.96),
        this.getMat(0x529b59, 0.88)
      );
      bed.position.y = deckY;
      bed.receiveShadow = true;
      g.add(bed);

      // Emerald cycle path strips based on 4-neighbor connectivity
      const pathMat = this.getMat(0x1f9d78, 0.65);
      const centerHub = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.035, 0.36), pathMat);
      centerHub.position.y = deckY + 0.01;
      g.add(centerHub);

      const hasN = (mask & 1) !== 0;
      const hasE = (mask & 2) !== 0;
      const hasS = (mask & 4) !== 0;
      const hasW = (mask & 8) !== 0;
      const ns = hasN || hasS || (!hasE && !hasW);
      const ew = hasE || hasW;

      if ((hasN || ns) && riseByBit[0] <= 0.02) {
        const seg = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.035, 0.5), pathMat);
        seg.position.set(0, deckY + 0.01, -0.25);
        g.add(seg);
      }
      if ((hasS || ns) && riseByBit[2] <= 0.02) {
        const seg = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.035, 0.5), pathMat);
        seg.position.set(0, deckY + 0.01, 0.25);
        g.add(seg);
      }
      if ((hasE || (ew && !hasW)) && riseByBit[1] <= 0.02) {
        const seg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.035, 0.34), pathMat);
        seg.position.set(0.25, deckY + 0.01, 0);
        g.add(seg);
      }
      if ((hasW || (ew && !hasE)) && riseByBit[3] <= 0.02) {
        const seg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.035, 0.34), pathMat);
        seg.position.set(-0.25, deckY + 0.01, 0);
        g.add(seg);
      }

      // Flanking canopy trees (skip on corners occupied by a half-ramp)
      if (upBits.length === 0) {
        this.addTree(g, -0.34, -0.34, 0.85, season, tile.variant);
        this.addTree(g, 0.34, 0.34, 0.8, season, tile.variant + 1);
      }
      attachHalfRamps();
      return g;
    }

    if (tile.network === 'tram_avenue') {
      // Sidewalk edges + lush grass tram bed + twin silver rails
      const sidewalk = new THREE.Mesh(
        new THREE.BoxGeometry(TILE_SIZE * 0.98, 0.025, TILE_SIZE * 0.98),
        this.getMat(0xd4ccbe, 0.85)
      );
      sidewalk.position.y = deckY;
      sidewalk.receiveShadow = true;
      g.add(sidewalk);

      const grassMat = this.getMat(0x52a84e, 0.88);
      const railMat = this.getMat(0x8e9aa3, 0.35, 0.7);
      const hasN = (mask & 1) !== 0;
      const hasE = (mask & 2) !== 0;
      const hasS = (mask & 4) !== 0;
      const hasW = (mask & 8) !== 0;

      const horizontal = hasE || hasW || (!hasN && !hasS);
      const vertical = hasN || hasS;

      if (horizontal) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(TILE_SIZE, 0.032, 0.56), grassMat);
        strip.position.y = deckY + 0.008;
        strip.receiveShadow = true;
        g.add(strip);
        for (const rz of [-0.14, 0.14]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(TILE_SIZE, 0.04, 0.035), railMat);
          rail.position.set(0, deckY + 0.014, rz);
          g.add(rail);
        }
      }
      if (vertical) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.032, TILE_SIZE), grassMat);
        strip.position.y = deckY + 0.008;
        strip.receiveShadow = true;
        g.add(strip);
        for (const rx of [-0.14, 0.14]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.04, TILE_SIZE), railMat);
          rail.position.set(rx, deckY + 0.014, 0);
          g.add(rail);
        }
      }

      // Visual multimodal crossing indicators on Tramways
      if (tile.sharedStreet) {
        const crossRoad = new THREE.Mesh(
          new THREE.BoxGeometry(0.54, 0.036, 0.96),
          this.getMat(0x4b5563, 0.88)
        );
        crossRoad.position.y = deckY + 0.01;
        g.add(crossRoad);
      }
      if (tile.sharedBike) {
        const bikeCross = new THREE.Mesh(
          new THREE.BoxGeometry(0.28, 0.038, 0.96),
          this.getMat(0x10b981, 0.65)
        );
        bikeCross.position.y = deckY + 0.012;
        g.add(bikeCross);
      }

      // If this tile is also a Tram Stop, add sleek timber/glass boarding canopy!
      if (tile.infra === 'tram_stop') {
        const shelter = new THREE.Mesh(
          new THREE.BoxGeometry(0.68, 0.04, 0.24),
          this.getMat(0x0f766e, 0.4, 0.2)
        );
        shelter.position.set(0, deckY + 0.3, -0.36);
        shelter.castShadow = true;
        g.add(shelter);

        for (const px of [-0.26, 0.26]) {
          const post = new THREE.Mesh(
            new THREE.BoxGeometry(0.04, 0.28, 0.04),
            this.getMat(0xe2e8f0, 0.4, 0.4)
          );
          post.position.set(px, deckY + 0.15, -0.36);
          g.add(post);
        }

        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.03, 0.06), this.lampMat);
        lamp.position.set(0, deckY + 0.27, -0.36);
        g.add(lamp);
      } else if ((x + y) % 2 === 0 && upBits.length === 0) {
        this.addTree(g, -0.38, -0.38, 0.72, season, tile.variant);
      }
      attachHalfRamps();
      return g;
    }

    // Complete Street: sidewalk + textured slate roadbed + lane/crosswalk markings + bikeway crossing
    const curb = new THREE.Mesh(
      new THREE.BoxGeometry(TILE_SIZE * 0.98, 0.025, TILE_SIZE * 0.98),
      this.getMat(0xcac4b8, 0.86)
    );
    curb.position.y = deckY;
    curb.receiveShadow = true;
    g.add(curb);

    const asphaltMat = this.roadSurfaceMat;
    const center = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.032, 0.62), asphaltMat);
    center.position.y = deckY + 0.006;
    center.receiveShadow = true;
    g.add(center);

    const hasN = (mask & 1) !== 0;
    const hasE = (mask & 2) !== 0;
    const hasS = (mask & 4) !== 0;
    const hasW = (mask & 8) !== 0;
    const defaultEW = !hasN && !hasS && !hasE && !hasW;
    const deg = (hasN ? 1 : 0) + (hasE ? 1 : 0) + (hasS ? 1 : 0) + (hasW ? 1 : 0);
    const stripeMat = this.getMat(0xe8e4da, 0.72);

    if (hasN && riseByBit[0] <= 0.02) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.032, 0.5), asphaltMat);
      m.position.set(0, deckY + 0.006, -0.25);
      g.add(m);
      if (deg >= 3) {
        for (const cx of [-0.16, 0, 0.16]) {
          const zbar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.035, 0.11), stripeMat);
          zbar.position.set(cx, deckY + 0.008, -0.36);
          g.add(zbar);
        }
      } else {
        const dash = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.034, 0.2), stripeMat);
        dash.position.set(0, deckY + 0.008, -0.26);
        g.add(dash);
      }
    }
    if (hasS && riseByBit[2] <= 0.02) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.032, 0.5), asphaltMat);
      m.position.set(0, deckY + 0.006, 0.25);
      g.add(m);
      if (deg >= 3) {
        for (const cx of [-0.16, 0, 0.16]) {
          const zbar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.035, 0.11), stripeMat);
          zbar.position.set(cx, deckY + 0.008, 0.36);
          g.add(zbar);
        }
      } else {
        const dash = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.034, 0.2), stripeMat);
        dash.position.set(0, deckY + 0.008, 0.26);
        g.add(dash);
      }
    }
    if ((hasE || defaultEW) && riseByBit[1] <= 0.02) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.032, 0.6), asphaltMat);
      m.position.set(0.25, deckY + 0.006, 0);
      g.add(m);
      if (deg >= 3) {
        for (const cz of [-0.16, 0, 0.16]) {
          const zbar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.06), stripeMat);
          zbar.position.set(0.36, deckY + 0.008, cz);
          g.add(zbar);
        }
      } else {
        const dash = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.034, 0.028), stripeMat);
        dash.position.set(0.26, deckY + 0.008, 0);
        g.add(dash);
      }
    }
    if ((hasW || defaultEW) && riseByBit[3] <= 0.02) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.032, 0.6), asphaltMat);
      m.position.set(-0.25, deckY + 0.006, 0);
      g.add(m);
      if (deg >= 3) {
        for (const cz of [-0.16, 0, 0.16]) {
          const zbar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.06), stripeMat);
          zbar.position.set(-0.36, deckY + 0.008, cz);
          g.add(zbar);
        }
      } else {
        const dash = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.034, 0.028), stripeMat);
        dash.position.set(-0.26, deckY + 0.008, 0);
        g.add(dash);
      }
    }

    // Crisp emerald protected bikeway crossing lanes when bikeway intersects complete street
    if (tile.sharedBike) {
      const bikeMat = this.getMat(0x10b981, 0.62);
      const nsStrip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.038, 0.96), bikeMat);
      nsStrip.position.y = deckY + 0.01;
      g.add(nsStrip);
      const ewStrip = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.038, 0.24), bikeMat);
      ewStrip.position.y = deckY + 0.01;
      g.add(ewStrip);
    }

    // Electric Bus Stop shelter & glowing route sign along Complete Street
    if (tile.infra === 'bus_stop') {
      const canopy = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 0.04, 0.2),
        this.getMat(0x0284c7, 0.38, 0.25)
      );
      canopy.position.set(0, deckY + 0.27, -0.37);
      canopy.castShadow = true;
      g.add(canopy);

      for (const px of [-0.21, 0.21]) {
        const post = new THREE.Mesh(
          new THREE.BoxGeometry(0.035, 0.25, 0.035),
          this.getMat(0xe2e8f0, 0.4, 0.3)
        );
        post.position.set(px, deckY + 0.14, -0.37);
        g.add(post);
      }
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.04), this.lampMat);
      sign.position.set(0.32, deckY + 0.22, -0.37);
      g.add(sign);
    } else if ((x + y) % 2 === 0 && upBits.length === 0) {
      // Tiny warm streetlamp
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.015, 0.02, 0.28, 5),
        this.getMat(0x334155, 0.5, 0.5)
      );
      pole.position.set(0.38, deckY + 0.14, -0.38);
      g.add(pole);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.03, 6, 6), this.lampMat);
      bulb.position.set(0.38, deckY + 0.29, -0.38);
      g.add(bulb);
    }

    attachHalfRamps();
    return g;
  }

  private buildInfraMesh(world: WorldState, tile: TileEntity, elev: number): THREE.Group {
    const g = new THREE.Group();
    const season = world.clock.season;

    if (tile.infra === 'sponge_park') {
      const lawn = new THREE.Mesh(
        new THREE.BoxGeometry(0.96, 0.025, 0.96),
        this.getMat(season === 'winter' ? 0x6f9679 : 0x4ca657, 0.9)
      );
      lawn.position.y = 0.012;
      lawn.receiveShadow = true;
      g.add(lawn);

      // Bioswale rain garden curve
      const swale = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.25, 0.03, 8),
        this.getMat(0x3c8f9c, 0.4)
      );
      swale.position.set(0.12, 0.018, 0.1);
      g.add(swale);

      // Cluster of lush trees
      this.addTree(g, -0.26, -0.24, 1.2, season, tile.variant);
      this.addTree(g, 0.24, -0.22, 1.0, season, tile.variant + 1);
      this.addTree(g, -0.22, 0.25, 0.95, season, tile.variant + 2);
      this.addTree(g, 0.28, 0.26, 0.85, season, tile.variant + 3);
      return g;
    }

    if (tile.infra === 'retention_pond') {
      // Terraced stone basin rim
      const rim = new THREE.Mesh(
        new THREE.BoxGeometry(0.94, 0.08, 0.94),
        this.getMat(0x9a9386, 0.85)
      );
      rim.position.y = 0.04;
      rim.receiveShadow = true;
      g.add(rim);

      const basinFloor = new THREE.Mesh(
        new THREE.BoxGeometry(0.76, 0.085, 0.76),
        this.getMat(0x397a8c, 0.5)
      );
      basinFloor.position.y = 0.042;
      g.add(basinFloor);

      this.addTree(g, -0.38, -0.36, 0.78, season, tile.variant);
      this.addTree(g, 0.38, 0.36, 0.72, season, tile.variant + 1);
      return g;
    }

    if (tile.infra === 'wetland') {
      const marsh = new THREE.Mesh(
        new THREE.BoxGeometry(0.95, 0.04, 0.95),
        this.getMat(0x2e7d6c, 0.8)
      );
      marsh.position.y = 0.08;
      g.add(marsh);

      // Mangrove tufts & timber boardwalk
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(0.92, 0.03, 0.16),
        this.getMat(0x9e744e, 0.85)
      );
      board.position.set(0, 0.12, 0);
      g.add(board);

      this.addTree(g, -0.25, -0.26, 0.85, season, 0);
      this.addTree(g, 0.24, -0.22, 0.78, season, 1);
      this.addTree(g, 0.05, 0.28, 0.82, season, 2);
      return g;
    }

    if (tile.infra === 'seawall') {
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(0.96, 0.28, 0.96),
        this.getMat(0x7c8691, 0.85)
      );
      wall.position.y = 0.14;
      wall.castShadow = true;
      wall.receiveShadow = true;
      g.add(wall);
      return g;
    }

    if (tile.infra === 'metro_station') {
      this.addContactAO(g, 0.98, 0.98);
      const plaza = new THREE.Mesh(
        new THREE.BoxGeometry(0.96, 0.04, 0.96),
        this.plazaStoneMat
      );
      plaza.position.y = 0.02;
      plaza.receiveShadow = true;
      g.add(plaza);

      // Curved cobalt-and-glass vaulted metro pavilion with bright steel structural ribs
      const vault = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.32, 0.72, 14, 1, false, 0, Math.PI),
        this.getMat(0x2563eb, 0.25, 0.32, true, 0.78)
      );
      vault.rotation.z = Math.PI / 2;
      vault.rotation.y = Math.PI / 2;
      vault.position.set(0, 0.14, 0);
      vault.castShadow = true;
      g.add(vault);

      const ribMat = this.getMat(0xf1f5f9, 0.35, 0.4);
      for (const rz of [-0.32, -0.1, 0.12, 0.34]) {
        const rib = new THREE.Mesh(
          new THREE.TorusGeometry(0.33, 0.02, 6, 16, Math.PI),
          ribMat
        );
        rib.position.set(0, 0.14, rz);
        g.add(rib);
      }

      const hallGlass = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 0.18, 0.68),
        this.windowMat
      );
      hallGlass.position.set(0, 0.13, 0);
      g.add(hallGlass);

      // Sleek illuminated transit totem pylon
      const pylon = new THREE.Mesh(
        new THREE.BoxGeometry(0.09, 0.62, 0.09),
        this.getMat(0x1e3a8a, 0.3, 0.2)
      );
      pylon.position.set(0.36, 0.33, 0.34);
      pylon.castShadow = true;
      g.add(pylon);
      const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.13, 0.14), this.lampMat);
      beacon.position.set(0.36, 0.68, 0.34);
      g.add(beacon);
      return g;
    }

    if (tile.infra === 'bike_hub') {
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(0.94, 0.03, 0.94),
        this.getMat(0xc8ddd3, 0.8)
      );
      pad.position.y = 0.015;
      g.add(pad);

      // Solar canopy roof over bike racks
      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(0.74, 0.04, 0.58),
        this.getMat(0x0d9488, 0.35, 0.25)
      );
      roof.position.set(0, 0.27, 0);
      roof.rotation.z = 0.1;
      roof.castShadow = true;
      g.add(roof);

      for (const bx of [-0.22, 0, 0.22]) {
        const bike = new THREE.Mesh(
          new THREE.BoxGeometry(0.06, 0.1, 0.24),
          this.getMat(0x10b981, 0.5)
        );
        bike.position.set(bx, 0.08, 0);
        g.add(bike);
      }
      this.addTree(g, -0.35, 0.35, 0.72, season, tile.variant);
      return g;
    }

    if (tile.infra === 'solar_array') {
      const meadow = new THREE.Mesh(
        new THREE.BoxGeometry(0.94, 0.02, 0.94),
        this.getMat(0x62a457, 0.9)
      );
      meadow.position.y = 0.01;
      g.add(meadow);

      const panelMat = this.getMat(0x1e3a6d, 0.22, 0.55);
      for (const rz of [-0.25, 0.05, 0.32]) {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.03, 0.2), panelMat);
        panel.position.set(0, 0.14, rz);
        panel.rotation.x = 0.38;
        panel.castShadow = true;
        g.add(panel);
      }
      return g;
    }

    if (tile.infra === 'wind_turbine') {
      const isOffshore = elev === 0;
      const baseH = isOffshore ? 0.28 : 0.08;
      if (isOffshore) {
        const jacket = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.16, 0.24, 8),
          this.getMat(0x475569, 0.7, 0.3)
        );
        jacket.position.y = 0.08;
        g.add(jacket);

        const collar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.12, 0.12, 8),
          this.getMat(0xf59e0b, 0.45, 0.25)
        );
        collar.position.y = 0.22;
        g.add(collar);
      } else {
        const base = new THREE.Mesh(
          new THREE.CylinderGeometry(0.14, 0.18, 0.08, 8),
          this.getMat(0xd6d3cd, 0.8)
        );
        base.position.y = 0.04;
        g.add(base);
      }

      const tower = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.07, 1.05, 8),
        this.getMat(0xf1f5f9, 0.4, 0.2)
      );
      tower.position.y = baseH + 0.48;
      tower.castShadow = true;
      g.add(tower);

      const nacelle = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.1, 0.18),
        this.getMat(0xe2e8f0, 0.35, 0.2)
      );
      nacelle.position.set(0, baseH + 1.0, 0.03);
      g.add(nacelle);

      const rotor = new THREE.Group();
      rotor.position.set(0, baseH + 1.0, 0.12);
      const bladeMat = this.getMat(0xffffff, 0.3, 0.1);
      for (let b = 0; b < 3; b++) {
        const arm = new THREE.Group();
        arm.rotation.z = (b * Math.PI * 2) / 3;
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.44, 0.015), bladeMat);
        blade.position.y = 0.22;
        blade.castShadow = true;
        arm.add(blade);
        rotor.add(arm);
      }
      g.add(rotor);
      g.userData.rotor = rotor;
      this.spinners.push(rotor);
      return g;
    }

    if (tile.infra === 'battery_bank') {
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(0.92, 0.04, 0.92),
        this.getMat(0x94a3b8, 0.75)
      );
      pad.position.y = 0.02;
      g.add(pad);

      for (const bx of [-0.22, 0.22]) {
        const unit = new THREE.Mesh(
          new THREE.BoxGeometry(0.32, 0.26, 0.66),
          this.getMat(0xf1f5f9, 0.4, 0.2)
        );
        unit.position.set(bx, 0.16, 0);
        unit.castShadow = true;
        g.add(unit);

        const led = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.04, 0.48), this.batteryLedMat);
        led.position.set(bx, 0.24, 0);
        g.add(led);
      }
      return g;
    }

    if (tile.infra === 'geothermal_plant') {
      // Compact modern geothermal turbine hall + twin stainless steam condensers + glowing thermal manifold
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(0.94, 0.05, 0.94),
        this.getMat(0x64748b, 0.8)
      );
      pad.position.y = 0.025;
      g.add(pad);

      const hall = new THREE.Mesh(
        new THREE.BoxGeometry(0.78, 0.34, 0.48),
        this.getMat(0xf1f5f9, 0.45, 0.2)
      );
      hall.position.set(0, 0.22, 0.14);
      hall.castShadow = true;
      g.add(hall);

      const accentBand = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 0.07, 0.5),
        this.getMat(0xf97316, 0.35, 0.3)
      );
      accentBand.position.set(0, 0.36, 0.14);
      g.add(accentBand);

      const wellhead = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.11, 0.24, 8),
        this.getMat(0xea580c, 0.35, 0.45)
      );
      wellhead.position.set(0, 0.17, -0.22);
      g.add(wellhead);

      const steamMat = this.getMat(0xffffff, 0.9, 0, true, 0.52);
      for (const sx of [-0.24, 0.24]) {
        const stack = new THREE.Mesh(
          new THREE.CylinderGeometry(0.1, 0.14, 0.52, 10),
          this.getMat(0xcbd5e1, 0.35, 0.45)
        );
        stack.position.set(sx, 0.31, -0.2);
        stack.castShadow = true;
        g.add(stack);

        const puff = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), steamMat);
        puff.position.set(sx, 0.65, -0.2);
        g.add(puff);
      }
      return g;
    }

    if (tile.infra === 'district_cooling') {
      const hall = new THREE.Mesh(
        new THREE.BoxGeometry(0.84, 0.32, 0.72),
        this.getMat(0xe0f2fe, 0.45, 0.15)
      );
      hall.position.set(0, 0.16, 0.05);
      hall.castShadow = true;
      g.add(hall);

      for (const cx of [-0.2, 0.2]) {
        const tower = new THREE.Mesh(
          new THREE.CylinderGeometry(0.14, 0.17, 0.36, 10),
          this.getMat(0x06b6d4, 0.4, 0.25)
        );
        tower.position.set(cx, 0.36, -0.14);
        tower.castShadow = true;
        g.add(tower);
      }
      return g;
    }

    if (tile.infra === 'eco_arcology') {
      // Iconic SimCity 2000 tribute: towering 3-stage Forest Canopy Arcology monolith!
      this.addContactAO(g, 1.0, 1.0);
      const plaza = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.05, 0.98), this.plazaStoneMat);
      plaza.position.y = 0.025;
      g.add(plaza);

      // Tier 1 terraced stone-and-glass octagonal base
      const tier1 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 0.5, 0.44, 8),
        this.getFacadeMat('deco_stone', 0xf6efe4, 0.6, 4)
      );
      tier1.position.y = 0.27;
      tier1.castShadow = true;
      tier1.receiveShadow = true;
      g.add(tier1);

      const gardenRing1 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.49, 0.49, 0.06, 8),
        this.getMat(0x2f8548, 0.85)
      );
      gardenRing1.position.y = 0.51;
      g.add(gardenRing1);

      // Tier 2 tapered curtain-glass & timber atrium mid-monolith
      const tier2 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.35, 0.43, 0.66, 8),
        this.getFacadeMat('glass', 0xdbf4f0, 0.32, 6)
      );
      tier2.position.y = 0.86;
      tier2.castShadow = true;
      g.add(tier2);

      const gardenRing2 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.4, 0.4, 0.06, 8),
        this.getMat(0x3a9a55, 0.85)
      );
      gardenRing2.position.y = 1.21;
      g.add(gardenRing2);

      // Tier 3 soaring sky-core
      const tier3 = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.34, 0.42, 8),
        this.getFacadeMat('cedar', 0xffffff, 0.58, 4)
      );
      tier3.position.y = 1.44;
      tier3.castShadow = true;
      g.add(tier3);

      // Sparkling geodesic biosphere dome with interior sky-forest
      this.addTree(g, 0, 0, 0.9, 'spring', 0, 1.63);
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
        this.getMat(0xbbe8ff, 0.14, 0.28, true, 0.54)
      );
      dome.position.y = 1.63;
      dome.castShadow = true;
      g.add(dome);

      const crownRib = new THREE.Mesh(
        new THREE.TorusGeometry(0.32, 0.018, 6, 16),
        this.getMat(0xf8fafc, 0.35, 0.45)
      );
      crownRib.rotation.x = Math.PI / 2;
      crownRib.position.y = 1.64;
      g.add(crownRib);

      const spire = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.025, 0.34, 6),
        this.getMat(0xe2e8f0, 0.3, 0.5)
      );
      spire.position.y = 2.08;
      g.add(spire);

      // Hanging terrace trees on base & mid rings
      this.addTree(g, 0.34, 0.24, 0.65, season, 0, 0.52);
      this.addTree(g, -0.34, -0.24, 0.65, season, 1, 0.52);
      this.addTree(g, -0.24, 0.26, 0.55, season, 2, 1.22);
      this.addTree(g, 0.24, -0.26, 0.55, season, 0, 1.22);
      return g;
    }

    if (tile.infra === 'ferry_pier') {
      // Timber waterfront dock + glass canopy + electric catamaran ferry
      const deck = new THREE.Mesh(
        new THREE.BoxGeometry(0.92, 0.06, 0.54),
        this.getMat(0x9e744e, 0.82)
      );
      deck.position.set(0, 0.13, -0.14);
      deck.castShadow = true;
      g.add(deck);

      const shelter = new THREE.Mesh(
        new THREE.BoxGeometry(0.54, 0.22, 0.3),
        this.getMat(0x0369a1, 0.38, 0.2)
      );
      shelter.position.set(-0.1, 0.27, -0.18);
      shelter.castShadow = true;
      g.add(shelter);

      // Moored electric catamaran ferry
      const hull = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.09, 0.22),
        this.getMat(0xf8fafc, 0.35, 0.15)
      );
      hull.position.set(0.08, 0.12, 0.26);
      hull.castShadow = true;
      g.add(hull);
      const cabin = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.09, 0.16),
        this.getMat(0x0d9488, 0.35, 0.2)
      );
      cabin.position.set(0.08, 0.21, 0.26);
      g.add(cabin);
      return g;
    }

    if (tile.infra === 'cooling_clinic') {
      const lawn = new THREE.Mesh(
        new THREE.BoxGeometry(0.94, 0.025, 0.94),
        this.getMat(0x52a866, 0.88)
      );
      lawn.position.y = 0.012;
      g.add(lawn);

      const hall = new THREE.Mesh(
        new THREE.BoxGeometry(0.76, 0.34, 0.68),
        this.getMat(0xf2f7f4, 0.6)
      );
      hall.position.set(0, 0.19, 0);
      hall.castShadow = true;
      g.add(hall);

      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 0.05, 0.72),
        this.getMat(0x059669, 0.55)
      );
      roof.position.set(0, 0.38, 0);
      g.add(roof);

      // Medical cross emblem on rooftop
      const crossMat = this.getMat(0xffffff, 0.3);
      const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 0.09), crossMat);
      c1.position.set(0, 0.42, 0);
      g.add(c1);
      const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 0.28), crossMat);
      c2.position.set(0, 0.42, 0);
      g.add(c2);

      this.addTree(g, -0.34, 0.34, 0.78, season, tile.variant);
      return g;
    }

    if (tile.infra === 'civic_school') {
      const quad = new THREE.Mesh(
        new THREE.BoxGeometry(0.94, 0.025, 0.94),
        this.getMat(0xd6cfc2, 0.84)
      );
      quad.position.y = 0.012;
      g.add(quad);

      const wing = new THREE.Mesh(
        new THREE.BoxGeometry(0.76, 0.38, 0.58),
        this.getMat(0xc87d55, 0.76)
      );
      wing.position.set(-0.04, 0.21, 0.08);
      wing.castShadow = true;
      g.add(wing);

      const glassBand = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.12, 0.42), this.windowMat);
      glassBand.position.set(-0.04, 0.24, 0.08);
      g.add(glassBand);

      // Sunlit library clocktower
      const tower = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.66, 0.24),
        this.getMat(0x4f46e5, 0.45, 0.2)
      );
      tower.position.set(0.26, 0.35, -0.22);
      tower.castShadow = true;
      g.add(tower);

      const spire = new THREE.Mesh(
        new THREE.ConeGeometry(0.18, 0.18, 4),
        this.getMat(0x312e81, 0.5)
      );
      spire.position.set(0.26, 0.77, -0.22);
      spire.rotation.y = Math.PI / 4;
      g.add(spire);

      this.addTree(g, -0.32, -0.3, 0.82, season, tile.variant);
      return g;
    }

    if (tile.infra === 'resilience_depot') {
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(0.94, 0.03, 0.94),
        this.getMat(0x94a3b8, 0.8)
      );
      pad.position.y = 0.015;
      g.add(pad);

      const station = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 0.34, 0.64),
        this.getMat(0xb93829, 0.65)
      );
      station.position.set(0, 0.19, -0.04);
      station.castShadow = true;
      g.add(station);

      // Dual emergency vehicle bay doors
      for (const bx of [-0.18, 0.18]) {
        const door = new THREE.Mesh(
          new THREE.BoxGeometry(0.24, 0.2, 0.04),
          this.getMat(0xf1f5f9, 0.4)
        );
        door.position.set(bx, 0.12, 0.28);
        g.add(door);
      }

      // Comms & weather radar mast
      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.02, 0.03, 0.42, 6),
        this.getMat(0xe2e8f0, 0.3, 0.5)
      );
      mast.position.set(0.28, 0.52, -0.2);
      g.add(mast);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), this.lampMat);
      beacon.position.set(0.28, 0.74, -0.2);
      g.add(beacon);
      return g;
    }

    if (tile.infra === 'mayors_hall') {
      this.addContactAO(g, 0.98, 0.98);
      const plaza = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.05, 0.96), this.plazaStoneMat);
      plaza.position.y = 0.025;
      plaza.receiveShadow = true;
      g.add(plaza);

      // Grand stepped civic limestone plinth
      const steps = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.06, 0.72), this.getMat(0xe5ddd0, 0.78));
      steps.position.set(0, 0.075, 0);
      g.add(steps);

      this.addFacadeBox(g, 0.78, 0.44, 0.58, 0, 0.32, -0.05, 'deco_stone', 0xfbf4e8, 0xd8cfc0, 0.68);
      // True pitched oxidized-copper gable roof!
      this.addGableRoof(g, 0.78, 0.58, 0.22, 0.54, 0, -0.05, 0x2f7a64, true);

      // Front colonnade portico & triangular pediment
      for (const cx of [-0.24, -0.08, 0.08, 0.24]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.38, 8), this.getMat(0xfcfaf5, 0.55));
        col.position.set(cx, 0.28, 0.29);
        col.castShadow = true;
        g.add(col);
      }
      this.addGableRoof(g, 0.56, 0.18, 0.14, 0.47, 0, 0.27, 0xd9cfbf, false);

      // Soaring central clocktower with glowing golden clock face
      const clockTower = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.56, 0.2), this.getMat(0xf4ecdc, 0.65));
      clockTower.position.set(0, 0.78, -0.05);
      clockTower.castShadow = true;
      g.add(clockTower);
      const clockFace = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.11, 0.11), this.lampMat);
      clockFace.position.set(0, 0.9, -0.05);
      const clockFaceZ = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.22), this.lampMat);
      clockFaceZ.position.set(0, 0.9, -0.05);
      g.add(clockFace, clockFaceZ);

      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.24, 4), this.getMat(0x2d6a56, 0.45, 0.25));
      spire.position.set(0, 1.18, -0.05);
      spire.rotation.y = Math.PI / 4;
      g.add(spire);

      this.addTree(g, -0.38, 0.36, 0.78, season, tile.variant, 0.04);
      this.addTree(g, 0.38, 0.36, 0.78, season, tile.variant + 2, 0.04);
      return g;
    }

    if (tile.infra === 'botanical_conservatory') {
      this.addContactAO(g, 0.98, 0.98);
      const stone = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.49, 0.1, 16), this.getMat(0xe2dacb, 0.78));
      stone.position.y = 0.05;
      stone.receiveShadow = true;
      g.add(stone);

      // Lush interior botanical grove visible beneath ribbed glass dome
      this.addTree(g, -0.14, -0.1, 1.05, 'spring', 0, 0.08);
      this.addTree(g, 0.15, 0.08, 0.95, 'spring', 5, 0.08);
      this.addTree(g, 0, -0.02, 1.32, 'spring', 1, 0.08);

      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(0.43, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.54),
        this.getMat(0xbbe8ff, 0.12, 0.26, true, 0.48)
      );
      dome.position.y = 0.1;
      g.add(dome);

      // Crisp white Victorian-Solarpunk geodesic structural arches!
      const ribMat = this.getMat(0xf8fafc, 0.35, 0.35);
      for (let a = 0; a < 4; a++) {
        const arch = new THREE.Mesh(new THREE.TorusGeometry(0.435, 0.015, 6, 20, Math.PI), ribMat);
        arch.position.y = 0.1;
        arch.rotation.y = (a * Math.PI) / 4;
        g.add(arch);
      }
      const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.12, 10), this.lampMat);
      lantern.position.y = 0.55;
      g.add(lantern);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.44, 0.024, 6, 24),
        this.getMat(0x047857, 0.4, 0.3)
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.11;
      g.add(ring);
      return g;
    }

    if (tile.infra === 'grand_mobility_hub') {
      this.addContactAO(g, 0.98, 0.98);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.05, 0.98), this.plazaStoneMat);
      deck.position.y = 0.025;
      deck.receiveShadow = true;
      g.add(deck);

      // Sweeping twin vaulted ribbed glass train concourses
      const vaultMat = this.getMat(0x1d4ed8, 0.22, 0.35, true, 0.72);
      const ribMat = this.getMat(0xf8fafc, 0.35, 0.4);
      for (const vx of [-0.18, 0.18]) {
        const shed = new THREE.Mesh(
          new THREE.CylinderGeometry(0.22, 0.22, 0.84, 12, 1, false, 0, Math.PI),
          vaultMat
        );
        shed.rotation.z = Math.PI / 2;
        shed.rotation.y = Math.PI / 2;
        shed.position.set(vx, 0.2, 0);
        shed.castShadow = true;
        g.add(shed);

        for (const rz of [-0.36, 0, 0.36]) {
          const rib = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.015, 6, 14, Math.PI), ribMat);
          rib.position.set(vx, 0.2, rz);
          g.add(rib);
        }
      }

      this.addFacadeBox(g, 0.8, 0.22, 0.78, 0, 0.14, 0, 'retail_podium', 0xffffff, 0xcbd5e1, 0.55);

      const clockTower = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.92, 0.18), this.getMat(0x1e3a8a, 0.35, 0.25));
      clockTower.position.set(0.35, 0.48, -0.35);
      clockTower.castShadow = true;
      g.add(clockTower);
      const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.2), this.lampMat);
      beacon.position.set(0.35, 0.96, -0.35);
      g.add(beacon);
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.025, 0.26, 6), ribMat);
      spire.position.set(0.35, 1.15, -0.35);
      g.add(spire);
      return g;
    }

    if (tile.infra === 'offshore_tidal_array') {
      // Marine hydro-turbine platform on pilings generating constant 120 MW clean baseload
      const deck = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.08, 0.86), this.getMat(0x0284c7, 0.35, 0.3));
      deck.position.y = 0.24;
      deck.castShadow = true;
      g.add(deck);

      for (const [px, pz] of [[-0.32, -0.32], [0.32, -0.32], [-0.32, 0.32], [0.32, 0.32]]) {
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.42, 6), this.getMat(0x64748b, 0.75));
        piling.position.set(px, 0.08, pz);
        g.add(piling);
      }

      for (const tz of [-0.18, 0.18]) {
        const turbine = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.56, 10), this.getMat(0x0ea5e9, 0.3, 0.4));
        turbine.rotation.z = Math.PI / 2;
        turbine.position.set(0, 0.12, tz);
        g.add(turbine);
      }

      const control = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.34), this.getMat(0xf1f5f9, 0.4));
      control.position.set(0, 0.39, 0);
      g.add(control);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), this.batteryLedMat);
      led.position.set(0, 0.56, 0);
      g.add(led);
      return g;
    }

    return g;
  }

  private buildZoneMesh(world: WorldState, tile: TileEntity, x: number, y: number): THREE.Group {
    const g = new THREE.Group();
    const season = world.clock.season;

    // Undeveloped zoned lot (tier === 0): crisp tinted pad + corner stakes
    if (tile.tier === 0) {
      const lotColors: Record<string, number> = {
        green_res: 0x4ade80,
        mixed_use: 0xfb923c,
        commercial_hub: 0x60a5fa,
        eco_industry: 0xfacc15,
      };
      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(0.88, 0.025, 0.88),
        this.getMat(lotColors[tile.zone] ?? 0x94a3b8, 0.85, 0, true, 0.55)
      );
      pad.position.y = 0.015;
      g.add(pad);
      return g;
    }

    const tier = tile.tier;
    const v = tile.variant;
    // Strong 2D spatial hash prevents diagonal repetition stripes on large 64x64 cities
    const hash = (((x + 1) * 73856093) ^ ((y + 1) * 19349663) ^ ((v + 1) * 83492791)) >>> 0;
    const wealth = tile.wealth ?? (tier >= 3 ? 2 : 1);
    const dilap = Boolean(tile.dilapidated);
    const wallTint = (idxOffset: number = 0): number =>
      dilap ? 0x9e9a93 : wealth === 3 ? 0xfcf9f4 : wealth === 1 ? 0xf2e4d2 : WALL_WARM_COLORS[(v + idxOffset) % 4];
    const roofColor = (idxOffset: number = 0): number =>
      dilap ? 0x6b6760 : wealth === 3 ? (idxOffset % 2 === 0 ? 0x2d705d : 0x3b4d63) : wealth === 1 ? 0xa35238 : RES_ROOF_COLORS[(v + idxOffset) % 5];

    // Deterministic 90° lot rotation so adjacent buildings never look stamped!
    const lot = new THREE.Group();
    lot.rotation.y = (hash % 4) * (Math.PI / 2);
    g.add(lot);

    // ==================== 1. GREEN RESIDENTIAL (5 Archetypes) ====================
    if (tile.zone === 'green_res') {
      const yard = new THREE.Mesh(
        new THREE.BoxGeometry(0.95, 0.02, 0.95),
        this.getMat(dilap ? 0x767a69 : season === 'winter' ? 0x7a9680 : 0x5ca85b, 0.9)
      );
      yard.position.y = 0.01;
      yard.receiveShadow = true;
      lot.add(yard);
      this.addContactAO(lot, 0.88, 0.86, 0, -0.02);

      const archetype = (hash >>> 2) % 5;
      const resStyles: FacadeStyle[] =
        wealth === 1
          ? ['brick', 'plaster']
          : wealth === 3
            ? ['deco_stone', 'cedar', 'sage_stucco']
            : ['sage_stucco', 'coral_stucco', 'cedar', 'plaster'];

      if (archetype === 0) {
        // Archetype A: Twin-Gable Townhouse Pair (two colorful terraced homes with chimneys & stoops!)
        const hL = 0.24 + tier * 0.17;
        const hR = 0.2 + tier * 0.16 + ((v % 2) * 0.06);
        const styleL = resStyles[hash % resStyles.length];
        const styleR = resStyles[(hash + 1) % resStyles.length];

        this.addFacadeBox(lot, 0.36, hL, 0.54, -0.2, 0.02 + hL * 0.5, -0.06, styleL, wallTint(0), 0xd8cfc0, 0.8);
        this.addGableRoof(lot, 0.36, 0.54, 0.18, 0.02 + hL, -0.2, -0.06, roofColor(0), false);

        this.addFacadeBox(lot, 0.36, hR, 0.5, 0.19, 0.02 + hR * 0.5, -0.04, styleR, wallTint(1), 0xd8cfc0, 0.8);
        this.addGableRoof(lot, 0.36, 0.5, 0.16, 0.02 + hR, 0.19, -0.04, roofColor(2), false);

        // Cozy brick chimney + front stoops
        const chim = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.06), this.getMat(0x8c4a38, 0.85));
        chim.position.set(-0.28, hL + 0.14, -0.18);
        lot.add(chim);

        const porch = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.03, 0.13), this.getMat(0xa47449, 0.8));
        porch.position.set(0, 0.14, 0.25);
        lot.add(porch);

        this.addTree(lot, 0.3, 0.34, 0.78, season, v, 0.02);
        this.addTree(lot, -0.32, 0.34, 0.68, season, v + 5, 0.02);
        return g;
      }

      if (archetype === 1) {
        // Archetype B: L-Shaped Courtyard Villa wrapping a sunlit timber deck & garden tree
        const hMain = 0.24 + tier * 0.18;
        const hWing = Math.max(0.22, hMain * 0.72);
        const style = resStyles[(hash + 1) % resStyles.length];

        this.addFacadeBox(lot, 0.72, hMain, 0.36, 0, 0.02 + hMain * 0.5, -0.2, style, wallTint(0), 0xd8cfc0, 0.8);
        this.addGableRoof(lot, 0.72, 0.36, 0.17, 0.02 + hMain, 0, -0.2, roofColor(1), true);

        this.addFacadeBox(lot, 0.34, hWing, 0.38, -0.19, 0.02 + hWing * 0.5, 0.16, style, wallTint(2), 0xd8cfc0, 0.8);
        this.addParapetRoof(lot, 0.34, 0.38, 0.02 + hWing, -0.19, 0.16, dilap ? 0x8f8a82 : 0xe8dfd0, dilap ? 0x6f7566 : 0x4ea358);

        // Warm sunlit wooden courtyard deck
        const deck = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.025, 0.36), this.getMat(0xb68b5e, 0.82));
        deck.position.set(0.19, 0.03, 0.17);
        lot.add(deck);
        this.addTree(lot, 0.24, 0.22, 0.92, season, v + 1, 0.03);
        return g;
      }

      if (archetype === 2) {
        // Archetype C: Stepped Mass-Timber Eco-Terraces (Nordic cedar cascading garden balconies!)
        const h1 = 0.22 + tier * 0.14;
        const baseStyle: FacadeStyle = wealth === 1 ? 'brick' : wealth === 3 ? 'deco_stone' : 'cedar';
        this.addFacadeBox(lot, 0.76, h1, 0.7, 0, 0.02 + h1 * 0.5, -0.04, baseStyle, wallTint(0), 0xc7bba8, 0.76);
        this.addParapetRoof(lot, 0.76, 0.7, 0.02 + h1, 0, -0.04, wealth === 3 ? 0xb89660 : 0x7c5838, dilap ? 0x6d7464 : 0x4ca657);

        if (tier >= 2) {
          const h2 = 0.22 + (tier - 1) * 0.14;
          this.addFacadeBox(lot, 0.62, h2, 0.44, -0.05, 0.02 + h1 + h2 * 0.5, -0.15, wealth === 3 ? 'glass' : 'plaster', wallTint(1), 0xd8cfc0, 0.76);
          this.addParapetRoof(lot, 0.62, 0.44, 0.02 + h1 + h2, -0.05, -0.15, 0xe2d8c8, dilap ? 0x6d7464 : 0x3f9650);
          // Timber pergola on upper deck
          const perg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.025, 0.26), this.getMat(0x9a6b42, 0.75));
          perg.position.set(-0.05, 0.02 + h1 + h2 + 0.1, -0.15);
          lot.add(perg);
          this.addTree(lot, 0.22, 0.18, 0.62, season, v + 2, 0.02 + h1);
        } else {
          this.addRooftopStory(lot, tier, v, 0.02 + h1, 0.7, 0.64, season);
        }
        this.addTree(lot, -0.32, 0.34, 0.76, season, v, 0.02);
        return g;
      }

      if (archetype === 3) {
        // Archetype D: Staggered 3-Unit Rowhouse Terrace (classic walkable neighborhood brownstone/cottage trio!)
        const widths = [0.25, 0.26, 0.25];
        const xs = [-0.27, 0, 0.27];
        const zOffs = [-0.08, -0.02, -0.1];
        for (let k = 0; k < 3; k++) {
          const hk = 0.22 + tier * 0.17 + (k === 1 ? 0.07 : k === 2 ? -0.03 : 0);
          const st = resStyles[(hash + k) % resStyles.length];
          this.addFacadeBox(lot, widths[k], hk, 0.56, xs[k], 0.02 + hk * 0.5, zOffs[k], st, wallTint(k), 0xd8cfc0, 0.78);
          if (wealth === 3) {
            // Affluent mansard/copper parapet crown
            this.addParapetRoof(lot, widths[k], 0.56, 0.02 + hk, xs[k], zOffs[k], 0xb89660, 0x2d705d);
          } else if (k === 1) {
            this.addGableRoof(lot, widths[k], 0.56, 0.15, 0.02 + hk, xs[k], zOffs[k], roofColor(k), false);
          } else {
            this.addParapetRoof(lot, widths[k], 0.56, 0.02 + hk, xs[k], zOffs[k], 0xe2d8c8, dilap ? 0x6f7566 : 0x4ea358);
          }
        }
        // Front garden hedge & street tree
        const hedge = new THREE.Mesh(
          new THREE.BoxGeometry(0.76, 0.07, 0.08),
          this.getMat(dilap ? 0x6d7464 : 0x2f855a, 0.88)
        );
        hedge.position.set(0, 0.055, 0.34);
        lot.add(hedge);
        this.addTree(lot, 0.34, 0.34, 0.64, season, v + 4, 0.02);
        return g;
      }

      // Archetype E: Biophilic Eco-Pavilion (Tier 1-2 Timber A-Frame/Hip Cabin; Tier 3-4 Hexagonal Garden Tower!)
      if (tier <= 2) {
        const hCab = 0.22 + tier * 0.14;
        const style = wealth === 1 ? 'plaster' : 'cedar';
        this.addFacadeBox(lot, 0.62, hCab, 0.58, 0, 0.02 + hCab * 0.5, -0.04, style, wallTint(0), 0xc7bba8, 0.78);
        // Sculpted pyramid hip roof
        const hip = new THREE.Mesh(
          new THREE.ConeGeometry(0.49, 0.26, 4),
          this.getMat(roofColor(1), 0.72)
        );
        hip.rotation.y = Math.PI / 4;
        hip.position.set(0, 0.02 + hCab + 0.13, -0.04);
        hip.castShadow = true;
        lot.add(hip);
        // Wrap-around timber veranda
        const veranda = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.035, 0.72), this.getMat(0xa6794f, 0.82));
        veranda.position.set(0, 0.04, -0.02);
        lot.add(veranda);
        this.addTree(lot, -0.34, 0.32, 0.82, season, v + 2, 0.02);
        this.addTree(lot, 0.34, -0.32, 0.72, season, v + 6, 0.02);
        return g;
      }

      // Tier 3-4 Hexagonal Biophilic Garden Tower (distinct curved silhouette on dense residential grids!)
      const hHex = 0.32 + tier * 0.22;
      const hexStyle: FacadeStyle = wealth === 3 ? 'deco_stone' : wealth === 1 ? 'brick' : 'sage_stucco';
      const hexSideMat = this.getFacadeMat(hexStyle, wallTint(0), 0.72, storiesForHeight(hHex));
      const hexCapMat = this.getMat(dilap ? 0x6f7566 : 0x4ca657, 0.82);
      const hexTower = new THREE.Mesh(
        new THREE.CylinderGeometry(0.34, 0.39, hHex, 6),
        [hexSideMat, hexCapMat, hexCapMat]
      );
      hexTower.position.set(0, 0.02 + hHex * 0.5, 0);
      hexTower.castShadow = true;
      hexTower.receiveShadow = true;
      lot.add(hexTower);
      // Cascading timber balcony collar mid-tower
      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.42, 0.04, 6),
        this.getMat(wealth === 3 ? 0xc7a368 : 0x9a6b42, 0.72)
      );
      collar.position.set(0, 0.02 + hHex * 0.56, 0);
      lot.add(collar);
      // Rooftop glass sunroom pavilion
      const sunroom = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.16, 6), this.windowMat);
      sunroom.position.set(0, 0.02 + hHex + 0.08, 0);
      lot.add(sunroom);
      this.addTree(lot, -0.34, 0.33, 0.75, season, v + 1, 0.02);
      this.addTree(lot, 0.34, 0.31, 0.68, season, v + 3, 0.02);
      return g;
    }

    // ==================== 2. MIXED-USE BLOCKS (5 Archetypes) ====================
    if (tile.zone === 'mixed_use') {
      this.addContactAO(lot, 0.96, 0.96);
      const archetype = (hash >>> 2) % 5;
      const baseH = 0.22;
      const awningHex = dilap ? 0x76736c : AWNING_COLORS[hash % AWNING_COLORS.length];
      const upperStyles: FacadeStyle[] =
        wealth === 1
          ? ['brick', 'mixed']
          : wealth === 3
            ? ['deco_stone', 'glass', 'cedar']
            : ['mixed', 'coral_stucco', 'sage_stucco', 'cedar'];
      const upperStyle = upperStyles[hash % upperStyles.length];

      if (archetype === 0) {
        // Archetype A: European Corner Café Block with Copper-Capped Corner Turret!
        const upperH = 0.24 + tier * 0.23;
        this.addFacadeBox(lot, 0.86, baseH, 0.86, 0, baseH * 0.5, 0, 'retail_podium', wallTint(0), 0xc8bfb0, 0.68);

        // Projecting café awning band
        const awning = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.045, 0.92), this.getMat(awningHex, 0.58));
        awning.position.y = baseH + 0.015;
        awning.castShadow = true;
        lot.add(awning);

        // Main L-shaped upper residential block
        this.addFacadeBox(lot, 0.78, upperH, 0.74, 0, baseH + upperH * 0.5, -0.02, upperStyle, wallTint(0), 0xd9cfc0, 0.74);
        this.addParapetRoof(lot, 0.78, 0.74, baseH + upperH, 0, -0.02, wealth === 3 ? 0xc7a368 : 0xe8dfd0, dilap ? 0x6f7566 : 0x4b9956);

        // Iconic bevelled octagonal corner turret rising slightly above the roofline!
        const turretH = upperH + 0.16;
        const turret = new THREE.Mesh(
          new THREE.CylinderGeometry(0.17, 0.18, turretH, 8),
          this.getFacadeMat(upperStyle, wallTint(1), 0.72, storiesForHeight(turretH))
        );
        turret.position.set(0.3, baseH + turretH * 0.5, 0.28);
        turret.castShadow = true;
        lot.add(turret);

        const cap = new THREE.Mesh(
          new THREE.ConeGeometry(0.2, 0.2, 8),
          this.getMat(dilap ? 0x6b6760 : wealth === 3 ? 0x2d705d : 0x7c4a38, 0.5, 0.22)
        );
        cap.position.set(0.3, baseH + turretH + 0.1, 0.28);
        cap.castShadow = true;
        lot.add(cap);

        this.addRooftopStory(lot, tier, v, baseH + upperH, 0.72, 0.68, season);
        return g;
      }

      if (archetype === 1) {
        // Archetype B: U-Shaped Courtyard Mid-Rise with Inner Garden & Timber Balconies!
        const stoneBase = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.03, 0.94), this.plazaStoneMat);
        stoneBase.position.y = 0.015;
        stoneBase.receiveShadow = true;
        lot.add(stoneBase);

        const hBack = 0.34 + tier * 0.24;
        const hSide = 0.28 + tier * 0.2;

        // Back bar + two flanking wings forming a true U-courtyard
        this.addFacadeBox(lot, 0.84, hBack, 0.34, 0, 0.03 + hBack * 0.5, -0.26, upperStyle, wallTint(0), 0xd8cfc0, 0.74);
        this.addParapetRoof(lot, 0.84, 0.34, 0.03 + hBack, 0, -0.26, 0xe8dfd0, dilap ? 0x6f7566 : 0x4ea358);

        this.addFacadeBox(lot, 0.28, hSide, 0.48, -0.28, 0.03 + hSide * 0.5, 0.14, upperStyle, wallTint(1), 0xd8cfc0, 0.76);
        this.addParapetRoof(lot, 0.28, 0.48, 0.03 + hSide, -0.28, 0.14, 0xe8dfd0, dilap ? 0x6f7566 : 0x4ea358);

        this.addFacadeBox(lot, 0.28, hSide, 0.48, 0.28, 0.03 + hSide * 0.5, 0.14, upperStyle, wallTint(2), 0xd8cfc0, 0.76);
        this.addParapetRoof(lot, 0.28, 0.48, 0.03 + hSide, 0.28, 0.14, 0xe8dfd0, dilap ? 0x6f7566 : 0x4ea358);

        // Awning along street-facing wing fronts
        for (const ax of [-0.28, 0.28]) {
          const awn = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.12), this.getMat(awningHex, 0.6));
          awn.position.set(ax, 0.22, 0.41);
          lot.add(awn);
        }

        // Lush central courtyard tree!
        this.addTree(lot, 0, 0.18, 0.9, season, v + 3, 0.03);
        if (tier >= 3) {
          this.addRooftopStory(lot, tier, v + 1, 0.03 + hBack, 0.76, 0.3, season);
        }
        return g;
      }

      if (archetype === 2) {
        // Archetype C: Twin-Wing Biophilic Eco-Loft + Glass Skybridge & Rooftop Conservatory!
        const hA = 0.34 + tier * 0.26;
        const hB = 0.26 + tier * 0.2;
        this.addFacadeBox(lot, 0.86, baseH, 0.86, 0, baseH * 0.5, 0, 'retail_podium', wallTint(0), 0xc9c0b2, 0.68);

        const awning = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.04, 0.9), this.getMat(awningHex, 0.6));
        awning.position.y = baseH + 0.015;
        lot.add(awning);

        // Left tall wing & right lower contrasting wing
        this.addFacadeBox(lot, 0.38, hA, 0.74, -0.21, baseH + hA * 0.5, 0, wealth === 3 ? 'deco_stone' : 'brick', wallTint(0), 0xd8cfc0, 0.76);
        this.addParapetRoof(lot, 0.38, 0.74, baseH + hA, -0.21, 0, 0xe5dccb, dilap ? 0x6f7566 : 0x4ea358);

        this.addFacadeBox(lot, 0.34, hB, 0.68, 0.23, baseH + hB * 0.5, 0.02, wealth === 3 ? 'glass' : 'cedar', wallTint(1), 0xc7bba8, 0.74);
        this.addParapetRoof(lot, 0.34, 0.68, baseH + hB, 0.23, 0.02, 0x7a5738, dilap ? 0x6f7566 : 0x479e54);

        // Glowing glass skybridge linking the two wings on Tier 2+
        if (tier >= 2) {
          const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.24), this.windowMat);
          bridge.position.set(0.02, baseH + hB * 0.68, 0);
          lot.add(bridge);
        }

        // Rooftop glass greenhouse on the taller wing
        if (tier >= 2) {
          this.addRooftopStory(lot, tier, 1, baseH + hA, 0.34, 0.66, season);
        }
        return g;
      }

      if (archetype === 3) {
        // Archetype D: Arcade Galleria & Stepped European Gable-House!
        const stonePad = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.03, 0.94), this.plazaStoneMat);
        stonePad.position.y = 0.015;
        lot.add(stonePad);

        const hMid = 0.26 + tier * 0.22;
        // Ground-floor shopfront arcade with warm stone piers
        this.addFacadeBox(lot, 0.84, baseH, 0.74, 0, 0.03 + baseH * 0.5, -0.05, 'retail_podium', wallTint(0), 0xc8bfb0, 0.68);
        const pierMat = this.getMat(dilap ? 0x8f8a82 : 0xe5dccb, 0.7);
        for (const px of [-0.36, -0.12, 0.12, 0.36]) {
          const pier = new THREE.Mesh(new THREE.BoxGeometry(0.07, baseH, 0.07), pierMat);
          pier.position.set(px, 0.03 + baseH * 0.5, 0.36);
          lot.add(pier);
        }
        // Upper stepped residential block + pitched canal-house gable roof
        this.addFacadeBox(lot, 0.8, hMid, 0.72, 0, 0.03 + baseH + hMid * 0.5, -0.02, upperStyle, wallTint(1), 0xd8cfc0, 0.74);
        this.addGableRoof(lot, 0.8, 0.72, 0.22, 0.03 + baseH + hMid, 0, -0.02, roofColor(0), false);
        // Sidewalk café awning
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.035, 0.18), this.getMat(awningHex, 0.58));
        canopy.position.set(0, 0.03 + baseH + 0.01, 0.35);
        lot.add(canopy);
        return g;
      }

      // Archetype E: Corner-Cut Pocket-Plaza Block with Bistro Umbrellas & Rooftop Wintergarden!
      const plaza = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.03, 0.94), this.plazaStoneMat);
      plaza.position.y = 0.015;
      plaza.receiveShadow = true;
      lot.add(plaza);

      const hMain = 0.3 + tier * 0.23;
      const hStep = 0.2 + tier * 0.16;
      // Asymmetric L-block leaving a bright diagonal corner café plaza
      this.addFacadeBox(lot, 0.84, hMain, 0.44, 0, 0.03 + hMain * 0.5, -0.22, upperStyle, wallTint(0), 0xd8cfc0, 0.72);
      this.addParapetRoof(lot, 0.84, 0.44, 0.03 + hMain, 0, -0.22, wealth === 3 ? 0xc7a368 : 0xe5dccb, dilap ? 0x6f7566 : 0x4ca657);
      this.addFacadeBox(lot, 0.42, hStep, 0.42, -0.21, 0.03 + hStep * 0.5, 0.2, 'retail_podium', wallTint(1), 0xc9c0b2, 0.7);
      this.addParapetRoof(lot, 0.42, 0.42, 0.03 + hStep, -0.21, 0.2, 0xe8dfd0, dilap ? 0x6f7566 : 0x4ea358);

      // Pair of colorful bistro umbrellas on the corner pocket plaza
      for (const [ux, uz] of [[0.18, 0.18], [0.32, 0.3]]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.14, 5), this.getMat(0x475569, 0.6));
        pole.position.set(ux, 0.1, uz);
        lot.add(pole);
        const umb = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.055, 6), this.getMat(awningHex, 0.55));
        umb.position.set(ux, 0.17, uz);
        lot.add(umb);
      }
      if (tier >= 2) {
        const glassBox = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.28), this.windowMat);
        glassBox.position.set(0.16, 0.03 + hMain + 0.08, -0.22);
        lot.add(glassBox);
      }
      this.addTree(lot, 0.32, 0.14, 0.68, season, v + 5, 0.03);
      return g;
    }

    // ==================== 3. COMMERCIAL & CIVIC HUBS (6 Distinct Skyline Archetypes) ====================
    if (tile.zone === 'commercial_hub') {
      this.addContactAO(lot, 0.98, 0.98);
      const archetype = (hash >>> 2) % 6;

      if (archetype === 0) {
        // Archetype A: Neo-SC2000 Art-Deco Setback Tower (Stone podium + fluted shaft + copper crown + spire!)
        const podH = 0.24;
        const shaftH = 0.36 + tier * 0.34;
        this.addFacadeBox(lot, 0.88, podH, 0.88, 0, podH * 0.5, 0, 'retail_podium', wallTint(0), 0xd5ccb9, 0.65);
        this.addFacadeBox(lot, 0.74, shaftH, 0.74, 0, podH + shaftH * 0.5, 0, wealth === 1 ? 'brick' : 'deco_stone', wallTint(0), 0xd8cfc0, 0.62);

        // Projecting Art-Deco stone corner pilasters
        const pilMat = this.getMat(dilap ? 0x8e8a82 : 0xcbbda4, 0.65);
        for (const [px, pz] of [[-0.37, -0.37], [0.37, -0.37], [-0.37, 0.37], [0.37, 0.37]]) {
          const pil = new THREE.Mesh(new THREE.BoxGeometry(0.06, shaftH + 0.04, 0.06), pilMat);
          pil.position.set(px, podH + shaftH * 0.5, pz);
          lot.add(pil);
        }

        const top1 = podH + shaftH;
        this.addParapetRoof(lot, 0.74, 0.74, top1, 0, 0, 0xb89660, 0x5c7066);

        if (tier >= 2) {
          const setH = 0.22 + (tier - 1) * 0.2;
          this.addFacadeBox(lot, 0.52, setH, 0.52, 0, top1 + setH * 0.5, 0, 'deco_stone', dilap ? 0x9e9a93 : 0xfbf6ec, 0xd4cab8, 0.58);
          const top2 = top1 + setH;
          this.addParapetRoof(lot, 0.52, 0.52, top2, 0, 0, 0xc7a368, 0x4b9956);

          if (tier >= 3) {
            // Iconic oxidized-copper stepped ziggurat crown & silver Art-Deco spire!
            const crown = new THREE.Mesh(
              new THREE.CylinderGeometry(0.14, 0.26, 0.24, 4),
              this.getMat(dilap ? 0x6b6760 : 0x2d7a64, 0.42, 0.28)
            );
            crown.position.y = top2 + 0.12;
            crown.rotation.y = Math.PI / 4;
            crown.castShadow = true;
            lot.add(crown);

            const spire = new THREE.Mesh(
              new THREE.CylinderGeometry(0.012, 0.032, tier >= 4 ? 0.44 : 0.26, 6),
              this.getMat(0xe2e8f0, 0.25, 0.6)
            );
            spire.position.y = top2 + 0.24 + (tier >= 4 ? 0.22 : 0.13);
            lot.add(spire);
            if (tier >= 4) {
              const tip = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), this.lampMat);
              tip.position.y = top2 + 0.69;
              lot.add(tip);
            }
          }
        }
        return g;
      }

      if (archetype === 1) {
        // Archetype B: Octagonal Curved Curtain-Glass Eco-Tower with Wrapping Green Sky-Garden Rings!
        const plaza = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.035, 0.92), this.plazaStoneMat);
        plaza.position.y = 0.0175;
        plaza.receiveShadow = true;
        lot.add(plaza);

        const h = 0.42 + tier * 0.4;
        const rBot = 0.4;
        const rTop = tier >= 3 ? 0.34 : 0.38;
        const sideMat = this.getFacadeMat('glass', v % 2 === 0 ? 0xe4f5ff : 0xdbf4f0, 0.28, storiesForHeight(h));
        const capMat = this.getMat(0x94a3b8, 0.6);
        const tower = new THREE.Mesh(
          new THREE.CylinderGeometry(rTop, rBot, h, 8),
          [sideMat, capMat, capMat]
        );
        tower.position.y = 0.035 + h * 0.5;
        tower.castShadow = true;
        tower.receiveShadow = true;
        lot.add(tower);

        // Wrapping cantilevered sky-garden rings every ~0.48 units!
        const rings = Math.max(1, tier);
        for (let ri = 1; ri <= rings; ri++) {
          const ry = 0.035 + (h * ri) / (rings + 0.35);
          const tFrac = ri / (rings + 0.35);
          const rr = rBot + (rTop - rBot) * tFrac + 0.045;
          const ring = new THREE.Mesh(
            new THREE.CylinderGeometry(rr, rr, 0.045, 8),
            this.getMat(0x3f9650, 0.82)
          );
          ring.position.y = ry;
          lot.add(ring);
        }

        // Glowing glass sky-lantern crown on top
        const topY = 0.035 + h;
        const lantern = new THREE.Mesh(
          new THREE.CylinderGeometry(rTop * 0.62, rTop * 0.72, 0.16, 8),
          this.windowMat
        );
        lantern.position.y = topY + 0.08;
        lot.add(lantern);
        const rim = new THREE.Mesh(
          new THREE.TorusGeometry(rTop * 0.92, 0.02, 6, 12),
          this.getMat(0xe2e8f0, 0.3, 0.45)
        );
        rim.rotation.x = Math.PI / 2;
        rim.position.y = topY + 0.01;
        lot.add(rim);
        return g;
      }

      if (archetype === 2) {
        // Archetype C: Slanted Solarpunk Biophilic High-Rise with Carved Mid-Tower Tree Terrace!
        const hBot = 0.26 + tier * 0.2;
        const hTop = 0.22 + tier * 0.22;

        // Lower stone + cedar mass
        this.addFacadeBox(lot, 0.84, hBot, 0.82, 0, hBot * 0.5, 0, 'cedar', 0xffffff, 0xc7bba8, 0.68);
        this.addParapetRoof(lot, 0.84, 0.82, hBot, 0, 0, 0x8f6b47, 0x3f9650);

        // Recessed upper glass volume shifted back to carve out an open mid-tower sky-park!
        this.addFacadeBox(lot, 0.74, hTop, 0.48, 0, hBot + hTop * 0.5, -0.15, 'glass', 0xe8f6ff, 0x94a3b8, 0.3);

        // Real miniature trees flourishing on the mid-tower sky-terrace!
        this.addTree(lot, -0.22, 0.24, 0.62, season, v, hBot);
        this.addTree(lot, 0.22, 0.24, 0.56, season, v + 2, hBot);

        // Dramatic slanted diagonal solar-glass roof crown!
        const roofY = hBot + hTop;
        const slantShape = new THREE.Shape();
        slantShape.moveTo(-0.25, 0);
        slantShape.lineTo(0.25, 0);
        slantShape.lineTo(-0.25, 0.26);
        slantShape.closePath();
        const slantGeom = new THREE.ExtrudeGeometry(slantShape, { depth: 0.76, bevelEnabled: false });
        slantGeom.translate(0, 0, -0.38);
        const slantMesh = new THREE.Mesh(slantGeom, this.getMat(0x1e406d, 0.22, 0.48));
        slantMesh.rotation.y = Math.PI / 2;
        slantMesh.position.set(0, roofY, -0.15);
        slantMesh.castShadow = true;
        lot.add(slantMesh);
        return g;
      }

      if (archetype === 3) {
        // Archetype D: Twin Offset Glass & Stone Slabs + Glowing Mid-Air Skybridge + Tier-4 Helipad!
        const podH = 0.2;
        const hTall = 0.46 + tier * 0.38;
        const hShort = 0.32 + tier * 0.26;

        this.addFacadeBox(lot, 0.88, podH, 0.88, 0, podH * 0.5, 0, 'retail_podium', 0xffffff, 0xc9c2b6, 0.66);

        // Tall sleek teal-glass slab
        this.addFacadeBox(lot, 0.42, hTall, 0.66, -0.19, podH + hTall * 0.5, -0.06, 'glass', 0xe4f3ff, 0x94a3b8, 0.32);
        this.addParapetRoof(lot, 0.42, 0.66, podH + hTall, -0.19, -0.06, 0xdbeafe, 0x475569);

        // Shorter warm stone/cedar offset slab
        this.addFacadeBox(lot, 0.36, hShort, 0.58, 0.23, podH + hShort * 0.5, 0.1, 'deco_stone', 0xfaf2e4, 0xd8cfc0, 0.64);
        this.addParapetRoof(lot, 0.36, 0.58, podH + hShort, 0.23, 0.1, 0xe5dccb, 0x4ea358);

        // Glowing mid-air glass skybridge connecting the two slabs
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.13, 0.22), this.windowMat);
        bridge.position.set(0.03, podH + hShort * 0.72, 0.02);
        lot.add(bridge);

        if (tier >= 4) {
          // Crisp circular rooftop helipad / drone-port ring on the taller slab + twin masts
          const pad = new THREE.Mesh(
            new THREE.RingGeometry(0.11, 0.15, 16),
            this.getMat(0xfacc15, 0.4)
          );
          pad.rotation.x = -Math.PI / 2;
          pad.position.set(-0.19, podH + hTall + 0.025, -0.06);
          lot.add(pad);

          const mast = new THREE.Mesh(
            new THREE.CylinderGeometry(0.012, 0.022, 0.32, 6),
            this.getMat(0xe2e8f0, 0.3, 0.5)
          );
          mast.position.set(-0.28, podH + hTall + 0.16, -0.26);
          lot.add(mast);
        } else {
          this.addRooftopStory(lot, tier, v, podH + hShort, 0.34, 0.52, season);
        }
        return g;
      }

      if (archetype === 4) {
        // Archetype E: Terraced Hanging-Garden Ziggurat Tower (iconic stepped biophilic skyline pyramid!)
        const stages = Math.min(4, tier + 1);
        let curY = 0;
        for (let s = 0; s < stages; s++) {
          const wStage = 0.88 - s * 0.15;
          const hStage = 0.24 + (s === 0 ? 0.06 : tier * 0.07);
          const style: FacadeStyle = s === 0 ? 'retail_podium' : s % 2 === 1 ? 'glass' : 'cedar';
          this.addFacadeBox(lot, wStage, hStage, wStage, 0, curY + hStage * 0.5, 0, style, wallTint(s), 0xd4cab8, style === 'glass' ? 0.32 : 0.68);
          curY += hStage;
          this.addParapetRoof(lot, wStage, wStage, curY, 0, 0, wealth === 3 ? 0xc7a368 : 0x9a6b42, dilap ? 0x6f7566 : 0x3f9650);
        }
        // Glowing glass atrium pyramid crown
        const crown = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.24, 4), this.windowMat);
        crown.rotation.y = Math.PI / 4;
        crown.position.y = curY + 0.12;
        lot.add(crown);
        return g;
      }

      // Archetype F: Twin-Drum Cylindrical Neo-Deco / Glass Exchange (paired curved towers!)
      const podH = 0.22;
      this.addFacadeBox(lot, 0.9, podH, 0.86, 0, podH * 0.5, 0, 'retail_podium', wallTint(0), 0xd5ccb9, 0.64);
      const hDrumA = 0.44 + tier * 0.36;
      const hDrumB = 0.3 + tier * 0.26;
      const matA = this.getFacadeMat(wealth === 3 ? 'glass' : 'deco_stone', wealth === 3 ? 0xe0f2fe : wallTint(0), wealth === 3 ? 0.28 : 0.58, storiesForHeight(hDrumA));
      const matB = this.getFacadeMat('glass', 0xdbf4f0, 0.3, storiesForHeight(hDrumB));
      const capMat = this.getMat(0x94a3b8, 0.55);

      const drumA = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.25, hDrumA, 12), [matA, capMat, capMat]);
      drumA.position.set(-0.18, podH + hDrumA * 0.5, -0.1);
      drumA.castShadow = true;
      lot.add(drumA);

      const drumB = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, hDrumB, 12), [matB, capMat, capMat]);
      drumB.position.set(0.2, podH + hDrumB * 0.5, 0.14);
      drumB.castShadow = true;
      lot.add(drumB);

      // Sweeping metallic crown fin on taller drum
      if (tier >= 3) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.28, 0.36), this.getMat(0xe2e8f0, 0.28, 0.55));
        fin.position.set(-0.18, podH + hDrumA + 0.14, -0.1);
        lot.add(fin);
      }
      const greenCap = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.03, 12), this.getMat(dilap ? 0x6f7566 : 0x4ca657, 0.85));
      greenCap.position.set(0.2, podH + hDrumB + 0.015, 0.14);
      lot.add(greenCap);
      return g;
    }

    // ==================== 4. ECO-INDUSTRY MAKERSPACES (5 Archetypes) ====================
    this.addContactAO(lot, 0.96, 0.94);
    const indArch = (hash >>> 2) % 5;
    const h = 0.26 + tier * 0.17;

    if (indArch === 0) {
      // Archetype A: Classic 3-Bay Sawtooth Red-Brick Makerspace + Copper Exhaust Flue
      this.addFacadeBox(lot, 0.84, h, 0.78, 0, h * 0.5, 0, 'eco_ind', 0xffffff, 0x736960, 0.78);

      // 3 crisp triangular sawtooth skylight bays
      const sawShape = new THREE.Shape();
      sawShape.moveTo(-0.12, 0);
      sawShape.lineTo(0.12, 0);
      sawShape.lineTo(-0.12, 0.15);
      sawShape.closePath();
      const sawGeom = new THREE.ExtrudeGeometry(sawShape, { depth: 0.78, bevelEnabled: false });
      sawGeom.translate(0, 0, -0.39);
      const sawMat = this.getMat(0x285a84, 0.28, 0.45);
      for (const sz of [-0.24, 0, 0.24]) {
        const bay = new THREE.Mesh(sawGeom, sawMat);
        bay.rotation.y = Math.PI / 2;
        bay.position.set(0, h, sz);
        bay.castShadow = true;
        lot.add(bay);
      }

      if (tier >= 2) {
        const flue = new THREE.Mesh(
          new THREE.CylinderGeometry(0.055, 0.07, h + 0.32, 8),
          this.getMat(0x9a5b3c, 0.55, 0.35)
        );
        flue.position.set(-0.32, (h + 0.32) * 0.5, -0.28);
        flue.castShadow = true;
        lot.add(flue);
      }
      return g;
    }

    if (indArch === 1) {
      // Archetype B: Ribbed Barrel-Vault Timber Lab + Vertical Hydroponic Glass Farm
      this.addFacadeBox(lot, 0.6, h, 0.78, -0.14, h * 0.5, 0, 'cedar', 0xffffff, 0x94a3b8, 0.72);
      const vault = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.28, 0.78, 12, 1, false, 0, Math.PI),
        this.getMat(0x64748b, 0.42, 0.35)
      );
      vault.rotation.z = Math.PI / 2;
      vault.rotation.y = Math.PI / 2;
      vault.position.set(-0.14, h, 0);
      vault.castShadow = true;
      lot.add(vault);

      // Glowing emerald glass vertical hydroponic farm annex
      const farmH = h + 0.14 + tier * 0.06;
      const farm = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, farmH, 0.64),
        this.getMat(0x6ee7b7, 0.18, 0.16, true, 0.72)
      );
      farm.position.set(0.3, farmH * 0.5, 0);
      lot.add(farm);
      // Inner hydroponic green rack columns
      const rack = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, farmH * 0.8, 0.48),
        this.getMat(0x16a34a, 0.9)
      );
      rack.position.set(0.3, farmH * 0.45, 0);
      lot.add(rack);
      return g;
    }

    if (indArch === 2) {
      // Archetype C: Circular Clean-Tech Bio-Silo Complex + Sky Gantry
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.03, 0.92), this.getMat(0x94a3b8, 0.8));
      pad.position.y = 0.015;
      lot.add(pad);

      this.addFacadeBox(lot, 0.42, h, 0.72, -0.22, 0.03 + h * 0.5, 0, 'eco_ind', 0xf3eee6, 0x64748b, 0.72);
      this.addParapetRoof(lot, 0.42, 0.72, 0.03 + h, -0.22, 0, 0x475569, 0x1e3a6d);

      const siloH = h + 0.18 + (tier >= 3 ? 0.16 : 0);
      for (const sz of [-0.2, 0.2]) {
        const silo = new THREE.Mesh(
          new THREE.CylinderGeometry(0.15, 0.16, siloH, 12),
          this.getMat(0xdce6ee, 0.35, 0.4)
        );
        silo.position.set(0.22, 0.03 + siloH * 0.5, sz);
        silo.castShadow = true;
        lot.add(silo);
        const band = new THREE.Mesh(
          new THREE.CylinderGeometry(0.162, 0.162, 0.06, 12),
          this.getMat(0x0d9488, 0.4, 0.25)
        );
        band.position.set(0.22, 0.03 + siloH * 0.75, sz);
        lot.add(band);
      }

      // Elevated metal pipe gantry linking silos to workshop
      const gantry = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.07, 0.14),
        this.getMat(0x475569, 0.45, 0.4)
      );
      gantry.position.set(0, 0.03 + h * 0.78, 0);
      lot.add(gantry);
      return g;
    }

    if (indArch === 3) {
      // Archetype D: Modular CLT Timber Micro-Factory with Raised Glass Clerestory Monitor Roof
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.025, 0.92), this.getMat(0x94a3b8, 0.82));
      pad.position.y = 0.0125;
      lot.add(pad);

      this.addFacadeBox(lot, 0.82, h, 0.62, 0, 0.025 + h * 0.5, -0.08, 'cedar', 0xffffff, 0x64748b, 0.74);
      // Raised glowing clerestory skylight monitor running down the ridge
      const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.11, 0.2), this.windowMat);
      monitor.position.set(0, 0.025 + h + 0.055, -0.08);
      lot.add(monitor);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.03, 0.24), this.getMat(0x334155, 0.45, 0.35));
      cap.position.set(0, 0.025 + h + 0.12, -0.08);
      lot.add(cap);
      // Solar-canopy e-cargo loading dock along front
      const dock = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.03, 0.18), this.getMat(0x1e3a6d, 0.25, 0.5));
      dock.position.set(0, 0.18, 0.31);
      dock.rotation.x = 0.18;
      lot.add(dock);
      return g;
    }

    // Archetype E: Geodesic Eco-Fab Clean-Tech Dome & Research Workshop Wing!
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.03, 0.94), this.plazaStoneMat);
    pad.position.y = 0.015;
    lot.add(pad);

    // Crisp white/teal clean-lab wing
    this.addFacadeBox(lot, 0.84, h * 0.88, 0.36, 0, 0.03 + h * 0.44, -0.25, 'glass', 0xe6f6f4, 0x64748b, 0.4);
    this.addParapetRoof(lot, 0.84, 0.36, 0.03 + h * 0.88, 0, -0.25, 0x0d9488, 0x4ca657);

    // Faceted geodesic dome sitting in the foreground courtyard
    const domeR = 0.24 + tier * 0.035;
    const dome = new THREE.Mesh(
      new THREE.IcosahedronGeometry(domeR, 1),
      this.getMat(0x99f6e4, 0.22, 0.35, true, 0.78)
    );
    dome.scale.set(1, 0.72, 1);
    dome.position.set(0.06, 0.03 + domeR * 0.42, 0.16);
    dome.castShadow = true;
    lot.add(dome);
    const domeRing = new THREE.Mesh(
      new THREE.CylinderGeometry(domeR * 0.96, domeR * 1.02, 0.05, 10),
      this.getMat(0x475569, 0.5, 0.35)
    );
    domeRing.position.set(0.06, 0.055, 0.16);
    lot.add(domeRing);
    this.addTree(lot, -0.32, 0.26, 0.65, season, v + 3, 0.03);
    return g;
  }

  public sync(world: WorldState): void {
    const { size, tiles, elevation, clock } = world;
    const seasonChanged = this.lastSeason !== clock.season;
    if (seasonChanged) {
      this.lastSeason = clock.season;
      this.tileSignatures.clear();
    }

    // Clear stale entries if map size shrank/changed
    for (const [idx, grp] of Array.from(this.tileGroups.entries())) {
      if (idx >= tiles.length) {
        grp.traverse((obj) => {
          if (obj instanceof THREE.Mesh) obj.geometry.dispose();
        });
        this.group.remove(grp);
        this.tileGroups.delete(idx);
        this.tileSignatures.delete(idx);
      }
    }

    const activeSpinners: THREE.Object3D[] = [];

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const idx = idxOf(x, y, size);
        const t = tiles[idx];
        const elev = elevation[idx];
        const mask = t.network !== 'none' ? this.computeNetworkMask(world, x, y) : 0;
        let neighElev = '';
        if (t.network !== 'none') {
          const eN = y > 0 ? elevation[idx - size] : -1;
          const eE = x + 1 < size ? elevation[idx + 1] : -1;
          const eS = y + 1 < size ? elevation[idx + size] : -1;
          const eW = x > 0 ? elevation[idx - 1] : -1;
          neighElev = `${eN},${eE},${eS},${eW}`;
        }

        const underConst = t.constructionTicks && t.constructionTicks > 0 ? 1 : 0;
        const sig = `${size}|${elev}|${t.zone}|${t.tier}|${t.wealth ?? 1}|${t.dilapidated ? 1 : 0}|${t.affordableLock ? 1 : 0}|${underConst}|${t.network}|${t.sharedBike ? 1 : 0}|${t.sharedStreet ? 1 : 0}|${mask}|${neighElev}|${t.infra}|${t.variant}|${t.heightCap}`;
        if (this.tileSignatures.get(idx) === sig) {
          const existing = this.tileGroups.get(idx);
          if (existing && t.infra === 'wind_turbine') {
            const rotor = (existing.userData.rotor as THREE.Object3D | undefined) ?? existing.children[3];
            if (rotor) activeSpinners.push(rotor);
          }
          continue;
        }

        // Remove stale mesh group for this tile
        const prev = this.tileGroups.get(idx);
        if (prev) {
          prev.traverse((obj) => {
            if (obj instanceof THREE.Mesh) obj.geometry.dispose();
          });
          this.group.remove(prev);
          this.tileGroups.delete(idx);
        }

        this.tileSignatures.set(idx, sig);

        if (t.zone === 'none' && t.network === 'none' && t.infra === 'none') {
          continue;
        }

        let meshGroup: THREE.Group;
        if (t.network !== 'none') {
          meshGroup = this.buildNetworkMesh(world, t, x, y, elev);
        } else if (t.infra !== 'none') {
          meshGroup = this.buildInfraMesh(world, t, elev);
        } else {
          meshGroup = this.buildZoneMesh(world, t, x, y);
          // Classic SimCity construction scaffolding + miniature tower crane when upgrading!
          if (underConst) {
            const scafH = 0.35 + t.tier * 0.26;
            const scafMat = this.getMat(0xd97706, 0.7, 0.1, true, 0.55);
            for (const [cx, cz] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) {
              const post = new THREE.Mesh(new THREE.BoxGeometry(0.035, scafH, 0.035), scafMat);
              post.position.set(cx, scafH * 0.5, cz);
              meshGroup.add(post);
            }
            const jib = new THREE.Mesh(
              new THREE.BoxGeometry(0.68, 0.04, 0.04),
              this.getMat(0xf59e0b, 0.5, 0.2)
            );
            jib.position.set(0.12, scafH + 0.16, -0.35);
            meshGroup.add(jib);
            const craneMast = new THREE.Mesh(
              new THREE.BoxGeometry(0.05, scafH + 0.2, 0.05),
              this.getMat(0xf59e0b, 0.5, 0.2)
            );
            craneMast.position.set(-0.2, (scafH + 0.2) * 0.5, -0.35);
            meshGroup.add(craneMast);
          }
        }

        const coords = { x, y };
        meshGroup.userData.tileCoords = coords;
        meshGroup.traverse((obj) => {
          obj.userData.tileCoords = coords;
        });

        const { wx, wz } = tileWorldCenter(x, y, size);
        meshGroup.position.set(wx, tileTopY(elev), wz);
        this.group.add(meshGroup);
        this.tileGroups.set(idx, meshGroup);

        // Tactile pop-in bounce whenever a player places or upgrades a structure
        if (this.initialized && !seasonChanged && (t.infra !== 'none' || t.tier > 0)) {
          meshGroup.scale.set(1, 0.25, 1);
          this.popIns.push({ group: meshGroup, t: 0 });
        }

        if (t.infra === 'wind_turbine') {
          const rotor = (meshGroup.userData.rotor as THREE.Object3D | undefined) ?? meshGroup.children[3];
          if (rotor) activeSpinners.push(rotor);
        }
      }
    }

    this.spinners = activeSpinners;
    this.initialized = true;
  }

  public animate(world: WorldState, deltaSec: number): void {
    // Rotate wind turbine rotors smoothly
    const windSpeed =
      world.activeEvent === 'storm_surge' || world.activeEvent === 'cloudburst' ? 3.2 : 1.7;
    for (const rotor of this.spinners) {
      rotor.rotation.z -= deltaSec * windSpeed;
    }

    // Animate elastic build/upgrade pop-in bounces
    for (let i = this.popIns.length - 1; i >= 0; i--) {
      const p = this.popIns[i];
      p.t += deltaSec * 5.2;
      if (p.t >= 1) {
        p.group.scale.set(1, 1, 1);
        this.popIns.splice(i, 1);
      } else {
        // Gentle overshoot curve peaking ~1.08 then settling to 1.0
        const s = 0.25 + 0.75 * Math.sin(p.t * Math.PI * 0.62) / Math.sin(Math.PI * 0.62);
        p.group.scale.set(1, Math.min(1.08, s), 1);
      }
    }

    // Fade warm building windows, per-window facade night emissives & streetlamps at dusk/night
    const h = world.clock.hour;
    const isNight = h >= 19 || h <= 5;
    const isDusk = h === 18 || h === 6;
    const targetGlow = isNight ? 1.15 : isDusk ? 0.55 : 0.0;
    this.windowMat.emissiveIntensity += (targetGlow - this.windowMat.emissiveIntensity) * 0.1;
    this.lampMat.emissiveIntensity += (targetGlow * 1.4 - this.lampMat.emissiveIntensity) * 0.1;
    for (const fm of this.facadeMatCache.values()) {
      fm.emissiveIntensity += (targetGlow * 0.92 - fm.emissiveIntensity) * 0.1;
    }

    // Pulse battery LED color based on live grid charge
    const charge = world.metrics.gridChargePct;
    this.batteryLedMat.color.setHex(charge > 50 ? 0x2dd4bf : charge > 20 ? 0xf59e0b : 0xef4444);
    this.batteryLedMat.emissive.setHex(charge > 50 ? 0x14b8a6 : charge > 20 ? 0xd97706 : 0xdc2626);
  }

  public dispose(): void {
    for (const g of this.tileGroups.values()) {
      g.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
    }
    this.tileGroups.clear();
    for (const m of this.matCache.values()) m.dispose();
    this.matCache.clear();
    for (const m of this.facadeMatCache.values()) m.dispose();
    this.facadeMatCache.clear();
    this.windowMat.dispose();
    this.lampMat.dispose();
    this.batteryLedMat.dispose();
    this.roadSurfaceMat.dispose();
    this.plazaStoneMat.dispose();
    this.contactAoMat.dispose();
  }
}
