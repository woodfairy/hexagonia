import { describe, expect, it } from "vitest";
import {
  PIRATE_FRAME_TILE_ID,
  PLAYER_COLORS,
  SCENARIO_CATALOG,
  SCENARIO_IDS,
  createEmptyResourceMap,
  createGameConfig,
  getScenarioAllowedLayoutModes,
  getScenarioCatalogEntry,
  totalResources,
  type BoardSiteView,
  type EdgeView,
  type LayoutMode,
  type PortType,
  type Resource,
  type ScenarioId,
  type TileView,
  type VertexView
} from "@hexagonia/shared";
import {
  applyAction,
  createMatchState,
  createSnapshot,
  type GameState
} from "../src/engine";
import { SeededRandom } from "../src/random";
import {
  getSeafarersInitialPlacements,
  getSeafarersPirateFleetPathCoords,
  getSeafarersPirateSafeHexCoord
} from "../src/seafarersBoard";

const VALID_SEAFARERS_HEX_COUNTS = new Set([35, 37, 41, 42, 44, 49, 51, 56, 58, 63, 65]);
const SEAFARERS_SCENARIO_IDS = SCENARIO_IDS.filter(
  (scenarioId) => SCENARIO_CATALOG[scenarioId].rulesFamily === "seafarers"
);

function createPlayers(count: number) {
  const names = ["Alice", "Bob", "Cara", "Dino", "Ella", "Finn"];
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    username: names[index] ?? `Player${index + 1}`,
    color: PLAYER_COLORS[index]!,
    seatIndex: index
  }));
}

function createScenarioMatch(
  scenarioId: ScenarioId,
  options?: {
    seed?: string;
    playerCount?: number;
    boardSize?: "standard" | "extended";
    layoutMode?: LayoutMode;
    turnRule?: "standard" | "paired_players" | "special_build_phase";
    newWorldScenarioSetupEnabled?: boolean;
    friendlyRobber?: boolean;
    victoryPointsToWin?: number;
  }
): GameState {
  const entry = getScenarioCatalogEntry(scenarioId);
  const playerCount = options?.playerCount ?? entry.playerCounts[0] ?? 3;
  const boardSize =
    options?.boardSize ??
    (playerCount >= 5 ? "extended" : entry.defaultBoardSize);
  const allowedModes = getScenarioAllowedLayoutModes(scenarioId, playerCount);
  const layoutMode =
    options?.layoutMode ??
    (allowedModes.includes(entry.defaultLayoutMode)
      ? entry.defaultLayoutMode
      : allowedModes[0]!);

  return createMatchState({
    matchId: `match-${scenarioId}-${playerCount}-${layoutMode}-${options?.seed ?? "seed"}`,
    roomId: "room-1",
    seed: options?.seed ?? `seed-${scenarioId}-${playerCount}-${layoutMode}`,
    gameConfig: createGameConfig({
      rulesFamily: entry.rulesFamily,
      scenarioId,
      layoutMode,
      boardSize,
      turnRule: options?.turnRule ?? (playerCount >= 5 && entry.rulesFamily === "seafarers" ? "paired_players" : "standard"),
      scenarioOptions: {
        ...(options?.victoryPointsToWin !== undefined
          ? { victoryPointsToWin: options.victoryPointsToWin }
          : { victoryPointsToWin: entry.defaultVictoryPointsToWin }),
        newWorldScenarioSetupEnabled: options?.newWorldScenarioSetupEnabled ?? false,
        friendlyRobber: options?.friendlyRobber ?? false
      },
      startingPlayer: {
        mode: "manual",
        seatIndex: 0
      }
    }),
    players: createPlayers(playerCount)
  });
}

function prepareTurnState(
  state: GameState,
  playerId: string,
  phase: "turn_roll" | "turn_action" | "special_build" | "paired_player_action",
  turn = 4
): void {
  state.phase = phase;
  state.previousPhase = null;
  state.setupState = null;
  state.robberState = null;
  state.pendingDevelopmentEffect = null;
  state.pendingGoldSelections = [];
  state.pendingRollResolution = null;
  state.tradeOffers = [];
  state.turn = turn;
  state.dice = phase === "turn_roll" ? null : [3, 4];
  const playerIndex = state.players.findIndex((player) => player.id === playerId);
  state.currentPlayerIndex = playerIndex;
  state.turnContext.primaryPlayerIndex = playerIndex;
  state.turnContext.specialBuildQueue = [];
  for (const player of state.players) {
    player.hasPlayedDevelopmentCardThisTurn = false;
    player.hasMovedShipThisTurn = false;
  }
}

function completeSetup(
  initialState: GameState,
  pickSettlement?: (
    state: GameState,
    playerId: string,
    legalVertexIds: string[],
    stepIndex: number
  ) => string
): GameState {
  let state = initialState;
  let guard = 0;
  while (state.phase === "setup_forward" || state.phase === "setup_reverse") {
    guard += 1;
    if (guard > 200) {
      throw new Error(`Setup did not complete within 200 actions for ${state.gameConfig.scenarioId}.`);
    }

    const activeGold = state.pendingGoldSelections[0];
    if (activeGold) {
      state = applyAction(state, activeGold.playerId, {
        type: "choose_gold_resource",
        resources: Array.from({ length: activeGold.count }, () => "grain" as const)
      });
      continue;
    }

    const currentPlayerId = state.players[state.currentPlayerIndex]!.id;
    const snap = createSnapshot(state, currentPlayerId);
    if (snap.allowedMoves.initialSettlementVertexIds.length > 0) {
      const chosenVertexId = pickSettlement
        ? pickSettlement(
            state,
            currentPlayerId,
            snap.allowedMoves.initialSettlementVertexIds,
            state.setupState?.stepIndex ?? 0
          )
        : snap.allowedMoves.initialSettlementVertexIds[0]!;
      state = applyAction(state, currentPlayerId, {
        type: "place_initial_settlement",
        vertexId: chosenVertexId
      });
      continue;
    }

    const routeOption = snap.allowedMoves.initialRouteOptions[0]!;
    state = applyAction(state, currentPlayerId, {
      type: "place_initial_road",
      edgeId: routeOption.edgeId,
      routeType: routeOption.routeType
    });
  }
  return state;
}

function placeBuildingDirect(
  state: GameState,
  playerId: string,
  vertexId: string,
  type: "settlement" | "city" = "settlement"
): void {
  const player = state.players.find((entry) => entry.id === playerId)!;
  const vertex = state.board.vertices.find((entry) => entry.id === vertexId)!;
  vertex.building = {
    ownerId: player.id,
    color: player.color,
    type
  };
  if (type === "settlement") {
    if (!player.settlements.includes(vertexId)) {
      player.settlements.push(vertexId);
    }
    player.cities = player.cities.filter((id) => id !== vertexId);
  } else {
    if (!player.cities.includes(vertexId)) {
      player.cities.push(vertexId);
    }
    player.settlements = player.settlements.filter((id) => id !== vertexId);
  }
}

function placeRouteDirect(
  state: GameState,
  playerId: string,
  edgeId: string,
  routeType: "road" | "ship" | "warship",
  placedOnTurn = 1
): void {
  const player = state.players.find((entry) => entry.id === playerId)!;
  const edge = state.board.edges.find((entry) => entry.id === edgeId)!;
  edge.ownerId = player.id;
  edge.color = player.color;
  edge.routeType = routeType;
  edge.placedOnTurn = placedOnTurn;
  if (routeType === "road" && !player.roads.includes(edgeId)) {
    player.roads.push(edgeId);
  } else if (routeType === "ship" && !player.ships.includes(edgeId)) {
    player.ships.push(edgeId);
  } else if (routeType === "warship" && !player.warships.includes(edgeId)) {
    player.warships.push(edgeId);
  }
}

function attachRouteToVertex(state: GameState, playerId: string, vertexId: string): string {
  const vertex = getVertexById(state, vertexId);
  const edge =
    vertex.edgeIds
      .map((id) => getEdgeById(state, id))
      .find((candidate) => !candidate.ownerId && (candidate.roadAllowed || candidate.shipAllowed)) ??
    vertex.edgeIds.map((id) => getEdgeById(state, id)).find((candidate) => !candidate.ownerId) ??
    getEdgeById(state, vertex.edgeIds[0]!);
  placeRouteDirect(state, playerId, edge.id, edge.roadAllowed ? "road" : "ship", 1);
  return edge.id;
}

function getTileById(state: GameState, tileId: string): TileView {
  const tile = state.board.tiles.find((entry) => entry.id === tileId);
  if (!tile) {
    throw new Error(`Missing tile ${tileId}`);
  }
  return tile;
}

function getVertexById(state: GameState, vertexId: string): VertexView {
  const vertex = state.board.vertices.find((entry) => entry.id === vertexId);
  if (!vertex) {
    throw new Error(`Missing vertex ${vertexId}`);
  }
  return vertex;
}

function getEdgeById(state: GameState, edgeId: string): EdgeView {
  const edge = state.board.edges.find((entry) => entry.id === edgeId);
  if (!edge) {
    throw new Error(`Missing edge ${edgeId}`);
  }
  return edge;
}

function getOtherVertexId(edge: EdgeView, vertexId: string): string {
  return edge.vertexIds[0] === vertexId ? edge.vertexIds[1] : edge.vertexIds[0];
}

function isVisibleLandTile(tile: TileView): boolean {
  return tile.terrain !== "sea" && tile.kind !== "sea" && !tile.hidden;
}

function findRandomStateForTotal(total: number): string {
  for (let candidate = 1; candidate < 100_000; candidate += 1) {
    const seed = `scenario-roll-${candidate}`;
    const rng = new SeededRandom(seed);
    if (rng.nextInt(1, 6) + rng.nextInt(1, 6) === total) {
      return seed;
    }
  }
  throw new Error(`Could not find RNG state for total ${total}.`);
}

function findRandomStateForDice(dieA: number, dieB: number): string {
  for (let candidate = 1; candidate < 200_000; candidate += 1) {
    const seed = `scenario-dice-${candidate}`;
    const rng = new SeededRandom(seed);
    if (rng.nextInt(1, 6) === dieA && rng.nextInt(1, 6) === dieB) {
      return seed;
    }
  }
  throw new Error(`Could not find RNG state for dice [${dieA}, ${dieB}].`);
}

function findRandomStateForSingleDie(target: number): string {
  for (let candidate = 1; candidate < 50_000; candidate += 1) {
    const seed = `scenario-die-${candidate}`;
    const rng = new SeededRandom(seed);
    if (rng.nextInt(1, 6) === target) {
      return seed;
    }
  }
  throw new Error(`Could not find RNG state for single die ${target}.`);
}

function getIslandsSummary(state: GameState) {
  const stats = new Map<string, { id: string; tileIds: string[]; centroidX: number; centroidY: number }>();
  for (const tile of state.board.tiles) {
    if (!isVisibleLandTile(tile)) {
      continue;
    }
    const islandId =
      tile.vertexIds
        .map((vertexId) => getVertexById(state, vertexId).islandId)
        .find((value): value is string => !!value) ?? null;
    if (!islandId) {
      continue;
    }
    const current = stats.get(islandId) ?? { id: islandId, tileIds: [], centroidX: 0, centroidY: 0 };
    current.tileIds.push(tile.id);
    current.centroidX += tile.x;
    current.centroidY += tile.y;
    stats.set(islandId, current);
  }
  return [...stats.values()]
    .map((entry) => ({
      id: entry.id,
      tileIds: entry.tileIds,
      size: entry.tileIds.length,
      centroidX: entry.centroidX / Math.max(1, entry.tileIds.length),
      centroidY: entry.centroidY / Math.max(1, entry.tileIds.length)
    }))
    .sort((left, right) => right.size - left.size || right.centroidY - left.centroidY || right.centroidX - left.centroidX);
}

function findShortestShipPath(
  state: GameState,
  startVertexIds: readonly string[],
  targetVertexId: string,
  blockedVertexIds = new Set<string>()
): { edgeIds: string[]; vertexIds: string[] } | null {
  const visited = new Set<string>();
  const parent = new Map<string, { prevVertexId: string; edgeId: string }>();
  const queue: string[] = [];

  for (const startId of startVertexIds) {
    if (blockedVertexIds.has(startId)) {
      continue;
    }
    visited.add(startId);
    queue.push(startId);
  }

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (currentId === targetVertexId) {
      const edgeIds: string[] = [];
      const vertexIds: string[] = [currentId];
      let cursor = currentId;
      while (parent.has(cursor)) {
        const step = parent.get(cursor)!;
        edgeIds.push(step.edgeId);
        vertexIds.push(step.prevVertexId);
        cursor = step.prevVertexId;
      }
      return {
        edgeIds: edgeIds.reverse(),
        vertexIds: vertexIds.reverse()
      };
    }

    const currentVertex = getVertexById(state, currentId);
    for (const edgeId of currentVertex.edgeIds) {
      const edge = getEdgeById(state, edgeId);
      if (edge.shipAllowed !== true) {
        continue;
      }
      const nextId = getOtherVertexId(edge, currentId);
      if (visited.has(nextId)) {
        continue;
      }
      if (nextId !== targetVertexId && blockedVertexIds.has(nextId)) {
        continue;
      }
      visited.add(nextId);
      parent.set(nextId, { prevVertexId: currentId, edgeId });
      queue.push(nextId);
    }
  }

  return null;
}

function findOpenLandVerticesOnRegion(
  state: GameState,
  predicate: (vertex: VertexView) => boolean,
  count: number
): VertexView[] {
  const chosen: VertexView[] = [];
  for (const vertex of state.board.vertices) {
    if (vertex.building || !predicate(vertex)) {
      continue;
    }
    if (vertex.adjacentVertexIds.some((adjId) => !!getVertexById(state, adjId).building)) {
      continue;
    }
    if (chosen.some((existing) => existing.adjacentVertexIds.includes(vertex.id))) {
      continue;
    }
    chosen.push(vertex);
    if (chosen.length >= count) {
      break;
    }
  }
  return chosen;
}

