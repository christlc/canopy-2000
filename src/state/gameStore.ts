import { create } from 'zustand';
import {
  DEFAULT_NEW_MAP_SIZE,
  DIFFICULTY_PROFILES,
  TOOL_CATALOG,
  type ClimateEventType,
  type EmergencyDispatchId,
  type FiscalDifficulty,
  type LensType,
  type MapPresetId,
  type MapSize,
  type OrdinanceId,
  type ScenarioId,
  type ScenarioMedal,
  type ToolCategory,
  type ToolId,
  type TradeContractId,
  type WorldState,
  type ZoneType,
} from '../sim/types';
import {
  applyToolToTile,
  buyParcel,
  cloneWorld,
  deserializeWorld,
  idxOf,
  serializeWorld,
  toggleTileAffordableLock as toggleWorldAffordableLock,
} from '../sim/world';
import { createWorldFromPreset, type PresetOptions } from '../sim/terrainGen';
import { refreshDerivedSystems, stepSimulation } from '../sim/engine';
import { issueGreenBond, repayGreenBond } from '../sim/systems/economy';
import { dispatchEmergencyAction, triggerClimateEvent } from '../sim/systems/events';
import { getStationInterchangePartners, getTileJobClassBreakdown, inspectCivicTile, isTileOnBusCorridor, queryTileRoutes } from '../sim/systems/mobility';
import { isSunkenCanalTile } from '../sim/systems/hydrology';
import { inspectEnergyTile } from '../sim/systems/energy';
import { resolveDilemma } from '../sim/systems/dilemmas';
import { createScenarioWorld, loadScenarioMedals } from '../sim/systems/scenarios';
import { recordAnnualReport } from '../sim/systems/milestones';
import { soundEngine } from '../audio/soundEngine';
import type { DragRect } from '../render/IsoScene';
import type { FollowableAgentInfo } from '../render/AgentSystem';

const STORAGE_KEY = 'canopy2000_save_v1';
const SLOT_KEY = (slot: 1 | 2 | 3) => (slot === 1 ? STORAGE_KEY : `canopy2000_slot_${slot}`);
const MAX_HISTORY = 25;

export interface SaveSlotMeta {
  slot: 1 | 2 | 3;
  cityName: string;
  population: number;
  year: number;
  size: number;
}

function readSaveSlots(): Array<SaveSlotMeta | null> {
  return ([1, 2, 3] as const).map((slot) => {
    try {
      const raw = localStorage.getItem(SLOT_KEY(slot));
      if (!raw) return null;
      const p = JSON.parse(raw);
      if (!p || !p.cityName) return null;
      return {
        slot,
        cityName: String(p.cityName),
        population: Number(p.metrics?.population ?? 0),
        year: Number(p.clock?.year ?? 2026),
        size: Number(p.size ?? 32),
      };
    } catch {
      return null;
    }
  });
}

export type DrawerTab = 'pulse' | 'budget' | 'ordinances' | 'charts' | 'maps';

export interface GameStoreState {
  world: WorldState;
  version: number; // incremented on every sim/world update so Three.js & UI stay synced
  terrainVersion: number; // incremented when elevation or map changes
  activeTool: Exclude<ToolId, 'none'>;
  activeCategory: ToolCategory;
  heightCapBrush: number;
  affordableBrushMode: 'lock' | 'unlock';
  activeLens: LensType;
  xraySpotlight: boolean;
  speed: 0 | 1 | 2 | 4;
  soundMuted: boolean;
  autoPauseAlerts: boolean;
  followingAgent: FollowableAgentInfo | null;
  pendingParcelBuy: { px: number; py: number } | null;
  scenarioMedals: Record<ScenarioId, ScenarioMedal>;
  saveSlots: Array<SaveSlotMeta | null>;
  chronicleNonce: number;
  cameraResetNonce: number;
  selectedTile: { x: number; y: number } | null;
  hoveredTile: { x: number; y: number } | null;
  dragRect: DragRect | null;
  dragPath: Array<{ x: number; y: number }> | null;
  drawerOpen: boolean;
  drawerTab: DrawerTab;
  toast: string | null;
  focusRequest: { tileIdx: number; nonce: number } | null;
  undoStack: WorldState[];
  redoStack: WorldState[];

