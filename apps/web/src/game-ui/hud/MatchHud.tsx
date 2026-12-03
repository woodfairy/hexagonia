import { useEffect, useRef, type ReactElement } from "react";
import {
  BUILD_COSTS,
  PIRATE_FRAME_TILE_ID,
  hasResources,
  type BuildCostKey,
  type MatchSnapshot,
  type PortType,
  type RobberMoveOption,
  type ScenarioSetupPortPoolEntry,
  type ScenarioSetupTilePoolEntry,
  type ScenarioSetupTokenPoolEntry,
  type TileOccupant,
  type TileTerrain,
  type WonderSiteView
} from "@hexagonia/shared";
import { playEventSfx, playSfx } from "../../audio/soundEngine";
import { useI18n } from "../../i18n";
import type { SceneInteractionCallbacks } from "../../scene/artSpec";
import {
  clearTransientSelection,
  hudStore,
  requestCamera,
  setBuildTool,
  setOpenPanel,
  type HudState
} from "../../state/hudStore";
import {
  dispatchMatchAction,
  matchStore,
  subscribeMatchEvents
} from "../../state/matchStore";
import {
  settingsStore,
  updateSettings,
  type CameraPreset
} from "../../state/settingsStore";
import { useStore } from "../../state/store";
import { BlockingPrompts } from "./BlockingPrompts";
import { EventTicker } from "./EventTicker";
import { HandAndBuildDock } from "./HandAndBuildDock";
import { PlayerMedallions } from "./PlayerMedallions";
import { ScenarioDrawer } from "./ScenarioDrawer";
import { TopCrestBar } from "./TopCrestBar";
import { TradePopover } from "./TradePopover";
import "../styles/hud.css";

export interface MatchHudProps {
  snapshot: MatchSnapshot;
  onLeaveMatch: () => void;
}

const CAMERA_CYCLE: readonly CameraPreset[] = ["isometric", "tactical", "dramatic"];

function pickAvailableTerrain(
  pool: readonly ScenarioSetupTilePoolEntry[],
  preferred: TileTerrain
): TileTerrain | null {
  const pref = pool.find((entry) => entry.terrain === preferred && entry.remaining > 0);
  if (pref) {
    return pref.terrain;
  }
  return pool.find((entry) => entry.remaining > 0)?.terrain ?? null;
}

function pickAvailableToken(
  pool: readonly ScenarioSetupTokenPoolEntry[],
  preferred: number
): number | null {
  const pref = pool.find((entry) => entry.token === preferred && entry.remaining > 0);
  if (pref) {
    return pref.token;
  }
  return pool.find((entry) => entry.remaining > 0)?.token ?? null;
}

function pickAvailablePort(
  pool: readonly ScenarioSetupPortPoolEntry[],
  preferred: PortType
): PortType | null {
  const pref = pool.find((entry) => entry.portType === preferred && entry.remaining > 0);
  if (pref) {
    return pref.portType;
  }
  return pool.find((entry) => entry.remaining > 0)?.portType ?? null;
}

function resolveSelectedPortToken(snapshot: MatchSnapshot, hud: HudState): PortType | null {
  const me = snapshot.players.find((p) => p.id === snapshot.you);
  const tokens = me?.harborTokens ?? [];
  if (tokens.length === 0) {
    return null;
  }
  if (hud.selectedPortTokenType && tokens.includes(hud.selectedPortTokenType)) {
    return hud.selectedPortTokenType;
  }
  return tokens[0] ?? null;
}

function canPlayerAfford(snapshot: MatchSnapshot, costKey: BuildCostKey): boolean {
  const me = snapshot.players.find((player) => player.id === snapshot.you);
  return me?.resources ? hasResources(me.resources, BUILD_COSTS[costKey]) : false;
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

function isInteractiveActivationTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return target.closest("button, a, [role='button'], [role='switch'], [role='tab']") !== null;
}

/**
 * Creates stable 3D board interaction callbacks that read the latest matchStore & hudStore
 * dynamically on every pointer interaction so <GameCanvas /> never re-mounts or re-renders.
 */
