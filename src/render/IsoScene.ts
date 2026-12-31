import * as THREE from 'three';
import { coordsOf, idxOf, inBounds, isNetworkTool, isTileInOwnedParcel, isZoneTool, parcelCoordsOf } from '../sim/world';
import { TOOL_CATALOG, type LensType, type ToolId, type WorldState } from '../sim/types';
import { TILE_SIZE, TerrainRenderer, tileTopY, tileWorldCenter } from './TerrainMesh';
import { CityMeshRenderer } from './BuildingFactory';
import { WildPropsRenderer } from './WildPropsRenderer';
import { OverlayRenderer } from './OverlayRenderer';
import { AgentAndWeatherSystem, type FollowableAgentInfo } from './AgentSystem';

export interface DragRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface CameraViewSnapshot {
  centerTileX: number;
  centerTileY: number;
  spanTiles: number;
  azimuth: number;
}

export interface IsoSceneCallbacks {
  onTileAction: (x: number, y: number, isDrag: boolean) => void;
  onTileRectAction: (rect: DragRect) => void;
  onTilePathAction?: (path: Array<{ x: number; y: number }>) => void;
  onDragRectChange: (rect: DragRect | null) => void;
  onDragPathChange?: (path: Array<{ x: number; y: number }> | null) => void;
  onTileHover: (tile: { x: number; y: number } | null) => void;
  onFollowAgent?: (agent: FollowableAgentInfo | null) => void;
  onUnownedParcelClick?: (px: number, py: number) => void;
  onCameraMove?: (snap: CameraViewSnapshot) => void;
}

/**
 * Orchestrates the Three.js orthographic isometric 3D diorama viewport:
 * camera pan/zoom/90°-snap-rotation, Ride-Along Follow-Cam, dynamic sun & day/night lighting,
 * raycasting, wild landscapes, living micro-agents, and synchronization with WorldState.
 */
export class IsoSceneController {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private ambientLight: THREE.AmbientLight;

  private terrain = new TerrainRenderer();
  private wildProps = new WildPropsRenderer();
  private city = new CityMeshRenderer();
  private overlay = new OverlayRenderer();
  private agents = new AgentAndWeatherSystem();

  // Camera rig state (damped for silky SC2000-meets-modern-studio feel)
  private target = new THREE.Vector3(0, 0.5, 0);
  private desiredTarget = new THREE.Vector3(0, 0.5, 0);
  private zoom = 1.05;
  private desiredZoom = 1.05;
  private azimuth = Math.PI / 4; // 45° isometric angle
  private desiredAzimuth = Math.PI / 4;
  private frustumSize = 24;
  private followingAgentId: string | null = null;
  private followPos = new THREE.Vector3();
  private lastCamReportMs = 0;
  private lastReportedCam: CameraViewSnapshot | null = null;
  private lastSkyMood = '';

  // Input state
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private isPainting = false;
  private isPanning = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private lastPaintedKey = '';
  private dragStartTile: { x: number; y: number } | null = null;
  private dragRect: DragRect | null = null;
  private dragPath: Array<{ x: number; y: number }> | null = null;
  private dragLineAxis: 'x' | 'y' | null = null;
  private keysPressed = new Set<string>();

  // Synced external state
  private world: WorldState;
  private activeTool: Exclude<ToolId, 'none'> = 'inspect';
  private activeLens: LensType = 'none';
  private xraySpotlight = false;
  private paused = false;
  private hoveredTile: { x: number; y: number } | null = null;
  private selectedTile: { x: number; y: number } | null = null;
  private callbacks: IsoSceneCallbacks;

  private rafId = 0;
  private clock = new THREE.Clock();
  private lastShadowUpdateMs = 0;
  private lastShadowWorldSize = 0;