  // Actions
  setTool: (tool: Exclude<ToolId, 'none'>) => void;
  setCategory: (category: ToolCategory) => void;
  setHeightCapBrush: (cap: number) => void;
  setAffordableBrushMode: (mode: 'lock' | 'unlock') => void;
  setLens: (lens: LensType) => void;
  toggleXraySpotlight: () => void;
  setSpeed: (speed: 0 | 1 | 2 | 4) => void;
  toggleSound: () => void;
  toggleAutoPauseAlerts: () => void;
  setFollowingAgent: (agent: FollowableAgentInfo | null) => void;
  setPendingParcelBuy: (parcel: { px: number; py: number } | null) => void;
  confirmBuyParcel: () => void;
  toggleSandboxMode: () => void;
  setDifficulty: (difficulty: FiscalDifficulty) => void;
  finishTerraform: () => void;
  toggleTradeContract: (id: TradeContractId) => void;
  answerDilemma: (choice: 0 | 1) => void;
  dismissAnnualReport: () => void;
  openChronicle: () => void;
  launchScenario: (id: ScenarioId) => void;
  continueScenarioFreeplay: () => void;
  setHoveredTile: (tile: { x: number; y: number } | null) => void;
  setDragRect: (rect: DragRect | null) => void;
  setDragPath: (path: Array<{ x: number; y: number }> | null) => void;
  selectTile: (tile: { x: number; y: number } | null) => void;
  openDrawer: (tab?: DrawerTab) => void;
  closeDrawer: () => void;
  showToast: (msg: string) => void;
  clearToast: () => void;
  jumpToTile: (tileIdx: number) => void;

  // World mutations
  tickSim: () => void;
  handleTileAction: (x: number, y: number, isDrag: boolean) => void;
  handleTileRectAction: (rect: DragRect) => void;
  handleTilePathAction: (path: Array<{ x: number; y: number }>) => void;
  setTileHeightCap: (x: number, y: number, cap: number) => void;
  toggleTileHistorical: (x: number, y: number) => void;
  toggleTileAffordableLock: (x: number, y: number) => void;
  setDistrictSign: (x: number, y: number, name: string) => void;
  toggleOrdinance: (id: OrdinanceId) => void;
  setTaxRate: (zone: Exclude<ZoneType, 'none'>, rate: number) => void;
  setWealthTaxRate: (tier: 'low' | 'mid' | 'high', rate: number) => void;
  setTransitFunding: (pct: number) => void;
  setCivicFunding: (pct: number) => void;
  takeGreenBond: () => void;
  payOffGreenBond: () => void;
  triggerWeather: (event: ClimateEventType) => void;
  triggerEmergencyDispatch: (kind: EmergencyDispatchId) => void;
  renameCity: (name: string) => void;
  undo: () => void;
  redo: () => void;
  loadPreset: (preset: MapPresetId, seed?: number, size?: MapSize, options?: PresetOptions) => void;
  saveToLocal: () => void;
  loadFromLocal: () => void;
  saveToSlot: (slot: 1 | 2 | 3) => void;
  loadFromSlot: (slot: 1 | 2 | 3) => void;
  importSaveJson: (raw: string) => void;
  exportSaveJson: () => string;
}

function loadInitialWorld(): WorldState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && (parsed.version === 1 || parsed.version === 2)) {
        const w = deserializeWorld(parsed);
        refreshDerivedSystems(w, true);
        return w;
      }
    }
  } catch {
    // Fall back to fresh showcase city
  }
  return createWorldFromPreset('demo_city', 2042);
}

const initialWorld = loadInitialWorld();