export function createMatchBoardCallbacks(): SceneInteractionCallbacks {
  return {
    onClickVertex(vertexId: string, _screenX: number, _screenY: number): void {
      const snapshot = matchStore.getState().snapshot;
      if (!snapshot || snapshot.phase === "game_over" || snapshot.phase === "room") {
        return;
      }
      const hud = hudStore.getState();
      const moves = snapshot.allowedMoves;

      // 1. Setup initial settlement
      if (
        (snapshot.phase === "setup_forward" || snapshot.phase === "setup_reverse") &&
        moves.initialSettlementVertexIds.includes(vertexId)
      ) {
        dispatchMatchAction({ type: "place_initial_settlement", vertexId });
        return;
      }

      // 2. Explicit build_settlement tool
      if (hud.activeTool === "settlement" && moves.settlementVertexIds.includes(vertexId)) {
        dispatchMatchAction({ type: "build_settlement", vertexId });
        clearTransientSelection();
        return;
      }

      // 3. Explicit build_city tool
      if (hud.activeTool === "city" && moves.cityVertexIds.includes(vertexId)) {
        dispatchMatchAction({ type: "build_city", vertexId });
        clearTransientSelection();
        return;
      }

      // 4. Pirate Fortress assault (armed tool or direct click)
      if (
        (hud.activeTool === "fortress" || hud.activeTool === "none") &&
        moves.fortressVertexIds.includes(vertexId)
      ) {
        dispatchMatchAction({ type: "attack_fortress", vertexId });
        clearTransientSelection();
        return;
      }

      // 5. Forgotten Tribe harbor token placement via vertex
      if (hud.activeTool === "port_token" && moves.placeablePortVertexIds.includes(vertexId)) {
        const portType = resolveSelectedPortToken(snapshot, hud);
        if (portType) {
          const placeableEdgeSet = new Set(moves.placeablePortEdgeIds);
          const matchingEdge = snapshot.board.edges.find(
            (edge) => placeableEdgeSet.has(edge.id) && edge.vertexIds.includes(vertexId)
          );
          dispatchMatchAction({
            type: "place_port_token",
            ...(matchingEdge ? { edgeId: matchingEdge.id } : {}),
            vertexId,
            portType
          });
          clearTransientSelection();
        }
        return;
      }

      // 6. Wonders of Catan direct board claim / stage build
      if (moves.wonderVertexIds.includes(vertexId)) {
        const wonderSite =
          (snapshot.board.sites ?? []).find(
            (site): site is WonderSiteView =>
              site.type === "wonder" &&
              (site.vertexId === vertexId || (site.markerVertexIds?.includes(vertexId) ?? false))
          ) ?? null;

        if (wonderSite) {
          if (!wonderSite.ownerId && moves.claimableWonderIds.includes(wonderSite.wonderId)) {
            dispatchMatchAction({
              type: "claim_wonder",
              wonderId: wonderSite.wonderId,
              vertexId
            });
            clearTransientSelection();
            return;
          }
          if (
            wonderSite.ownerId === snapshot.you &&
            moves.buildableWonderIds.includes(wonderSite.wonderId)
          ) {
            dispatchMatchAction({
              type: "build_wonder_level",
              wonderId: wonderSite.wonderId,
              vertexId
            });
            clearTransientSelection();
            return;
          }
        }
      }

      // 7. Quick settlement placement when no tool is armed, affordable, and only settlement is legal
      if (
        hud.activeTool === "none" &&
        canPlayerAfford(snapshot, "settlement") &&
        moves.settlementVertexIds.includes(vertexId) &&
        !moves.cityVertexIds.includes(vertexId)
      ) {
        dispatchMatchAction({ type: "build_settlement", vertexId });
      }
    },

    onClickEdge(edgeId: string, screenX: number, screenY: number): void {
      const snapshot = matchStore.getState().snapshot;
      if (!snapshot || snapshot.phase === "game_over" || snapshot.phase === "room") {
        return;
      }
      const hud = hudStore.getState();
      const moves = snapshot.allowedMoves;

      // 1. New World scenario setup port placement/clearing
      if (snapshot.phase === "scenario_setup") {
        const setup = snapshot.scenarioSetup;
        if (!setup || !setup.canEdit) {
          return;
        }
        if (setup.stage === "ports" && setup.portEdgeIds.includes(edgeId)) {
          const existingPort = snapshot.board.ports.some((port) => port.edgeId === edgeId);
          if (existingPort) {
            dispatchMatchAction({ type: "scenario_setup_clear_port", edgeId });
          } else {
            const portType = pickAvailablePort(setup.portPool, hud.newWorldBrush.portType);
            if (portType) {
              dispatchMatchAction({
                type: "scenario_setup_place_port",
                edgeId,
                portType
              });
            }
          }
        }
        return;
      }

      // 2. Setup initial road / ship placement
      if (snapshot.phase === "setup_forward" || snapshot.phase === "setup_reverse") {
        const routeTypes = new Set<"road" | "ship">();
        for (const opt of moves.initialRouteOptions) {
          if (opt.edgeId === edgeId) {
            routeTypes.add(opt.routeType);
          }
        }
        if (routeTypes.size === 0 && moves.initialRoadEdgeIds.includes(edgeId)) {
          routeTypes.add("road");
        }
        if (routeTypes.has("road") && routeTypes.has("ship")) {
          playSfx("ui_click");
          hudStore.setState({
            coastalPrompt: { edgeId, mode: "initial", screenX, screenY }
          });
          return;
        }
        if (routeTypes.size === 1) {
          const onlyType = [...routeTypes][0];
          if (onlyType) {
            dispatchMatchAction({
              type: "place_initial_road",
              edgeId,
              routeType: onlyType
            });
          }
          return;
        }
      }

      // 3. Free Road Building development card placement
      if (
        snapshot.pendingDevelopmentEffect?.type === "road_building" ||
        moves.freeRouteOptions.length > 0 ||
        moves.freeRoadEdgeIds.length > 0
      ) {
        const freeTypes = new Set<"road" | "ship">();
        for (const opt of moves.freeRouteOptions) {
          if (opt.edgeId === edgeId) {
            freeTypes.add(opt.routeType);
          }
        }
        if (freeTypes.size === 0 && moves.freeRoadEdgeIds.includes(edgeId)) {
          freeTypes.add("road");
        }
        if (freeTypes.has("road") && freeTypes.has("ship")) {
          playSfx("ui_click");
          hudStore.setState({
            coastalPrompt: { edgeId, mode: "free", screenX, screenY }
          });
          return;
        }
        if (freeTypes.size === 1) {
          const onlyType = [...freeTypes][0];
          if (onlyType) {
            dispatchMatchAction({
              type: "place_free_road",
              edgeId,
              routeType: onlyType
            });
          }
          return;
        }
      }

      // 4. Forgotten Tribe harbor token placement via edge
      if (
        (hud.activeTool === "port_token" || hud.activeTool === "none") &&
        moves.placeablePortEdgeIds.includes(edgeId)
      ) {
        const portType = resolveSelectedPortToken(snapshot, hud);
        if (portType) {
          dispatchMatchAction({
            type: "place_port_token",
            edgeId,
            portType
          });
          clearTransientSelection();
          return;
        }
      }

      // 5. Ship movement (2-step select source ship -> select destination edge)
      if (hud.activeTool === "move_ship") {
        if (!hud.selectedShipEdgeId) {
          if (moves.movableShipEdgeIds.includes(edgeId)) {
            playSfx("ui_click");
            hudStore.setState({ selectedShipEdgeId: edgeId });
          }
          return;
        }
        if (hud.selectedShipEdgeId === edgeId) {
          playSfx("ui_click");
          hudStore.setState({ selectedShipEdgeId: null });
          return;
        }
        const targets = moves.movableShipTargets[hud.selectedShipEdgeId];
        if (targets?.includes(edgeId)) {
          dispatchMatchAction({
            type: "move_ship",
            fromEdgeId: hud.selectedShipEdgeId,
            toEdgeId: edgeId
          });
          clearTransientSelection();
          return;
        }
        if (moves.movableShipEdgeIds.includes(edgeId)) {
          playSfx("ui_click");
          hudStore.setState({ selectedShipEdgeId: edgeId });
        }
        return;
      }

      // 6. Armed road tool
      if (
        hud.activeTool === "road" &&
        canPlayerAfford(snapshot, "road") &&
        moves.roadEdgeIds.includes(edgeId)
      ) {
        dispatchMatchAction({ type: "build_road", edgeId });
        clearTransientSelection();
        return;
      }

      // 7. Armed ship tool
      if (
        hud.activeTool === "ship" &&
        canPlayerAfford(snapshot, "ship") &&
        moves.shipEdgeIds.includes(edgeId)
      ) {
        dispatchMatchAction({ type: "build_ship", edgeId });
        clearTransientSelection();
        return;
      }

      // 8. Coastal dual choice when no tool is armed and both road & ship are legal & affordable
      if (
        hud.activeTool === "none" &&
        canPlayerAfford(snapshot, "road") &&
        canPlayerAfford(snapshot, "ship") &&
        moves.roadEdgeIds.includes(edgeId) &&
        moves.shipEdgeIds.includes(edgeId)
      ) {
        playSfx("ui_click");
        hudStore.setState({
          coastalPrompt: { edgeId, mode: "build", screenX, screenY }
        });
      }
    },

    onClickTile(tileId: string, _screenX: number, _screenY: number): void {
      const snapshot = matchStore.getState().snapshot;
      if (!snapshot || snapshot.phase === "game_over" || snapshot.phase === "room") {
        return;
      }
      const hud = hudStore.getState();

      // 1. New World interactive World Builder tile/token clicks
      if (snapshot.phase === "scenario_setup") {
        const setup = snapshot.scenarioSetup;
        if (!setup || !setup.canEdit) {
          return;
        }
        const tile = snapshot.board.tiles.find((entry) => entry.id === tileId);
        if (!tile) {
          return;
        }
        if (setup.stage === "tiles" && setup.placeableTileIds.includes(tileId)) {
          if (tile.terrain !== null && tile.terrain !== undefined) {
            dispatchMatchAction({ type: "scenario_setup_clear_tile", tileId });
          } else {
            const terrain = pickAvailableTerrain(setup.tilePool, hud.newWorldBrush.terrain);
            if (terrain) {
              dispatchMatchAction({
                type: "scenario_setup_place_tile",
                tileId,
                terrain
              });
            }
          }
          return;
        }
        if (setup.stage === "tokens" && setup.tokenTileIds.includes(tileId)) {
          if (tile.token !== null) {
            dispatchMatchAction({ type: "scenario_setup_clear_token", tileId });
          } else {
            const token = pickAvailableToken(setup.tokenPool, hud.newWorldBrush.token);
            if (token !== null) {
              dispatchMatchAction({
                type: "scenario_setup_place_token",
                tileId,
                token
              });
            }
          }
        }
        return;
      }

      // 2. Robber / Pirate move interrupt
      const moves = snapshot.allowedMoves;
      if (
        moves.pendingDiscardCount === 0 &&
        (moves.robberMoveOptions.length > 0 || moves.pirateMoveOptions.length > 0)
      ) {
        const robberOption = moves.robberMoveOptions.find((opt) => opt.tileId === tileId);
        const pirateOption = moves.pirateMoveOptions.find((opt) => opt.tileId === tileId);

        let occupant: TileOccupant | null = null;
        let chosenOption: RobberMoveOption | undefined;

        if (hud.robberMoveMode === "pirate" && pirateOption) {
          occupant = "pirate";
          chosenOption = pirateOption;
        } else if (hud.robberMoveMode === "robber" && robberOption) {
          occupant = "robber";
          chosenOption = robberOption;
        } else if (robberOption) {
          occupant = "robber";
          chosenOption = robberOption;
        } else if (pirateOption) {
          occupant = "pirate";
          chosenOption = pirateOption;
        }

        if (!occupant || !chosenOption) {
          return;
        }

        if (chosenOption.targetPlayerIds.length === 0) {
          dispatchMatchAction({
            type: occupant === "pirate" ? "move_pirate" : "move_robber",
            tileId
          });
          clearTransientSelection();
          return;
        }

        const pirateTypes = chosenOption.pirateStealTypes;
        if (
          chosenOption.targetPlayerIds.length === 1 &&
          (occupant === "robber" || !pirateTypes || pirateTypes.length <= 1)
        ) {
          const singleTarget = chosenOption.targetPlayerIds[0];
          if (singleTarget) {
            if (occupant === "pirate") {
              const singleStealType = pirateTypes?.[0];
              dispatchMatchAction({
                type: "move_pirate",
                tileId,
                targetPlayerId: singleTarget,
                ...(singleStealType ? { stealType: singleStealType } : {})
              });
            } else {
              dispatchMatchAction({
                type: "move_robber",
                tileId,
                targetPlayerId: singleTarget
              });
            }
            clearTransientSelection();
            return;
          }
        }

        playSfx("ui_click");
        hudStore.setState({
          stealPrompt: {
            occupant,
            tileId,
            targetPlayerIds: [...chosenOption.targetPlayerIds],
            ...(pirateTypes ? { pirateStealTypes: [...pirateTypes] } : {})
          }
        });
      }
    },

    onClickPirateFrame(_screenX: number, _screenY: number): void {
      const snapshot = matchStore.getState().snapshot;
      if (!snapshot || snapshot.phase === "game_over" || snapshot.phase === "room") {
        return;
      }
      const moves = snapshot.allowedMoves;
      if (
        moves.pendingDiscardCount === 0 &&
        moves.pirateMoveOptions.some((opt) => opt.tileId === PIRATE_FRAME_TILE_ID)
      ) {
        dispatchMatchAction({ type: "move_pirate", tileId: PIRATE_FRAME_TILE_ID });
        clearTransientSelection();
      }
    },

    onHoverTarget(target, screenX, screenY): void {
      hudStore.setState({
        hoveredTarget: target ? { ...target, screenX, screenY } : null
      });
    }
  };
}