  constructor(container: HTMLElement, initialWorld: WorldState, callbacks: IsoSceneCallbacks) {
    this.container = container;
    this.world = initialWorld;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = null;
    this.container.dataset.sky = 'day';

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    const aspect = w / h;
    this.camera = new THREE.OrthographicCamera(
      (-this.frustumSize * aspect) / 2,
      (this.frustumSize * aspect) / 2,
      this.frustumSize / 2,
      -this.frustumSize / 2,
      -120,
      240
    );

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    // Three-point warm diorama lighting
    this.hemiLight = new THREE.HemisphereLight(0xdff2ff, 0x877b68, 0.78);
    this.scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(0xfff5e4, 0.35);
    this.scene.add(this.ambientLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4d9, 1.55);
    this.sunLight.position.set(18, 28, 16);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 1536;
    this.sunLight.shadow.mapSize.height = 1536;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.bias = -0.0008;
    this.syncShadowBounds(initialWorld.size);
    this.scene.add(this.sunLight);

    this.scene.add(this.terrain.group);
    this.scene.add(this.wildProps.group);
    this.scene.add(this.city.group);
    this.scene.add(this.overlay.group);
    this.scene.add(this.agents.group);

    this.terrain.rebuildTerrain(initialWorld);
    this.wildProps.sync(initialWorld);
    this.city.sync(initialWorld);
    this.agents.syncCorridors(initialWorld);
    this.overlay.syncParcelBorders(initialWorld);
    this.overlay.syncDistrictSigns(initialWorld);
    this.updateCameraTransform();

    this.bindEvents();
    this.animate();
  }

  private syncShadowBounds(worldSize: number): void {
    if (this.lastShadowWorldSize === worldSize) return;
    this.lastShadowWorldSize = worldSize;
    const d = Math.max(32, Math.ceil(worldSize * 0.78));
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.far = Math.max(110, worldSize * 2.8);
    this.sunLight.shadow.camera.updateProjectionMatrix();
  }

  public syncWorld(
    world: WorldState,
    opts: {
      rebuildTerrain?: boolean;
      activeTool: Exclude<ToolId, 'none'>;
      activeLens: LensType;
      xraySpotlight: boolean;
      selectedTile: { x: number; y: number } | null;
      pendingParcelBuy?: { px: number; py: number } | null;
      paused: boolean;
    }
  ): void {
    this.world = world;
    this.syncShadowBounds(world.size);
    this.activeTool = opts.activeTool;
    this.activeLens = opts.activeLens;
    this.xraySpotlight = opts.xraySpotlight;
    this.selectedTile = opts.selectedTile;
    this.paused = opts.paused;

    if (opts.rebuildTerrain) {
      this.terrain.rebuildTerrain(world);
    }
    this.wildProps.sync(world);
    this.city.sync(world);
    this.agents.syncCorridors(world);
    this.overlay.updateCursor(world, this.hoveredTile, this.selectedTile, this.activeTool);
    this.overlay.syncLens(world, this.activeLens, this.xraySpotlight, this.activeTool);
    this.overlay.syncCivicCoverage(world, this.activeTool, this.activeLens);
    this.overlay.syncRegionalMarkers(world);
    this.overlay.syncParcelBorders(world, opts.pendingParcelBuy);
    this.overlay.syncDistrictSigns(world);
    this.overlay.syncRouteQuery(world, this.selectedTile);
    this.overlay.syncZots(world);
    this.renderer.shadowMap.needsUpdate = true;
  }

  public stopFollowing(): void {
    if (this.followingAgentId) {
      this.followingAgentId = null;
      this.callbacks.onFollowAgent?.(null);
    }
  }

  private getFollowableList(): FollowableAgentInfo[] {
    const seen = new Set<string>();
    const transit: FollowableAgentInfo[] = [];
    const others: FollowableAgentInfo[] = [];
    for (const obj of this.agents.getPickableObjects()) {
      const id = obj.userData?.agentId as string | undefined;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const info = this.agents.getAgentInfo(id);
      if (!info) continue;
      if (info.kind === 'ferry' || info.kind === 'tram' || info.kind === 'bus') {
        transit.push(info);
      } else {
        others.push(info);
      }
    }
    return [...transit, ...others];
  }