function findLinearRoutePath(
  state: GameState,
  length: number,
  filterEdge: (edge: EdgeView) => boolean,
  startVertexId?: string
): string[] {
  const extend = (
    currentVertexId: string,
    usedEdges: Set<string>,
    usedVertices: Set<string>,
    path: string[]
  ): string[] | null => {
    if (path.length === length) {
      return path;
    }
    const vertex = getVertexById(state, currentVertexId);
    for (const edgeId of vertex.edgeIds) {
      if (usedEdges.has(edgeId)) {
        continue;
      }
      const edge = getEdgeById(state, edgeId);
      if (!filterEdge(edge)) {
        continue;
      }
      const nextVertexId = getOtherVertexId(edge, currentVertexId);
      if (usedVertices.has(nextVertexId)) {
        continue;
      }
      usedEdges.add(edgeId);
      usedVertices.add(nextVertexId);
      path.push(edgeId);
      const found = extend(nextVertexId, usedEdges, usedVertices, path);
      if (found) {
        return found;
      }
      path.pop();
      usedVertices.delete(nextVertexId);
      usedEdges.delete(edgeId);
    }
    return null;
  };

  if (startVertexId) {
    const found = extend(startVertexId, new Set(), new Set([startVertexId]), []);
    if (found) {
      return found;
    }
    throw new Error(`Could not find route path of length ${length} from ${startVertexId}.`);
  }

  for (const edge of state.board.edges) {
    if (!filterEdge(edge)) {
      continue;
    }
    const found = extend(
      edge.vertexIds[1],
      new Set([edge.id]),
      new Set([edge.vertexIds[0], edge.vertexIds[1]]),
      [edge.id]
    );
    if (found) {
      return found;
    }
  }

  throw new Error(`Could not find linear route path of length ${length}.`);
}

function boardSignature(state: GameState): string {
  const tileSig = state.board.tiles
    .map((tile) => `${tile.q}:${tile.r}:${tile.terrain ?? "fog"}:${tile.token ?? "-"}:${tile.hidden ? "H" : "V"}`)
    .join("|");
  const portSig = state.board.ports
    .map((port) => `${port.edgeId}:${port.type}`)
    .join("|");
  const fogSig =
    state.scenarioState?.type === "fog_islands"
      ? `${(state.scenarioState.hiddenTerrainStack ?? []).join(",")}/${(state.scenarioState.hiddenTokenStack ?? []).join(",")}`
      : "";
  return `${tileSig}#${portSig}#${fogSig}`;
}

describe("complete 9-scenario + base matrix invariants", () => {
  it("generates valid boards with zero crashes across all 9 Seafarers scenarios, player counts, and layout modes", () => {
    expect(SEAFARERS_SCENARIO_IDS).toHaveLength(10);

    for (const scenarioId of SEAFARERS_SCENARIO_IDS) {
      const entry = getScenarioCatalogEntry(scenarioId);
      for (const playerCount of entry.playerCounts) {
        const allowedModes = getScenarioAllowedLayoutModes(scenarioId, playerCount);
        expect(allowedModes.length).toBeGreaterThan(0);

        for (const layoutMode of allowedModes) {
          const state = createScenarioMatch(scenarioId, {
            seed: `matrix-${scenarioId}-${playerCount}-${layoutMode}`,
            playerCount,
            layoutMode
          });
          const snapshot = createSnapshot(state, "p1");

          expect(snapshot.allowedMoves.initialSettlementVertexIds.length).toBeGreaterThan(0);
          expect(VALID_SEAFARERS_HEX_COUNTS.has(state.board.tiles.length)).toBe(true);

          const seaTiles = state.board.tiles.filter((tile) => tile.terrain === "sea" && !tile.hidden);
          const visibleLandTiles = state.board.tiles.filter(isVisibleLandTile);
          const hiddenFogTiles = state.board.tiles.filter((tile) => tile.kind === "fog" && tile.hidden);
          const goldTiles = state.board.tiles.filter((tile) => tile.terrain === "gold" && !tile.hidden);

          expect(seaTiles.length).toBeGreaterThan(0);
          expect(visibleLandTiles.length).toBeGreaterThan(0);

          // Robber invariant: at most 1 robber, always on visible non-sea land (never sea or hidden fog)
          const robberTiles = state.board.tiles.filter((tile) => tile.robber);
          expect(robberTiles.length).toBeLessThanOrEqual(1);
          for (const robberTile of robberTiles) {
            expect(robberTile.terrain).not.toBe("sea");
            expect(robberTile.kind).not.toBe("sea");
            expect(robberTile.hidden).not.toBe(true);
          }

          // Pirate invariant: at most 1 pirate on board, always on visible sea
          const pirateTiles = state.board.tiles.filter((tile) => tile.occupant === "pirate");
          expect(pirateTiles.length).toBeLessThanOrEqual(1);
          for (const pirateTile of pirateTiles) {
            expect(pirateTile.terrain).toBe("sea");
            expect(pirateTile.hidden).not.toBe(true);
          }

          // Token invariant: sea & desert have null token; visible resource/gold have valid 2..12 token
          // (only Forgotten Tribe outer islands, Cloth for Catan central village hexes, and 3-4p Pirate Islands western unnumbered hexes allow null-token land tiles)
          const allowsUnnumberedLand =
            scenarioId === "seafarers.forgotten_tribe" ||
            scenarioId === "seafarers.cloth_for_catan" ||
            (scenarioId === "seafarers.pirate_islands" && playerCount <= 4);
          let numberedLandCount = 0;
          for (const tile of state.board.tiles) {
            if (tile.terrain === "sea" || tile.terrain === "desert" || tile.hidden) {
              expect(tile.token).toBeNull();
            } else if (tile.token !== null) {
              numberedLandCount += 1;
              expect(tile.token).toBeGreaterThanOrEqual(2);
              expect(tile.token).toBeLessThanOrEqual(12);
              expect(tile.token).not.toBe(7);
            } else {
              expect(allowsUnnumberedLand).toBe(true);
            }
          }
          expect(numberedLandCount).toBeGreaterThan(0);

          // Red-number adjacency invariant on official_variable boards
          // (2025 PDF p. 9 explicitly permits adjacent 6/8 on Fog Islands variable setup)
          if (layoutMode === "official_variable" && scenarioId !== "seafarers.fog_islands") {
            const tileById = new Map(state.board.tiles.map((tile) => [tile.id, tile]));
            for (const edge of state.board.edges) {
              if (edge.tileIds.length !== 2) {
                continue;
              }
              const left = tileById.get(edge.tileIds[0]!);
              const right = tileById.get(edge.tileIds[1]!);
              const leftRed = left?.token === 6 || left?.token === 8;
              const rightRed = right?.token === 6 || right?.token === 8;
              expect(leftRed && rightRed).toBe(false);
            }
          }

          // Port invariant: every port sits on a coastal edge touching at least 1 visible land tile
          for (const port of state.board.ports) {
            const edge = getEdgeById(state, port.edgeId);
            const touchesLand = edge.tileIds.some((tileId) => isVisibleLandTile(getTileById(state, tileId)));
            expect(touchesLand).toBe(true);
          }

          // Site & wonder marker invariants: every board-anchored marker/fortress/landing sits on land
          for (const site of state.board.sites) {
            if (site.type === "fortress" || site.type === "landing") {
              expect(getVertexById(state, site.vertexId).islandId).not.toBeNull();
            }
            if (site.type === "wonder") {
              const markerVertices = site.markerVertexIds?.length
                ? site.markerVertexIds
                : site.vertexId
                  ? [site.vertexId]
                  : [];
              for (const vertexId of markerVertices) {
                expect(getVertexById(state, vertexId).islandId).not.toBeNull();
              }
            }
          }
          for (const marker of state.board.scenarioMarkers) {
            if (marker.type === "wonder_block") {
              expect(getVertexById(state, marker.vertexId).islandId).not.toBeNull();
            }
          }

          // Scenario-specific board count invariants
          if (scenarioId === "seafarers.heading_for_new_shores" && playerCount >= 5) {
            const islands = getIslandsSummary(state);
            const mainIsland = islands[0]!;
            const smallIslandLandCount = islands.slice(1).reduce((sum, island) => sum + island.size, 0);
            expect(mainIsland.size).toBe(30);
            expect(smallIslandLandCount).toBe(10);
          }

          if (scenarioId === "seafarers.six_islands") {
            expect(goldTiles).toHaveLength(0);
          }

          if (scenarioId === "seafarers.fog_islands") {
            expect(hiddenFogTiles).toHaveLength(playerCount >= 5 ? 18 : 12);
            expect(state.board.scenarioMarkers.filter((m) => m.type === "island_reward")).toHaveLength(0);
          }

          if (scenarioId === "seafarers.forgotten_tribe") {
            expect(state.board.scenarioMarkers.filter((m) => m.type === "island_reward")).toHaveLength(0);
          }

          if (scenarioId === "seafarers.new_world") {
            if (playerCount <= 4) {
              expect(state.board.tiles).toHaveLength(42);
              expect(visibleLandTiles).toHaveLength(23);
              expect(seaTiles).toHaveLength(19);
              expect(state.board.ports).toHaveLength(10);
            } else {
              expect(state.board.tiles).toHaveLength(63);
              expect(visibleLandTiles).toHaveLength(42);
              expect(seaTiles).toHaveLength(21);
              expect(state.board.ports).toHaveLength(11);
            }
          }
        }
      }
    }
  });

  it("generates valid base.standard boards for 3, 4, 5, and 6 players", () => {
    for (const playerCount of [3, 4, 5, 6] as const) {
      const state = createScenarioMatch("base.standard", {
        seed: `base-matrix-${playerCount}`,
        playerCount,
        layoutMode: "official_variable"
      });
      expect(state.board.tiles).toHaveLength(playerCount >= 5 ? 30 : 19);
      expect(state.board.ports).toHaveLength(playerCount >= 5 ? 11 : 9);
      expect(state.board.tiles.filter((tile) => tile.robber)).toHaveLength(1);
    }
  });

  it("produces distinct randomized boards across seeds in official_variable mode (including Fog Islands 3p/4p/5-6p)", () => {
    for (const scenarioId of SEAFARERS_SCENARIO_IDS) {
      const entry = getScenarioCatalogEntry(scenarioId);
      const testCounts =
        scenarioId === "seafarers.fog_islands"
          ? [3, 4, 5]
          : [entry.playerCounts[0]!];

      for (const playerCount of testCounts) {
        const allowedModes = getScenarioAllowedLayoutModes(scenarioId, playerCount);
        if (!allowedModes.includes("official_variable")) {
          continue;
        }
        const signatures = new Set<string>();
        for (const seed of ["var-alpha", "var-beta", "var-gamma", "var-delta"]) {
          const state = createScenarioMatch(scenarioId, {
            seed,
            playerCount,
            layoutMode: "official_variable"
          });
          signatures.add(boardSignature(state));
        }
        expect(signatures.size).toBeGreaterThan(1);
      }
    }
  });
});

describe("Scenario 1: Heading for New Shores", () => {
  it("tracks multi-player +2 VP foreign island bonuses independently in claimedByPlayerIds and wins at 14 VP", () => {
    let state = createScenarioMatch("seafarers.heading_for_new_shores", {
      seed: "heading-rewards",
      playerCount: 4,
      layoutMode: "official_fixed"
    });
    state = completeSetup(state);

    const islands = getIslandsSummary(state);
    expect(islands.length).toBeGreaterThanOrEqual(2);
    const foreignIslandId = islands[1]!.id;
    const rewardMarker = state.board.scenarioMarkers.find(
      (marker) => marker.type === "island_reward" && marker.regionId === foreignIslandId
    );
    expect(rewardMarker).toBeDefined();

    const foreignVertices = findOpenLandVerticesOnRegion(
      state,
      (vertex) => vertex.islandId === foreignIslandId,
      3
    );
    expect(foreignVertices.length).toBeGreaterThanOrEqual(2);
    const [vP1First, vP2First, vP1Second] = foreignVertices;

    // P1 builds on foreign island -> +2 VP
    prepareTurnState(state, "p1", "turn_action", 5);
    placeRouteDirect(state, "p1", vP1First!.edgeIds[0]!, "road", 1);
    state.players[0]!.resources = { brick: 1, lumber: 1, grain: 1, wool: 1, ore: 0 };
    state = applyAction(state, "p1", { type: "build_settlement", vertexId: vP1First!.id });

    expect(state.players.find((p) => p.id === "p1")!.specialVictoryPoints).toBe(2);
    const markerAfterP1 = state.board.scenarioMarkers.find(
      (marker) => marker.type === "island_reward" && marker.regionId === foreignIslandId
    );
    if (markerAfterP1?.type === "island_reward") {
      expect(markerAfterP1.claimedByPlayerIds).toEqual(["p1"]);
      expect(markerAfterP1.claimedByPlayerId).toBe("p1");
    }

    // P2 builds on the SAME foreign island -> ALSO gets +2 VP!
    prepareTurnState(state, "p2", "turn_action", 6);
    placeRouteDirect(state, "p2", vP2First!.edgeIds[0]!, "road", 1);
    state.players.find((p) => p.id === "p2")!.resources = { brick: 1, lumber: 1, grain: 1, wool: 1, ore: 0 };
    state = applyAction(state, "p2", { type: "build_settlement", vertexId: vP2First!.id });

    expect(state.players.find((p) => p.id === "p2")!.specialVictoryPoints).toBe(2);
    const markerAfterP2 = state.board.scenarioMarkers.find(
      (marker) => marker.type === "island_reward" && marker.regionId === foreignIslandId
    );
    if (markerAfterP2?.type === "island_reward") {
      expect(markerAfterP2.claimedByPlayerIds).toEqual(["p1", "p2"]);
      expect(markerAfterP2.claimedByPlayerId).toBe("p2");
    }

    // Second settlement by P1 on the SAME foreign island grants 0 additional VP
    if (vP1Second) {
      prepareTurnState(state, "p1", "turn_action", 7);
      placeRouteDirect(state, "p1", vP1Second.edgeIds[0]!, "road", 1);
      state.players.find((p) => p.id === "p1")!.resources = { brick: 1, lumber: 1, grain: 1, wool: 1, ore: 0 };
      state = applyAction(state, "p1", { type: "build_settlement", vertexId: vP1Second.id });
      expect(state.players.find((p) => p.id === "p1")!.specialVictoryPoints).toBe(2);
    }

    // Reaches 14 VP victory (does NOT win at 13 VP, wins immediately at 14 VP)
    prepareTurnState(state, "p1", "turn_action", 8);
    const p1 = state.players.find((p) => p.id === "p1")!;
    const currentVP = createSnapshot(state, "p1").players.find((p) => p.id === "p1")!.totalVictoryPoints!;
    p1.specialVictoryPoints += 13 - currentVP;
    expect(createSnapshot(state, "p1").players.find((p) => p.id === "p1")!.totalVictoryPoints).toBe(13);

    // Build a city to move from 13 VP -> 14 VP
    const upgradeVertexId = p1.settlements[0]!;
    p1.resources = { brick: 0, lumber: 0, grain: 2, wool: 0, ore: 3 };
    const wonState = applyAction(state, "p1", { type: "build_city", vertexId: upgradeVertexId });
    expect(wonState.phase).toBe("game_over");
    expect(wonState.winnerId).toBe("p1");
  });
});