function HoverTooltip({ snapshot }: { snapshot: MatchSnapshot }): ReactElement | null {
  const { t } = useI18n();
  const hovered = useStore(hudStore, (s) => s.hoveredTarget);
  if (!hovered) {
    return null;
  }

  let label: string | null = null;

  if (hovered.kind === "pirate_frame") {
    if (snapshot.allowedMoves.pirateMoveOptions.some((o) => o.tileId === PIRATE_FRAME_TILE_ID)) {
      label = t("prompts.robber.moveToFrame");
    }
  } else if (hovered.kind === "vertex") {
    const site =
      (snapshot.board.sites ?? []).find(
        (entry) =>
          entry.vertexId === hovered.id ||
          (entry.type === "wonder" && (entry.markerVertexIds?.includes(hovered.id) ?? false))
      ) ?? null;
    if (site?.type === "wonder") {
      label = `${t(`wonders.${site.wonderId}.name`)} (${site.progress}/${site.maxProgress ?? 4})`;
    } else if (site?.type === "fortress") {
      label = site.captured
        ? `${t("prompts.fortress.title")} — ${t("wonders.completed")}`
        : `${t("prompts.fortress.title")} (${site.pirateLairCount}/3)`;
    } else if (site?.type === "village") {
      label = `${t("resources.cloth")} (${site.clothSupply}/${site.initialClothSupply}) · #${site.numberToken}`;
    }
  }

  if (!label) {
    return null;
  }

  return (
    <div
      className="hex-hover-pill hex-surface-wood"
      style={{ left: hovered.screenX, top: hovered.screenY }}
      aria-hidden="true"
    >
      {label}
    </div>
  );
}