  public followFirstVehicle(): boolean {
    const list = this.getFollowableList();
    if (list.length === 0) return false;
    const pick = list[0];
    this.followingAgentId = pick.id;
    this.desiredZoom = Math.max(this.desiredZoom, 2.25);
    this.callbacks.onFollowAgent?.(pick);
    return true;
  }

  public cycleFollowedVehicle(dir: 1 | -1): boolean {
    const list = this.getFollowableList();
    if (list.length === 0) return false;
    const curIdx = this.followingAgentId
      ? list.findIndex((a) => a.id === this.followingAgentId)
      : -1;
    const nextIdx = curIdx < 0 ? 0 : (curIdx + dir + list.length) % list.length;
    const pick = list[nextIdx];
    this.followingAgentId = pick.id;
    this.desiredZoom = Math.max(this.desiredZoom, 2.25);
    this.callbacks.onFollowAgent?.(pick);
    return true;
  }

  public rotateCamera(step: 1 | -1): void {
    this.desiredAzimuth += step * (Math.PI / 2);
  }

  public zoomBy(factor: number): void {
    const minZoom = this.world.size >= 64 ? 0.34 : this.world.size >= 48 ? 0.44 : 0.55;
    this.desiredZoom = Math.max(minZoom, Math.min(2.8, this.desiredZoom * factor));
  }

  public resetCamera(): void {
    this.desiredTarget.set(0, 0.5, 0);
    this.desiredZoom = this.world.size >= 64 ? 0.82 : 1.05;
    this.desiredAzimuth = Math.PI / 4;
  }

  public focusTile(tileIdx: number): void {
    const { x, y } = coordsOf(tileIdx, this.world.size);
    const { wx, wz } = tileWorldCenter(x, y, this.world.size);
    this.desiredTarget.set(wx, 0.5, wz);
    this.desiredZoom = Math.max(this.desiredZoom, 1.45);
  }

  public panToTile(x: number, y: number): void {
    this.stopFollowing();
    const cx = Math.max(0, Math.min(this.world.size - 1, Math.round(x)));
    const cy = Math.max(0, Math.min(this.world.size - 1, Math.round(y)));
    const { wx, wz } = tileWorldCenter(cx, cy, this.world.size);
    this.desiredTarget.set(wx, 0.5, wz);
  }

  private updateCameraTransform(): void {
    const dist = 34;
    const pitch = Math.atan(Math.SQRT1_2); // True isometric 35.264°
    const horiz = Math.cos(pitch) * dist;
    const vert = Math.sin(pitch) * dist;

    this.camera.position.set(
      this.target.x + Math.cos(this.azimuth) * horiz,
      this.target.y + vert,
      this.target.z + Math.sin(this.azimuth) * horiz
    );
    this.camera.lookAt(this.target);
    this.camera.zoom = this.zoom;
    this.camera.updateProjectionMatrix();
  }