describe("Scenario 2: Four Islands & Six Islands", () => {
  it("allows starting on 1 or 2 islands, grants +2 VP per unexplored island, forbids 2/12 on forest/pasture, has 0 gold in Six Islands, and wins at 13 VP", () => {
    // 1. Four Islands: P1 starts on 2 different islands; P2 starts on 1 island
    let fourState = createScenarioMatch("seafarers.four_islands", {
      seed: "four-islands-rules",
      playerCount: 3,
      layoutMode: "official_variable"
    });

    // No 2 or 12 on forest (lumber) or pasture (wool)
    for (const tile of fourState.board.tiles) {
      if (tile.terrain === "lumber" || tile.terrain === "wool") {
        expect(tile.token).not.toBe(2);
        expect(tile.token).not.toBe(12);
      }
    }

    const islands = getIslandsSummary(fourState);
    expect(islands.length).toBeGreaterThanOrEqual(4);

    fourState = completeSetup(fourState, (s, playerId, legalVertexIds, stepIndex) => {
      if (playerId === "p1" && stepIndex === 0) {
        return legalVertexIds.find((id) => getVertexById(s, id).islandId === islands[0]!.id) ?? legalVertexIds[0]!;
      }
      if (playerId === "p1" && stepIndex === 1) {
        return legalVertexIds.find((id) => getVertexById(s, id).islandId === islands[1]!.id) ?? legalVertexIds[0]!;
      }
      if (playerId === "p2") {
        return legalVertexIds.find((id) => getVertexById(s, id).islandId === islands[2]!.id) ?? legalVertexIds[0]!;
      }
      return legalVertexIds[0]!;
    });

    const p1 = fourState.players.find((p) => p.id === "p1")!;
    const p2 = fourState.players.find((p) => p.id === "p2")!;
    expect(p1.homeRegionIds).toHaveLength(2);
    expect(p2.homeRegionIds).toHaveLength(1);

    // P1 settling on a 3rd unexplored island awards +2 VP
    const unexploredForP1 = islands.find((island) => !p1.homeRegionIds.includes(island.id))!;
    const targetVertex = findOpenLandVerticesOnRegion(
      fourState,
      (vertex) => vertex.islandId === unexploredForP1.id,
      1
    )[0]!;
    prepareTurnState(fourState, "p1", "turn_action", 5);
    placeRouteDirect(fourState, "p1", targetVertex.edgeIds[0]!, "road", 1);
    fourState.players.find((p) => p.id === "p1")!.resources = { brick: 1, lumber: 1, grain: 1, wool: 1, ore: 0 };
    fourState = applyAction(fourState, "p1", { type: "build_settlement", vertexId: targetVertex.id });
    expect(fourState.players.find((p) => p.id === "p1")!.specialVictoryPoints).toBe(2);

    // Reaches 13 VP victory
    const p1Win = fourState.players.find((p) => p.id === "p1")!;
    const currentVP = createSnapshot(fourState, "p1").players.find((p) => p.id === "p1")!.totalVictoryPoints!;
    p1Win.specialVictoryPoints += 12 - currentVP;
    p1Win.resources = { brick: 0, lumber: 0, grain: 2, wool: 0, ore: 3 };
    const wonFour = applyAction(fourState, "p1", { type: "build_city", vertexId: p1Win.settlements[0]! });
    expect(wonFour.phase).toBe("game_over");
    expect(wonFour.winnerId).toBe("p1");

    // 2. Six Islands: 0 gold in both modes; variable setup forbids 2/12 on forest/pasture (fixed map prints robber on pasture 12)
    for (const layoutMode of ["official_fixed", "official_variable"] as const) {
      const sixState = createScenarioMatch("seafarers.six_islands", {
        seed: `six-islands-${layoutMode}`,
        playerCount: 5,
        layoutMode
      });
      expect(sixState.board.tiles.filter((tile) => tile.terrain === "gold")).toHaveLength(0);
      if (layoutMode === "official_variable") {
        for (const tile of sixState.board.tiles) {
          if (tile.terrain === "lumber" || tile.terrain === "wool") {
            expect(tile.token).not.toBe(2);
            expect(tile.token).not.toBe(12);
          }
        }
      }
    }
  });
});

describe("Scenario 3: Fog Islands", () => {
  it("allows starting on 2 different visible islands, grants NO +2 VP island bonus, reveals fog tiles, and wins at 12 VP", () => {
    let state = createScenarioMatch("seafarers.fog_islands", {
      seed: "fog-deep-test",
      playerCount: 4,
      layoutMode: "official_fixed"
    });
    const visibleIslands = getIslandsSummary(state);
    expect(visibleIslands.length).toBeGreaterThanOrEqual(2);

    // P1 places 1st settlement on island 0 and 2nd settlement on island 1
    state = completeSetup(state, (s, playerId, legalVertexIds, stepIndex) => {
      if (playerId === "p1" && stepIndex === 0) {
        return legalVertexIds.find((id) => getVertexById(s, id).islandId === visibleIslands[0]!.id)!;
      }
      if (playerId === "p1" && stepIndex === 1) {
        return legalVertexIds.find((id) => getVertexById(s, id).islandId === visibleIslands[1]!.id)!;
      }
      return legalVertexIds[0]!;
    });

    const p1AfterSetup = state.players.find((p) => p.id === "p1")!;
    expect(p1AfterSetup.homeIslandIds).toHaveLength(2);

    // Discover a fog tile by building a ship touching it
    prepareTurnState(state, "p1", "turn_action", 4);
    const hiddenFogTileIds = new Set(
      state.board.tiles.filter((tile) => tile.kind === "fog" && tile.hidden).map((tile) => tile.id)
    );
    let fogTouchingEdge: EdgeView | null = null;
    let approachEdge: EdgeView | null = null;
    for (const candidate of state.board.edges) {
      if (!candidate.shipAllowed || candidate.blockedByPirate || candidate.ownerId) {
        continue;
      }
      const touchesFog =
        candidate.tileIds.some((tileId) => hiddenFogTileIds.has(tileId)) ||
        candidate.vertexIds.some((vId) =>
          getVertexById(state, vId).tileIds.some((tileId) => hiddenFogTileIds.has(tileId))
        );
      if (!touchesFog) {
        continue;
      }
      for (const endpointId of candidate.vertexIds) {
        const endpoint = getVertexById(state, endpointId);
        if (endpoint.building && endpoint.building.ownerId !== "p1") {
          continue;
        }
        const entryEdge = endpoint.edgeIds
          .map((id) => getEdgeById(state, id))
          .find(
            (edge) =>
              edge.id !== candidate.id &&
              edge.shipAllowed &&
              !edge.ownerId &&
              !edge.blockedByPirate
          );
        if (entryEdge) {
          fogTouchingEdge = candidate;
          approachEdge = entryEdge;
          break;
        }
      }
      if (fogTouchingEdge && approachEdge) {
        break;
      }
    }
    expect(fogTouchingEdge).not.toBeNull();
    expect(approachEdge).not.toBeNull();

    if (state.scenarioState?.type === "fog_islands" && state.scenarioState.hiddenTerrainStack && state.scenarioState.hiddenTokenStack) {
      state.scenarioState.hiddenTerrainStack[0] = "brick";
      state.scenarioState.hiddenTokenStack[0] = 5;
    }
    placeRouteDirect(state, "p1", approachEdge!.id, "ship", 1);
    const brickBefore = state.players.find((p) => p.id === "p1")!.resources.brick;
    state.players.find((p) => p.id === "p1")!.resources.lumber += 1;
    state.players.find((p) => p.id === "p1")!.resources.wool += 1;

    state = applyAction(state, "p1", { type: "build_ship", edgeId: fogTouchingEdge!.id });
    const revealedEvents = state.eventLog.filter((event) => event.type === "fog_tile_revealed");
    expect(revealedEvents.length).toBeGreaterThanOrEqual(1);
    expect(state.players.find((p) => p.id === "p1")!.resources.brick).toBeGreaterThanOrEqual(brickBefore + 1);

    // Building a settlement on the newly revealed fog land grants NO island-settlement VP bonus!
    const revealedLandTile = state.board.tiles.find(
      (tile) =>
        tile.discovered &&
        tile.terrain === "brick" &&
        tile.token === 5 &&
        revealedEvents.some((e) => e.type === "fog_tile_revealed" && e.payload.tileId === tile.id)
    )!;
    expect(revealedLandTile).toBeDefined();
    const openFogVertex = revealedLandTile.vertexIds
      .map((id) => getVertexById(state, id))
      .find((v) => !v.building && v.adjacentVertexIds.every((adj) => !getVertexById(state, adj).building))!;
    expect(openFogVertex).toBeDefined();
    attachRouteToVertex(state, "p1", openFogVertex.id);
    state.players.find((p) => p.id === "p1")!.resources = { brick: 1, lumber: 1, grain: 1, wool: 1, ore: 0 };
    state = applyAction(state, "p1", { type: "build_settlement", vertexId: openFogVertex.id });
    expect(state.players.find((p) => p.id === "p1")!.specialVictoryPoints).toBe(0);

    // Wins at 12 VP (not 11 VP)
    const p1 = state.players.find((p) => p.id === "p1")!;
    const currentVP = createSnapshot(state, "p1").players.find((p) => p.id === "p1")!.totalVictoryPoints!;
    p1.specialVictoryPoints += 11 - currentVP;
    p1.resources = { brick: 0, lumber: 0, grain: 2, wool: 0, ore: 3 };
    const wonState = applyAction(state, "p1", { type: "build_city", vertexId: p1.settlements[0]! });
    expect(wonState.phase).toBe("game_over");
    expect(wonState.winnerId).toBe("p1");
  });

  it("reveals adjacent hidden fog tile immediately when an initial setup ship touches a fog intersection", () => {
    let state = createScenarioMatch("seafarers.fog_islands", {
      seed: "fog-initial-ship-reveal",
      playerCount: 4,
      layoutMode: "official_fixed"
    });
    const hiddenTileIds = new Set(
      state.board.tiles.filter((tile) => tile.kind === "fog" && tile.hidden).map((tile) => tile.id)
    );
    const snap = createSnapshot(state, "p1");
    let chosenVertexId: string | null = null;
    let chosenEdgeId: string | null = null;
    for (const vId of snap.allowedMoves.initialSettlementVertexIds) {
      const vertex = getVertexById(state, vId);
      for (const eId of vertex.edgeIds) {
        const edge = getEdgeById(state, eId);
        if (!edge.shipAllowed || edge.blockedByPirate) {
          continue;
        }
        const farVertexId = getOtherVertexId(edge, vId);
        const touchesHidden =
          edge.tileIds.some((tId) => hiddenTileIds.has(tId)) ||
          getVertexById(state, farVertexId).tileIds.some((tId) => hiddenTileIds.has(tId));
        if (touchesHidden) {
          chosenVertexId = vId;
          chosenEdgeId = eId;
          break;
        }
      }
      if (chosenVertexId && chosenEdgeId) {
        break;
      }
    }
    expect(chosenVertexId).not.toBeNull();
    expect(chosenEdgeId).not.toBeNull();

    state = applyAction(state, "p1", {
      type: "place_initial_settlement",
      vertexId: chosenVertexId!
    });
    state = applyAction(state, "p1", {
      type: "place_initial_road",
      edgeId: chosenEdgeId!,
      routeType: "ship"
    });
    const revealEvents = state.eventLog.filter((event) => event.type === "fog_tile_revealed");
    expect(revealEvents.length).toBeGreaterThanOrEqual(1);
    const hiddenAfter = state.board.tiles.filter((tile) => tile.kind === "fog" && tile.hidden).length;
    expect(hiddenAfter).toBeLessThan(hiddenTileIds.size);
  });
});

describe("Scenario 4: Through the Desert", () => {
  it("omits home-island reward marker, awards +2 VP across the desert, forbids 6/8 on gold in variable mode, and wins at 14 VP", () => {
    // Check variable mode gold restriction across multiple seeds and board sizes
    for (const [playerCount, seed] of [
      [3, "desert-var-3"],
      [4, "desert-var-4"],
      [5, "desert-var-5"]
    ] as const) {
      const varState = createScenarioMatch("seafarers.through_the_desert", {
        seed,
        playerCount,
        layoutMode: "official_variable"
      });
      const goldTiles = varState.board.tiles.filter((tile) => tile.terrain === "gold");
      expect(goldTiles.length).toBeGreaterThan(0);
      for (const goldTile of goldTiles) {
        expect(goldTile.token).not.toBe(6);
        expect(goldTile.token).not.toBe(8);
      }
    }

    let state = createScenarioMatch("seafarers.through_the_desert", {
      seed: "desert-play",
      playerCount: 3,
      layoutMode: "official_fixed"
    });
    state = completeSetup(state);

    const p1 = state.players.find((p) => p.id === "p1")!;
    expect(p1.homeRegionIds.length).toBe(1);
    const homeRegionId = p1.homeRegionIds[0]!;

    // No island_reward marker on home region
    expect(
      state.board.scenarioMarkers.some(
        (marker) => marker.type === "island_reward" && marker.regionId === homeRegionId
      )
    ).toBe(false);

    // Find a foreign region marker (past the desert or on an outer island) and settle on it -> +2 VP
    const foreignMarker = state.board.scenarioMarkers.find(
      (marker): marker is Extract<typeof marker, { type: "island_reward" }> =>
        marker.type === "island_reward" && marker.regionId !== homeRegionId
    )!;
    expect(foreignMarker).toBeDefined();

    const markerVertex = getVertexById(state, foreignMarker.vertexId);
    const markerRegionTiles = markerVertex.tileIds
      .map((tileId) => getTileById(state, tileId))
      .filter((tile) => isVisibleLandTile(tile) && tile.terrain !== "desert");
    const targetVertex =
      !markerVertex.building &&
      markerVertex.adjacentVertexIds.every((adjId) => !getVertexById(state, adjId).building)
        ? markerVertex
        : markerRegionTiles
            .flatMap((tile) => tile.vertexIds.map((vertexId) => getVertexById(state, vertexId)))
            .find(
              (vertex) =>
                !vertex.building &&
                vertex.adjacentVertexIds.every((adjId) => !getVertexById(state, adjId).building)
            )!;
    expect(targetVertex).toBeDefined();
    prepareTurnState(state, "p1", "turn_action", 5);
    attachRouteToVertex(state, "p1", targetVertex.id);
    state.players.find((p) => p.id === "p1")!.resources = { brick: 1, lumber: 1, grain: 1, wool: 1, ore: 0 };
    state = applyAction(state, "p1", { type: "build_settlement", vertexId: targetVertex.id });

    expect(state.players.find((p) => p.id === "p1")!.specialVictoryPoints).toBe(2);
    const updatedMarker = state.board.scenarioMarkers.find((m) => m.id === foreignMarker.id);
    if (updatedMarker?.type === "island_reward") {
      expect(updatedMarker.claimedByPlayerIds).toContain("p1");
    }

    // Reaches 14 VP victory
    const p1Win = state.players.find((p) => p.id === "p1")!;
    const currentVP = createSnapshot(state, "p1").players.find((p) => p.id === "p1")!.totalVictoryPoints!;
    p1Win.specialVictoryPoints += 13 - currentVP;
    p1Win.resources = { brick: 0, lumber: 0, grain: 2, wool: 0, ore: 3 };
    const wonState = applyAction(state, "p1", { type: "build_city", vertexId: p1Win.settlements[0]! });
    expect(wonState.phase).toBe("game_over");
    expect(wonState.winnerId).toBe("p1");
  });
});