export const useGameStore = create<GameStoreState>((set, get) => ({
  world: initialWorld,
  version: 1,
  terrainVersion: 1,
  activeTool: initialWorld.terraformMode ? 'raise_terrain' : 'inspect',
  activeCategory: 'tools',
  heightCapBrush: 2,
  affordableBrushMode: 'lock',
  activeLens: 'none',
  xraySpotlight: false,
  speed: initialWorld.terraformMode ? 0 : 1,
  soundMuted: false,
  autoPauseAlerts: false,
  followingAgent: null,
  pendingParcelBuy: null,
  scenarioMedals: loadScenarioMedals(),
  saveSlots: readSaveSlots(),
  chronicleNonce: 0,
  cameraResetNonce: 0,
  selectedTile: null,
  hoveredTile: null,
  dragRect: null,
  dragPath: null,
  drawerOpen: false,
  drawerTab: 'pulse',
  toast: null,
  focusRequest: null,
  undoStack: [],
  redoStack: [],

  setTool: (tool) => set({ activeTool: tool, activeCategory: TOOL_CATALOG[tool].category }),
  setCategory: (category) => set({ activeCategory: category }),
  setHeightCapBrush: (cap) => set({ heightCapBrush: Math.max(1, Math.min(4, cap)) }),
  setAffordableBrushMode: (mode) => set({ affordableBrushMode: mode }),
  setLens: (lens) => set({ activeLens: lens }),
  toggleXraySpotlight: () => set((s) => ({ xraySpotlight: !s.xraySpotlight })),
  setSpeed: (speed) => set({ speed }),
  toggleSound: () =>
    set((s) => {
      const next = !s.soundMuted;
      soundEngine.setMuted(next);
      return { soundMuted: next };
    }),
  toggleAutoPauseAlerts: () => set((s) => ({ autoPauseAlerts: !s.autoPauseAlerts })),
  setFollowingAgent: (agent) => set({ followingAgent: agent }),
  setPendingParcelBuy: (parcel) =>
    set((s) => {
      if (
        parcel !== null &&
        s.world.terraformMode &&
        (s.activeTool === 'raise_terrain' || s.activeTool === 'lower_terrain')
      ) {
        return {};
      }
      return { pendingParcelBuy: parcel };
    }),
  confirmBuyParcel: () => {
    const { world, pendingParcelBuy } = get();
    if (!pendingParcelBuy) return;
    const res = buyParcel(world, pendingParcelBuy.px, pendingParcelBuy.py);
    if (!res.bought) {
      soundEngine.playError();
      set({ toast: res.reason ?? 'Cannot purchase expansion parcel' });
      return;
    }
    soundEngine.playZoneStamp();
    refreshDerivedSystems(world, false);
    set((s) => ({
      version: s.version + 1,
      pendingParcelBuy: null,
      toast: res.cost > 0 ? `Purchased Expansion Parcel for §${res.cost.toLocaleString()}!` : 'Unlocked Expansion Parcel!',
    }));
  },
  toggleSandboxMode: () => {
    const { world } = get();
    world.sandboxMode = !world.sandboxMode;
    if (world.sandboxMode) {
      world.milestoneTier = 5;
      world.unlockedLandmarks = [
        'mayors_hall',
        'botanical_conservatory',
        'grand_mobility_hub',
        'offshore_tidal_array',
        'eco_arcology',
      ];
      world.metrics.arcologyUnlocked = true;
    }
    soundEngine.playPlace();
    refreshDerivedSystems(world, false);
    set((s) => ({
      version: s.version + 1,
      toast: world.sandboxMode
        ? 'Sandbox Mode ON — all tools, landmarks & free parcel expansion unlocked'
        : 'Sandbox Mode OFF — milestone progression active',
    }));
  },
  setDifficulty: (difficulty) => {
    const { world } = get();
    if (world.difficulty === difficulty) return;
    world.difficulty = difficulty;
    soundEngine.playPlace();
    refreshDerivedSystems(world, false);
    const prof = DIFFICULTY_PROFILES[difficulty];
    set((s) => ({
      version: s.version + 1,
      toast: `Fiscal Difficulty: ${prof.label} — ${prof.subtitle}`,
    }));
  },
  finishTerraform: () => {
    const { world } = get();
    if (!world.terraformMode) return;
    world.terraformMode = false;
    soundEngine.playZoneStamp();
    refreshDerivedSystems(world, true);
    set((s) => ({
      version: s.version + 1,
      activeTool: 'inspect',
      activeCategory: 'tools',
      pendingParcelBuy: null,
      speed: 1,
      toast: `Founded ${world.cityName}! Day 1 clock started.`,
    }));
  },
  toggleTradeContract: (id) => {
    const { world } = get();
    world.tradeContracts[id] = !world.tradeContracts[id];
    soundEngine.playPlace();
    refreshDerivedSystems(world, false);
    set((s) => ({ version: s.version + 1 }));
  },
  answerDilemma: (choice) => {
    const { world } = get();
    const summary = resolveDilemma(world, choice);
    if (!summary) return;
    soundEngine.playPlace();
    refreshDerivedSystems(world, false);
    set((s) => ({
      version: s.version + 1,
      toast: summary,
    }));
  },
  dismissAnnualReport: () => {
    const { world } = get();
    world.unreadReport = null;
    set((s) => ({ version: s.version + 1 }));
  },
  openChronicle: () => {
    const { world } = get();
    if (!world.unreadReport) {
      if (world.annualReports.length > 0) {
        world.unreadReport = world.annualReports[world.annualReports.length - 1];
      } else {
        recordAnnualReport(world, world.clock.year);
      }
    }
    set((s) => ({ version: s.version + 1, drawerOpen: false, chronicleNonce: s.chronicleNonce + 1 }));
  },
  launchScenario: (id) => {
    const w = createScenarioWorld(id);
    set((s) => ({
      world: w,
      version: s.version + 1,
      terrainVersion: s.terrainVersion + 1,
      cameraResetNonce: s.cameraResetNonce + 1,
      activeTool: 'inspect',
      activeCategory: 'tools',
      activeLens: 'none',
      xraySpotlight: false,
      speed: 1,
      selectedTile: null,
      followingAgent: null,
      pendingParcelBuy: null,
      undoStack: [],
      redoStack: [],
      drawerOpen: false,
      toast: `Challenge Started: ${w.scenario?.title ?? w.cityName}`,
    }));
  },
  continueScenarioFreeplay: () => {
    const { world } = get();
    if (!world.scenario) return;
    world.scenario.status = 'freeplay';
    set((s) => ({
      version: s.version + 1,
      speed: 1,
      toast: 'Continuing in Freeplay mode!',
    }));
  },
  setHoveredTile: (tile) => set({ hoveredTile: tile }),
  setDragRect: (rect) => set({ dragRect: rect }),
  setDragPath: (path) => set({ dragPath: path }),
  selectTile: (tile) => set({ selectedTile: tile }),
  openDrawer: (tab) =>
    set((s) => ({ drawerOpen: true, drawerTab: tab ?? s.drawerTab })),
  closeDrawer: () => set({ drawerOpen: false }),
  showToast: (msg) => set({ toast: msg }),
  clearToast: () => set({ toast: null }),

  jumpToTile: (tileIdx) => {
    const { world } = get();
    const x = tileIdx % world.size;
    const y = Math.floor(tileIdx / world.size);
    set((s) => ({
      selectedTile: { x, y },
      drawerOpen: false,
      focusRequest: { tileIdx, nonce: (s.focusRequest?.nonce ?? 0) + 1 },
    }));
  },

  tickSim: () => {
    const { world, autoPauseAlerts } = get();
    const hadDilemma = Boolean(world.activeDilemma);
    const hadReport = Boolean(world.unreadReport);
    const prevScenarioStatus = world.scenario?.status;
    const prevLandmarks = world.unlockedLandmarks.length;

    stepSimulation(world);

    const newDilemma = !hadDilemma && Boolean(world.activeDilemma);
    const newReport = !hadReport && Boolean(world.unreadReport);
    const scenarioEnded =
      prevScenarioStatus === 'active' &&
      (world.scenario?.status === 'won' || world.scenario?.status === 'lost');
    const newlyUnlockedLandmark =
      !world.sandboxMode && world.unlockedLandmarks.length > prevLandmarks
        ? world.unlockedLandmarks[world.unlockedLandmarks.length - 1]
        : null;

    if (newDilemma || newReport || scenarioEnded) {
      soundEngine.playAlert();
    } else if (newlyUnlockedLandmark) {
      soundEngine.playZoneStamp();
    }

    const milestoneToast = newlyUnlockedLandmark
      ? `Milestone Tier ${world.milestoneTier} Reached! Unlocked ${newlyUnlockedLandmark.replace(/_/g, ' ')} + Civic Grant!`
      : null;

    set((s) => ({
      version: s.version + 1,
      drawerOpen: scenarioEnded ? false : s.drawerOpen,
      toast: milestoneToast ?? s.toast,
      speed:
        scenarioEnded || (autoPauseAlerts && (newDilemma || newReport))
          ? 0
          : s.speed,
      scenarioMedals: scenarioEnded ? loadScenarioMedals() : s.scenarioMedals,
    }));
  },

  handleTileAction: (x, y, isDrag) => {
    const state = get();
    if (state.activeTool === 'inspect') {
      set({ selectedTile: { x, y } });
      return;
    }

    const wasTerraform = Boolean(state.world.terraformMode);
    const undoStack = isDrag
      ? state.undoStack
      : [...state.undoStack.slice(-(MAX_HISTORY - 1)), cloneWorld(state.world)];

    const result = applyToolToTile(state.world, x, y, state.activeTool, {
      heightCapValue: state.heightCapBrush,
      affordableLockValue: state.affordableBrushMode === 'lock',
    });

    if (!result.changed) {
      if (result.reason && !isDrag) {
        soundEngine.playError();
        set({ toast: result.reason });
      }
      return;
    }

    const exitedTerraform = wasTerraform && !state.world.terraformMode;

    if (
      state.activeTool === 'tram_stop' ||
      state.activeTool === 'metro_station' ||
      state.activeTool === 'bus_stop' ||
      state.activeTool === 'ferry_pier'
    ) {
      soundEngine.playTransitBell();
    } else if (state.activeTool === 'bulldoze') {
      soundEngine.playBulldoze();
    } else {
      soundEngine.playPlace();
    }

    refreshDerivedSystems(state.world, result.terrainChanged);
    const isZone =
      state.activeTool === 'green_res' ||
      state.activeTool === 'mixed_use' ||
      state.activeTool === 'commercial_hub' ||
      state.activeTool === 'eco_industry';
    let actionToast: string | null = null;
    if (state.activeTool === 'affordable_covenant') {
      actionToast =
        state.affordableBrushMode === 'lock'
          ? 'Locked 1 lot under Affordable (§) Covenant'
          : 'Unlocked Affordable (§) Covenant on 1 lot';
    } else if (isZone && !isDrag) {
      const needsFreight = state.activeTool === 'eco_industry';
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      const hasRoad = dirs.some(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= state.world.size || ny >= state.world.size) return false;
        const nt = state.world.tiles[idxOf(nx, ny, state.world.size)];
        return needsFreight
          ? nt.network === 'complete_street' || nt.network === 'tram_avenue' || Boolean(nt.sharedStreet)
          : nt.network !== 'none';
      });
      if (!hasRoad) {
        actionToast = needsFreight
          ? 'Tip: connect a Street or Tramway next to Eco-Industry for freight access'
          : 'Tip: connect a Street, Bikeway, or Plaza next to zoned lots so buildings can grow';
      }
    }
    const foundedToast = exitedTerraform ? `Founded ${state.world.cityName}! Day 1 clock started.` : null;
    set((s) => ({
      version: s.version + 1,
      terrainVersion: result.terrainChanged ? s.terrainVersion + 1 : s.terrainVersion,
      pendingParcelBuy: null,
      speed: exitedTerraform && s.speed === 0 ? 1 : s.speed,
      undoStack,
      redoStack: [],
      toast: foundedToast ?? actionToast,
    }));
  },

  handleTileRectAction: (rect) => {
    const state = get();
    if (state.activeTool === 'inspect') return;

    const wasTerraform = Boolean(state.world.terraformMode);
    const snapshot = cloneWorld(state.world);
    let applied = 0;
    let terrainChanged = false;
    let lastReason: string | undefined;
    const placedCoords: Array<{ x: number; y: number }> = [];

    for (let y = rect.minY; y <= rect.maxY; y++) {
      for (let x = rect.minX; x <= rect.maxX; x++) {
        const res = applyToolToTile(state.world, x, y, state.activeTool, {
          heightCapValue: state.heightCapBrush,
          affordableLockValue: state.affordableBrushMode === 'lock',
        });
        if (res.changed) {
          applied++;
          placedCoords.push({ x, y });
          if (res.terrainChanged) terrainChanged = true;
        } else if (res.reason) {
          lastReason = res.reason;
        }
      }
    }

    if (applied === 0) {
      if (lastReason) {
        soundEngine.playError();
        set({ toast: lastReason });
      }
      return;
    }

    const exitedTerraform = wasTerraform && !state.world.terraformMode;

    if (state.activeTool === 'bulldoze') soundEngine.playBulldoze();
    else soundEngine.playZoneStamp();

    refreshDerivedSystems(state.world, terrainChanged);
    const isZone =
      state.activeTool === 'green_res' ||
      state.activeTool === 'mixed_use' ||
      state.activeTool === 'commercial_hub' ||
      state.activeTool === 'eco_industry';
    let actionToast: string | null = null;
    if (state.activeTool === 'affordable_covenant') {
      actionToast =
        state.affordableBrushMode === 'lock'
          ? `Locked ${applied} ${applied === 1 ? 'lot' : 'lots'} under Affordable (§) Covenant`
          : `Unlocked Affordable (§) Covenant on ${applied} ${applied === 1 ? 'lot' : 'lots'}`;
    } else if (isZone) {
      const needsFreight = state.activeTool === 'eco_industry';
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      const anyConnected = placedCoords.some(({ x, y }) =>
        dirs.some(([dx, dy]) => {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= state.world.size || ny >= state.world.size) return false;
          const nt = state.world.tiles[idxOf(nx, ny, state.world.size)];
          return needsFreight
            ? nt.network === 'complete_street' || nt.network === 'tram_avenue' || Boolean(nt.sharedStreet)
            : nt.network !== 'none';
        })
      );
      if (!anyConnected) {
        actionToast = needsFreight
          ? 'Tip: connect a Street or Tramway next to Eco-Industry for freight access'
          : 'Tip: connect a Street, Bikeway, or Plaza next to zoned lots so buildings can grow';
      }
    }
    const foundedToast = exitedTerraform ? `Founded ${state.world.cityName}! Day 1 clock started.` : null;
    set((s) => ({
      version: s.version + 1,
      terrainVersion: terrainChanged ? s.terrainVersion + 1 : s.terrainVersion,
      pendingParcelBuy: null,
      speed: exitedTerraform && s.speed === 0 ? 1 : s.speed,
      undoStack: [...s.undoStack.slice(-(MAX_HISTORY - 1)), snapshot],
      redoStack: [],
      toast: foundedToast ?? actionToast,
    }));
  },

  handleTilePathAction: (path) => {
    const state = get();
    if (state.activeTool === 'inspect' || path.length === 0) return;

    const wasTerraform = Boolean(state.world.terraformMode);
    const snapshot = cloneWorld(state.world);
    let applied = 0;
    let terrainChanged = false;
    let lastReason: string | undefined;

    for (const pt of path) {
      const res = applyToolToTile(state.world, pt.x, pt.y, state.activeTool, {
        heightCapValue: state.heightCapBrush,
      });
      if (res.changed) {
        applied++;
        if (res.terrainChanged) terrainChanged = true;
      } else if (res.reason) {
        lastReason = res.reason;
      }
    }

    if (applied === 0) {
      if (lastReason) {
        soundEngine.playError();
        set({ toast: lastReason });
      }
      return;
    }

    const exitedTerraform = wasTerraform && !state.world.terraformMode;

    soundEngine.playPlace();
    refreshDerivedSystems(state.world, terrainChanged);
    set((s) => ({
      version: s.version + 1,
      terrainVersion: terrainChanged ? s.terrainVersion + 1 : s.terrainVersion,
      pendingParcelBuy: null,
      speed: exitedTerraform && s.speed === 0 ? 1 : s.speed,
      undoStack: [...s.undoStack.slice(-(MAX_HISTORY - 1)), snapshot],
      redoStack: [],
      toast: exitedTerraform ? `Founded ${state.world.cityName}! Day 1 clock started.` : null,
    }));
  },

  setTileHeightCap: (x, y, cap) => {
    const { world } = get();
    const res = applyToolToTile(world, x, y, 'height_cap', { heightCapValue: cap });
    if (res.changed) {
      refreshDerivedSystems(world, false);
      set((s) => ({ version: s.version + 1 }));
    }
  },

  toggleTileHistorical: (x, y) => {
    const { world } = get();
    const tile = world.tiles[idxOf(x, y, world.size)];
    if (!tile || tile.zone === 'none' || tile.tier <= 0) return;
    tile.historical = !tile.historical;
    soundEngine.playPlace();
    refreshDerivedSystems(world, false);
    set((s) => ({
      version: s.version + 1,
      toast: tile.historical
        ? `Preserved Tier ${tile.tier} building as Historical`
        : 'Removed Historical preservation lock',
    }));
  },

  toggleTileAffordableLock: (x, y) => {
    const { world } = get();
    const changed = toggleWorldAffordableLock(world, x, y);
    if (!changed) return;
    const tile = world.tiles[idxOf(x, y, world.size)];
    soundEngine.playPlace();
    refreshDerivedSystems(world, false);
    set((s) => ({
      version: s.version + 1,
      toast: tile.affordableLock
        ? 'Protected lot as Affordable (§) Covenant — immune to gentrification'
        : 'Removed Affordable (§) Covenant lock',
    }));
  },

  setDistrictSign: (x, y, name) => {
    const { world } = get();
    const trimmed = name.trim();
    if (!world.districts) world.districts = [];
    // Replace any existing sign within 2 tiles, or remove if trimmed is empty
    const existingIdx = world.districts.findIndex((d) => Math.hypot(d.x - x, d.y - y) <= 2.2);
    if (!trimmed) {
      if (existingIdx >= 0) {
        world.districts.splice(existingIdx, 1);
        set((s) => ({ version: s.version + 1, toast: 'Removed District Sign' }));
      }
      return;
    }
    if (existingIdx >= 0) {
      world.districts[existingIdx] = { ...world.districts[existingIdx], x, y, name: trimmed.slice(0, 22) };
    } else {
      world.districts.push({
        id: `d_${Date.now()}_${x}_${y}`,
        x,
        y,
        name: trimmed.slice(0, 22),
      });
    }
    soundEngine.playPlace();
    set((s) => ({ version: s.version + 1, toast: `Pinned District: ${trimmed.slice(0, 22)}` }));
  },

  toggleOrdinance: (id) => {
    const { world } = get();
    world.ordinances[id] = !world.ordinances[id];
    refreshDerivedSystems(world, false);
    soundEngine.playPlace();
    set((s) => ({ version: s.version + 1 }));
  },

  setTaxRate: (zone, rate) => {
    const { world } = get();
    world.metrics.taxRates[zone] = Math.max(5, Math.min(15, rate));
    refreshDerivedSystems(world, false);
    set((s) => ({ version: s.version + 1 }));
  },

  setWealthTaxRate: (tier, rate) => {
    const { world } = get();
    if (!world.metrics.wealthTaxRates) {
      world.metrics.wealthTaxRates = { low: 8, mid: 8, high: 9 };
    }
    world.metrics.wealthTaxRates[tier] = Math.max(5, Math.min(15, rate));
    refreshDerivedSystems(world, false);
    set((s) => ({ version: s.version + 1 }));
  },

  setTransitFunding: (pct) => {
    const { world } = get();
    world.metrics.transitFunding = Math.max(50, Math.min(120, Math.round(pct / 5) * 5));
    refreshDerivedSystems(world, false);
    set((s) => ({ version: s.version + 1 }));
  },

  setCivicFunding: (pct) => {
    const { world } = get();
    world.metrics.civicFunding = Math.max(50, Math.min(120, Math.round(pct / 5) * 5));
    refreshDerivedSystems(world, false);
    set((s) => ({ version: s.version + 1 }));
  },

  takeGreenBond: () => {
    const { world } = get();
    const res = issueGreenBond(world);
    if (!res.ok) {
      soundEngine.playError();
      set({ toast: res.reason ?? 'Could not issue bond' });
      return;
    }
    refreshDerivedSystems(world, false);
    soundEngine.playZoneStamp();
    set((s) => ({
      version: s.version + 1,
      toast: 'Issued §2,500 Municipal Green Bond (low climate-tier rate)',
    }));
  },

  payOffGreenBond: () => {
    const { world } = get();
    const res = repayGreenBond(world);
    if (!res.ok) {
      soundEngine.playError();
      set({ toast: res.reason ?? 'Could not repay bond' });
      return;
    }
    refreshDerivedSystems(world, false);
    soundEngine.playPlace();
    set((s) => ({
      version: s.version + 1,
      toast: `Repaid §${res.paid.toLocaleString()} of Municipal Green Bond debt!`,
    }));
  },

  triggerWeather: (event) => {
    const { world } = get();
    triggerClimateEvent(world, event, 28);
    refreshDerivedSystems(world, false);
    if (event !== 'clear') soundEngine.playAlert();
    const labelMap: Record<ClimateEventType, string> = {
      clear: 'Skies cleared — normal weather resumed',
      heatwave: 'Heatwave stress test active! Check Thermal Lens & Grid Charge.',
      cloudburst: 'Cloudburst Monsoon active! Check Stormwater Lens & Retention Basins.',
      storm_surge: 'Coastal Storm Surge active! Check bayfront Wetlands & Seawalls.',
    };
    set((s) => ({ version: s.version + 1, toast: labelMap[event] }));
  },

  triggerEmergencyDispatch: (kind) => {
    const { world } = get();
    const res = dispatchEmergencyAction(world, kind);
    if (!res.ok) {
      soundEngine.playError();
      set({ toast: res.message });
      return;
    }
    soundEngine.playTransitBell();
    refreshDerivedSystems(world, false);
    set((s) => ({ version: s.version + 1, toast: res.message }));
  },

  renameCity: (name) => {
    const { world } = get();
    const clean = name.trim().slice(0, 24);
    if (!clean) return;
    world.cityName = clean;
    set((s) => ({ version: s.version + 1, toast: `Renamed city to ${clean}` }));
  },

  undo: () => {
    const { undoStack, world, redoStack } = get();
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    refreshDerivedSystems(prev, true);
    set((s) => ({
      world: prev,
      undoStack: undoStack.slice(0, -1),
      redoStack: [...redoStack.slice(-(MAX_HISTORY - 1)), cloneWorld(world)],
      version: s.version + 1,
      terrainVersion: s.terrainVersion + 1,
      toast: 'Undid last build action',
    }));
  },

  redo: () => {
    const { redoStack, world, undoStack } = get();
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    refreshDerivedSystems(next, true);
    set((s) => ({
      world: next,
      redoStack: redoStack.slice(0, -1),
      undoStack: [...undoStack.slice(-(MAX_HISTORY - 1)), cloneWorld(world)],
      version: s.version + 1,
      terrainVersion: s.terrainVersion + 1,
      toast: 'Redid build action',
    }));
  },

  loadPreset: (preset, seed, size, options) => {
    const resolvedSize = size ?? (preset === 'demo_city' ? 32 : DEFAULT_NEW_MAP_SIZE);
    const w = createWorldFromPreset(preset, seed ?? Math.floor(Date.now() % 100000), resolvedSize, options);
    const inTf = Boolean(w.terraformMode);
    set((s) => ({
      world: w,
      version: s.version + 1,
      terrainVersion: s.terrainVersion + 1,
      cameraResetNonce: s.cameraResetNonce + 1,
      activeTool: inTf ? 'raise_terrain' : 'inspect',
      activeCategory: 'tools',
      activeLens: 'none',
      xraySpotlight: false,
      speed: inTf ? 0 : 1,
      selectedTile: null,
      followingAgent: null,
      pendingParcelBuy: null,
      undoStack: [],
      redoStack: [],
      drawerOpen: false,
      toast: inTf
        ? `Terrain Sculptor ready for ${w.cityName} — Raise/Lower is §0 free until you Found City!`
        : `Loaded ${w.cityName} (${w.size}×${w.size})`,
    }));
  },

  saveToLocal: () => {
    get().saveToSlot(1);
  },

  loadFromLocal: () => {
    get().loadFromSlot(1);
  },

  saveToSlot: (slot) => {
    try {
      const { world } = get();
      localStorage.setItem(SLOT_KEY(slot), JSON.stringify(serializeWorld(world)));
      set({
        saveSlots: readSaveSlots(),
        toast: `Saved ${world.cityName} to Slot ${slot}`,
      });
    } catch {
      set({ toast: 'Could not save to browser storage' });
    }
  },

  loadFromSlot: (slot) => {
    try {
      const raw = localStorage.getItem(SLOT_KEY(slot));
      if (!raw) {
        set({ toast: `Slot ${slot} is empty` });
        return;
      }
      const w = deserializeWorld(JSON.parse(raw));
      refreshDerivedSystems(w, true);
      set((s) => ({
        world: w,
        version: s.version + 1,
        terrainVersion: s.terrainVersion + 1,
        cameraResetNonce: s.cameraResetNonce + 1,
        activeTool: w.terraformMode ? 'raise_terrain' : 'inspect',
        activeCategory: 'tools',
        speed: w.terraformMode ? 0 : 1,
        selectedTile: null,
        followingAgent: null,
        pendingParcelBuy: null,
        undoStack: [],
        redoStack: [],
        drawerOpen: false,
        saveSlots: readSaveSlots(),
        toast: `Loaded Slot ${slot}: ${w.cityName}`,
      }));
    } catch {
      set({ toast: `Slot ${slot} save data was invalid` });
    }
  },

  importSaveJson: (raw) => {
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || (parsed.version !== 1 && parsed.version !== 2)) {
        set({ toast: 'Unrecognized Canopy 2000 save file' });
        return;
      }
      const w = deserializeWorld(parsed);
      refreshDerivedSystems(w, true);
      set((s) => ({
        world: w,
        version: s.version + 1,
        terrainVersion: s.terrainVersion + 1,
        cameraResetNonce: s.cameraResetNonce + 1,
        activeTool: w.terraformMode ? 'raise_terrain' : 'inspect',
        activeCategory: 'tools',
        speed: w.terraformMode ? 0 : 1,
        selectedTile: null,
        followingAgent: null,
        pendingParcelBuy: null,
        undoStack: [],
        redoStack: [],
        drawerOpen: false,
        toast: `Imported city: ${w.cityName} (${w.size}×${w.size})`,
      }));
    } catch {
      set({ toast: 'Could not parse JSON save file' });
    }
  },

  exportSaveJson: () => {
    return JSON.stringify(serializeWorld(get().world), null, 2);
  },
}));

