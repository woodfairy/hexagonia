import { useEffect, useRef } from "react";
import {
  BUILD_COSTS,
  PIRATE_FRAME_TILE_ID,
  hasResources,
  type BuildCostKey,
  type MatchSnapshot,
  type PlayerColor,
  type RoutePlacementOption,
  type TileOccupant
} from "@hexagonia/shared";
import type {
  BoardHighlights,
  SceneInteractionCallbacks,
  SceneModeConfig
} from "./artSpec";
import { SceneEngine } from "./core/SceneEngine";
import { matchStore, subscribeMatchEvents } from "../state/matchStore";
import { hudStore, type HudState } from "../state/hudStore";
import { settingsStore } from "../state/settingsStore";

export interface GameCanvasProps {
  mode: "landing" | "room_preview" | "match" | "showcase";
  callbacks: SceneInteractionCallbacks;
}

const EMPTY_SET: ReadonlySet<string> = new Set<string>();

function resolveActivePlayerColor(snapshot: MatchSnapshot): PlayerColor {
  const you = snapshot.players.find((p) => p.id === snapshot.you);
  if (you) {
    return you.color;
  }
  const current = snapshot.players.find((p) => p.id === snapshot.currentPlayerId);
  return current?.color ?? "red";
}

function canAffordBuild(snapshot: MatchSnapshot, costKey: BuildCostKey): boolean {
  const you = snapshot.players.find((p) => p.id === snapshot.you);
  return you?.resources ? hasResources(you.resources, BUILD_COSTS[costKey]) : false;
}

function classifyRouteOptions(
  fallbackEdgeIds: readonly string[],
  options: readonly RoutePlacementOption[]
): {
  edgeIds: Set<string>;
  edgeKind: BoardHighlights["edgeKind"];
  edgeKindById: Map<string, "road" | "ship" | "coastal_choice">;
} {
  const edgeIds = new Set<string>(fallbackEdgeIds);
  const typesByEdge = new Map<string, Set<"road" | "ship">>();

  for (const id of fallbackEdgeIds) {
    let set = typesByEdge.get(id);
    if (!set) {
      set = new Set<"road" | "ship">();
      typesByEdge.set(id, set);
    }
    set.add("road");
  }

  for (const opt of options) {
    edgeIds.add(opt.edgeId);
    let set = typesByEdge.get(opt.edgeId);
    if (!set) {
      set = new Set<"road" | "ship">();
      typesByEdge.set(opt.edgeId, set);
    }
    set.add(opt.routeType);
  }

  const edgeKindById = new Map<string, "road" | "ship" | "coastal_choice">();
  if (edgeIds.size === 0) {
    return { edgeIds, edgeKind: "none", edgeKindById };
  }

  let hasDualCoastal = false;
  let hasShip = false;
  let hasRoad = false;

  for (const [edgeId, types] of typesByEdge.entries()) {
    const dual = types.has("road") && types.has("ship");
    if (dual) {
      hasDualCoastal = true;
      edgeKindById.set(edgeId, "coastal_choice");
    } else if (types.has("ship")) {
      hasShip = true;
      edgeKindById.set(edgeId, "ship");
    } else {
      hasRoad = true;
      edgeKindById.set(edgeId, "road");
    }
  }

  const edgeKind: BoardHighlights["edgeKind"] = hasDualCoastal
    ? "coastal_choice"
    : hasShip && !hasRoad
      ? "ship"
      : "road";

  return { edgeIds, edgeKind, edgeKindById };
}

/**
 * Pure selector computing 3D BoardHighlights from MatchSnapshot + HudState.
 * Drives translucent 3D placement ghosts, coastal choice rings, robber/pirate tile beacons,
 * Off-Board Pirate Cove highlights, harbor token edges, fortresses, wonders, and New World slots.
 */