describe("Scenario 5: The Forgotten Tribe", () => {
  it("claims VP/dev/port markers, enforces immediate coastal edge harbor token placement, unlocks maritime trade, and grants NO island bonus", () => {
    let state = createScenarioMatch("seafarers.forgotten_tribe", {
      seed: "forgotten-tribe-test",
      playerCount: 3,
      layoutMode: "official_fixed"
    });
    expect(state.board.scenarioMarkers.filter((m) => m.type === "island_reward")).toHaveLength(0);

    state = completeSetup(state);
    prepareTurnState(state, "p1", "turn_action", 5);

    const vpMarker =
      state.board.scenarioMarkers.find(
        (marker): marker is Extract<typeof marker, { type: "forgotten_tribe_vp" }> =>
          marker.type === "forgotten_tribe_vp" && !getEdgeById(state, marker.edgeId).blockedByPirate
      ) ??
      state.board.scenarioMarkers.find(
        (marker): marker is Extract<typeof marker, { type: "forgotten_tribe_vp" }> =>
          marker.type === "forgotten_tribe_vp"
      )!;
    const devMarker =
      state.board.scenarioMarkers.find(
        (marker): marker is Extract<typeof marker, { type: "forgotten_tribe_development" }> =>
          marker.type === "forgotten_tribe_development" && !getEdgeById(state, marker.edgeId).blockedByPirate
      ) ??
      state.board.scenarioMarkers.find(
        (marker): marker is Extract<typeof marker, { type: "forgotten_tribe_development" }> =>
          marker.type === "forgotten_tribe_development"
      )!;
    const portMarker =
      state.board.scenarioMarkers.find(
        (marker): marker is Extract<typeof marker, { type: "forgotten_tribe_port" }> =>
          marker.type === "forgotten_tribe_port" &&
          marker.portType !== "generic" &&
          !getEdgeById(state, marker.edgeId).blockedByPirate
      ) ??
      state.board.scenarioMarkers.find(
        (marker): marker is Extract<typeof marker, { type: "forgotten_tribe_port" }> =>
          marker.type === "forgotten_tribe_port" && !getEdgeById(state, marker.edgeId).blockedByPirate
      ) ??
      state.board.scenarioMarkers.find(
        (marker): marker is Extract<typeof marker, { type: "forgotten_tribe_port" }> =>
          marker.type === "forgotten_tribe_port"
      )!;

    expect(vpMarker).toBeDefined();
    expect(devMarker).toBeDefined();
    expect(portMarker).toBeDefined();

    // Helper to build a ship onto a marker edge without occupying other target marker edges
    const reservedMarkerEdgeIds = new Set([vpMarker.edgeId, devMarker.edgeId, portMarker.edgeId]);
    const claimMarkerByShip = (currentState: GameState, edgeId: string): GameState => {
      const targetEdge = getEdgeById(currentState, edgeId);
      if (targetEdge.blockedByPirate) {
        for (const tile of currentState.board.tiles) {
          if (tile.occupant === "pirate") {
            tile.occupant = null;
          }
        }
        for (const edge of currentState.board.edges) {
          edge.blockedByPirate = false;
        }
      }
      const alreadyConnected = targetEdge.vertexIds.some((endpointId) => {
        const endpoint = getVertexById(currentState, endpointId);
        if (endpoint.building && endpoint.building.ownerId !== "p1") {
          return false;
        }
        return (
          endpoint.building?.ownerId === "p1" ||
          endpoint.edgeIds.some((id) => {
            const adj = getEdgeById(currentState, id);
            return id !== edgeId && adj.ownerId === "p1" && (adj.routeType === "ship" || adj.routeType === "warship");
          })
        );
      });
      if (!alreadyConnected) {
        let approachEdge: EdgeView | null = null;
        for (const endpointId of targetEdge.vertexIds) {
          const endpoint = getVertexById(currentState, endpointId);
          if (endpoint.building && endpoint.building.ownerId !== "p1") {
            continue;
          }
          const candidate = endpoint.edgeIds
            .map((id) => getEdgeById(currentState, id))
            .find(
              (edge) =>
                edge.id !== edgeId &&
                !reservedMarkerEdgeIds.has(edge.id) &&
                edge.shipAllowed &&
                !edge.ownerId &&
                !edge.blockedByPirate
            );
          if (candidate) {
            approachEdge = candidate;
            break;
          }
        }
        expect(approachEdge).not.toBeNull();
        placeRouteDirect(currentState, "p1", approachEdge!.id, "ship", 1);
      }
      const p1 = currentState.players.find((p) => p.id === "p1")!;
      p1.resources.lumber += 1;
      p1.resources.wool += 1;
      return applyAction(currentState, "p1", { type: "build_ship", edgeId });
    };

    // 1. Claim VP marker -> +1 specialVictoryPoints
    const vpBefore = state.players.find((p) => p.id === "p1")!.specialVictoryPoints;
    state = claimMarkerByShip(state, vpMarker.edgeId);
    expect(state.players.find((p) => p.id === "p1")!.specialVictoryPoints).toBe(vpBefore + 1);

    // 2. Claim Development Card marker -> +1 dev card
    const devBefore = state.players.find((p) => p.id === "p1")!.developmentCards.length;
    state = claimMarkerByShip(state, devMarker.edgeId);
    expect(state.players.find((p) => p.id === "p1")!.developmentCards.length).toBe(devBefore + 1);

    // 3. Ensure P1 has a coastal settlement on a clean coastal edge (no port on either endpoint)
    const cleanCoastalEdge = state.board.edges.find(
      (edge) =>
        edge.routeZone === "coast" &&
        !state.board.ports.some((port) => port.edgeId === edge.id) &&
        edge.vertexIds.every((vId) => getVertexById(state, vId).portType === null) &&
        edge.vertexIds.some((vId) => {
          const v = getVertexById(state, vId);
          return (
            v.building?.ownerId === "p1" ||
            (!v.building &&
              v.tileIds.some((tId) => getTileById(state, tId).token !== null) &&
              v.adjacentVertexIds.every((adj) => !getVertexById(state, adj).building))
          );
        })
    )!;
    expect(cleanCoastalEdge).toBeDefined();
    const p1CoastalVertexId =
      cleanCoastalEdge.vertexIds.find((vId) => getVertexById(state, vId).building?.ownerId === "p1") ??
      cleanCoastalEdge.vertexIds.find((vId) => {
        const v = getVertexById(state, vId);
        return (
          !v.building &&
          v.tileIds.some((tId) => getTileById(state, tId).token !== null) &&
          v.adjacentVertexIds.every((adj) => !getVertexById(state, adj).building)
        );
      })!;
    if (!getVertexById(state, p1CoastalVertexId).building) {
      placeBuildingDirect(state, "p1", p1CoastalVertexId, "settlement");
    }

    // Claim port marker -> harbor token added, end_turn BLOCKED until placed!
    state = claimMarkerByShip(state, portMarker.edgeId);
    expect(state.players.find((p) => p.id === "p1")!.harborTokens).toContain(portMarker.portType);

    const pendingPortSnap = createSnapshot(state, "p1");
    expect(pendingPortSnap.allowedMoves.placeablePortEdgeIds).toContain(cleanCoastalEdge.id);
    expect(pendingPortSnap.allowedMoves.placeablePortVertexIds).toContain(p1CoastalVertexId);
    expect(pendingPortSnap.allowedMoves.canEndTurn).toBe(false);
    expect(() => applyAction(state, "p1", { type: "end_turn" })).toThrow(/harbor_token_placement_required/);

    // Place harbor token on coastal edge -> adds real PortView, unlocks maritime trade rate immediately, unblocks end_turn
    const portsBefore = state.board.ports.length;
    state = applyAction(state, "p1", {
      type: "place_port_token",
      edgeId: cleanCoastalEdge.id,
      portType: portMarker.portType
    });

    expect(state.board.ports).toHaveLength(portsBefore + 1);
    const addedPort = state.board.ports.find((port) => port.edgeId === cleanCoastalEdge.id)!;
    expect(addedPort).toBeDefined();
    expect(addedPort.type).toBe(portMarker.portType);
    expect(getVertexById(state, cleanCoastalEdge.vertexIds[0]).portType).toBe(portMarker.portType);
    expect(getVertexById(state, cleanCoastalEdge.vertexIds[1]).portType).toBe(portMarker.portType);
    expect(state.players.find((p) => p.id === "p1")!.harborTokens).toHaveLength(0);

    const afterPortSnap = createSnapshot(state, "p1");
    expect(afterPortSnap.allowedMoves.canEndTurn).toBe(true);
    const placedEvent = state.eventLog.at(-1);
    expect(placedEvent).toEqual(
      expect.objectContaining({
        type: "harbor_token_placed",
        payload: expect.objectContaining({
          edgeId: cleanCoastalEdge.id,
          portType: portMarker.portType
        })
      })
    );

    // Maritime trade immediately uses the newly placed port ratio
    const giveResource: Resource = portMarker.portType === "generic" ? "brick" : portMarker.portType;
    const expectedRatio = portMarker.portType === "generic" ? 3 : 2;
    const rateEntry = afterPortSnap.allowedMoves.maritimeRates.find((entry) => entry.resource === giveResource)!;
    expect(rateEntry.ratio).toBeLessThanOrEqual(expectedRatio);

    const receiveResource: Resource = giveResource === "ore" ? "grain" : "ore";
    state.players.find((p) => p.id === "p1")!.resources[giveResource] = rateEntry.ratio;
    const receiveMap = createEmptyResourceMap();
    receiveMap[receiveResource] = 1;
    state = applyAction(state, "p1", {
      type: "maritime_trade",
      give: giveResource,
      receive: receiveMap,
      giveCount: rateEntry.ratio
    });
    expect(state.players.find((p) => p.id === "p1")!.resources[receiveResource]).toBeGreaterThanOrEqual(1);

    // If a player has a harbor token with NO legal coastal edge, they MAY end their turn and keep it
    const p1 = state.players.find((p) => p.id === "p1")!;
    for (const vId of [...p1.settlements, ...p1.cities]) {
      getVertexById(state, vId).portType = "generic";
    }
    p1.harborTokens.push("wool");
    const noEdgeSnap = createSnapshot(state, "p1");
    expect(noEdgeSnap.allowedMoves.placeablePortEdgeIds).toEqual([]);
    expect(noEdgeSnap.allowedMoves.canEndTurn).toBe(true);
    const afterEnd = applyAction(state, "p1", { type: "end_turn" });
    expect(afterEnd.players.find((p) => p.id === "p1")!.harborTokens).toEqual(["wool"]);

    // Building a new settlement grants NO island-settlement VP bonus, and reaching 13 VP wins!
    prepareTurnState(afterEnd, "p1", "turn_action", 8);
    const p1Win = afterEnd.players.find((p) => p.id === "p1")!;
    const specialBeforeBuild = p1Win.specialVictoryPoints;
    const openNumberedVertex = findOpenLandVerticesOnRegion(
      afterEnd,
      (v) => v.tileIds.some((tileId) => getTileById(afterEnd, tileId).token !== null),
      1
    )[0];
    let winState = afterEnd;
    if (openNumberedVertex) {
      attachRouteToVertex(winState, "p1", openNumberedVertex.id);
      winState.players.find((p) => p.id === "p1")!.resources = {
        brick: 1,
        lumber: 1,
        grain: 1,
        wool: 1,
        ore: 0
      };
      winState = applyAction(winState, "p1", {
        type: "build_settlement",
        vertexId: openNumberedVertex.id
      });
      expect(winState.players.find((p) => p.id === "p1")!.specialVictoryPoints).toBe(specialBeforeBuild);
    }
    const p1Final = winState.players.find((p) => p.id === "p1")!;
    const currentVP = createSnapshot(winState, "p1").players.find((p) => p.id === "p1")!.totalVictoryPoints!;
    p1Final.specialVictoryPoints += 12 - currentVP;
    p1Final.resources = { brick: 0, lumber: 0, grain: 2, wool: 0, ore: 3 };
    const wonTribe = applyAction(winState, "p1", { type: "build_city", vertexId: p1Final.settlements[0]! });
    expect(wonTribe.phase).toBe("game_over");
    expect(wonTribe.winnerId).toBe("p1");
  });
});

