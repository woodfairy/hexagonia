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
import { playSfx } from "../../audio/soundEngine";
import type { SceneInteractionCallbacks } from "../../scene/artSpec";
import { clearTransientSelection, hudStore, type HudState } from "../../state/hudStore";
import { dispatchMatchAction, matchStore } from "../../state/matchStore";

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

export function canPlayerAfford(snapshot: MatchSnapshot, costKey: BuildCostKey): boolean {
  const me = snapshot.players.find((player) => player.id === snapshot.you);
  return me?.resources ? hasResources(me.resources, BUILD_COSTS[costKey]) : false;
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
      const prev = hudStore.getState().hoveredTarget;
      if (!target || (target.kind !== "pirate_frame" && target.kind !== "vertex")) {
        if (prev !== null) {
          hudStore.setState({ hoveredTarget: null });
        }
        return;
      }
      if (target.kind === "vertex") {
        const snapshot = matchStore.getState().snapshot;
        const hasTooltipSite = Boolean(
          snapshot?.board.sites?.some(
            (entry) =>
              entry.vertexId === target.id ||
              (entry.type === "wonder" && (entry.markerVertexIds?.includes(target.id) ?? false))
          )
        );
        if (!hasTooltipSite) {
          if (prev !== null) {
            hudStore.setState({ hoveredTarget: null });
          }
          return;
        }
      }
      hudStore.setState({
        hoveredTarget: { ...target, screenX, screenY }
      });
    }
  };
}