export function computeBoardHighlights(
  snapshot: MatchSnapshot | null,
  hud: HudState
): BoardHighlights {
  const activePlayerColor: PlayerColor = snapshot ? resolveActivePlayerColor(snapshot) : "red";

  const base: BoardHighlights = {
    vertexIds: EMPTY_SET,
    vertexKind: "none",
    edgeIds: EMPTY_SET,
    edgeKind: "none",
    tileIds: EMPTY_SET,
    tileKind: "none",
    highlightPirateFrame: false,
    selectedShipEdgeId: null,
    activePlayerColor
  };

  if (!snapshot || snapshot.phase === "game_over" || snapshot.phase === "room") {
    return base;
  }

  const moves = snapshot.allowedMoves;

  // 1. New World collaborative scenario setup phase
  if (snapshot.phase === "scenario_setup") {
    const setup = snapshot.scenarioSetup;
    if (!setup || !setup.canEdit) {
      return base;
    }
    if (setup.stage === "tiles") {
      return {
        ...base,
        tileIds: new Set(setup.placeableTileIds),
        tileKind: setup.placeableTileIds.length > 0 ? "scenario_setup" : "none"
      };
    }
    if (setup.stage === "tokens") {
      return {
        ...base,
        tileIds: new Set(setup.tokenTileIds),
        tileKind: setup.tokenTileIds.length > 0 ? "scenario_setup" : "none"
      };
    }
    if (setup.stage === "ports") {
      return {
        ...base,
        edgeIds: new Set(setup.portEdgeIds),
        edgeKind: setup.portEdgeIds.length > 0 ? "port" : "none"
      };
    }
    return base;
  }

  // 2. Initial settlement / road / ship placement phases
  if (snapshot.phase === "setup_forward" || snapshot.phase === "setup_reverse") {
    if (moves.initialSettlementVertexIds.length > 0) {
      return {
        ...base,
        vertexIds: new Set(moves.initialSettlementVertexIds),
        vertexKind: "settlement"
      };
    }
    if (moves.initialRoadEdgeIds.length > 0 || moves.initialRouteOptions.length > 0) {
      const classified = classifyRouteOptions(moves.initialRoadEdgeIds, moves.initialRouteOptions);
      return {
        ...base,
        edgeIds: classified.edgeIds,
        edgeKind: classified.edgeKind,
        edgeKindById: classified.edgeKindById
      };
    }
    return base;
  }

  // 3. Robber / Pirate move interrupt (once any required resource discard is complete)
  if (
    moves.pendingDiscardCount === 0 &&
    (moves.robberMoveOptions.length > 0 || moves.pirateMoveOptions.length > 0)
  ) {
    const hasRobber = moves.robberMoveOptions.length > 0;
    const hasPirate = moves.pirateMoveOptions.length > 0;
    const mode: TileOccupant =
      hasRobber && hasPirate
        ? hud.robberMoveMode
        : hasPirate
          ? "pirate"
          : "robber";

    if (mode === "pirate") {
      const tileIds = new Set<string>();
      let highlightPirateFrame = false;
      for (const opt of moves.pirateMoveOptions) {
        if (opt.tileId === PIRATE_FRAME_TILE_ID) {
          highlightPirateFrame = true;
        } else {
          tileIds.add(opt.tileId);
        }
      }
      return {
        ...base,
        tileIds,
        tileKind: tileIds.size > 0 ? "pirate" : "none",
        highlightPirateFrame
      };
    }

    const tileIds = new Set<string>();
    for (const opt of moves.robberMoveOptions) {
      tileIds.add(opt.tileId);
    }
    return {
      ...base,
      tileIds,
      tileKind: tileIds.size > 0 ? "robber" : "none"
    };
  }

  // 4. Free Road Building development card placement
  if (
    snapshot.pendingDevelopmentEffect?.type === "road_building" ||
    moves.freeRoadEdgeIds.length > 0 ||
    moves.freeRouteOptions.length > 0
  ) {
    const classified = classifyRouteOptions(moves.freeRoadEdgeIds, moves.freeRouteOptions);
    if (classified.edgeIds.size > 0) {
      return {
        ...base,
        edgeIds: classified.edgeIds,
        edgeKind: classified.edgeKind,
        edgeKindById: classified.edgeKindById
      };
    }
  }

  // 5. Active build / interaction tool during turn_action, special_build, or paired_player_action
  switch (hud.activeTool) {
    case "road": {
      const ok = canAffordBuild(snapshot, "road") && moves.roadEdgeIds.length > 0;
      return {
        ...base,
        edgeIds: ok ? new Set(moves.roadEdgeIds) : EMPTY_SET,
        edgeKind: ok ? "road" : "none"
      };
    }

    case "ship": {
      const ok = canAffordBuild(snapshot, "ship") && moves.shipEdgeIds.length > 0;
      return {
        ...base,
        edgeIds: ok ? new Set(moves.shipEdgeIds) : EMPTY_SET,
        edgeKind: ok ? "ship" : "none"
      };
    }

    case "move_ship": {
      const selectedId = hud.selectedShipEdgeId;
      const targets = selectedId ? moves.movableShipTargets[selectedId] : undefined;
      if (selectedId && targets && targets.length > 0) {
        const targetSet = new Set(targets);
        const otherMovable = new Set<string>();
        for (const movableId of moves.movableShipEdgeIds) {
          if (movableId !== selectedId && !targetSet.has(movableId)) {
            otherMovable.add(movableId);
          }
        }
        return {
          ...base,
          edgeIds: targetSet,
          edgeKind: "move_ship_target",
          selectedShipEdgeId: selectedId,
          ...(otherMovable.size > 0 ? { movableShipSourceIds: otherMovable } : {})
        };
      }
      return {
        ...base,
        edgeIds: new Set(moves.movableShipEdgeIds),
        edgeKind: moves.movableShipEdgeIds.length > 0 ? "move_ship_source" : "none",
        selectedShipEdgeId: null
      };
    }

    case "settlement": {
      const ok = canAffordBuild(snapshot, "settlement") && moves.settlementVertexIds.length > 0;
      return {
        ...base,
        vertexIds: ok ? new Set(moves.settlementVertexIds) : EMPTY_SET,
        vertexKind: ok ? "settlement" : "none"
      };
    }

    case "city": {
      const ok = canAffordBuild(snapshot, "city") && moves.cityVertexIds.length > 0;
      return {
        ...base,
        vertexIds: ok ? new Set(moves.cityVertexIds) : EMPTY_SET,
        vertexKind: ok ? "city" : "none"
      };
    }

    case "port_token": {
      const hasEdges = moves.placeablePortEdgeIds.length > 0;
      const hasVertices = moves.placeablePortVertexIds.length > 0;
      return {
        ...base,
        edgeIds: hasEdges ? new Set(moves.placeablePortEdgeIds) : EMPTY_SET,
        edgeKind: hasEdges ? "port" : "none",
        vertexIds: hasVertices ? new Set(moves.placeablePortVertexIds) : EMPTY_SET,
        vertexKind: hasVertices ? "port" : "none"
      };
    }

    case "fortress":
      return {
        ...base,
        vertexIds: new Set(moves.fortressVertexIds),
        vertexKind: moves.fortressVertexIds.length > 0 ? "fortress" : "none"
      };

    case "none": {
      // Allow direct board interaction with claimable / buildable Wonders when no specific build tool is armed
      if (moves.wonderVertexIds.length > 0) {
        return {
          ...base,
          vertexIds: new Set(moves.wonderVertexIds),
          vertexKind: "wonder"
        };
      }
      return base;
    }
  }
}