describe("Scenario 6: Cloth for Catan", () => {
  it("uses 3-settlement setup (3rd grants resources) and disables Longest Trade Route", () => {
    let state = createScenarioMatch("seafarers.cloth_for_catan", {
      seed: "cloth-setup",
      playerCount: 3,
      layoutMode: "official_fixed"
    });
    expect(state.setupState?.steps).toHaveLength(3);
    expect(state.setupState?.steps.map((s) => s.grantInitialResources)).toEqual([false, false, true]);

    state = completeSetup(state);
    for (const player of state.players) {
      expect(player.settlements).toHaveLength(3);
    }
    const resourceGrants = state.eventLog.filter((e) => e.type === "initial_resources_granted");
    expect(resourceGrants).toHaveLength(state.players.length);

    // Longest Trade Route is disabled even with 5+ connected roads
    prepareTurnState(state, "p1", "turn_action", 4);
    const roadChain = findLinearRoutePath(
      state,
      5,
      (edge) =>
        edge.roadAllowed === true &&
        !edge.ownerId &&
        edge.vertexIds.every((vId) => {
          const building = getVertexById(state, vId).building;
          return !building || building.ownerId === "p1";
        })
    );
    for (const edgeId of roadChain) {
      placeRouteDirect(state, "p1", edgeId, "road", 1);
    }
    state = applyAction(state, "p1", { type: "end_turn" });
    expect(state.players.find((p) => p.id === "p1")!.hasLongestRoad).toBe(false);
  });

  it("prevents infinite village cloth exploit, awards multi-player cloth on rolls in clockwise order, locks closed routes across opponent buildings, and ends at 5 depleted villages", () => {
    let state = createScenarioMatch("seafarers.cloth_for_catan", {
      seed: "cloth-mechanics",
      playerCount: 3,
      layoutMode: "official_fixed"
    });
    state = completeSetup(state);
    prepareTurnState(state, "p1", "turn_action", 5);

    const villages = state.board.sites.filter(
      (site): site is Extract<BoardSiteView, { type: "village" }> => site.type === "village"
    );
    expect(villages.length).toBeGreaterThanOrEqual(8);

    // Pick a village with >= 2 unblocked shipAllowed edges whose far vertices have distinct approach edges
    let village: Extract<BoardSiteView, { type: "village" }> | null = null;
    let edgeA: EdgeView | null = null;
    let edgeB: EdgeView | null = null;
    let approachA: EdgeView | null = null;
    let approachB: EdgeView | null = null;

    for (const site of villages) {
      const candidates = getVertexById(state, site.vertexId)
        .edgeIds.map((id) => getEdgeById(state, id))
        .filter((edge) => edge.shipAllowed && !edge.blockedByPirate && !edge.ownerId);
      if (candidates.length < 2) {
        continue;
      }
      const pairs: Array<{ target: EdgeView; approach: EdgeView }> = [];
      for (const candidate of candidates) {
        const farVertex = getVertexById(state, getOtherVertexId(candidate, site.vertexId));
        if (farVertex.building && farVertex.building.ownerId !== "p1") {
          continue;
        }
        const entry = farVertex.edgeIds
          .map((id) => getEdgeById(state, id))
          .find(
            (edge) =>
              edge.id !== candidate.id &&
              edge.shipAllowed &&
              !edge.ownerId &&
              !edge.blockedByPirate &&
              !pairs.some((existing) => existing.approach.id === edge.id || existing.target.id === edge.id)
          );
        if (entry) {
          pairs.push({ target: candidate, approach: entry });
        }
      }
      if (pairs.length >= 2) {
        village = site;
        edgeA = pairs[0]!.target;
        approachA = pairs[0]!.approach;
        edgeB = pairs[1]!.target;
        approachB = pairs[1]!.approach;
        break;
      }
    }
    expect(village).not.toBeNull();
    expect(edgeA).not.toBeNull();
    expect(edgeB).not.toBeNull();

    // Connect P1 to both edgeA and edgeB via approach ships
    placeRouteDirect(state, "p1", approachA!.id, "ship", 1);
    placeRouteDirect(state, "p1", approachB!.id, "ship", 1);

    // 1. P1 builds ship on edgeA -> gets 1 cloth
    state.players.find((p) => p.id === "p1")!.resources = { brick: 0, lumber: 2, wool: 2, grain: 0, ore: 0 };
    state = applyAction(state, "p1", { type: "build_ship", edgeId: edgeA!.id });
    expect(state.players.find((p) => p.id === "p1")!.clothCount).toBe(1);
    const supplyAfterFirst = (
      state.board.sites.find((s) => s.id === village!.id) as Extract<BoardSiteView, { type: "village" }>
    ).clothSupply;
    expect(supplyAfterFirst).toBe(4);

    // 2. P1 builds a SECOND ship on edgeB touching the SAME village vertex -> 0 extra cloth (no infinite exploit!)
    state = applyAction(state, "p1", { type: "build_ship", edgeId: edgeB!.id });
    expect(state.players.find((p) => p.id === "p1")!.clothCount).toBe(1);
    expect(
      (state.board.sites.find((s) => s.id === village!.id) as Extract<BoardSiteView, { type: "village" }>).clothSupply
    ).toBe(4);

    // 3. Multi-player cloth roll: give edgeB to P2 instead so P1 (edgeA) and P2 (edgeB) both connect to village.vertexId
    const bEdge = getEdgeById(state, edgeB!.id);
    bEdge.ownerId = "p2";
    bEdge.color = state.players.find((p) => p.id === "p2")!.color;
    bEdge.routeType = "ship";
    state.players.find((p) => p.id === "p1")!.ships = state.players.find((p) => p.id === "p1")!.ships.filter((id) => id !== edgeB!.id);
    state.players.find((p) => p.id === "p2")!.ships.push(edgeB!.id);

    prepareTurnState(state, "p1", "turn_roll", 6);
    state.randomState = findRandomStateForTotal(village!.numberToken);
    const p1ClothBeforeRoll = state.players.find((p) => p.id === "p1")!.clothCount;
    const p2ClothBeforeRoll = state.players.find((p) => p.id === "p2")!.clothCount;
    state = applyAction(state, "p1", { type: "roll_dice" });
    expect(state.players.find((p) => p.id === "p1")!.clothCount).toBe(p1ClothBeforeRoll + 1);
    expect(state.players.find((p) => p.id === "p2")!.clothCount).toBe(p2ClothBeforeRoll + 1);

    // 4. Scarcity clockwise order: 1 cloth left, P2 is active player -> P2 gets the last cloth, P1 gets 0
    const activeVillage = state.board.sites.find((s) => s.id === village!.id) as Extract<BoardSiteView, { type: "village" }>;
    activeVillage.clothSupply = 1;
    prepareTurnState(state, "p2", "turn_roll", 7);
    state.randomState = findRandomStateForTotal(village!.numberToken);
    const p1BeforeLast = state.players.find((p) => p.id === "p1")!.clothCount;
    const p2BeforeLast = state.players.find((p) => p.id === "p2")!.clothCount;
    state = applyAction(state, "p2", { type: "roll_dice" });
    expect(state.players.find((p) => p.id === "p2")!.clothCount).toBe(p2BeforeLast + 1);
    expect(state.players.find((p) => p.id === "p1")!.clothCount).toBe(p1BeforeLast);
    expect(
      (state.board.sites.find((s) => s.id === village!.id) as Extract<BoardSiteView, { type: "village" }>).clothSupply
    ).toBe(0);

    // 5. Closed shipping route lock persists even when an opponent builds on an intermediate vertex!
    const lockState = createScenarioMatch("seafarers.cloth_for_catan", {
      seed: "cloth-lock",
      playerCount: 3,
      layoutMode: "official_fixed"
    });
    prepareTurnState(lockState, "p1", "turn_action", 5);
    // Clear pirate blocks so we strictly verify closed shipping route locking (not pirate blocking)
    for (const tile of lockState.board.tiles) {
      if (tile.occupant === "pirate") {
        tile.occupant = null;
      }
    }
    for (const edge of lockState.board.edges) {
      edge.blockedByPirate = false;
    }
    const lockVillage = lockState.board.sites.find(
      (site): site is Extract<BoardSiteView, { type: "village" }> => site.type === "village"
    )!;
    const homeCoastalVertices = lockState.board.vertices
      .filter((vertex) => vertex.coastal && vertex.islandId !== getVertexById(lockState, lockVillage.vertexId).islandId)
      .map((vertex) => vertex.id);
    let shipPath: { edgeIds: string[]; vertexIds: string[] } | null = null;
    for (const startId of homeCoastalVertices) {
      const candidate = findShortestShipPath(lockState, [startId], lockVillage.vertexId);
      if (candidate && candidate.edgeIds.length >= 2) {
        shipPath = candidate;
        break;
      }
    }
    expect(shipPath).not.toBeNull();
    expect(shipPath!.edgeIds.length).toBeGreaterThanOrEqual(2);

    const startVertexId = shipPath!.vertexIds[0]!;
    const intermediateVertexId = shipPath!.vertexIds[1]!;
    const villageEndEdgeId = shipPath!.edgeIds[shipPath!.edgeIds.length - 1]!;
    placeBuildingDirect(lockState, "p1", startVertexId, "settlement");
    for (const edgeId of shipPath!.edgeIds) {
      placeRouteDirect(lockState, "p1", edgeId, "ship", 1);
    }

    // Closed before opponent interrupts
    expect(createSnapshot(lockState, "p1").allowedMoves.movableShipEdgeIds).not.toContain(villageEndEdgeId);

    // Opponent builds on intermediate vertex -> closed route MUST stay locked!
    placeBuildingDirect(lockState, "p2", intermediateVertexId, "settlement");
    const lockedSnap = createSnapshot(lockState, "p1");
    expect(lockedSnap.allowedMoves.movableShipEdgeIds).not.toContain(villageEndEdgeId);
    const anyTargetEdge = lockState.board.edges.find(
      (edge) => edge.shipAllowed && !edge.ownerId && !edge.blockedByPirate
    )!;
    expect(() =>
      applyAction(lockState, "p1", {
        type: "move_ship",
        fromEdgeId: villageEndEdgeId,
        toEdgeId: anyTargetEdge.id
      })
    ).toThrow(/ship_not_movable/);

    // 6. 5 depleted villages triggers immediate endgame with VP -> cloth tie-breaker
    const endState = createScenarioMatch("seafarers.cloth_for_catan", {
      seed: "cloth-endgame",
      playerCount: 3,
      layoutMode: "official_fixed"
    });
    prepareTurnState(endState, "p1", "turn_roll", 8);
    const endVillages = endState.board.sites.filter(
      (site): site is Extract<BoardSiteView, { type: "village" }> => site.type === "village"
    );
    for (const v of endVillages.slice(0, 4)) {
      v.clothSupply = 0;
    }
    const fifthVillage = endVillages[4]!;
    fifthVillage.clothSupply = 1;
    const fifthEdge = getVertexById(endState, fifthVillage.vertexId).edgeIds[0]!;
    placeRouteDirect(endState, "p1", fifthEdge, "ship", 1);

    // Tie on total VP (8 VP each): P1 has 7 base + 2 cloth (after roll) = 8 VP (2 cloth); P2 has 6 base + 4 cloth = 8 VP (4 cloth) -> P2 wins tie-breaker!
    endState.players[0]!.specialVictoryPoints = 7;
    endState.players[0]!.clothCount = 1;
    endState.players[1]!.specialVictoryPoints = 6;
    endState.players[1]!.clothCount = 4;
    endState.players[2]!.specialVictoryPoints = 2;
    endState.players[2]!.clothCount = 0;

    endState.randomState = findRandomStateForTotal(fifthVillage.numberToken);
    const finishedCloth = applyAction(endState, "p1", { type: "roll_dice" });
    expect(finishedCloth.phase).toBe("game_over");
    expect(finishedCloth.winnerId).toBe("p2");

    // 5. All villages are vertex-anchored (edgeId === null, vertex.site populated) and 5-6p (12 villages) only ends at < 4 remaining (9 depleted, NOT 5!)
    const extendedCloth = createScenarioMatch("seafarers.cloth_for_catan", {
      seed: "cloth-56-endgame",
      playerCount: 5,
      layoutMode: "official_fixed"
    });
    const extVillages = extendedCloth.board.sites.filter(
      (site): site is Extract<BoardSiteView, { type: "village" }> => site.type === "village"
    );
    expect(extVillages).toHaveLength(12);
    for (const v of extVillages) {
      expect(v.edgeId).toBeNull();
      expect(getVertexById(extendedCloth, v.vertexId).site?.id).toBe(v.id);
    }

    prepareTurnState(extendedCloth, "p1", "turn_roll", 8);
    // Deplete 5 villages (7 remaining >= 4): game must NOT end!
    for (const v of extVillages.slice(0, 5)) {
      v.clothSupply = 0;
    }
    const sixthVillage = extVillages[5]!;
    sixthVillage.clothSupply = 2;
    placeRouteDirect(extendedCloth, "p1", getVertexById(extendedCloth, sixthVillage.vertexId).edgeIds[0]!, "ship", 1);
    extendedCloth.randomState = findRandomStateForTotal(sixthVillage.numberToken);
    const stillRunning = applyAction(extendedCloth, "p1", { type: "roll_dice" });
    expect(stillRunning.phase).not.toBe("game_over");
    expect(stillRunning.winnerId).toBeNull();

    // Now deplete 8 villages and leave 1 cloth on the 9th (leaving 3 remaining < 4 after roll): game MUST end!
    prepareTurnState(stillRunning, "p1", "turn_roll", 9);
    const runningVillages = stillRunning.board.sites.filter(
      (site): site is Extract<BoardSiteView, { type: "village" }> => site.type === "village"
    );
    for (const v of runningVillages.slice(0, 8)) {
      v.clothSupply = 0;
    }
    const ninthVillage = runningVillages[8]!;
    ninthVillage.clothSupply = 1;
    placeRouteDirect(stillRunning, "p1", getVertexById(stillRunning, ninthVillage.vertexId).edgeIds[0]!, "ship", 1);
    stillRunning.players[0]!.specialVictoryPoints = 10;
    stillRunning.randomState = findRandomStateForTotal(ninthVillage.numberToken);
    const finished56 = applyAction(stillRunning, "p1", { type: "roll_dice" });
    expect(finished56.phase).toBe("game_over");
    expect(finished56.winnerId).toBe("p1");
  });
});