export function getSelectedTileEntity(state: GameStoreState) {
  if (!state.selectedTile) return null;
  const idx = idxOf(state.selectedTile.x, state.selectedTile.y, state.world.size);
  return {
    idx,
    x: state.selectedTile.x,
    y: state.selectedTile.y,
    tile: state.world.tiles[idx],
    elevation: state.world.elevation[idx],
    temp: state.world.tileTemp[idx],
    comfort: state.world.thermalComfort[idx],
    permeability: state.world.permeability[idx],
    waterDepth: state.world.waterDepth[idx],
    retentionFill: state.world.retentionFill[idx],
    reach15Min: state.world.reach15Min[idx],
    walkScore: state.world.walkScore[idx],
    bikeScore: state.world.bikeScore[idx],
    transitScore: state.world.transitScore[idx],
    customerAccess: state.world.customerAccess[idx],
    reachableShoppers: state.world.reachableShoppers[idx],
    jobAccess: state.world.jobAccess[idx],
    reachableJobs: state.world.reachableJobs[idx],
    serviceAccess: state.world.serviceAccess[idx],
    freightAccess: state.world.freightAccess[idx],
    workerAccess: state.world.workerAccess[idx],
    goodsAccess: state.world.goodsAccess[idx],
    clinicAccess: state.world.clinicAccess[idx],
    schoolAccess: state.world.schoolAccess[idx],
    depotAccess: state.world.depotAccess[idx],
    landValue: state.world.landValue[idx],
    gentrificationRisk: state.world.gentrificationRisk[idx],
    neighborWealthFriction: state.world.neighborWealthFriction[idx],
    streetTraffic: state.world.streetTraffic[idx],
    freightTraffic: state.world.freightTraffic[idx],
    tramFreightLoad: state.world.tramFreightLoad?.[idx] ?? 0,
    stopRidership: state.world.stopRidership[idx],
    stopCapacity: state.world.stopCapacity[idx],
    routeQuery: queryTileRoutes(state.world, idx),
    busCorridorActive: state.world.tiles[idx].infra === 'bus_stop' ? isTileOnBusCorridor(state.world, idx) : false,
    interchangePartners: getStationInterchangePartners(state.world, idx),
    isSunkenCanal: isSunkenCanalTile(state.world, idx),
    civicInfo: inspectCivicTile(state.world, idx),
    energyInfo: inspectEnergyTile(state.world, idx),
    jobClassBreakdown: getTileJobClassBreakdown(state.world.tiles[idx]),
  };
}