  private updateLighting(world: WorldState): void {
    const hour = world.clock.hour;
    const ev = world.activeEvent;

    // Smooth sun arc from 06:00 to 20:00
    const sunProgress = Math.max(0, Math.min(1, (hour - 5) / 15));
    const sunElevAngle = Math.sin(sunProgress * Math.PI);
    const isNight = hour < 6 || hour >= 20;

    let skyMood = 'day';
    let sunHex = 0xfff3d6;
    let sunIntensity = 0.25 + sunElevAngle * 1.4;
    let hemiIntensity = 0.35 + sunElevAngle * 0.48;

    if (isNight) {
      skyMood = 'night';
      sunHex = 0x7da2cc;
      sunIntensity = 0.38;
      hemiIntensity = 0.3;
    } else if (ev === 'cloudburst' || ev === 'storm_surge') {
      skyMood = 'storm';
      sunHex = 0xb8cddb;
      sunIntensity = 0.72;
      hemiIntensity = 0.55;
    } else if (hour <= 7 || hour >= 18) {
      // Golden sunrise/sunset
      skyMood = 'golden';
      sunHex = 0xffb366;
      sunIntensity = 1.05;
    } else if (ev === 'heatwave') {
      skyMood = 'heatwave';
      sunHex = 0xffe0a3;
      sunIntensity = 1.75;
    }

    if (skyMood !== this.lastSkyMood) {
      this.lastSkyMood = skyMood;
      this.container.dataset.sky = skyMood;
    }
    this.sunLight.color.lerp(new THREE.Color(sunHex), 0.08);
    this.sunLight.intensity += (sunIntensity - this.sunLight.intensity) * 0.08;
    this.hemiLight.intensity += (hemiIntensity - this.hemiLight.intensity) * 0.08;

    const sunAngle = (sunProgress - 0.5) * Math.PI * 0.85;
    const sunScale = Math.max(1, world.size / 32);
    this.sunLight.position.set(
      Math.cos(sunAngle) * 24 * sunScale,
      (14 + sunElevAngle * 18) * sunScale,
      (Math.sin(sunAngle) * 20 + 8) * sunScale
    );
  }

  private pickTile(clientX: number, clientY: number): { x: number; y: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointer, this.camera);

    // Building-aware front-to-back picking when inspecting, bulldozing, or capping heights
    // so clicking tall downtown towers or stations never hits the ground tile behind them.
    if (
      this.activeTool === 'inspect' ||
      this.activeTool === 'bulldoze' ||
      this.activeTool === 'height_cap' ||
      this.activeTool === 'affordable_covenant'
    ) {
      const buildingHits = this.raycaster.intersectObjects(this.city.group.children, true);
      for (const hit of buildingHits) {
        const coords = hit.object.userData?.tileCoords as { x: number; y: number } | undefined;
        if (coords && inBounds(coords.x, coords.y, this.world.size)) {
          return coords;
        }
      }
    }

    const terrainMesh = this.terrain.getTerrainMesh();
    if (!terrainMesh) return null;

    const pickTargets: THREE.Object3D[] = [terrainMesh];
    const waterMesh = this.terrain.getWaterMesh();
    if (waterMesh) pickTargets.push(waterMesh);

    const hits = this.raycaster.intersectObjects(pickTargets, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const pt = hit.point.clone();
    // On vertical cliff walls or beveled terrace embankments, nudge slightly inward along the
    // face normal so boundary clicks resolve to the elevated tile rather than rounding across the seam.
    if (hit.face && Math.abs(hit.face.normal.y) < 0.55) {
      pt.x -= hit.face.normal.x * 0.06;
      pt.z -= hit.face.normal.z * 0.06;
    }
    const half = this.world.size * 0.5;
    const gx = Math.floor(pt.x / TILE_SIZE + half);
    const gy = Math.floor(pt.z / TILE_SIZE + half);
    if (!inBounds(gx, gy, this.world.size)) return null;
    return { x: gx, y: gy };
  }

  private usesBoxDrag(tool: Exclude<ToolId, 'none'>): boolean {
    return isZoneTool(tool) || tool === 'bulldoze' || tool === 'height_cap' || tool === 'affordable_covenant';
  }

  private usesLineDrag(tool: Exclude<ToolId, 'none'>): boolean {
    return isNetworkTool(tool) || tool === 'seawall';
  }