describe("Scenario 7: The Pirate Islands", () => {
  it("enforces dev deck composition (3p 0 VP / 4-6p VP converted to Knights), east home island, official pre-placed settlements & ships, and full 10/14-hex fleet paths", () => {
    for (const [playerCount, expectedKnights, expectedPathLen] of [
      [3, 14, 14],
      [4, 19, 14],
      [5, 25, 14],
      [6, 25, 14]
    ] as const) {
      const state = createScenarioMatch("seafarers.pirate_islands", {
        seed: `pirate-init-${playerCount}`,
        playerCount,
        layoutMode: "official_fixed"
      });

      // Dev deck composition
      const vpCount = state.developmentDeck.filter((c) => c.type === "victory_point").length;
      const knightCount = state.developmentDeck.filter((c) => c.type === "knight").length;
      expect(vpCount).toBe(0);
      expect(knightCount).toBe(expectedKnights);

      // East main island is home island (largest island on the upper/east side of the rotated axial frame); west islands hold fortresses & landings
      const islands = getIslandsSummary(state);
      const homeIsland = islands[0]!;
      const westIslands = islands.slice(1);
      const westIslandIds = new Set(westIslands.map((island) => island.id));
      expect(westIslands.length).toBeGreaterThan(0);
      for (const westIsland of westIslands) {
        expect(homeIsland.size).toBeGreaterThan(westIsland.size);
        expect(homeIsland.centroidY).toBeGreaterThan(westIsland.centroidY);
      }
      for (const site of state.board.sites) {
        if (site.type === "fortress" || site.type === "landing") {
          expect(westIslandIds.has(getVertexById(state, site.vertexId).islandId ?? "")).toBe(true);
        }
      }

      // Every player starts with 1 pre-placed coastal settlement + 1 pre-placed ship before setup
      const officialPlacements = getSeafarersInitialPlacements(
        {
          scenarioId: "seafarers.pirate_islands",
          boardSize: state.gameConfig.boardSize,
          playerCount,
          layoutMode: "official_fixed"
        },
        state.board.tiles,
        state.board.vertices,
        state.board.edges
      );
      expect(officialPlacements.length).toBeGreaterThanOrEqual(playerCount);

      for (const player of state.players) {
        expect(player.settlements).toHaveLength(1);
        expect(player.ships).toHaveLength(1);
        const startVertex = getVertexById(state, player.settlements[0]!);
        expect(startVertex.islandId).toBe(homeIsland.id);
        expect(startVertex.coastal).toBe(true);
        const startEdge = getEdgeById(state, player.ships[0]!);
        expect(startEdge.vertexIds).toContain(startVertex.id);
      }

      // Full circular pirate fleet path (10 hexes for 3-4p, 14 hexes for 5-6p)
      const pathCoords = getSeafarersPirateFleetPathCoords({
        scenarioId: "seafarers.pirate_islands",
        boardSize: state.gameConfig.boardSize,
        playerCount,
        layoutMode: "official_fixed"
      });
      expect(pathCoords).toHaveLength(expectedPathLen);
      expect(state.scenarioState?.type).toBe("pirate_islands");
      if (state.scenarioState?.type === "pirate_islands") {
        expect(state.scenarioState.fleetPathTileIds).toHaveLength(expectedPathLen);
        expect(new Set(state.scenarioState.fleetPathTileIds).size).toBe(expectedPathLen);
        for (const tileId of state.scenarioState.fleetPathTileIds) {
          expect(getTileById(state, tileId).terrain).toBe("sea");
        }
      }

      // Completing setup gives each player 3 total settlements on the main island
      const afterSetup = completeSetup(state);
      for (const player of afterSetup.players) {
        expect(player.settlements).toHaveLength(3);
      }
    }
  });

  it("skips pirate attacks on the 5-6p '!' safe hex, blocks fortress attacks in special_build, enforces 5-settlement fortress cap, requires fortress capture to win, and removes pirate when all fortresses fall", () => {
    // 1. 5-6p "!" safe hex skips pirate attacks
    const safeState = createScenarioMatch("seafarers.pirate_islands", {
      seed: "pirate-safe-hex",
      playerCount: 5,
      layoutMode: "official_fixed"
    });
    const safeCoord = getSeafarersPirateSafeHexCoord({
      scenarioId: "seafarers.pirate_islands",
      boardSize: "extended",
      playerCount: 5,
      layoutMode: "official_fixed"
    });
    expect(safeCoord).not.toBeNull();
    const safeTile = safeState.board.tiles.find((tile) => `${tile.q}:${tile.r}` === safeCoord)!;
    expect(safeTile).toBeDefined();

    prepareTurnState(safeState, "p1", "turn_roll", 4);
    expect(safeState.scenarioState?.type).toBe("pirate_islands");
    if (safeState.scenarioState?.type === "pirate_islands") {
      const safeIndex = safeState.scenarioState.fleetPathTileIds.indexOf(safeTile.id);
      expect(safeIndex).toBeGreaterThanOrEqual(0);
      const prevIndex =
        (safeIndex - 1 + safeState.scenarioState.fleetPathTileIds.length) %
        safeState.scenarioState.fleetPathTileIds.length;
      for (const tile of safeState.board.tiles) {
        tile.occupant = null;
      }
      getTileById(safeState, safeState.scenarioState.fleetPathTileIds[prevIndex]!).occupant = "pirate";
      safeState.scenarioState.fleetPositionIndex = prevIndex;
    }

    // Put a P1 settlement directly on safeTile with 0 warships and 3 resources
    placeBuildingDirect(safeState, "p1", safeTile.vertexIds[0]!, "settlement");
    safeState.players[0]!.resources = { brick: 1, lumber: 1, grain: 1, wool: 0, ore: 0 };
    // Dice [1, 2]: pirate moves min(1,2) = 1 step onto safeTile with strength 1 (> 0 warships)
    safeState.randomState = findRandomStateForDice(1, 2);
    const afterSafeRoll = applyAction(safeState, "p1", { type: "roll_dice" });
    expect(afterSafeRoll.board.tiles.find((tile) => tile.occupant === "pirate")?.id).toBe(safeTile.id);
    expect(afterSafeRoll.eventLog.some((event) => event.type === "pirate_fleet_attacked")).toBe(false);
    expect(totalResources(afterSafeRoll.players[0]!.resources)).toBeGreaterThanOrEqual(3);

    // 2. Fortress assault, special_build block, 5-settlement cap, win condition, and all-captured pirate removal
    let state = createScenarioMatch("seafarers.pirate_islands", {
      seed: "pirate-fortress-flow",
      playerCount: 3,
      layoutMode: "official_fixed",
      turnRule: "special_build_phase"
    });
    state = completeSetup(state);

    const p1 = state.players.find((p) => p.id === "p1")!;
    const islands = getIslandsSummary(state);
    const homeIslandId = islands[0]!.id;
    const p1Fortress = state.board.sites.find(
      (site): site is Extract<BoardSiteView, { type: "fortress" }> =>
        site.type === "fortress" && site.fortressColor === p1.color
    )!;
    const p1Landing = state.board.sites.find(
      (site): site is Extract<BoardSiteView, { type: "landing" }> =>
        site.type === "landing" && site.beachheadColor === p1.color
    )!;

    // Clear P1's pre-placed ship so we can build a clean shortest warship assault path
    for (const edgeId of [...p1.ships, ...p1.warships]) {
      const edge = getEdgeById(state, edgeId);
      edge.ownerId = null;
      edge.color = null;
      edge.routeType = null;
    }
    p1.ships = [];
    p1.warships = [];

    const p1HomeCoastalVertices = p1.settlements.filter((vId) => {
      const v = getVertexById(state, vId);
      return v.islandId === homeIslandId && v.coastal === true;
    });
    let assaultEdges: string[];
    if (p1Landing.vertexId === p1Fortress.vertexId) {
      const leg1 = findShortestShipPath(state, p1HomeCoastalVertices, p1Landing.vertexId)!;
      expect(leg1).not.toBeNull();
      assaultEdges = [...leg1.edgeIds];
    } else {
      const leg2 = findShortestShipPath(state, [p1Landing.vertexId], p1Fortress.vertexId)!;
      expect(leg2).not.toBeNull();
      const leg1 =
        findShortestShipPath(
          state,
          p1HomeCoastalVertices,
          p1Landing.vertexId,
          new Set(leg2.vertexIds.slice(1))
        ) ?? findShortestShipPath(state, p1HomeCoastalVertices, p1Landing.vertexId)!;
      expect(leg1).not.toBeNull();
      assaultEdges = [...leg1.edgeIds, ...leg2.edgeIds];
    }
    for (const edgeId of assaultEdges) {
      placeRouteDirect(state, "p1", edgeId, "warship", 1);
    }
    // Ensure warship count >= 2 so single die roll 1 always defeats a lair
    expect(p1.warships.length).toBeGreaterThanOrEqual(2);

    prepareTurnState(state, "p1", "turn_action", 4);
    expect(createSnapshot(state, "p1").allowedMoves.fortressVertexIds).toContain(p1Fortress.vertexId);

    // 2a. Blocked in special_build (fortressVertexIds empty, attack_fortress throws, end_turn skips fortress attack!)
    const specialBase = structuredClone(state);
    prepareTurnState(specialBase, "p2", "turn_action", 5);
    specialBase.turnContext.primaryPlayerIndex = 1; // p2
    const specialState = applyAction(specialBase, "p2", { type: "end_turn" });
    expect(specialState.phase).toBe("special_build");
    // Advance until it's p1's special build turn
    let p1Special = specialState;
    while (p1Special.players[p1Special.currentPlayerIndex]?.id !== "p1") {
      p1Special = applyAction(p1Special, p1Special.players[p1Special.currentPlayerIndex]!.id, { type: "end_turn" });
    }
    expect(p1Special.phase).toBe("special_build");
    expect(createSnapshot(p1Special, "p1").allowedMoves.fortressVertexIds).toEqual([]);
    expect(() =>
      applyAction(p1Special, "p1", { type: "attack_fortress", vertexId: p1Fortress.vertexId })
    ).toThrow(/action_phase_not_allowed/);
    const afterSpecialEnd = applyAction(p1Special, "p1", { type: "end_turn" });
    expect(afterSpecialEnd.eventLog.some((e) => e.type === "fortress_attacked")).toBe(false);

    // 2b. Settlement supply cap before fortress capture: 4 settlements max (5th piece is imprisoned under fortress!)
    prepareTurnState(state, "p1", "turn_action", 6);
    const openHomeVertices = findOpenLandVerticesOnRegion(
      state,
      (vertex) => vertex.islandId === homeIslandId,
      2
    );
    expect(openHomeVertices.length).toBeGreaterThanOrEqual(2);
    // P1 currently has 3 settlements -> place 4th settlement
    placeBuildingDirect(state, "p1", openHomeVertices[0]!.id, "settlement");
    attachRouteToVertex(state, "p1", openHomeVertices[1]!.id);
    state.players.find((p) => p.id === "p1")!.resources = { brick: 1, lumber: 1, grain: 1, wool: 1, ore: 0 };
    expect(state.players.find((p) => p.id === "p1")!.settlements).toHaveLength(4);
    expect(createSnapshot(state, "p1").allowedMoves.settlementVertexIds).toEqual([]);
    expect(() =>
      applyAction(state, "p1", { type: "build_settlement", vertexId: openHomeVertices[1]!.id })
    ).toThrow(/settlements_unavailable/);

    // 2c. Attacking fortress in turn_action defeats a lair and immediately ends the turn
    state.randomState = findRandomStateForSingleDie(1);
    const afterFirstAttack = applyAction(state, "p1", {
      type: "attack_fortress",
      vertexId: p1Fortress.vertexId
    });
    const fortressAfterFirst = afterFirstAttack.board.sites.find((s) => s.id === p1Fortress.id) as Extract<
      BoardSiteView,
      { type: "fortress" }
    >;
    expect(fortressAfterFirst.pirateLairCount).toBe(2);
    expect(afterFirstAttack.phase).not.toBe("turn_action");

    // 2d. Capturing ALL fortresses removes the pirate ship and stops pirate fleet movement; settlement count becomes 5 (not 6!)
    const allCapturedState = structuredClone(afterFirstAttack);
    prepareTurnState(allCapturedState, "p1", "turn_action", 8);
    for (const site of allCapturedState.board.sites) {
      if (site.type === "fortress" && site.id !== p1Fortress.id) {
        site.captured = true;
        site.pirateLairCount = 0;
      }
      if (site.type === "fortress" && site.id === p1Fortress.id) {
        site.pirateLairCount = 1;
      }
    }
    // Keep P1 below 10 VP so the game continues and we can verify pirate removal!
    allCapturedState.players.find((p) => p.id === "p1")!.specialVictoryPoints = 0;
    allCapturedState.randomState = findRandomStateForSingleDie(1);
    const afterAllCaptured = applyAction(allCapturedState, "p1", {
      type: "attack_fortress",
      vertexId: p1Fortress.vertexId
    });
    expect(afterAllCaptured.players.find((p) => p.id === "p1")!.settlements).toHaveLength(5);
    expect(afterAllCaptured.players.find((p) => p.id === "p1")!.settlements).toContain(p1Fortress.vertexId);
    expect(afterAllCaptured.board.tiles.some((tile) => tile.occupant === "pirate")).toBe(false);

    // Rolling dice after all fortresses are captured does NOT move the pirate fleet
    prepareTurnState(afterAllCaptured, "p2", "turn_roll", 9);
    afterAllCaptured.randomState = findRandomStateForDice(2, 3);
    const prevMoveEvents = afterAllCaptured.eventLog.filter((e) => e.type === "pirate_fleet_moved").length;
    const afterPostCaptureRoll = applyAction(afterAllCaptured, "p2", { type: "roll_dice" });
    expect(afterPostCaptureRoll.eventLog.filter((e) => e.type === "pirate_fleet_moved")).toHaveLength(prevMoveEvents);

    // 2e. Winning requires BOTH own fortress captured AND >= 10 VP
    const nearWinState = structuredClone(afterFirstAttack);
    prepareTurnState(nearWinState, "p1", "turn_action", 10);
    const p1NearWin = nearWinState.players.find((p) => p.id === "p1")!;
    p1NearWin.specialVictoryPoints = 6; // 4 settlements + 6 = 10 VP, fortress NOT yet captured!
    p1NearWin.resources = { brick: 0, lumber: 0, ore: 1, grain: 1, wool: 1 };
    const notYetWon = applyAction(nearWinState, "p1", { type: "buy_development_card" });
    expect(notYetWon.winnerId).toBeNull();
    expect(notYetWon.phase).toBe("turn_action");

    const p1FortressSite = notYetWon.board.sites.find((s) => s.id === p1Fortress.id) as Extract<
      BoardSiteView,
      { type: "fortress" }
    >;
    p1FortressSite.pirateLairCount = 1;
    notYetWon.randomState = findRandomStateForSingleDie(1);
    const wonPirate = applyAction(notYetWon, "p1", {
      type: "attack_fortress",
      vertexId: p1Fortress.vertexId
    });
    expect(wonPirate.phase).toBe("game_over");
    expect(wonPirate.winnerId).toBe("p1");
  });

  it("allows detouring fleets around opponent ships without softlock, preserves assault fleet on coastal home settlements, and keeps non-prefix player colors lane-aligned", () => {
    // A. Blue & White 3-4p: Blue occupies shared edge 0:-2 side 4, White detours around it and still reaches fortress
    let detourState = createScenarioMatch("seafarers.pirate_islands", {
      seed: "pirate-detour-test",
      playerCount: 4,
      layoutMode: "official_fixed"
    });
    // Clear pirate blocks so route topology is tested directly
    for (const tile of detourState.board.tiles) {
      if (tile.occupant === "pirate") {
        tile.occupant = null;
      }
    }
    for (const edge of detourState.board.edges) {
      edge.blockedByPirate = false;
    }

    const blue = detourState.players.find((p) => p.color === "blue")!;
    const white = detourState.players.find((p) => p.color === "white")!;
    const blueLanding = detourState.board.sites.find(
      (s): s is Extract<BoardSiteView, { type: "landing" }> => s.type === "landing" && s.beachheadColor === "blue"
    )!;
    const blueFortress = detourState.board.sites.find(
      (s): s is Extract<BoardSiteView, { type: "fortress" }> => s.type === "fortress" && s.fortressColor === "blue"
    )!;
    const whiteLanding = detourState.board.sites.find(
      (s): s is Extract<BoardSiteView, { type: "landing" }> => s.type === "landing" && s.beachheadColor === "white"
    )!;
    const whiteFortress = detourState.board.sites.find(
      (s): s is Extract<BoardSiteView, { type: "fortress" }> => s.type === "fortress" && s.fortressColor === "white"
    )!;

    const findOpenDetour = (
      startVertexId: string,
      targetVertexId: string,
      blockedVertices: Set<string>
    ): { edgeIds: string[]; vertexIds: string[] } | null => {
      const visited = new Set<string>([startVertexId]);
      const parent = new Map<string, { prev: string; edgeId: string }>();
      const queue = [startVertexId];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        if (cur === targetVertexId) {
          const edgeIds: string[] = [];
          const vertexIds: string[] = [cur];
          let c = cur;
          while (parent.has(c)) {
            const step = parent.get(c)!;
            edgeIds.push(step.edgeId);
            vertexIds.push(step.prev);
            c = step.prev;
          }
          return { edgeIds: edgeIds.reverse(), vertexIds: vertexIds.reverse() };
        }
        for (const eId of getVertexById(detourState, cur).edgeIds) {
          const e = getEdgeById(detourState, eId);
          if (!e.shipAllowed || e.ownerId) {
            continue;
          }
          const nxt = getOtherVertexId(e, cur);
          if (visited.has(nxt) || blockedVertices.has(nxt)) {
            continue;
          }
          visited.add(nxt);
          parent.set(nxt, { prev: cur, edgeId: eId });
          queue.push(nxt);
        }
      }
      return null;
    };

    // Place Blue on Blue's unique shortest landing->fortress path (including the contested 0:-2 side 4 edge shared with White's shortest path)
    const whiteStartEdge = getEdgeById(detourState, white.ships[0]!);
    const whiteTip = whiteStartEdge.vertexIds.find((vId) => vId !== white.settlements[0])!;
    const tile0m2 = detourState.board.tiles.find((t) => t.q === 0 && t.r === -2)!;
    const tileM1m2 = detourState.board.tiles.find((t) => t.q === -1 && t.r === -2)!;
    const blueContestedEdges = [
      tile0m2.edgeIds[5]!,
      tile0m2.edgeIds[4]!,
      tileM1m2.edgeIds[5]!,
      tileM1m2.edgeIds[4]!
    ];
    for (const eId of blueContestedEdges) {
      placeRouteDirect(detourState, blue.id, eId, "ship", 1);
    }

    // Confirm Blue occupied the contested 0:-2 side 4 edge
    const contestedEdge = getEdgeById(detourState, tile0m2.edgeIds[4]!);
    expect(contestedEdge.ownerId).toBe(blue.id);

    // Now White must build a non-shortest detour (leg2 length > 4) avoiding ALL Blue-occupied edges and still legally reach whiteFortress via applyAction!
    // Pick a valid vertex-disjoint (leg1, leg2) pair through whiteLanding so leg1 does not consume leg2's exit from the landing.
    const whiteLandingOpenNeighbors = getVertexById(detourState, whiteLanding.vertexId).edgeIds
      .map((id) => getEdgeById(detourState, id))
      .filter((edge) => edge.shipAllowed && !edge.ownerId)
      .map((edge) => ({ edgeId: edge.id, neighborVertexId: getOtherVertexId(edge, whiteLanding.vertexId) }));

    let whiteFullRouteEdgeIds: string[] | null = null;
    for (const entry of whiteLandingOpenNeighbors) {
      const leg1Prefix = findOpenDetour(
        whiteTip,
        entry.neighborVertexId,
        new Set([white.settlements[0]!, whiteLanding.vertexId, whiteFortress.vertexId])
      );
      if (!leg1Prefix) {
        continue;
      }
      const leg2 = findOpenDetour(
        whiteLanding.vertexId,
        whiteFortress.vertexId,
        new Set([white.settlements[0]!, ...leg1Prefix.vertexIds])
      );
      if (leg2) {
        whiteFullRouteEdgeIds = [...leg1Prefix.edgeIds, entry.edgeId, ...leg2.edgeIds];
        break;
      }
    }
    expect(whiteFullRouteEdgeIds).not.toBeNull();

    prepareTurnState(detourState, white.id, "turn_action", 5);
    for (const eId of whiteFullRouteEdgeIds!) {
      const wp = detourState.players.find((p) => p.id === white.id)!;
      wp.resources.lumber += 1;
      wp.resources.wool += 1;
      detourState = applyAction(detourState, white.id, { type: "build_ship", edgeId: eId });
    }
    expect(createSnapshot(detourState, white.id).allowedMoves.fortressVertexIds).toContain(whiteFortress.vertexId);

    // B. Red settling a coastal home port closer to landing does NOT break extending Red's pre-placed ship
    let redCoastalState = createScenarioMatch("seafarers.pirate_islands", {
      seed: "pirate-red-coastal",
      playerCount: 3,
      layoutMode: "official_fixed"
    });
    const red = redCoastalState.players.find((p) => p.color === "red")!;
    const redTile = redCoastalState.board.tiles.find((t) => t.q === 3 && t.r === 0)!;
    const redPortVertex = redTile.vertexIds[0]!; // corner 0 on 3:0 (closer to landing than pre-placed corner 3)
    placeBuildingDirect(redCoastalState, red.id, redPortVertex, "settlement");
    prepareTurnState(redCoastalState, red.id, "turn_action", 4);
    const redStartEdge = getEdgeById(redCoastalState, red.ships[0]!);
    const redShipTip = redStartEdge.vertexIds.find((vId) => vId !== red.settlements[0])!;
    const nextRedEdge = getVertexById(redCoastalState, redShipTip).edgeIds
      .map((id) => getEdgeById(redCoastalState, id))
      .find((edge) => edge.id !== redStartEdge.id && edge.shipAllowed && !edge.ownerId && !edge.blockedByPirate)!;
    expect(nextRedEdge).toBeDefined();
    redCoastalState.players.find((p) => p.id === red.id)!.resources = {
      brick: 0,
      lumber: 1,
      ore: 0,
      grain: 0,
      wool: 1
    };
    redCoastalState = applyAction(redCoastalState, red.id, { type: "build_ship", edgeId: nextRedEdge.id });
    expect(redCoastalState.players.find((p) => p.id === red.id)!.ships).toContain(nextRedEdge.id);

    // C. Non-prefix player colors in 3p Pirate Islands (red, blue, orange) keep orange's start/landing/fortress lane-aligned
    const nonPrefixState = createMatchState({
      matchId: "pirate-non-prefix",
      roomId: "room-1",
      seed: "pirate-non-prefix-seed",
      gameConfig: createGameConfig({
        rulesFamily: "seafarers",
        scenarioId: "seafarers.pirate_islands",
        layoutMode: "official_fixed",
        boardSize: "standard",
        startingPlayer: { mode: "manual", seatIndex: 0 }
      }),
      players: [
        { id: "p1", username: "P1", color: "red", seatIndex: 0 },
        { id: "p2", username: "P2", color: "blue", seatIndex: 1 },
        { id: "p3", username: "P3", color: "orange", seatIndex: 2 }
      ]
    });
    const orange = nonPrefixState.players.find((p) => p.color === "orange")!;
    const orangeLanding = nonPrefixState.board.sites.find(
      (s): s is Extract<BoardSiteView, { type: "landing" }> => s.type === "landing" && s.beachheadColor === "orange"
    )!;
    const orangeFortress = nonPrefixState.board.sites.find(
      (s): s is Extract<BoardSiteView, { type: "fortress" }> => s.type === "fortress" && s.fortressColor === "orange"
    )!;
    const swLandingTile = nonPrefixState.board.tiles.find((t) => t.q === -3 && t.r === 0)!;
    const swFortressTile = nonPrefixState.board.tiles.find((t) => t.q === -3 && t.r === -1)!;
    expect(orangeLanding.vertexId).toBe(swLandingTile.vertexIds[2]);
    expect(orangeFortress.vertexId).toBe(swFortressTile.vertexIds[3]);
    expect(orange.settlements).toHaveLength(1);
    expect(orange.ships).toHaveLength(1);
  });
});

