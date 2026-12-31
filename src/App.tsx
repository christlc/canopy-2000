import { useEffect, useRef, useState } from 'react';
import { IsoSceneController, type CameraViewSnapshot } from './render/IsoScene';
import { useGameStore } from './state/gameStore';
import { TopBar } from './ui/TopBar';
import { BuildDock } from './ui/BuildDock';
import { LensBar } from './ui/LensBar';
import { TileInspector } from './ui/TileInspector';
import { CivicDrawer } from './ui/CivicDrawer';
import { StarterGuide } from './ui/StarterGuide';
import { MayorDeskOverlay } from './ui/MayorDeskOverlay';
import { Minimap } from './ui/Minimap';
import { DiscoveryTip } from './ui/DiscoveryTip';
import { soundEngine } from './audio/soundEngine';

export default function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<IsoSceneController | null>(null);
  const lastTerrainVerRef = useRef<number>(0);
  const [cameraView, setCameraView] = useState<CameraViewSnapshot | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);

  const world = useGameStore((s) => s.world);
  const version = useGameStore((s) => s.version);
  const terrainVersion = useGameStore((s) => s.terrainVersion);
  const activeTool = useGameStore((s) => s.activeTool);
  const activeLens = useGameStore((s) => s.activeLens);
  const xraySpotlight = useGameStore((s) => s.xraySpotlight);
  const speed = useGameStore((s) => s.speed);
  const selectedTile = useGameStore((s) => s.selectedTile);
  const pendingParcelBuy = useGameStore((s) => s.pendingParcelBuy);
  const toast = useGameStore((s) => s.toast);
  const focusRequest = useGameStore((s) => s.focusRequest);
  const cameraResetNonce = useGameStore((s) => s.cameraResetNonce);

  const tickSim = useGameStore((s) => s.tickSim);
  const clearToast = useGameStore((s) => s.clearToast);

  // Mount Three.js Isometric Scene Controller once
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const initialWorld = useGameStore.getState().world;
    lastTerrainVerRef.current = useGameStore.getState().terrainVersion;

    const controller = new IsoSceneController(el, initialWorld, {
      onTileAction: (x, y, isDrag) => {
        useGameStore.getState().handleTileAction(x, y, isDrag);
      },
      onTileRectAction: (rect) => {
        useGameStore.getState().handleTileRectAction(rect);
      },
      onTilePathAction: (path) => {
        useGameStore.getState().handleTilePathAction(path);
      },
      onDragRectChange: (rect) => {
        useGameStore.getState().setDragRect(rect);
      },
      onDragPathChange: (path) => {
        useGameStore.getState().setDragPath(path);
      },
      onTileHover: (tile) => {
        useGameStore.getState().setHoveredTile(tile);
      },
      onFollowAgent: (agent) => {
        useGameStore.getState().setFollowingAgent(agent);
      },
      onUnownedParcelClick: (px, py) => {
        useGameStore.getState().setPendingParcelBuy({ px, py });
      },
      onCameraMove: (snap) => {
        setCameraView(snap);
      },
    });
    sceneRef.current = controller;

    return () => {
      controller.dispose();
      sceneRef.current = null;
    };
  }, []);

  // Sync Three.js scene whenever world, tools, or lenses change
  useEffect(() => {
    const ctrl = sceneRef.current;
    if (!ctrl) return;
    const rebuildTerrain = terrainVersion !== lastTerrainVerRef.current;
    lastTerrainVerRef.current = terrainVersion;

    ctrl.syncWorld(world, {
      rebuildTerrain,
      activeTool,
      activeLens,
      xraySpotlight,
      selectedTile,
      pendingParcelBuy,
      paused: speed === 0,
    });
  }, [world, version, terrainVersion, activeTool, activeLens, xraySpotlight, selectedTile, pendingParcelBuy, speed]);

  // Frame newly loaded preset, scenario, or save slot cleanly
  useEffect(() => {
    if (cameraResetNonce > 0 && sceneRef.current) {
      sceneRef.current.stopFollowing();
      sceneRef.current.resetCamera();
    }
  }, [cameraResetNonce]);

  // Camera Jump-to-Tile from Advisor Alerts
  useEffect(() => {
    if (!focusRequest || !sceneRef.current) return;
    sceneRef.current.focusTile(focusRequest.tileIdx);
  }, [focusRequest]);

  // Simulation fixed-interval scheduler
  useEffect(() => {
    if (speed === 0) return;
    const ms = speed === 1 ? 1250 : speed === 2 ? 620 : 280;
    const id = window.setInterval(() => {
      tickSim();
    }, ms);
    return () => window.clearInterval(id);
  }, [speed, tickSim]);

  // Unlock procedural Web Audio ambience on first user gesture (no autoplay warnings)
  useEffect(() => {
    const onUnlock = () => {
      soundEngine.unlock();
      window.removeEventListener('pointerdown', onUnlock);
      window.removeEventListener('keydown', onUnlock);
    };
    window.addEventListener('pointerdown', onUnlock, { passive: true });
    window.addEventListener('keydown', onUnlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onUnlock);
      window.removeEventListener('keydown', onUnlock);
    };
  }, []);

  // Sync subtle city breeze, rain patter, storm wind & distant thunder with sim state
  useEffect(() => {
    const syncAmbience = () => {
      soundEngine.updateAmbience({
        activeEvent: world.activeEvent,
        rainfallMmHr: world.metrics.rainfallMmHr,
        population: world.metrics.population,
        paused: speed === 0,
      });
    };
    syncAmbience();
    document.addEventListener('visibilitychange', syncAmbience);
    return () => document.removeEventListener('visibilitychange', syncAmbience);
  }, [world.activeEvent, world.metrics.rainfallMmHr, world.metrics.population, speed]);

  // Auto-dismiss toast notifications
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => clearToast(), 3400);
    return () => window.clearTimeout(id);
  }, [toast, clearToast]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const store = useGameStore.getState();

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        store.redo();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        store.setSpeed(store.speed === 0 ? 1 : 0);
        return;
      }

      if (e.key === '?' || e.code === 'Slash') {
        e.preventDefault();
        setShowShortcuts((v) => !v);
        return;
      }

      const k = e.key.toLowerCase();
      if (k === 'escape') {
        setShowShortcuts(false);
        sceneRef.current?.stopFollowing();
        store.setPendingParcelBuy(null);
        store.selectTile(null);
        store.closeDrawer();
        store.setTool('inspect');
      } else if (k === '1') {
        store.setCategory('tools');
        store.setTool('inspect');
      } else if (k === 'x') {
        store.setCategory('tools');
        store.setTool('bulldoze');
      } else if (k === 'h') {
        store.setCategory('tools');
        store.setTool('height_cap');
      } else if (k === 'p') {
        store.setCategory('mobility');
        store.setTool('pedestrian_plaza');
      } else if (k === 'b') {
        store.setCategory('mobility');
        store.setTool('bike_greenway');
      } else if (k === 'r') {
        store.setCategory('mobility');
        store.setTool('complete_street');
      } else if (k === 't') {
        store.setCategory('mobility');
        store.setTool('tram_avenue');
      } else if (k === 'g') {
        store.setCategory('zones');
        store.setTool('green_res');
      } else if (k === 'm') {
        store.setCategory('zones');
        store.setTool('mixed_use');
      } else if (k === 'c') {
        store.setCategory('zones');
        store.setTool('commercial_hub');
      } else if (k === 'i') {
        store.setCategory('zones');
        store.setTool('eco_industry');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleFollowVehicle = () => {
    const store = useGameStore.getState();
    if (store.followingAgent) {
      sceneRef.current?.stopFollowing();
      return;
    }
    const ok = sceneRef.current?.followFirstVehicle();
    if (!ok) {
      store.showToast('No active trams, buses, or ferries yet — build a transit line first!');
    }
  };

  return (
    <main className="app-shell">
      <div ref={viewportRef} className="viewport-layer" />

      <div className="hud-layer">
        <TopBar />
        <MayorDeskOverlay
          onStopFollow={() => sceneRef.current?.stopFollowing()}
          onCycleFollow={(dir) => sceneRef.current?.cycleFollowedVehicle(dir)}
        />
        <StarterGuide />
        <DiscoveryTip />
        <TileInspector />
        <CivicDrawer />
        <LensBar
          onRotate={(step) => sceneRef.current?.rotateCamera(step)}
          onZoom={(factor) => sceneRef.current?.zoomBy(factor)}
          onResetCamera={() => {
            sceneRef.current?.stopFollowing();
            sceneRef.current?.resetCamera();
          }}
          onFollowVehicle={handleFollowVehicle}
        />
        <Minimap
          cameraView={cameraView}
          onPanToTile={(x, y) => sceneRef.current?.panToTile(x, y)}
        />
        <BuildDock />

        <div className="controls-hint hud-panel">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <span><strong>L-Drag:</strong> Roads / Zones</span>
            <button
              id="btn-shortcuts"
              className="cap-pill"
              style={{ padding: '1px 6px', fontSize: 10 }}
              onClick={() => setShowShortcuts((v) => !v)}
              title="Keyboard Shortcuts (?)"
            >
              ? Keys
            </button>
          </div>
          <span><strong>R-Drag/WASD:</strong> Pan · <strong>Q/E:</strong> Rot</span>
        </div>

        {showShortcuts && (
          <section id="shortcuts-modal" className="shortcuts-card hud-panel" aria-label="Keyboard Shortcuts">
            <div className="desk-card-head" style={{ marginBottom: 4 }}>
              <strong style={{ fontSize: 12.5 }}>Mayor Keyboard Shortcuts</strong>
              <button className="icon-btn" onClick={() => setShowShortcuts(false)} style={{ padding: 2 }} aria-label="Close Shortcuts">
                ✕
              </button>
            </div>
            <div className="shortcuts-grid mono">
              <span><strong>Space</strong> Pause / Play</span>
              <span><strong>1</strong> Inspect / Query</span>
              <span><strong>P / B</strong> Plaza / Bikeway</span>
              <span><strong>R / T</strong> Street / Tramway</span>
              <span><strong>G / M</strong> Res / Mixed-Use</span>
              <span><strong>C / I</strong> Commerce / Eco-Ind</span>
              <span><strong>H / X</strong> Height Cap / Clear</span>
              <span><strong>Q / E</strong> Rotate 90°</span>
              <span><strong>Ctrl+Z/Y</strong> Undo / Redo</span>
              <span><strong>Esc / ?</strong> Close / Keys</span>
            </div>
          </section>
        )}

        {toast && (
          <div id="toast-banner" className="toast-banner" role="status" onClick={clearToast}>
            {toast}
          </div>
        )}
      </div>
    </main>
  );
}