function computeHudHighlightFingerprint(hud: HudState): string {
  return [
    hud.activeTool,
    hud.selectedShipEdgeId ?? "",
    hud.selectedPortTokenType ?? "",
    hud.robberMoveMode,
    hud.newWorldBrush.mode
  ].join("|");
}

export function GameCanvas({ mode, callbacks }: GameCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SceneEngine | null>(null);
  const modeRef = useRef<GameCanvasProps["mode"]>(mode);
  const callbacksRef = useRef<SceneInteractionCallbacks>(callbacks);

  callbacksRef.current = callbacks;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const proxyCallbacks: SceneInteractionCallbacks = {
      onClickVertex(vertexId, screenX, screenY) {
        callbacksRef.current.onClickVertex(vertexId, screenX, screenY);
      },
      onClickEdge(edgeId, screenX, screenY) {
        callbacksRef.current.onClickEdge(edgeId, screenX, screenY);
      },
      onClickTile(tileId, screenX, screenY) {
        callbacksRef.current.onClickTile(tileId, screenX, screenY);
      },
      onClickPirateFrame(screenX, screenY) {
        callbacksRef.current.onClickPirateFrame(screenX, screenY);
      },
      onHoverTarget(target, screenX, screenY) {
        callbacksRef.current.onHoverTarget(target, screenX, screenY);
      }
    };

    const initialSettings = settingsStore.getState();
    const engine = new SceneEngine(
      container,
      proxyCallbacks,
      initialSettings.qualityTier,
      initialSettings.cameraPreset
    );
    engineRef.current = engine;

    let lastCameraSeq = hudStore.getState().cameraRequest?.seq ?? 0;
    let lastQualityTier = initialSettings.qualityTier;
    let lastCameraPreset = initialSettings.cameraPreset;
    let lastHudFingerprint = computeHudHighlightFingerprint(hudStore.getState());
    let lastPreviewKey = `${hudStore.getState().previewScenarioId}:${hudStore.getState().previewPlayerCount}`;
    let lastSnapshot = matchStore.getState().snapshot;

    const pushFullModeState = (): void => {
      const currentMode = modeRef.current;
      const hud = hudStore.getState();
      const settings = settingsStore.getState();
      const snapshot = matchStore.getState().snapshot;
      lastSnapshot = snapshot;

      const config: SceneModeConfig = {
        mode: currentMode,
        scenarioId: hud.previewScenarioId,
        playerCount: hud.previewPlayerCount,
        snapshot,
        highlights: currentMode === "match" ? computeBoardHighlights(snapshot, hud) : null,
        cameraPreset: settings.cameraPreset,
        qualityTier: settings.qualityTier
      };
      engine.setMode(config);
    };

    // Initial hydration
    pushFullModeState();

    // Direct store subscriptions outside React render cycle
    const unsubMatch = matchStore.subscribe(() => {
      const nextSnapshot = matchStore.getState().snapshot;
      if (nextSnapshot === lastSnapshot) {
        return;
      }
      lastSnapshot = nextSnapshot;
      if (modeRef.current === "match") {
        pushFullModeState();
      }
    });

    const unsubHud = hudStore.subscribe(() => {
      const hud = hudStore.getState();

      // 1. Camera preset / focus / reset commands
      if (hud.cameraRequest && hud.cameraRequest.seq !== lastCameraSeq) {
        lastCameraSeq = hud.cameraRequest.seq;
        engine.applyCameraRequest(hud.cameraRequest);
      }

      // 2. Room preview scenario switching
      const nextPreviewKey = `${hud.previewScenarioId}:${hud.previewPlayerCount}`;
      if (nextPreviewKey !== lastPreviewKey) {
        lastPreviewKey = nextPreviewKey;
        if (modeRef.current === "room_preview") {
          pushFullModeState();
        }
      }

      // 3. Highlight changes only (ignores hoverTarget / modal updates so WebGL stays ultra fast!)
      const nextFingerprint = computeHudHighlightFingerprint(hud);
      if (nextFingerprint !== lastHudFingerprint) {
        lastHudFingerprint = nextFingerprint;
        if (modeRef.current === "match") {
          engine.setHighlights(computeBoardHighlights(matchStore.getState().snapshot, hud));
        }
      }
    });

    const unsubSettings = settingsStore.subscribe(() => {
      const settings = settingsStore.getState();
      if (settings.qualityTier !== lastQualityTier) {
        lastQualityTier = settings.qualityTier;
        engine.setQuality(settings.qualityTier);
      }
      if (settings.cameraPreset !== lastCameraPreset) {
        lastCameraPreset = settings.cameraPreset;
        engine.applyCameraRequest({ seq: -1, preset: settings.cameraPreset });
      }
    });

    const unsubEvents = subscribeMatchEvents((event) => {
      if (modeRef.current === "match") {
        engine.handleMatchEvent(event);
      }
    });

    const handleWindowResize = (): void => {
      engine.resize();
    };
    window.addEventListener("resize", handleWindowResize);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        engine.resize();
      });
      resizeObserver.observe(container);
    }

    return () => {
      window.removeEventListener("resize", handleWindowResize);
      resizeObserver?.disconnect();
      unsubMatch();
      unsubHud();
      unsubSettings();
      unsubEvents();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Push mode transitions without remounting WebGLRenderer
  useEffect(() => {
    modeRef.current = mode;
    const engine = engineRef.current;
    if (!engine) {
      return;
    }
    const hud = hudStore.getState();
    const settings = settingsStore.getState();
    const snapshot = matchStore.getState().snapshot;

    engine.setMode({
      mode,
      scenarioId: hud.previewScenarioId,
      playerCount: hud.previewPlayerCount,
      snapshot,
      highlights: mode === "match" ? computeBoardHighlights(snapshot, hud) : null,
      cameraPreset: settings.cameraPreset,
      qualityTier: settings.qualityTier
    });
  }, [mode]);

  return (
    <div
      className="hex-canvas-root"
      ref={containerRef}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: "var(--z-canvas, 0)" as unknown as number
      }}
    />
  );
}