describe("Scenario 8: The Wonders of Catan", () => {
  it("blocks setup on all '!' and 'x' markers, grants 0 VP for wonder levels, supports all marker & global wonders, forbids 6/8 next to desert in variable mode, and enforces official win conditions", () => {
    // 1. Variable mode: no 6 or 8 on land hexes bordering desert hexes
    for (const seed of ["wonders-var-a", "wonders-var-b", "wonders-var-c"]) {
      const varState = createScenarioMatch("seafarers.wonders_of_catan", {
        seed,
        playerCount: 4,
        layoutMode: "official_variable"
      });
      const desertTileIds = new Set(
        varState.board.tiles.filter((tile) => tile.terrain === "desert").map((tile) => tile.id)
      );
      expect(desertTileIds.size).toBeGreaterThan(0);

      const adjacentToDesertIds = new Set<string>();
      for (const edge of varState.board.edges) {
        if (edge.tileIds.some((id) => desertTileIds.has(id))) {
          for (const id of edge.tileIds) {
            if (!desertTileIds.has(id)) {
              adjacentToDesertIds.add(id);
            }
          }
        }
      }
      const desertBorderLandTiles = [...adjacentToDesertIds]
        .map((id) => getTileById(varState, id))
        .filter((tile) => tile.terrain !== "sea" && tile.terrain !== "desert");
      expect(desertBorderLandTiles.length).toBeGreaterThanOrEqual(2);
      for (const tile of desertBorderLandTiles) {
        expect(tile.token).not.toBe(6);
        expect(tile.token).not.toBe(8);
      }
    }

    // 2. Setup blocks ALL '!' and 'x' markers AND all wonder markerVertexIds
    const setupState = createScenarioMatch("seafarers.wonders_of_catan", {
      seed: "wonders-setup-blocks",
      playerCount: 4,
      layoutMode: "official_fixed"
    });
    const setupSnap = createSnapshot(setupState, "p1");
    const wonderSites4p = setupState.board.sites.filter(
      (site): site is Extract<BoardSiteView, { type: "wonder" }> => site.type === "wonder"
    );
    expect(wonderSites4p).toHaveLength(5);

    const wonderBlockMarkers = setupState.board.scenarioMarkers.filter((m) => m.type === "wonder_block");
    expect(wonderBlockMarkers.length).toBeGreaterThan(0);
    for (const marker of wonderBlockMarkers) {
      expect(setupSnap.allowedMoves.initialSettlementVertexIds).not.toContain(marker.vertexId);
    }
    for (const site of wonderSites4p) {
      for (const vertexId of site.markerVertexIds ?? []) {
        expect(setupSnap.allowedMoves.initialSettlementVertexIds).not.toContain(vertexId);
      }
    }

    // Extended 5-6p has 7 wonders (including lighthouse and great_library)
    const extendedState = createScenarioMatch("seafarers.wonders_of_catan", {
      seed: "wonders-5p",
      playerCount: 5,
      layoutMode: "official_fixed"
    });
    const wonderSites5p = extendedState.board.sites.filter(
      (site): site is Extract<BoardSiteView, { type: "wonder" }> => site.type === "wonder"
    );
    expect(wonderSites5p).toHaveLength(7);
    expect(wonderSites5p.map((s) => s.wonderId)).toEqual(
      expect.arrayContaining([
        "great_wall",
        "great_bridge",
        "grand_monument",
        "grand_theater",
        "grand_castle",
        "lighthouse",
        "great_library"
      ])
    );

    // 3. Marker wonders work on ANY of their markerVertexIds (testing last marker vertex) & add 0 VP!
    let markerState = completeSetup(setupState);
    prepareTurnState(markerState, "p1", "turn_action", 5);
    const greatWall = markerState.board.sites.find(
      (site): site is Extract<BoardSiteView, { type: "wonder" }> =>
        site.type === "wonder" && site.wonderId === "great_wall"
    )!;
    const wallMarkerVertices = greatWall.markerVertexIds?.length
      ? greatWall.markerVertexIds
      : [greatWall.vertexId];
    const lastWallVertexId = wallMarkerVertices[wallMarkerVertices.length - 1]!;
    placeBuildingDirect(markerState, "p1", lastWallVertexId, "settlement");

    const beforeClaimSnap = createSnapshot(markerState, "p1");
    expect(beforeClaimSnap.allowedMoves.claimableWonderIds).toContain("great_wall");
    const vpBeforeWonder = beforeClaimSnap.players.find((p) => p.id === "p1")!.totalVictoryPoints!;

    markerState = applyAction(markerState, "p1", { type: "claim_wonder", wonderId: "great_wall" });
    markerState.players.find((p) => p.id === "p1")!.resources = { ...greatWall.buildCost };
    expect(createSnapshot(markerState, "p1").allowedMoves.buildableWonderIds).toContain("great_wall");

    markerState = applyAction(markerState, "p1", { type: "build_wonder_level", wonderId: "great_wall" });
    const afterLevel1Snap = createSnapshot(markerState, "p1");
    const p1AfterLevel1 = afterLevel1Snap.players.find((p) => p.id === "p1")!;
    expect(p1AfterLevel1.wonderProgress).toBe(1);
    // Wonder levels grant ZERO victory points!
    expect(p1AfterLevel1.publicVictoryPoints).toBe(vpBeforeWonder);
    expect(p1AfterLevel1.totalVictoryPoints).toBe(vpBeforeWonder);

    // 3b. Small islands in Wonders of Catan grant +1 VP foreign island bonus and track claimedByPlayerIds
    const wonderIslands = getIslandsSummary(markerState);
    if (wonderIslands.length >= 2) {
      const smallIslandId = wonderIslands[1]!.id;
      const smallIslandVertex = findOpenLandVerticesOnRegion(
        markerState,
        (vertex) => vertex.islandId === smallIslandId,
        1
      )[0];
      if (smallIslandVertex) {
        const specialBeforeSmall = markerState.players.find((p) => p.id === "p1")!.specialVictoryPoints;
        attachRouteToVertex(markerState, "p1", smallIslandVertex.id);
        markerState.players.find((p) => p.id === "p1")!.resources = {
          brick: 1,
          lumber: 1,
          grain: 1,
          wool: 1,
          ore: 0
        };
        markerState = applyAction(markerState, "p1", {
          type: "build_settlement",
          vertexId: smallIslandVertex.id
        });
        expect(markerState.players.find((p) => p.id === "p1")!.specialVictoryPoints).toBe(
          specialBeforeSmall + 1
        );
        const smallIslandMarker = markerState.board.scenarioMarkers.find(
          (m) => m.type === "island_reward" && m.regionId === smallIslandId
        );
        if (smallIslandMarker?.type === "island_reward") {
          expect(smallIslandMarker.claimedByPlayerIds).toContain("p1");
        }
      }
    }

    // 4. Global wonders work with NO board wonder vertex (even when vertexId === "")
    const globalTestState = createScenarioMatch("seafarers.wonders_of_catan", {
      seed: "wonders-global",
      playerCount: 5,
      layoutMode: "official_fixed"
    });
    prepareTurnState(globalTestState, "p1", "turn_action", 5);

    // 4a. grand_theater (two_cities): off-board vertexId = "" works seamlessly
    const theaterSite = globalTestState.board.sites.find(
      (site): site is Extract<BoardSiteView, { type: "wonder" }> =>
        site.type === "wonder" && site.wonderId === "grand_theater"
    )!;
    theaterSite.vertexId = ""; // explicitly verify off-board handling!

    const landVertices = findOpenLandVerticesOnRegion(globalTestState, (v) => v.islandId !== null, 4);
    placeBuildingDirect(globalTestState, "p1", landVertices[0]!.id, "city");
    expect(createSnapshot(globalTestState, "p1").allowedMoves.claimableWonderIds).not.toContain("grand_theater");

    placeBuildingDirect(globalTestState, "p1", landVertices[1]!.id, "city");
    expect(createSnapshot(globalTestState, "p1").allowedMoves.claimableWonderIds).toContain("grand_theater");

    let afterTheater = applyAction(globalTestState, "p1", { type: "claim_wonder", wonderId: "grand_theater" });
    afterTheater.players.find((p) => p.id === "p1")!.resources = { ...theaterSite.buildCost };
    afterTheater = applyAction(afterTheater, "p1", { type: "build_wonder_level", wonderId: "grand_theater" });
    expect(afterTheater.players.find((p) => p.id === "p1")!.wonderProgress).toBe(1);

    // 4b. grand_castle (city_and_six_vp)
    prepareTurnState(globalTestState, "p2", "turn_action", 6);
    placeBuildingDirect(globalTestState, "p2", landVertices[2]!.id, "city"); // 2 VP
    globalTestState.players[1]!.specialVictoryPoints = 3; // 5 VP -> not enough
    expect(createSnapshot(globalTestState, "p2").allowedMoves.claimableWonderIds).not.toContain("grand_castle");
    globalTestState.players[1]!.specialVictoryPoints = 4; // 6 VP -> claimable!
    expect(createSnapshot(globalTestState, "p2").allowedMoves.claimableWonderIds).toContain("grand_castle");

    // 4c. grand_monument (city_at_port_with_long_route)
    prepareTurnState(globalTestState, "p3", "turn_action", 7);
    const portVertex = globalTestState.board.vertices.find((v) => v.portType !== null && !v.building)!;
    placeBuildingDirect(globalTestState, "p3", portVertex.id, "city");
    const route5 = findLinearRoutePath(
      globalTestState,
      5,
      (edge) =>
        edge.roadAllowed === true &&
        !edge.ownerId &&
        edge.vertexIds.every((vId) => {
          const building = getVertexById(globalTestState, vId).building;
          return !building || building.ownerId === "p3";
        })
    );
    for (const edgeId of route5.slice(0, 4)) {
      placeRouteDirect(globalTestState, "p3", edgeId, "road", 1);
    }
    expect(createSnapshot(globalTestState, "p3").allowedMoves.claimableWonderIds).not.toContain("grand_monument");

    placeRouteDirect(globalTestState, "p3", route5[4]!, "road", 1);
    expect(createSnapshot(globalTestState, "p3").allowedMoves.claimableWonderIds).toContain("grand_monument");

    // 5. Win Condition A: Finishing Level 4 wins immediately even with < 10 VP
    let level4State = afterTheater;
    prepareTurnState(level4State, "p1", "turn_action", 8);
    for (let level = 2; level <= 4; level += 1) {
      level4State.players.find((p) => p.id === "p1")!.resources = { ...theaterSite.buildCost };
      level4State = applyAction(level4State, "p1", { type: "build_wonder_level", wonderId: "grand_theater" });
    }
    expect(level4State.players.find((p) => p.id === "p1")!.wonderProgress).toBe(4);
    expect(createSnapshot(level4State, "p1").players.find((p) => p.id === "p1")!.totalVictoryPoints).toBeLessThan(10);
    expect(level4State.phase).toBe("game_over");
    expect(level4State.winnerId).toBe("p1");

    // 6. Win Condition B: 10 VP does NOT win when tied at level 0 or level 1; wins ONLY when strictly ahead on wonder level!
    let vpWinState = createScenarioMatch("seafarers.wonders_of_catan", {
      seed: "wonders-vp-lead",
      playerCount: 3,
      layoutMode: "official_fixed"
    });
    prepareTurnState(vpWinState, "p1", "turn_action", 5);
    const vpSites = vpWinState.board.sites.filter(
      (s): s is Extract<BoardSiteView, { type: "wonder" }> => s.type === "wonder"
    );
    const p1Wonder = vpSites.find((s) => s.wonderId === "grand_theater")!;
    const p2Wonder = vpSites.find((s) => s.wonderId === "grand_castle")!;

    // Give P1 10 VP while everyone is at wonderProgress 0 -> MUST NOT WIN!
    vpWinState.players[0]!.specialVictoryPoints = 10;
    vpWinState.players[0]!.resources = { brick: 0, lumber: 0, ore: 1, grain: 1, wool: 1 };
    vpWinState = applyAction(vpWinState, "p1", { type: "buy_development_card" });
    expect(vpWinState.winnerId).toBeNull();
    expect(vpWinState.phase).toBe("turn_action");

    // Give both P1 and P2 wonderProgress 1 (tied!) with P1 at >= 10 VP -> MUST NOT WIN!
    const p1Owned = vpWinState.board.sites.find((s) => s.id === p1Wonder.id) as Extract<BoardSiteView, { type: "wonder" }>;
    const p2Owned = vpWinState.board.sites.find((s) => s.id === p2Wonder.id) as Extract<BoardSiteView, { type: "wonder" }>;
    p1Owned.ownerId = "p1";
    p1Owned.claimed = true;
    p1Owned.progress = 0;
    p2Owned.ownerId = "p2";
    p2Owned.claimed = true;
    p2Owned.progress = 1;
    vpWinState.players[1]!.wonderProgress = 1;

    vpWinState.players[0]!.resources = { ...p1Owned.buildCost };
    vpWinState = applyAction(vpWinState, "p1", { type: "build_wonder_level", wonderId: "grand_theater" });
    expect(vpWinState.players[0]!.wonderProgress).toBe(1);
    expect(vpWinState.winnerId).toBeNull();

    // P1 builds Level 2 (strictly ahead of P2's Level 1) at >= 10 VP -> WINS IMMEDIATELY!
    vpWinState.players[0]!.resources = { ...p1Owned.buildCost };
    vpWinState = applyAction(vpWinState, "p1", { type: "build_wonder_level", wonderId: "grand_theater" });
    expect(vpWinState.players[0]!.wonderProgress).toBe(2);
    expect(vpWinState.phase).toBe("game_over");
    expect(vpWinState.winnerId).toBe("p1");
  });
});