  private buildOrthoPath(
    start: { x: number; y: number },
    end: { x: number; y: number },
    axis: 'x' | 'y'
  ): Array<{ x: number; y: number }> {
    const path: Array<{ x: number; y: number }> = [];
    const pushStep = (x: number, y: number) => {
      if (path.length === 0 || path[path.length - 1].x !== x || path[path.length - 1].y !== y) {
        path.push({ x, y });
      }
    };
    const sx = start.x;
    const sy = start.y;
    const ex = end.x;
    const ey = end.y;

    if (axis === 'x') {
      const stepX = ex >= sx ? 1 : -1;
      for (let x = sx; x !== ex + stepX; x += stepX) pushStep(x, sy);
      const stepY = ey >= sy ? 1 : -1;
      for (let y = sy; y !== ey + stepY; y += stepY) pushStep(ex, y);
    } else {
      const stepY = ey >= sy ? 1 : -1;
      for (let y = sy; y !== ey + stepY; y += stepY) pushStep(sx, y);
      const stepX = ex >= sx ? 1 : -1;
      for (let x = sx; x !== ex + stepX; x += stepX) pushStep(x, ey);
    }
    return path;
  }

  private pickAgent(clientX: number, clientY: number): FollowableAgentInfo | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.agents.getPickableObjects(), true);
    for (const h of hits) {
      const id = h.object.userData?.agentId as string | undefined;
      if (id) {
        const info = this.agents.getAgentInfo(id);
        if (info) return info;
      }
    }
    return null;
  }

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
      this.stopFollowing();
      this.isPanning = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      return;
    }

    if (e.button === 0) {
      // Ride-Along Follow-Cam: clicking an animated tram, ferry, bus, or cyclist in Inspect mode locks onto it!
      if (this.activeTool === 'inspect') {
        const agent = this.pickAgent(e.clientX, e.clientY);
        if (agent) {
          this.followingAgentId = agent.id;
          this.desiredZoom = Math.max(this.desiredZoom, 2.25);
          this.callbacks.onFollowAgent?.(agent);
          return;
        }
      }

      const tile = this.pickTile(e.clientX, e.clientY);
      if (tile) {
        // Clicking an unowned expansion parcel with a build tool offers to buy it; Inspect & free Pre-Founding Terraform bypass it
        const isFreeTerraform =
          Boolean(this.world.terraformMode) &&
          (this.activeTool === 'raise_terrain' || this.activeTool === 'lower_terrain');
        if (!isFreeTerraform && !isTileInOwnedParcel(this.world, tile.x, tile.y) && this.activeTool !== 'inspect') {
          const { px, py } = parcelCoordsOf(this.world, tile.x, tile.y);
          this.callbacks.onUnownedParcelClick?.(px, py);
          return;
        }

        this.isPainting = true;
        if (this.usesBoxDrag(this.activeTool)) {
          this.dragStartTile = tile;
          this.dragRect = { minX: tile.x, minY: tile.y, maxX: tile.x, maxY: tile.y };
          this.overlay.updateDragBox(this.world, this.dragRect, this.activeTool);
          this.callbacks.onDragRectChange(this.dragRect);
        } else if (this.usesLineDrag(this.activeTool)) {
          this.dragStartTile = tile;
          this.dragLineAxis = null;
          this.dragPath = [tile];
          this.overlay.updateDragPath(this.world, this.dragPath, this.activeTool);
          this.callbacks.onDragPathChange?.(this.dragPath);
        } else {
          const prevTreasury = this.world.metrics.treasury;
          this.lastPaintedKey = `${tile.x},${tile.y}`;
          this.callbacks.onTileAction(tile.x, tile.y, false);
          if (this.activeTool !== 'inspect') {
            const spent = Math.max(0, prevTreasury - this.world.metrics.treasury);
            const { wx, wz } = tileWorldCenter(tile.x, tile.y, this.world.size);
            const elev = this.world.elevation[idxOf(tile.x, tile.y, this.world.size)];
            this.agents.spawnDustBurst(wx, tileTopY(elev), wz, this.activeTool === 'bulldoze' ? 0xcbd5e1 : 0xf1ebd8);
            if (spent > 0) {
              this.agents.spawnFloatingText(wx, tileTopY(elev), wz, `-§${spent}`, TOOL_CATALOG[this.activeTool].accentColor);
            }
          }
        }
      }
    }
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.isPanning) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      const panScale = (this.frustumSize / this.zoom) / Math.max(400, this.container.clientHeight) * 1.15;
      const right = new THREE.Vector3(-Math.sin(this.azimuth), 0, Math.cos(this.azimuth));
      const forward = new THREE.Vector3(-Math.cos(this.azimuth), 0, -Math.sin(this.azimuth));

      this.desiredTarget.addScaledVector(right, -dx * panScale);
      this.desiredTarget.addScaledVector(forward, dy * panScale * 1.35);
      const limit = this.world.size * 0.55;
      this.desiredTarget.x = Math.max(-limit, Math.min(limit, this.desiredTarget.x));
      this.desiredTarget.z = Math.max(-limit, Math.min(limit, this.desiredTarget.z));
      return;
    }

    if (!this.isPainting && e.target !== this.renderer.domElement) {
      if (this.hoveredTile !== null) {
        this.hoveredTile = null;
        this.callbacks.onTileHover(null);
        this.overlay.updateCursor(this.world, null, this.selectedTile, this.activeTool);
      }
      return;
    }

    const tile = this.pickTile(e.clientX, e.clientY);
    const changed =
      tile?.x !== this.hoveredTile?.x || tile?.y !== this.hoveredTile?.y;
    if (changed) {
      this.hoveredTile = tile;
      this.callbacks.onTileHover(tile);
      this.overlay.updateCursor(this.world, this.hoveredTile, this.selectedTile, this.activeTool);
      if (this.activeLens === 'reach' || (this.activeLens !== 'none' && this.xraySpotlight)) {
        this.overlay.syncLens(this.world, this.activeLens, this.xraySpotlight, this.activeTool);
      }
    }

    if (this.isPainting && tile && this.activeTool !== 'inspect') {
      if (this.dragStartTile && this.usesBoxDrag(this.activeTool)) {
        const nextRect: DragRect = {
          minX: Math.min(this.dragStartTile.x, tile.x),
          minY: Math.min(this.dragStartTile.y, tile.y),
          maxX: Math.max(this.dragStartTile.x, tile.x),
          maxY: Math.max(this.dragStartTile.y, tile.y),
        };
        if (
          !this.dragRect ||
          nextRect.minX !== this.dragRect.minX ||
          nextRect.minY !== this.dragRect.minY ||
          nextRect.maxX !== this.dragRect.maxX ||
          nextRect.maxY !== this.dragRect.maxY
        ) {
          this.dragRect = nextRect;
          this.overlay.updateDragBox(this.world, this.dragRect, this.activeTool);
          this.callbacks.onDragRectChange(this.dragRect);
        }
      } else if (this.dragStartTile && this.usesLineDrag(this.activeTool)) {
        const dx = Math.abs(tile.x - this.dragStartTile.x);
        const dy = Math.abs(tile.y - this.dragStartTile.y);
        if (!this.dragLineAxis && (dx > 0 || dy > 0)) {
          this.dragLineAxis = dx >= dy ? 'x' : 'y';
        }
        const nextPath = this.buildOrthoPath(this.dragStartTile, tile, this.dragLineAxis ?? 'x');
        const prevEnd = this.dragPath?.[this.dragPath.length - 1];
        if (!prevEnd || prevEnd.x !== tile.x || prevEnd.y !== tile.y || nextPath.length !== this.dragPath?.length) {
          this.dragPath = nextPath;
          this.overlay.updateDragPath(this.world, this.dragPath, this.activeTool);
          this.callbacks.onDragPathChange?.(this.dragPath);
        }
      } else {
        const key = `${tile.x},${tile.y}`;
        if (key !== this.lastPaintedKey) {
          this.lastPaintedKey = key;
          this.callbacks.onTileAction(tile.x, tile.y, true);
        }
      }
    }
  };

  private handlePointerUp = (): void => {
    if (this.dragRect && this.usesBoxDrag(this.activeTool)) {
      const committed = this.dragRect;
      const prevTreasury = this.world.metrics.treasury;
      this.dragRect = null;
      this.dragStartTile = null;
      this.overlay.updateDragBox(this.world, null, this.activeTool);
      this.callbacks.onDragRectChange(null);
      this.callbacks.onTileRectAction(committed);
      const spent = Math.max(0, prevTreasury - this.world.metrics.treasury);
      if (
        spent > 0 ||
        this.activeTool === 'bulldoze' ||
        this.activeTool === 'height_cap' ||
        this.activeTool === 'affordable_covenant' ||
        this.world.terraformMode
      ) {
        const cx = Math.round((committed.minX + committed.maxX) / 2);
        const cy = Math.round((committed.minY + committed.maxY) / 2);
        const { wx, wz } = tileWorldCenter(cx, cy, this.world.size);
        const elev = this.world.elevation[idxOf(cx, cy, this.world.size)];
        this.agents.spawnDustBurst(wx, tileTopY(elev), wz, this.activeTool === 'bulldoze' ? 0xcbd5e1 : 0xe2f5e6);
        if (spent > 0) {
          this.agents.spawnFloatingText(wx, tileTopY(elev), wz, `-§${spent}`, TOOL_CATALOG[this.activeTool].accentColor);
        }
      }
    } else if (this.dragPath && this.usesLineDrag(this.activeTool)) {
      const committed = this.dragPath;
      const prevTreasury = this.world.metrics.treasury;
      this.dragPath = null;
      this.dragStartTile = null;
      this.dragLineAxis = null;
      this.overlay.updateDragPath(this.world, null, this.activeTool);
      this.callbacks.onDragPathChange?.(null);
      if (this.callbacks.onTilePathAction) {
        this.callbacks.onTilePathAction(committed);
      } else {
        committed.forEach((pt, idx) => this.callbacks.onTileAction(pt.x, pt.y, idx > 0));
      }
      const spent = Math.max(0, prevTreasury - this.world.metrics.treasury);
      const mid = committed[Math.floor(committed.length / 2)];
      if (mid && spent > 0) {
        const { wx, wz } = tileWorldCenter(mid.x, mid.y, this.world.size);
        const elev = this.world.elevation[idxOf(mid.x, mid.y, this.world.size)];
        this.agents.spawnDustBurst(wx, tileTopY(elev), wz, 0xf1ebd8);
        this.agents.spawnFloatingText(wx, tileTopY(elev), wz, `-§${spent}`, TOOL_CATALOG[this.activeTool].accentColor);
      }
    }
    this.isPainting = false;
    this.isPanning = false;
    this.lastPaintedKey = '';
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 0.9 : 1.11;
    this.zoomBy(factor);
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleResize = (): void => {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;
    this.camera.left = (-this.frustumSize * aspect) / 2;
    this.camera.right = (this.frustumSize * aspect) / 2;
    this.camera.top = this.frustumSize / 2;
    this.camera.bottom = -this.frustumSize / 2;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const key = e.key.toLowerCase();
    if (key === 'escape') {
      this.stopFollowing();
      return;
    }
    if (key === 'q') this.rotateCamera(-1);
    else if (key === 'e') this.rotateCamera(1);
    else this.keysPressed.add(key);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysPressed.delete(e.key.toLowerCase());
  };

  private handlePointerLeave = (): void => {
    if (this.hoveredTile !== null) {
      this.hoveredTile = null;
      this.overlay.updateCursor(this.world, null, this.selectedTile, this.activeTool);
      this.callbacks.onTileHover(null);
    }
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.handlePointerDown);
    dom.addEventListener('pointerleave', this.handlePointerLeave);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('wheel', this.handleWheel, { passive: false });
    dom.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    if (document.hidden) return;

    const deltaSec = Math.min(0.05, this.clock.getDelta());
    const elapsedSec = this.clock.elapsedTime;

    // Keyboard smooth panning (WASD / Arrow keys)
    const panSpeed = (14 / this.zoom) * deltaSec;
    const right = new THREE.Vector3(-Math.sin(this.azimuth), 0, Math.cos(this.azimuth));
    const forward = new THREE.Vector3(-Math.cos(this.azimuth), 0, -Math.sin(this.azimuth));
    let manualPan = false;

    if (this.keysPressed.has('w') || this.keysPressed.has('arrowup')) {
      this.desiredTarget.addScaledVector(forward, panSpeed);
      manualPan = true;
    }
    if (this.keysPressed.has('s') || this.keysPressed.has('arrowdown')) {
      this.desiredTarget.addScaledVector(forward, -panSpeed);
      manualPan = true;
    }
    if (this.keysPressed.has('d') || this.keysPressed.has('arrowright')) {
      this.desiredTarget.addScaledVector(right, panSpeed);
      manualPan = true;
    }
    if (this.keysPressed.has('a') || this.keysPressed.has('arrowleft')) {
      this.desiredTarget.addScaledVector(right, -panSpeed);
      manualPan = true;
    }
    if (manualPan && this.followingAgentId) {
      this.stopFollowing();
    }

    // Ride-Along Follow-Cam tracking
    if (this.followingAgentId) {
      if (this.agents.getAgentPosition(this.followingAgentId, this.followPos)) {
        this.desiredTarget.set(this.followPos.x, this.followPos.y + 0.25, this.followPos.z);
      } else {
        this.stopFollowing();
      }
    }

    const limit = this.world.size * 0.55;
    this.desiredTarget.x = Math.max(-limit, Math.min(limit, this.desiredTarget.x));
    this.desiredTarget.z = Math.max(-limit, Math.min(limit, this.desiredTarget.z));

    // Smooth camera damping
    this.target.lerp(this.desiredTarget, 0.16);
    this.zoom += (this.desiredZoom - this.zoom) * 0.16;
    this.azimuth += (this.desiredAzimuth - this.azimuth) * 0.16;
    this.updateCameraTransform();

    const nowMs = performance.now();
    if (this.callbacks.onCameraMove) {
      if (nowMs - this.lastCamReportMs > 110) {
        this.lastCamReportMs = nowMs;
        const half = this.world.size * 0.5;
        const snap: CameraViewSnapshot = {
          centerTileX: this.target.x / TILE_SIZE + half,
          centerTileY: this.target.z / TILE_SIZE + half,
          spanTiles: (this.frustumSize / this.zoom) / TILE_SIZE,
          azimuth: this.azimuth,
        };
        const prev = this.lastReportedCam;
        if (
          !prev ||
          Math.abs(snap.centerTileX - prev.centerTileX) > 0.015 ||
          Math.abs(snap.centerTileY - prev.centerTileY) > 0.015 ||
          Math.abs(snap.spanTiles - prev.spanTiles) > 0.015 ||
          Math.abs(snap.azimuth - prev.azimuth) > 0.01
        ) {
          this.lastReportedCam = snap;
          this.callbacks.onCameraMove(snap);
        }
      }
    }

    this.updateLighting(this.world);
    this.terrain.syncDynamicWater(this.world, elapsedSec);
    this.city.animate(this.world, deltaSec);
    this.agents.animate(this.world, deltaSec, this.paused);
    this.overlay.animateRoutes(deltaSec);

    const shadowIntervalMs = this.world.size >= 64 ? 1200 : 500;
    if (!this.paused && nowMs - this.lastShadowUpdateMs > shadowIntervalMs) {
      this.lastShadowUpdateMs = nowMs;
      this.renderer.shadowMap.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.handlePointerDown);
    dom.removeEventListener('pointerleave', this.handlePointerLeave);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    dom.removeEventListener('wheel', this.handleWheel);
    dom.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);

    this.terrain.dispose();
    this.wildProps.dispose();
    this.city.dispose();
    this.overlay.dispose();
    this.agents.dispose();
    this.renderer.dispose();
    if (dom.parentElement === this.container) {
      this.container.removeChild(dom);
    }
  }
}