export function MatchHud({ snapshot, onLeaveMatch }: MatchHudProps): ReactElement {
  const snapshotRef = useRef<MatchSnapshot>(snapshot);
  snapshotRef.current = snapshot;

  const prevVersionRef = useRef<number>(snapshot.version);
  const prevTurnKeyRef = useRef<string>(
    `${snapshot.turn}:${snapshot.phase}:${snapshot.currentPlayerId}`
  );
  const lastTurnStartSfxAtRef = useRef<number>(0);
  const lastErrorIdRef = useRef<number>(0);

  // 1. Subscribe match events -> tactile Web Audio SFX
  useEffect(() => {
    return subscribeMatchEvents((event) => {
      const viewerId = snapshotRef.current.you;
      if (
        (event.type === "turn_ended" && event.payload.nextPlayerId === viewerId) ||
        (event.type === "special_build_started" && event.payload.builderPlayerId === viewerId) ||
        (event.type === "paired_player_started" && event.payload.secondaryPlayerId === viewerId) ||
        event.type === "match_started"
      ) {
        lastTurnStartSfxAtRef.current = Date.now();
      }
      playEventSfx(event, viewerId);
    });
  }, []);

  // 2. Play error SFX whenever a fresh match error arrives
  const errorNoticeId = useStore(matchStore, (s) => s.errorNotice?.id ?? 0);
  useEffect(() => {
    if (errorNoticeId > 0 && errorNoticeId !== lastErrorIdRef.current) {
      lastErrorIdRef.current = errorNoticeId;
      playSfx("error");
    }
  }, [errorNoticeId]);

  // 3. Play turn_start horn when active turn transitions to this player
  useEffect(() => {
    const turnKey = `${snapshot.turn}:${snapshot.phase}:${snapshot.currentPlayerId}`;
    if (turnKey === prevTurnKeyRef.current) {
      return;
    }
    const prevKey = prevTurnKeyRef.current;
    prevTurnKeyRef.current = turnKey;

    const wasAlreadyYou = prevKey.endsWith(`:${snapshot.you}`);
    const isNowYou = snapshot.currentPlayerId === snapshot.you;
    if (
      isNowYou &&
      !wasAlreadyYou &&
      snapshot.phase !== "game_over" &&
      snapshot.phase !== "room" &&
      Date.now() - lastTurnStartSfxAtRef.current > 600
    ) {
      lastTurnStartSfxAtRef.current = Date.now();
      playSfx("turn_start");
    }
  }, [snapshot.turn, snapshot.phase, snapshot.currentPlayerId, snapshot.you]);

  // 4. Clear transient build tool & prompts cleanly whenever snapshot.version advances
  useEffect(() => {
    const versionChanged = snapshot.version !== prevVersionRef.current;
    if (versionChanged) {
      prevVersionRef.current = snapshot.version;
      clearTransientSelection();
    }

    // Auto-arm harbor token placement in Forgotten Tribe when a token must be placed
    const moves = snapshot.allowedMoves;
    const me = snapshot.players.find((p) => p.id === snapshot.you);
    const firstToken = me?.harborTokens?.[0] ?? null;
    if (
      firstToken &&
      (moves.placeablePortEdgeIds.length > 0 || moves.placeablePortVertexIds.length > 0) &&
      (versionChanged || hudStore.getState().activeTool === "none")
    ) {
      hudStore.setState({
        activeTool: "port_token",
        selectedPortTokenType: firstToken
      });
    }
  }, [snapshot.version, snapshot.allowedMoves, snapshot.players, snapshot.you]);

  // 5. Global tactile keyboard shortcuts (1-6, T, Space, C, Esc)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (isEditableEventTarget(event.target)) {
        return;
      }

      const snap = snapshotRef.current;
      if (snap.phase === "game_over" || snap.phase === "room") {
        return;
      }

      const hud = hudStore.getState();
      const moves = snap.allowedMoves;
      const isSeafarers = snap.gameConfig.rulesFamily === "seafarers";
      const hasBlockingModal =
        moves.goldResourceChoiceCount > 0 ||
        moves.pendingDiscardCount > 0 ||
        hud.stealPrompt !== null ||
        moves.pirateStealTargetPlayerIds.length > 0 ||
        hud.openPanel === "dev_year_of_plenty" ||
        hud.openPanel === "dev_monopoly";

      if (event.key === "Escape") {
        if (hud.coastalPrompt || hud.stealPrompt || hud.activeTool !== "none") {
          playSfx("ui_click");
          clearTransientSelection();
          return;
        }
        if (hud.openPanel !== "none") {
          playSfx("ui_click");
          setOpenPanel("none");
        }
        return;
      }

      if (hasBlockingModal) {
        return;
      }

      const lower = event.key.toLowerCase();

      // When any modal/drawer/popover is open, only allow Escape (above) or 't' to close Trade
      if (hud.openPanel !== "none") {
        if (lower === "t" && hud.openPanel === "trade") {
          playSfx("ui_click");
          setOpenPanel("none");
        }
        return;
      }

      if (lower === "c") {
        playSfx("ui_click");
        const curr = settingsStore.getState().cameraPreset;
        const idx = CAMERA_CYCLE.indexOf(curr);
        const next = CAMERA_CYCLE[(idx + 1) % CAMERA_CYCLE.length] ?? "isometric";
        updateSettings({ cameraPreset: next });
        requestCamera({ preset: next });
        return;
      }

      if (snap.phase === "scenario_setup") {
        return;
      }

      if (event.key === "1" && canPlayerAfford(snap, "road") && moves.roadEdgeIds.length > 0) {
        playSfx("ui_click");
        setBuildTool("road");
        return;
      }

      if (
        event.key === "2" &&
        isSeafarers &&
        canPlayerAfford(snap, "ship") &&
        moves.shipEdgeIds.length > 0
      ) {
        playSfx("ui_click");
        setBuildTool("ship");
        return;
      }

      if (event.key === "3" && isSeafarers && moves.movableShipEdgeIds.length > 0) {
        playSfx("ui_click");
        setBuildTool("move_ship");
        return;
      }

      if (
        event.key === "4" &&
        canPlayerAfford(snap, "settlement") &&
        moves.settlementVertexIds.length > 0
      ) {
        playSfx("ui_click");
        setBuildTool("settlement");
        return;
      }

      if (event.key === "5" && canPlayerAfford(snap, "city") && moves.cityVertexIds.length > 0) {
        playSfx("ui_click");
        setBuildTool("city");
        return;
      }

      if (
        event.key === "6" &&
        moves.canBuyDevelopmentCard &&
        matchStore.getState().pendingActionType === null
      ) {
        playSfx("ui_click");
        dispatchMatchAction({ type: "buy_development_card" });
        return;
      }

      if (lower === "t" && (moves.canCreateTradeOffer || moves.canMaritimeTrade)) {
        playSfx("ui_click");
        setOpenPanel("trade");
        return;
      }

      if (lower === "e" && moves.canEndTurn && matchStore.getState().pendingActionType === null) {
        playSfx("ui_click");
        dispatchMatchAction({ type: "end_turn" });
        return;
      }

      if (event.code === "Space" || event.key === " ") {
        if (isInteractiveActivationTarget(event.target)) {
          return;
        }
        if (matchStore.getState().pendingActionType !== null) {
          return;
        }
        if (moves.canRoll) {
          event.preventDefault();
          playSfx("dice_roll");
          dispatchMatchAction({ type: "roll_dice" });
          return;
        }
        if (moves.canEndTurn) {
          event.preventDefault();
          playSfx("ui_click");
          dispatchMatchAction({ type: "end_turn" });
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  return (
    <div className="hex-hud-root">
      <TopCrestBar snapshot={snapshot} onLeaveMatch={onLeaveMatch} />
      <PlayerMedallions snapshot={snapshot} />
      <EventTicker snapshot={snapshot} />
      <HandAndBuildDock snapshot={snapshot} />
      <TradePopover snapshot={snapshot} />
      <ScenarioDrawer snapshot={snapshot} />
      <BlockingPrompts snapshot={snapshot} />
      <HoverTooltip snapshot={snapshot} />
    </div>
  );
}