describe("Scenario 9: New World", () => {
  it("auto-generates valid 42-hex (3-4p) and 63-hex (5-6p) boards with off-board robber & pirate start, +1 VP unexplored island bonus, and 12 VP victory", () => {
    for (const [playerCount, expectedHexes] of [
      [4, 42],
      [6, 63]
    ] as const) {
      let state = createScenarioMatch("seafarers.new_world", {
        seed: `new-world-auto-${playerCount}`,
        playerCount,
        layoutMode: "official_variable",
        newWorldScenarioSetupEnabled: false
      });

      expect(state.phase).toBe("setup_forward");
      expect(state.board.tiles).toHaveLength(expectedHexes);

      // Both robber and pirate start off-board on the frame
      expect(state.board.tiles.some((tile) => tile.robber)).toBe(false);
      expect(state.board.tiles.some((tile) => tile.occupant === "pirate")).toBe(false);
      expect(state.pirateOnFrame).toBe(true);

      // No adjacent red numbers (6/8) and no 6/8 on gold
      for (const tile of state.board.tiles) {
        if (tile.terrain === "gold") {
          expect(tile.token).not.toBe(6);
          expect(tile.token).not.toBe(8);
        }
      }
      for (const edge of state.board.edges) {
        const redTiles = edge.tileIds
          .map((id) => getTileById(state, id))
          .filter((tile) => tile.token === 6 || tile.token === 8);
        expect(redTiles.length).toBeLessThan(2);
      }

      // First robber move works cleanly when currentRobberTile === null (any visible land tile legal)
      state = completeSetup(state);
      state.phase = "robber_interrupt";
      state.currentPlayerIndex = 0;
      state.robberState = { resumePhase: "turn_action", pendingDiscardByPlayerId: {} };

      const robberSnap = createSnapshot(state, "p1");
      const visibleLandCount = state.board.tiles.filter(isVisibleLandTile).length;
      expect(robberSnap.allowedMoves.robberMoveOptions).toHaveLength(visibleLandCount);
      // Pirate is already on frame -> cannot pick PIRATE_FRAME_TILE_ID, CAN pick any sea tile
      expect(robberSnap.allowedMoves.pirateMoveOptions.some((o) => o.tileId === PIRATE_FRAME_TILE_ID)).toBe(false);
      expect(robberSnap.allowedMoves.pirateMoveOptions.length).toBeGreaterThan(0);

      const firstRobberOption = robberSnap.allowedMoves.robberMoveOptions[0]!;
      const firstRobberTarget = firstRobberOption.tileId;
      state = applyAction(state, "p1", {
        type: "move_robber",
        tileId: firstRobberTarget,
        ...(firstRobberOption.targetPlayerIds[0]
          ? { targetPlayerId: firstRobberOption.targetPlayerIds[0] }
          : {})
      });
      expect(getTileById(state, firstRobberTarget).robber).toBe(true);
      expect(state.phase).toBe("turn_action");

      // Unexplored island bonus grants +1 VP and tracks claimedByPlayerIds
      const p1 = state.players.find((p) => p.id === "p1")!;
      const unexploredIsland = getIslandsSummary(state).find(
        (island) => !p1.homeRegionIds.includes(island.id)
      );
      if (unexploredIsland) {
        const targetVertex = findOpenLandVerticesOnRegion(
          state,
          (v) => v.islandId === unexploredIsland.id,
          1
        )[0];
        if (targetVertex) {
          prepareTurnState(state, "p1", "turn_action", 5);
          attachRouteToVertex(state, "p1", targetVertex.id);
          state.players.find((p) => p.id === "p1")!.resources = {
            brick: 1,
            lumber: 1,
            grain: 1,
            wool: 1,
            ore: 0
          };
          state = applyAction(state, "p1", { type: "build_settlement", vertexId: targetVertex.id });
          expect(state.players.find((p) => p.id === "p1")!.specialVictoryPoints).toBe(1);
          const marker = state.board.scenarioMarkers.find(
            (m) => m.type === "island_reward" && m.regionId === unexploredIsland.id
          );
          if (marker?.type === "island_reward") {
            expect(marker.claimedByPlayerIds).toContain("p1");
          }
        }
      }

      // Reaches 12 VP victory
      prepareTurnState(state, "p1", "turn_action", 6);
      const p1Win = state.players.find((p) => p.id === "p1")!;
      const currentVP = createSnapshot(state, "p1").players.find((p) => p.id === "p1")!.totalVictoryPoints!;
      p1Win.specialVictoryPoints += 11 - currentVP;
      p1Win.resources = { brick: 0, lumber: 0, grain: 2, wool: 0, ore: 3 };
      const wonNewWorld = applyAction(state, "p1", { type: "build_city", vertexId: p1Win.settlements[0]! });
      expect(wonNewWorld.phase).toBe("game_over");
      expect(wonNewWorld.winnerId).toBe("p1");
    }
  });

  it("supports interactive scenario_setup mode for both 42-hex (3-4p) and 63-hex (5-6p) and transitions cleanly to setup_forward", () => {
    for (const [playerCount, expectedHexes] of [
      [3, 42],
      [5, 63]
    ] as const) {
      const seed = `new-world-interactive-${playerCount}`;
      // Use auto-generated match with same seed as a guaranteed valid blueprint for tiles, tokens, and ports
      const blueprint = createScenarioMatch("seafarers.new_world", {
        seed,
        playerCount,
        layoutMode: "official_variable",
        newWorldScenarioSetupEnabled: false
      });

      let state = createScenarioMatch("seafarers.new_world", {
        seed,
        playerCount,
        layoutMode: "official_variable",
        newWorldScenarioSetupEnabled: true
      });

      expect(state.phase).toBe("scenario_setup");
      expect(state.board.tiles).toHaveLength(expectedHexes);
      const initialSnap = createSnapshot(state, "p1");
      expect(initialSnap.scenarioSetup?.stage).toBe("tiles");
      expect(initialSnap.scenarioSetup?.placeableTileIds).toHaveLength(expectedHexes);

      // 1. Place all tiles
      for (const tile of blueprint.board.tiles) {
        state = applyAction(state, "p1", {
          type: "scenario_setup_place_tile",
          tileId: tile.id,
          terrain: tile.terrain!
        });
      }
      expect(createSnapshot(state, "p1").scenarioSetup?.stage).toBe("tokens");

      // 2. Place all tokens
      for (const tile of blueprint.board.tiles) {
        if (tile.token !== null) {
          state = applyAction(state, "p1", {
            type: "scenario_setup_place_token",
            tileId: tile.id,
            token: tile.token
          });
        }
      }
      expect(createSnapshot(state, "p1").scenarioSetup?.stage).toBe("ports");

      // 3. Place all ports
      for (const port of blueprint.board.ports) {
        state = applyAction(state, "p1", {
          type: "scenario_setup_place_port",
          edgeId: port.edgeId,
          portType: port.type as PortType
        });
      }
      const readySnap = createSnapshot(state, "p1");
      expect(readySnap.scenarioSetup?.stage).toBe("ready");
      expect(readySnap.scenarioSetup?.validationErrorCode).toBeNull();

      // 4. All players mark ready -> transitions to setup_forward
      for (let i = 0; i < state.players.length; i += 1) {
        const player = state.players[i]!;
        state = applyAction(state, player.id, {
          type: "scenario_setup_set_ready",
          ready: true
        });
        if (i < state.players.length - 1) {
          expect(state.phase).toBe("scenario_setup");
        }
      }

      expect(state.phase).toBe("setup_forward");
      expect(state.scenarioSetupState).toBeNull();
      expect(state.pirateOnFrame).toBe(true);
      expect(state.board.tiles.some((tile) => tile.robber)).toBe(false);
      expect(state.eventLog.at(-1)?.type).toBe("scenario_setup_completed");
      expect(createSnapshot(state, state.players[0]!.id).allowedMoves.initialSettlementVertexIds.length).toBeGreaterThan(0);
    }
  });
});
