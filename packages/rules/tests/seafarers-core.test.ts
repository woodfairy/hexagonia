import { describe, expect, it } from "vitest";
import {
  PIRATE_FRAME_TILE_ID,
  PLAYER_COLORS,
  createGameConfig,
  totalResources,
  type EdgeView,
  type ScenarioId
} from "@hexagonia/shared";
import {
  applyAction,
  createMatchState,
  createSnapshot,
  type GameState
} from "../src/engine";
import { SeededRandom } from "../src/random";

function createPlayers(count = 3) {
  const names = ["Alice", "Bob", "Cara", "Dino", "Ella", "Finn"];
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    username: names[index] ?? `Player${index + 1}`,
    color: PLAYER_COLORS[index]!,
    seatIndex: index
  }));
}

function createSeafarersState(
  scenarioId: ScenarioId,
  options?: {
    seed?: string;
    playerCount?: number;
    boardSize?: "standard" | "extended";
    layoutMode?: "official_fixed" | "official_variable";
    turnRule?: "standard" | "paired_players" | "special_build_phase";
    friendlyRobber?: boolean;
  }
): GameState {
  const playerCount = options?.playerCount ?? 3;
  const boardSize = options?.boardSize ?? (playerCount >= 5 ? "extended" : "standard");
  return createMatchState({
    matchId: `match-${scenarioId}-${options?.seed ?? "seed"}`,
    roomId: "room-1",
    seed: options?.seed ?? `seed-${scenarioId}`,
    gameConfig: createGameConfig({
      rulesFamily: scenarioId === "base.standard" ? "base" : "seafarers",
      scenarioId,
      layoutMode: options?.layoutMode ?? (scenarioId === "base.standard" ? "official_variable" : "official_fixed"),
      boardSize,
      turnRule: options?.turnRule ?? "standard",
      scenarioOptions: {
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
  turn = 3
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
  } else if (!player.cities.includes(vertexId)) {
    player.cities.push(vertexId);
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

function findRandomStateForTotal(total: number): string {
  for (let candidate = 1; candidate < 100_000; candidate += 1) {
    const seed = `seafarers-roll-${candidate}`;
    const rng = new SeededRandom(seed);
    if (rng.nextInt(1, 6) + rng.nextInt(1, 6) === total) {
      return seed;
    }
  }
  throw new Error(`Could not find deterministic RNG state for total ${total}.`);
}

function getOtherVertexId(edge: EdgeView, vertexId: string): string {
  return edge.vertexIds[0] === vertexId ? edge.vertexIds[1] : edge.vertexIds[0];
}

function findShipMoveTestGeometry(state: GameState) {
  const edgeById = new Map(state.board.edges.map((edge) => [edge.id, edge]));
  const vertexById = new Map(state.board.vertices.map((vertex) => [vertex.id, vertex]));

  for (const v0 of state.board.vertices) {
    if (!v0.coastal || v0.building) {
      continue;
    }
    const v0ShipEdges = v0.edgeIds
      .map((id) => edgeById.get(id)!)
      .filter((edge) => edge.shipAllowed && !edge.blockedByPirate && !edge.ownerId);
    if (v0ShipEdges.length < 2) {
      continue;
    }

    for (const e0 of v0ShipEdges) {
      const v1 = vertexById.get(getOtherVertexId(e0, v0.id))!;
      const altAtV0 = v0ShipEdges.find((edge) => {
        if (edge.id === e0.id) {
          return false;
        }
        const vAlt = vertexById.get(getOtherVertexId(edge, v0.id))!;
        return vAlt.edgeIds.some((candidateId) => {
          if (candidateId === edge.id || candidateId === e0.id) {
            return false;
          }
          const candidate = edgeById.get(candidateId)!;
          return candidate.shipAllowed && !candidate.blockedByPirate && !candidate.ownerId;
        });
      });
      if (!altAtV0) {
        continue;
      }

      for (const e1Id of v1.edgeIds) {
        if (e1Id === e0.id) {
          continue;
        }
        const e1 = edgeById.get(e1Id)!;
        if (!e1.shipAllowed || e1.blockedByPirate || e1.ownerId) {
          continue;
        }
        const v2 = vertexById.get(getOtherVertexId(e1, v1.id))!;
        if (v2.id === v0.id || v0.adjacentVertexIds.includes(v2.id)) {
          continue;
        }

        const disconnectedEdge = v2.edgeIds
          .map((id) => edgeById.get(id)!)
          .find(
            (edge) =>
              edge.id !== e1.id &&
              edge.shipAllowed &&
              !edge.blockedByPirate &&
              !edge.ownerId &&
              !edge.vertexIds.includes(v0.id) &&
              !edge.vertexIds.includes(v1.id)
          );
        if (!disconnectedEdge) {
          continue;
        }

        return {
          v0Id: v0.id,
          v1Id: v1.id,
          v2Id: v2.id,
          ship1EdgeId: e0.id,
          ship2EdgeId: e1.id,
          altTargetEdgeId: altAtV0.id,
          disconnectedEdgeId: disconnectedEdge.id
        };
      }
    }
  }

  throw new Error("Could not find ship-movement test geometry.");
}

function findHeadOnFogGeometry(state: GameState) {
  const tileById = new Map(state.board.tiles.map((tile) => [tile.id, tile]));
  const vertexById = new Map(state.board.vertices.map((vertex) => [vertex.id, vertex]));
  const edgeById = new Map(state.board.edges.map((edge) => [edge.id, edge]));

  for (const edge of state.board.edges) {
    if (!edge.shipAllowed || edge.blockedByPirate || edge.ownerId) {
      continue;
    }
    const edgeTouchesFogDirectly = edge.tileIds.some((tileId) => {
      const tile = tileById.get(tileId);
      return tile?.kind === "fog" && tile.hidden;
    });
    if (edgeTouchesFogDirectly) {
      continue;
    }

    for (const tipVertexId of edge.vertexIds) {
      const baseVertexId = getOtherVertexId(edge, tipVertexId);
      const tipVertex = vertexById.get(tipVertexId)!;
      const baseVertex = vertexById.get(baseVertexId)!;

      const fogTilesAtTip = tipVertex.tileIds
        .map((tileId) => tileById.get(tileId)!)
        .filter((tile) => tile.kind === "fog" && tile.hidden);
      const fogTilesAtBase = baseVertex.tileIds
        .map((tileId) => tileById.get(tileId)!)
        .filter((tile) => tile.kind === "fog" && tile.hidden);

      if (fogTilesAtTip.length !== 1 || fogTilesAtBase.length !== 0) {
        continue;
      }

      const approachEdge = baseVertex.edgeIds
        .map((id) => edgeById.get(id)!)
        .find((candidate) => {
          if (candidate.id === edge.id || !candidate.shipAllowed || candidate.blockedByPirate || candidate.ownerId) {
            return false;
          }
          const farVertex = vertexById.get(getOtherVertexId(candidate, baseVertexId))!;
          return !farVertex.tileIds.some((tileId) => {
            const tile = tileById.get(tileId);
            return tile?.kind === "fog" && tile.hidden;
          });
        });

      const followUpEdge = baseVertex.edgeIds
        .map((id) => edgeById.get(id)!)
        .find(
          (candidate) =>
            candidate.id !== edge.id &&
            candidate.id !== approachEdge?.id &&
            candidate.shipAllowed &&
            !candidate.blockedByPirate &&
            !candidate.ownerId
        );

      if (!approachEdge || !followUpEdge) {
        continue;
      }

      return {
        fogTileId: fogTilesAtTip[0]!.id,
        headOnEdgeId: edge.id,
        approachEdgeId: approachEdge.id,
        followUpEdgeId: followUpEdge.id,
        baseVertexId,
        tipVertexId
      };
    }
  }

  throw new Error("Could not find head-on Fog Islands geometry.");
}

function findLinearShipPath(state: GameState, length: number): string[] {
  const edgeById = new Map(state.board.edges.map((edge) => [edge.id, edge]));
  const vertexById = new Map(state.board.vertices.map((vertex) => [vertex.id, vertex]));

  const extend = (currentVertexId: string, usedEdges: Set<string>, usedVertices: Set<string>, path: string[]): string[] | null => {
    if (path.length === length) {
      return path;
    }
    const vertex = vertexById.get(currentVertexId)!;
    for (const edgeId of vertex.edgeIds) {
      if (usedEdges.has(edgeId)) {
        continue;
      }
      const edge = edgeById.get(edgeId)!;
      if (!edge.shipAllowed || edge.blockedByPirate || edge.ownerId) {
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

  for (const edge of state.board.edges) {
    if (!edge.shipAllowed || edge.blockedByPirate || edge.ownerId) {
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

  throw new Error(`Could not find a linear ship path of length ${length}.`);
}

describe("seafarers core rules hardening", () => {
  describe("ship movement", () => {
    it("enforces at most 1 ship move per turn, rejects self-move, excludes disconnected targets, and resets next turn", () => {
      const state = createSeafarersState("seafarers.heading_for_new_shores", { seed: "ship-move-1" });
      prepareTurnState(state, "p1", "turn_action", 3);

      const geom = findShipMoveTestGeometry(state);
      placeBuildingDirect(state, "p1", geom.v0Id, "settlement");
      placeRouteDirect(state, "p1", geom.ship1EdgeId, "ship", 1);
      placeRouteDirect(state, "p1", geom.ship2EdgeId, "ship", 1);

      const beforeSnapshot = createSnapshot(state, "p1");
      const p1Before = beforeSnapshot.players.find((player) => player.id === "p1")!;
      expect(p1Before.hasMovedShipThisTurn).toBe(false);
      expect(beforeSnapshot.allowedMoves.movableShipEdgeIds).toEqual([geom.ship2EdgeId]);
      expect(beforeSnapshot.allowedMoves.movableShipTargets[geom.ship2EdgeId]).toContain(geom.altTargetEdgeId);
      expect(beforeSnapshot.allowedMoves.movableShipTargets[geom.ship2EdgeId]).not.toContain(geom.ship2EdgeId);
      expect(beforeSnapshot.allowedMoves.movableShipTargets[geom.ship2EdgeId]).not.toContain(geom.disconnectedEdgeId);

      // Self-move rejected
      expect(() =>
        applyAction(state, "p1", {
          type: "move_ship",
          fromEdgeId: geom.ship2EdgeId,
          toEdgeId: geom.ship2EdgeId
        })
      ).toThrow(/ship_move_invalid/);

      // Disconnected target rejected (only connected via lifted source ship!)
      expect(() =>
        applyAction(state, "p1", {
          type: "move_ship",
          fromEdgeId: geom.ship2EdgeId,
          toEdgeId: geom.disconnectedEdgeId
        })
      ).toThrow(/ship_move_invalid/);

      // Valid move succeeds with zero resources required
      const movedState = applyAction(state, "p1", {
        type: "move_ship",
        fromEdgeId: geom.ship2EdgeId,
        toEdgeId: geom.altTargetEdgeId
      });

      const movedSnapshot = createSnapshot(movedState, "p1");
      const p1After = movedSnapshot.players.find((player) => player.id === "p1")!;
      expect(p1After.hasMovedShipThisTurn).toBe(true);
      expect(movedSnapshot.allowedMoves.movableShipEdgeIds).toEqual([]);
      expect(movedSnapshot.allowedMoves.movableShipTargets).toEqual({});
      expect(movedState.board.edges.find((edge) => edge.id === geom.altTargetEdgeId)?.placedOnTurn).toBe(3);

      // Second ship move on the same turn is rejected even though ship1EdgeId is now an open end
      expect(() =>
        applyAction(movedState, "p1", {
          type: "move_ship",
          fromEdgeId: geom.ship1EdgeId,
          toEdgeId: geom.ship2EdgeId
        })
      ).toThrow(/ship_move_limit_reached/);

      // Ending turn advances turn to 4 and resets hasMovedShipThisTurn via resetTurnFlags
      const nextTurnState = applyAction(movedState, "p1", { type: "end_turn" });
      expect(nextTurnState.turn).toBe(4);
      expect(nextTurnState.players.find((player) => player.id === "p1")!.hasMovedShipThisTurn).toBe(false);

      // Put p1 back in turn_action on turn 4 without touching hasMovedShipThisTurn manually
      nextTurnState.phase = "turn_action";
      nextTurnState.currentPlayerIndex = 0;
      const nextTurnSnapshot = createSnapshot(nextTurnState, "p1");
      expect(nextTurnSnapshot.allowedMoves.movableShipEdgeIds).toEqual(
        expect.arrayContaining([geom.ship1EdgeId, geom.altTargetEdgeId])
      );
    });

    it("keeps a shipping route open at an opponent's building, but closes it at the player's own building", () => {
      const state = createSeafarersState("seafarers.heading_for_new_shores", { seed: "ship-open-end" });
      prepareTurnState(state, "p1", "turn_action", 3);

      const geom = findShipMoveTestGeometry(state);
      placeBuildingDirect(state, "p1", geom.v0Id, "settlement");
      placeRouteDirect(state, "p1", geom.ship1EdgeId, "ship", 1);
      placeRouteDirect(state, "p1", geom.ship2EdgeId, "ship", 1);

      // Opponent building at far end v2 does NOT close p1's shipping route
      placeBuildingDirect(state, "p2", geom.v2Id, "settlement");
      const withOpponentSnapshot = createSnapshot(state, "p1");
      expect(withOpponentSnapshot.allowedMoves.movableShipEdgeIds).toContain(geom.ship2EdgeId);
      expect(withOpponentSnapshot.allowedMoves.movableShipTargets[geom.ship2EdgeId]).toContain(geom.altTargetEdgeId);

      // Own building at far end v2 DOES close p1's shipping route
      const v2 = state.board.vertices.find((vertex) => vertex.id === geom.v2Id)!;
      v2.building = { ownerId: "p1", color: state.players[0]!.color, type: "settlement" };
      state.players[1]!.settlements = [];
      state.players[0]!.settlements.push(geom.v2Id);

      const withOwnSnapshot = createSnapshot(state, "p1");
      expect(withOwnSnapshot.allowedMoves.movableShipEdgeIds).toEqual([]);
      expect(() =>
        applyAction(state, "p1", {
          type: "move_ship",
          fromEdgeId: geom.ship2EdgeId,
          toEdgeId: geom.altTargetEdgeId
        })
      ).toThrow(/ship_not_movable/);
    });

    it("forbids moving warships", () => {
      const state = createSeafarersState("seafarers.heading_for_new_shores", { seed: "warship-lock" });
      prepareTurnState(state, "p1", "turn_action", 3);

      const geom = findShipMoveTestGeometry(state);
      placeBuildingDirect(state, "p1", geom.v0Id, "settlement");
      placeRouteDirect(state, "p1", geom.ship1EdgeId, "ship", 1);
      placeRouteDirect(state, "p1", geom.ship2EdgeId, "warship", 1);

      const snapshot = createSnapshot(state, "p1");
      expect(snapshot.allowedMoves.movableShipEdgeIds).not.toContain(geom.ship2EdgeId);
      expect(() =>
        applyAction(state, "p1", {
          type: "move_ship",
          fromEdgeId: geom.ship2EdgeId,
          toEdgeId: geom.altTargetEdgeId
        })
      ).toThrow(/ship_not_movable/);
    });

    it("blocks ship movement during special_build and allows it during paired_player_action", () => {
      const specialState = createSeafarersState("seafarers.heading_for_new_shores", {
        seed: "ship-special-build",
        turnRule: "special_build_phase"
      });
      prepareTurnState(specialState, "p1", "turn_action", 3);
      const geom = findShipMoveTestGeometry(specialState);
      placeBuildingDirect(specialState, "p2", geom.v0Id, "settlement");
      placeRouteDirect(specialState, "p2", geom.ship1EdgeId, "ship", 1);
      placeRouteDirect(specialState, "p2", geom.ship2EdgeId, "ship", 1);

      const inSpecialBuild = applyAction(specialState, "p1", { type: "end_turn" });
      expect(inSpecialBuild.phase).toBe("special_build");
      expect(inSpecialBuild.players[inSpecialBuild.currentPlayerIndex]?.id).toBe("p2");

      const specialSnapshot = createSnapshot(inSpecialBuild, "p2");
      expect(specialSnapshot.allowedMoves.movableShipEdgeIds).toEqual([]);
      expect(specialSnapshot.allowedMoves.movableShipTargets).toEqual({});
      expect(() =>
        applyAction(inSpecialBuild, "p2", {
          type: "move_ship",
          fromEdgeId: geom.ship2EdgeId,
          toEdgeId: geom.altTargetEdgeId
        })
      ).toThrow(/action_phase_not_allowed/);

      // Paired player action allows ship movement and resets hasMovedShipThisTurn
      const pairedState = createSeafarersState("seafarers.heading_for_new_shores", {
        seed: "ship-paired-action",
        playerCount: 5,
        turnRule: "paired_players"
      });
      prepareTurnState(pairedState, "p1", "turn_action", 3);
      const pairedGeom = findShipMoveTestGeometry(pairedState);
      // With 5 players, paired player for p1 (index 0) is index 3 (p4)
      placeBuildingDirect(pairedState, "p4", pairedGeom.v0Id, "settlement");
      placeRouteDirect(pairedState, "p4", pairedGeom.ship1EdgeId, "ship", 1);
      placeRouteDirect(pairedState, "p4", pairedGeom.ship2EdgeId, "ship", 1);
      pairedState.players.find((player) => player.id === "p4")!.hasMovedShipThisTurn = true;

      const inPaired = applyAction(pairedState, "p1", { type: "end_turn" });
      expect(inPaired.phase).toBe("paired_player_action");
      expect(inPaired.players[inPaired.currentPlayerIndex]?.id).toBe("p4");

      const pairedSnapshot = createSnapshot(inPaired, "p4");
      expect(pairedSnapshot.players.find((player) => player.id === "p4")!.hasMovedShipThisTurn).toBe(false);
      expect(pairedSnapshot.allowedMoves.movableShipEdgeIds).toContain(pairedGeom.ship2EdgeId);

      const movedInPaired = applyAction(inPaired, "p4", {
        type: "move_ship",
        fromEdgeId: pairedGeom.ship2EdgeId,
        toEdgeId: pairedGeom.altTargetEdgeId
      });
      expect(movedInPaired.players.find((player) => player.id === "p4")!.hasMovedShipThisTurn).toBe(true);
    });

    it("still allows moving an existing ship when the player has 15/15 ships built", () => {
      const state = createSeafarersState("seafarers.heading_for_new_shores", { seed: "ship-move-15" });
      prepareTurnState(state, "p1", "turn_action", 3);

      const geom = findShipMoveTestGeometry(state);
      placeBuildingDirect(state, "p1", geom.v0Id, "settlement");
      placeRouteDirect(state, "p1", geom.ship1EdgeId, "ship", 1);
      placeRouteDirect(state, "p1", geom.ship2EdgeId, "ship", 1);

      // Fill remaining 13 ship pieces elsewhere on the board (disjoint from geom.altTargetEdgeId and geom.v2Id)
      const reserved = new Set([geom.ship1EdgeId, geom.ship2EdgeId, geom.altTargetEdgeId]);
      const extraShipEdges = state.board.edges
        .filter(
          (edge) =>
            edge.shipAllowed &&
            !edge.blockedByPirate &&
            !edge.ownerId &&
            !reserved.has(edge.id) &&
            !edge.vertexIds.includes(geom.v0Id) &&
            !edge.vertexIds.includes(geom.v1Id) &&
            !edge.vertexIds.includes(geom.v2Id)
        )
        .slice(0, 13);
      expect(extraShipEdges).toHaveLength(13);
      for (const edge of extraShipEdges) {
        placeRouteDirect(state, "p1", edge.id, "ship", 1);
      }

      const p1 = state.players.find((player) => player.id === "p1")!;
      expect(p1.ships).toHaveLength(15);

      const snapshot = createSnapshot(state, "p1");
      // Cannot BUILD a 16th ship
      expect(snapshot.allowedMoves.shipEdgeIds).toEqual([]);
      // CAN still MOVE an existing open ship
      expect(snapshot.allowedMoves.movableShipEdgeIds).toContain(geom.ship2EdgeId);
      expect(snapshot.allowedMoves.movableShipTargets[geom.ship2EdgeId]).toContain(geom.altTargetEdgeId);

      const afterMove = applyAction(state, "p1", {
        type: "move_ship",
        fromEdgeId: geom.ship2EdgeId,
        toEdgeId: geom.altTargetEdgeId
      });
      const p1After = afterMove.players.find((player) => player.id === "p1")!;
      expect(p1After.ships).toHaveLength(15);
      expect(p1After.ships).toContain(geom.altTargetEdgeId);
      expect(p1After.ships).not.toContain(geom.ship2EdgeId);
    });
  });

  describe("pirate vs robber and friendly robber", () => {
    it("completely disables the pirate in base.standard", () => {
      const state = createSeafarersState("base.standard", { seed: "base-no-pirate" });
      state.phase = "robber_interrupt";
      state.setupState = null;
      state.turn = 2;
      state.currentPlayerIndex = 0;
      state.robberState = {
        resumePhase: "turn_action",
        pendingDiscardByPlayerId: {}
      };

      const snapshot = createSnapshot(state, "p1");
      expect(snapshot.allowedMoves.pirateMoveOptions).toEqual([]);
      expect(snapshot.allowedMoves.robberMoveOptions.length).toBeGreaterThan(0);

      expect(() =>
        applyAction(state, "p1", {
          type: "move_pirate",
          tileId: PIRATE_FRAME_TILE_ID
        })
      ).toThrow(/pirate_must_move/);
    });

    it("rejects moving the robber onto sea tiles, hidden fog tiles, and the current robber tile", () => {
      const state = createSeafarersState("seafarers.fog_islands", { seed: "robber-validation" });
      state.phase = "robber_interrupt";
      state.setupState = null;
      state.turn = 2;
      state.currentPlayerIndex = 0;
      state.robberState = {
        resumePhase: "turn_action",
        pendingDiscardByPlayerId: {}
      };

      const currentRobberTile = state.board.tiles.find((tile) => tile.robber)!;
      const seaTile = state.board.tiles.find((tile) => tile.terrain === "sea" && !tile.hidden)!;
      const hiddenFogTile = state.board.tiles.find((tile) => tile.kind === "fog" && tile.hidden)!;

      const snapshot = createSnapshot(state, "p1");
      const allowedTileIds = snapshot.allowedMoves.robberMoveOptions.map((option) => option.tileId);
      expect(allowedTileIds).not.toContain(currentRobberTile.id);
      expect(allowedTileIds).not.toContain(seaTile.id);
      expect(allowedTileIds).not.toContain(hiddenFogTile.id);

      expect(() => applyAction(state, "p1", { type: "move_robber", tileId: currentRobberTile.id })).toThrow(
        /robber_must_move/
      );
      expect(() => applyAction(state, "p1", { type: "move_robber", tileId: seaTile.id })).toThrow(/robber_must_move/);
      expect(() => applyAction(state, "p1", { type: "move_robber", tileId: hiddenFogTile.id })).toThrow(
        /robber_must_move/
      );
    });

    it("enforces Friendly Robber protection for <= 2 public VP players and falls back safely without softlock", () => {
      const state = createSeafarersState("seafarers.heading_for_new_shores", {
        seed: "friendly-robber-1",
        friendlyRobber: true
      });
      state.phase = "robber_interrupt";
      state.setupState = null;
      state.turn = 3;
      state.currentPlayerIndex = 0;
      state.robberState = {
        resumePhase: "turn_action",
        pendingDiscardByPlayerId: {}
      };

      const landTiles = state.board.tiles.filter(
        (tile) => tile.terrain !== "sea" && !tile.hidden && !tile.robber
      );
      const protectedTile = landTiles[0]!;
      const unprotectedTile = landTiles.find(
        (tile) =>
          tile.id !== protectedTile.id &&
          tile.vertexIds.every((vId) => !protectedTile.vertexIds.includes(vId))
      )!;

      // p2 has 2 public VP + 1 hidden VP dev card -> STILL protected (public VP === 2)
      placeBuildingDirect(state, "p2", protectedTile.vertexIds[0]!, "settlement");
      const secondP2Vertex = state.board.vertices.find(
        (v) =>
          !v.building &&
          !protectedTile.vertexIds.includes(v.id) &&
          !unprotectedTile.vertexIds.includes(v.id) &&
          !v.adjacentVertexIds.includes(protectedTile.vertexIds[0]!)
      )!;
      placeBuildingDirect(state, "p2", secondP2Vertex.id, "settlement");
      state.players[1]!.developmentCards.push({ id: "vp-hidden", type: "victory_point", boughtOnTurn: 1 });
      state.players[1]!.resources.brick = 2;

      // p3 has 3 public VP (city + settlement) -> NOT protected
      placeBuildingDirect(state, "p3", unprotectedTile.vertexIds[0]!, "city");
      const extraP3Vertex = state.board.vertices.find(
        (v) =>
          !v.building &&
          !protectedTile.vertexIds.includes(v.id) &&
          !unprotectedTile.vertexIds.includes(v.id) &&
          !v.adjacentVertexIds.includes(unprotectedTile.vertexIds[0]!) &&
          !v.adjacentVertexIds.includes(protectedTile.vertexIds[0]!)
      )!;
      placeBuildingDirect(state, "p3", extraP3Vertex.id, "settlement");
      state.players[2]!.resources.ore = 2;

      const snapshot = createSnapshot(state, "p1");
      const allowedRobberTileIds = snapshot.allowedMoves.robberMoveOptions.map((option) => option.tileId);
      expect(allowedRobberTileIds).not.toContain(protectedTile.id);
      expect(allowedRobberTileIds).toContain(unprotectedTile.id);

      expect(() =>
        applyAction(state, "p1", {
          type: "move_robber",
          tileId: protectedTile.id
        })
      ).toThrow(/robber_must_move/);

      // Fallback case: if EVERY non-robber land tile touches protected p2, fallback prevents softlock,
      // and p2 still cannot be stolen from when an unprotected player is on the tile.
      const fallbackState = createSeafarersState("base.standard", {
        seed: "friendly-robber-fallback",
        friendlyRobber: true
      });
      fallbackState.phase = "robber_interrupt";
      fallbackState.setupState = null;
      fallbackState.turn = 3;
      fallbackState.currentPlayerIndex = 0;
      fallbackState.robberState = {
        resumePhase: "turn_action",
        pendingDiscardByPlayerId: {}
      };
      // Give p2 a building on every non-robber tile while keeping public VP <= 2 via a single direct assignment per tile test:
      // Actually place 1 settlement of p2 on one vertex per uncovered land tile, then cap public VP via negative? No,
      // even cleaner: put p2 on 2 vertices and make all other tiles hidden/robber? Better: check with 2 vertices touching up to 6 tiles
      // and mark other land tiles as sea so every remaining land tile touches p2!
      const targetTile = fallbackState.board.tiles.find((tile) => !tile.robber)!;
      placeBuildingDirect(fallbackState, "p2", targetTile.vertexIds[0]!, "settlement");
      fallbackState.players[1]!.resources.brick = 1;
      placeBuildingDirect(fallbackState, "p3", targetTile.vertexIds[2]!, "city");
      fallbackState.players[2]!.specialVictoryPoints = 1; // 3 public VP
      fallbackState.players[2]!.resources.ore = 1;

      for (const tile of fallbackState.board.tiles) {
        if (tile.id !== targetTile.id && !tile.robber) {
          tile.terrain = "sea";
          tile.kind = "sea";
        }
      }

      const fallbackSnapshot = createSnapshot(fallbackState, "p1");
      expect(fallbackSnapshot.allowedMoves.robberMoveOptions).toHaveLength(1);
      expect(fallbackSnapshot.allowedMoves.robberMoveOptions[0]!.tileId).toBe(targetTile.id);
      expect(fallbackSnapshot.allowedMoves.robberMoveOptions[0]!.targetPlayerIds).toEqual(["p3"]);

      // Explicitly trying to steal from protected p2 is rejected
      expect(() =>
        applyAction(fallbackState, "p1", {
          type: "move_robber",
          tileId: targetTile.id,
          targetPlayerId: "p2"
        })
      ).toThrow(/robber_target_invalid/);

      // Auto-steal steals from unprotected p3 and logs p3 in robber_moved
      const afterFallback = applyAction(fallbackState, "p1", {
        type: "move_robber",
        tileId: targetTile.id
      });
      expect(afterFallback.players[0]!.resources.ore).toBe(1);
      expect(afterFallback.players[1]!.resources.brick).toBe(1);
      expect(afterFallback.eventLog.at(-1)).toEqual(
        expect.objectContaining({
          type: "robber_moved",
          payload: {
            tileId: targetTile.id,
            targetPlayerId: "p3"
          }
        })
      );
    });

    it("enforces Friendly Robber for the pirate and logs actual auto-stolen victim in robber_moved and pirate_moved", () => {
      const state = createSeafarersState("seafarers.heading_for_new_shores", {
        seed: "friendly-pirate-and-events",
        layoutMode: "official_fixed",
        friendlyRobber: true
      });
      state.phase = "robber_interrupt";
      state.setupState = null;
      state.turn = 3;
      state.currentPlayerIndex = 0;
      state.robberState = {
        resumePhase: "turn_action",
        pendingDiscardByPlayerId: {}
      };

      const seaTiles = state.board.tiles.filter(
        (tile) => tile.terrain === "sea" && tile.occupant !== "pirate"
      );
      const protectedSeaTile = seaTiles[0]!;
      const unprotectedSeaTile = seaTiles.find(
        (tile) =>
          tile.id !== protectedSeaTile.id &&
          tile.edgeIds.every((edgeId) => !protectedSeaTile.edgeIds.includes(edgeId))
      )!;
      const pirateStartSeaTile = seaTiles.find(
        (tile) =>
          tile.id !== protectedSeaTile.id &&
          tile.id !== unprotectedSeaTile.id
      )!;

      // Off-board pirate scenarios initialize pirateOnFrame === true and must NOT offer PIRATE_FRAME_TILE_ID while already off-board
      expect(state.pirateOnFrame).toBe(true);
      expect(
        createSnapshot(state, "p1").allowedMoves.pirateMoveOptions.map((option) => option.tileId)
      ).not.toContain(PIRATE_FRAME_TILE_ID);

      // Move pirate onto a sea tile so PIRATE_FRAME_TILE_ID becomes a legal destination
      pirateStartSeaTile.occupant = "pirate";
      state.pirateOnFrame = false;

      // p2 has 2 public VP (protected) with a ship on protectedSeaTile
      state.players[1]!.specialVictoryPoints = 2;
      state.players[1]!.resources.wool = 1;
      placeRouteDirect(state, "p2", protectedSeaTile.edgeIds[0]!, "ship", 1);

      // p3 has 3 public VP (unprotected) with a ship on unprotectedSeaTile
      state.players[2]!.specialVictoryPoints = 3;
      state.players[2]!.resources.grain = 1;
      placeRouteDirect(state, "p3", unprotectedSeaTile.edgeIds[0]!, "ship", 1);

      const snapshot = createSnapshot(state, "p1");
      const allowedPirateTileIds = snapshot.allowedMoves.pirateMoveOptions.map((option) => option.tileId);
      expect(allowedPirateTileIds).not.toContain(protectedSeaTile.id);
      expect(allowedPirateTileIds).toContain(unprotectedSeaTile.id);
      expect(allowedPirateTileIds).toContain(PIRATE_FRAME_TILE_ID);

      expect(() =>
        applyAction(state, "p1", {
          type: "move_pirate",
          tileId: protectedSeaTile.id
        })
      ).toThrow(/pirate_must_move/);

      // Auto-stealing from single eligible victim p3 logs actual targetPlayerId: "p3" in pirate_moved!
      const afterPirate = applyAction(state, "p1", {
        type: "move_pirate",
        tileId: unprotectedSeaTile.id
      });
      expect(afterPirate.players[0]!.resources.grain).toBe(1);
      expect(afterPirate.eventLog.at(-1)).toEqual(
        expect.objectContaining({
          type: "pirate_moved",
          payload: expect.objectContaining({
            tileId: unprotectedSeaTile.id,
            targetPlayerId: "p3",
            stealType: "resource"
          })
        })
      );

      // Also verify single-victim auto-steal on robber_moved without friendlyRobber logs actual targetPlayerId
      const robberState = createSeafarersState("base.standard", { seed: "robber-auto-log" });
      robberState.phase = "robber_interrupt";
      robberState.setupState = null;
      robberState.turn = 2;
      robberState.currentPlayerIndex = 0;
      robberState.robberState = { resumePhase: "turn_action", pendingDiscardByPlayerId: {} };
      const robberTile = robberState.board.tiles.find((tile) => !tile.robber && tile.resource !== "desert")!;
      placeBuildingDirect(robberState, "p2", robberTile.vertexIds[0]!, "settlement");
      robberState.players[1]!.resources.lumber = 1;

      const afterRobber = applyAction(robberState, "p1", {
        type: "move_robber",
        tileId: robberTile.id
      });
      expect(afterRobber.eventLog.at(-1)).toEqual(
        expect.objectContaining({
          type: "robber_moved",
          payload: {
            tileId: robberTile.id,
            targetPlayerId: "p2"
          }
        })
      );
    });
  });

  describe("gold fields", () => {
    it("triggers setup_gold selection when placing the 2nd setup settlement on a Gold hex", () => {
      const state = createSeafarersState("seafarers.heading_for_new_shores", { seed: "setup-gold" });
      // Find a legal setup vertex and turn one of its adjacent land tiles into Gold
      const setupVertexId = createSnapshot(state, "p1").allowedMoves.initialSettlementVertexIds[0]!;
      const setupVertex = state.board.vertices.find((vertex) => vertex.id === setupVertexId)!;
      const adjacentLandTile = setupVertex.tileIds
        .map((tileId) => state.board.tiles.find((tile) => tile.id === tileId)!)
        .find((tile) => tile.terrain !== "sea" && !tile.hidden)!;
      adjacentLandTile.terrain = "gold";
      adjacentLandTile.resource = "desert";

      // Advance to reverse setup stage (grantInitialResources = true) for p3 (index 2)
      state.phase = "setup_reverse";
      state.currentPlayerIndex = 2;
      state.setupState = {
        stage: "settlement",
        currentIndex: 2,
        pendingSettlementVertexId: null,
        stepIndex: 1,
        steps: [
          { direction: "forward", grantInitialResources: false },
          { direction: "reverse", grantInitialResources: true }
        ]
      };

      const afterSettlement = applyAction(state, "p3", {
        type: "place_initial_settlement",
        vertexId: setupVertexId
      });

      expect(afterSettlement.phase).toBe("setup_reverse");
      const goldSnap = createSnapshot(afterSettlement, "p3");
      expect(goldSnap.allowedMoves.goldResourceChoiceCount).toBe(1);
      expect(goldSnap.allowedMoves.goldResourceChoiceSource).toBe("setup_gold");
      expect(goldSnap.allowedMoves.initialRoadEdgeIds).toEqual([]);

      // Cannot place initial road before picking setup gold
      const adjacentEdgeId = setupVertex.edgeIds[0]!;
      expect(() =>
        applyAction(afterSettlement, "p3", {
          type: "place_initial_road",
          edgeId: adjacentEdgeId
        })
      ).toThrow(/gold_selection_pending/);

      // Resolving choose_gold_resource during setup_reverse succeeds and unlocks initial road
      const oreBefore = afterSettlement.players[2]!.resources.ore;
      const afterGold = applyAction(afterSettlement, "p3", {
        type: "choose_gold_resource",
        resources: ["ore"]
      });
      expect(afterGold.players[2]!.resources.ore).toBe(oreBefore + 1);

      const postGoldSnap = createSnapshot(afterGold, "p3");
      expect(postGoldSnap.allowedMoves.goldResourceChoiceCount).toBe(0);
      expect(postGoldSnap.allowedMoves.goldResourceChoiceSource).toBeNull();
      expect(postGoldSnap.allowedMoves.initialRoadEdgeIds.length).toBeGreaterThan(0);

      const afterRoad = applyAction(afterGold, "p3", {
        type: "place_initial_road",
        edgeId: postGoldSnap.allowedMoves.initialRouteOptions[0]!.edgeId,
        routeType: postGoldSnap.allowedMoves.initialRouteOptions[0]!.routeType
      });
      expect(afterRoad.currentPlayerIndex).toBe(1);
    });

    it("orders multi-player gold choices clockwise starting from the active player and clamps under bank scarcity without softlock", () => {
      const state = createSeafarersState("seafarers.heading_for_new_shores", {
        seed: "gold-clockwise",
        playerCount: 4
      });
      // Active player is p3 (index 2). Clockwise order MUST be p3 (2) -> p4 (3) -> p1 (0) -> p2 (1).
      prepareTurnState(state, "p3", "turn_roll", 5);

      const goldTile = state.board.tiles.find((tile) => tile.terrain === "gold" && !tile.robber) ??
        state.board.tiles.find((tile) => tile.terrain !== "sea" && !tile.robber)!;
      goldTile.terrain = "gold";
      goldTile.resource = "desert";
      goldTile.token = 8;

      // Clear any other tiles with token 8 so only this gold hex triggers
      for (const tile of state.board.tiles) {
        if (tile.id !== goldTile.id && tile.token === 8) {
          tile.token = 12;
        }
      }

      // Place p1 (index 0) settlement, p3 (index 2) city (2 gold), p4 (index 3) settlement
      placeBuildingDirect(state, "p1", goldTile.vertexIds[0]!, "settlement");
      placeBuildingDirect(state, "p3", goldTile.vertexIds[2]!, "city");
      placeBuildingDirect(state, "p4", goldTile.vertexIds[4]!, "settlement");

      // Total demand is 2 (p3) + 1 (p4) + 1 (p1) = 4, but bank only has 3 total cards!
      state.bank = { brick: 1, lumber: 1, ore: 1, grain: 0, wool: 0 };
      state.randomState = findRandomStateForTotal(8);

      const afterRoll = applyAction(state, "p3", { type: "roll_dice" });
      expect(afterRoll.pendingGoldSelections.map((entry) => entry.playerId)).toEqual(["p3", "p4", "p1"]);

      // First: p3 picks 2 resources (leaving 1 in bank)
      expect(createSnapshot(afterRoll, "p3").allowedMoves.goldResourceChoiceCount).toBe(2);
      expect(createSnapshot(afterRoll, "p4").allowedMoves.goldResourceChoiceCount).toBe(0);
      const afterP3 = applyAction(afterRoll, "p3", {
        type: "choose_gold_resource",
        resources: ["brick", "lumber"]
      });

      // Second: p4 picks the last 1 resource in bank (leaving 0 in bank -> p1 is pruned cleanly!)
      expect(createSnapshot(afterP3, "p4").allowedMoves.goldResourceChoiceCount).toBe(1);
      const afterP4 = applyAction(afterP3, "p4", {
        type: "choose_gold_resource",
        resources: ["ore"]
      });

      expect(totalResources(afterP4.bank)).toBe(0);
      expect(afterP4.pendingGoldSelections).toEqual([]);
      expect(createSnapshot(afterP4, "p3").allowedMoves.canEndTurn).toBe(true);

      // Also test clamping when a single player requests 2 gold cards while bank only has 1 card total
      const clampState = createSeafarersState("seafarers.heading_for_new_shores", { seed: "gold-clamp" });
      prepareTurnState(clampState, "p1", "turn_roll", 5);
      const clampGoldTile = clampState.board.tiles.find((tile) => tile.terrain !== "sea" && !tile.robber)!;
      clampGoldTile.terrain = "gold";
      clampGoldTile.resource = "desert";
      clampGoldTile.token = 6;
      for (const tile of clampState.board.tiles) {
        if (tile.id !== clampGoldTile.id && tile.token === 6) {
          tile.token = 11;
        }
      }
      placeBuildingDirect(clampState, "p1", clampGoldTile.vertexIds[0]!, "city");
      clampState.bank = { brick: 0, lumber: 0, ore: 0, grain: 1, wool: 0 };
      clampState.randomState = findRandomStateForTotal(6);

      const afterClampRoll = applyAction(clampState, "p1", { type: "roll_dice" });
      expect(createSnapshot(afterClampRoll, "p1").allowedMoves.goldResourceChoiceCount).toBe(1);
      const afterClampPick = applyAction(afterClampRoll, "p1", {
        type: "choose_gold_resource",
        resources: ["grain"]
      });
      expect(afterClampPick.pendingGoldSelections).toEqual([]);
      expect(afterClampPick.players[0]!.resources.grain).toBe(1);
    });
  });

  describe("road building + fog gold deadlock and piece supply caps", () => {
    it("resolves Fog Gold revealed on 1st free ship without deadlock and resumes 2nd free ship", () => {
      const state = createSeafarersState("seafarers.fog_islands", { seed: "rb-fog-gold" });
      prepareTurnState(state, "p1", "turn_action", 4);

      const geom = findHeadOnFogGeometry(state);
      placeRouteDirect(state, "p1", geom.approachEdgeId, "ship", 1);

      // Force top of Fog Islands stack to reveal a Gold hex
      if (state.scenarioState?.type === "fog_islands" && state.scenarioState.hiddenTerrainStack && state.scenarioState.hiddenTokenStack) {
        state.scenarioState.hiddenTerrainStack[0] = "gold";
        state.scenarioState.hiddenTokenStack[0] = 5;
      }

      state.players[0]!.developmentCards.push({
        id: "dev-rb-1",
        type: "road_building",
        boughtOnTurn: 1
      });

      const started = applyAction(state, "p1", { type: "play_road_building" });
      expect(started.pendingDevelopmentEffect).toEqual({
        type: "road_building",
        remainingRoads: 2,
        resumePhase: "turn_action"
      });

      // Place 1st free ship head-on into the fog tile -> flips Gold!
      const afterFirstShip = applyAction(started, "p1", {
        type: "place_free_road",
        edgeId: geom.headOnEdgeId,
        routeType: "ship"
      });

      expect(afterFirstShip.pendingDevelopmentEffect?.remainingRoads).toBe(1);
      expect(afterFirstShip.pendingGoldSelections).toHaveLength(1);
      expect(afterFirstShip.pendingGoldSelections[0]!.source).toBe("fog_gold");

      const duringGoldSnap = createSnapshot(afterFirstShip, "p1");
      expect(duringGoldSnap.allowedMoves.goldResourceChoiceCount).toBe(1);
      expect(duringGoldSnap.allowedMoves.goldResourceChoiceSource).toBe("fog_gold");
      expect(duringGoldSnap.allowedMoves.freeRoadEdgeIds).toEqual([]);

      // Must resolve fog gold BEFORE placing 2nd free ship, and choose_gold_resource MUST NOT deadlock!
      expect(() =>
        applyAction(afterFirstShip, "p1", {
          type: "place_free_road",
          edgeId: geom.followUpEdgeId,
          routeType: "ship"
        })
      ).toThrow(/gold_selection_pending/);

      const afterGold = applyAction(afterFirstShip, "p1", {
        type: "choose_gold_resource",
        resources: ["brick"]
      });
      expect(afterGold.players[0]!.resources.brick).toBe(1);
      expect(afterGold.pendingGoldSelections).toEqual([]);
      expect(afterGold.pendingDevelopmentEffect?.remainingRoads).toBe(1);

      const resumedSnap = createSnapshot(afterGold, "p1");
      expect(resumedSnap.allowedMoves.freeRoadEdgeIds).toContain(geom.followUpEdgeId);

      // Now place 2nd free ship cleanly and finish Road Building
      const finished = applyAction(afterGold, "p1", {
        type: "place_free_road",
        edgeId: geom.followUpEdgeId,
        routeType: "ship"
      });
      expect(finished.pendingDevelopmentEffect).toBeNull();
      expect(finished.phase).toBe("turn_action");
    });

    it("enforces 15-road, 15-ship, 5-settlement, and 4-city supply caps and prevents Road Building softlock", () => {
      const state = createSeafarersState("base.standard", { seed: "supply-caps" });
      prepareTurnState(state, "p1", "turn_action", 4);

      const p1 = state.players[0]!;
      // Place 14 connected roads so only 1 road piece remains in supply
      const landEdges = state.board.edges.filter((edge) => edge.roadAllowed);
      const chain: string[] = [landEdges[0]!.id];
      const visited = new Set(chain);
      while (chain.length < 14) {
        const frontierVertices = new Set(
          chain.flatMap((id) => state.board.edges.find((edge) => edge.id === id)!.vertexIds)
        );
        const nextEdge = state.board.edges.find(
          (candidate) =>
            candidate.roadAllowed &&
            !visited.has(candidate.id) &&
            candidate.vertexIds.some((vertexId) => frontierVertices.has(vertexId))
        )!;
        visited.add(nextEdge.id);
        chain.push(nextEdge.id);
      }
      for (const edgeId of chain) {
        placeRouteDirect(state, "p1", edgeId, "road", 1);
      }
      expect(p1.roads).toHaveLength(14);

      p1.developmentCards.push({ id: "rb-14", type: "road_building", boughtOnTurn: 1 });

      // Playing Road Building at 14/15 roads works and auto-completes after placing the 15th road
      const started = applyAction(state, "p1", { type: "play_road_building" });
      const firstLegalEdge = createSnapshot(started, "p1").allowedMoves.freeRoadEdgeIds[0]!;
      const at15 = applyAction(started, "p1", { type: "place_free_road", edgeId: firstLegalEdge });
      expect(at15.players[0]!.roads).toHaveLength(15);
      expect(at15.pendingDevelopmentEffect).toBeNull();
      expect(createSnapshot(at15, "p1").allowedMoves.roadEdgeIds).toEqual([]);

      // Playing another Road Building at 15/15 roads (and 0 ships in base) is cleanly blocked
      at15.players[0]!.hasPlayedDevelopmentCardThisTurn = false;
      at15.players[0]!.developmentCards.push({ id: "rb-15", type: "road_building", boughtOnTurn: 1 });
      const snapAt15 = createSnapshot(at15, "p1");
      expect(snapAt15.allowedMoves.playableDevelopmentCards).not.toContain("road_building");
      expect(() => applyAction(at15, "p1", { type: "play_road_building" })).toThrow(/free_road_not_available/);

      // 5 settlements and 4 cities supply caps in allowedMoves
      const capState = createSeafarersState("base.standard", { seed: "building-caps" });
      prepareTurnState(capState, "p1", "turn_action", 4);
      const nonAdjacentVertices: string[] = [];
      for (const vertex of capState.board.vertices) {
        if (nonAdjacentVertices.every((chosenId) => !vertex.adjacentVertexIds.includes(chosenId))) {
          nonAdjacentVertices.push(vertex.id);
        }
        if (nonAdjacentVertices.length >= 10) {
          break;
        }
      }
      // Give p1 4 settlements and a road touching an open 10th vertex (nonAdjacentVertices[9])
      for (const vertexId of nonAdjacentVertices.slice(0, 4)) {
        placeBuildingDirect(capState, "p1", vertexId, "settlement");
      }
      for (const vertexId of nonAdjacentVertices.slice(5, 8)) {
        placeBuildingDirect(capState, "p1", vertexId, "city");
      }
      const openTargetVertexId = nonAdjacentVertices[9]!;
      const edgeToOpenTarget = capState.board.edges.find((edge) =>
        edge.vertexIds.includes(openTargetVertexId)
      )!;
      placeRouteDirect(capState, "p1", edgeToOpenTarget.id, "road", 1);

      const beforeCapSnap = createSnapshot(capState, "p1");
      expect(beforeCapSnap.allowedMoves.settlementVertexIds).toContain(openTargetVertexId);
      expect(beforeCapSnap.allowedMoves.cityVertexIds).toHaveLength(4);

      // Reach 5 settlements and 4 cities -> both lists drop to []
      placeBuildingDirect(capState, "p1", nonAdjacentVertices[4]!, "settlement");
      placeBuildingDirect(capState, "p1", nonAdjacentVertices[8]!, "city");

      const capSnap = createSnapshot(capState, "p1");
      expect(capSnap.allowedMoves.settlementVertexIds).toEqual([]);
      expect(capSnap.allowedMoves.cityVertexIds).toEqual([]);
    });
  });

  describe("fog islands head-on reveal and fog_tile_revealed event", () => {
    it("flips a fog hex reached head-on at a vertex even when edge.tileIds excludes the fog tile and emits fog_tile_revealed", () => {
      const state = createSeafarersState("seafarers.fog_islands", { seed: "fog-head-on" });
      prepareTurnState(state, "p1", "turn_action", 4);

      const geom = findHeadOnFogGeometry(state);
      const headOnEdge = state.board.edges.find((edge) => edge.id === geom.headOnEdgeId)!;
      expect(headOnEdge.tileIds).not.toContain(geom.fogTileId);

      // Force top of hidden stack to ore with token 9
      if (state.scenarioState?.type === "fog_islands" && state.scenarioState.hiddenTerrainStack && state.scenarioState.hiddenTokenStack) {
        state.scenarioState.hiddenTerrainStack[0] = "ore";
        state.scenarioState.hiddenTokenStack[0] = 9;
      }

      placeRouteDirect(state, "p1", geom.approachEdgeId, "ship", 1);
      state.players[0]!.resources.lumber = 1;
      state.players[0]!.resources.wool = 1;

      const revealedState = applyAction(state, "p1", {
        type: "build_ship",
        edgeId: geom.headOnEdgeId
      });

      const revealedTile = revealedState.board.tiles.find((tile) => tile.id === geom.fogTileId)!;
      expect(revealedTile.hidden).toBe(false);
      expect(revealedTile.discovered).toBe(true);
      expect(revealedTile.terrain).toBe("ore");
      expect(revealedTile.token).toBe(9);
      expect(revealedState.players[0]!.resources.ore).toBe(1);

      const fogEvent = revealedState.eventLog.find((event) => event.type === "fog_tile_revealed");
      expect(fogEvent).toEqual(
        expect.objectContaining({
          type: "fog_tile_revealed",
          byPlayerId: "p1",
          payload: {
            tileId: geom.fogTileId,
            terrain: "ore",
            token: 9,
            grantedResource: "ore",
            goldChoicePending: false
          }
        })
      );
    });
  });

  describe("longest trade route caching and negative resource defense", () => {
    it("caches longest trade route across snapshot viewers while reflecting state mutations accurately", () => {
      const state = createSeafarersState("seafarers.heading_for_new_shores", { seed: "route-cache" });
      prepareTurnState(state, "p1", "turn_action", 4);

      const shipChain = findLinearShipPath(state, 5);
      for (const edgeId of shipChain) {
        placeRouteDirect(state, "p1", edgeId, "ship", 1);
      }

      const snapP1 = createSnapshot(state, "p1");
      const snapP2 = createSnapshot(state, "p2");
      expect(snapP1.players.find((player) => player.id === "p1")!.routeLength).toBe(5);
      expect(snapP2.players.find((player) => player.id === "p1")!.routeLength).toBe(5);

      // Mutate state in place (remove tip ship) -> cache signature must invalidate and report 4!
      const removedEdgeId = shipChain[shipChain.length - 1]!;
      const removedEdge = state.board.edges.find((edge) => edge.id === removedEdgeId)!;
      removedEdge.ownerId = null;
      removedEdge.color = null;
      removedEdge.routeType = null;
      state.players[0]!.ships = state.players[0]!.ships.filter((id) => id !== removedEdgeId);

      expect(createSnapshot(state, "p1").players.find((player) => player.id === "p1")!.routeLength).toBe(4);
      expect(createSnapshot(state, "p3").players.find((player) => player.id === "p1")!.routeLength).toBe(4);
    });

    it("rejects negative resource counts cleanly in discard_resources, create_trade_offer, and maritime_trade", () => {
      // 1. discard_resources with negative resource count
      const discardState = createSeafarersState("base.standard", { seed: "neg-discard" });
      discardState.phase = "robber_interrupt";
      discardState.setupState = null;
      discardState.turn = 2;
      discardState.currentPlayerIndex = 0;
      discardState.players[0]!.resources = { brick: 0, lumber: 8, ore: 0, grain: 0, wool: 0 };
      discardState.robberState = {
        resumePhase: "turn_action",
        pendingDiscardByPlayerId: { p1: 4 }
      };

      expect(() =>
        applyAction(discardState, "p1", {
          type: "discard_resources",
          resources: { brick: -1, lumber: 5, ore: 0, grain: 0, wool: 0 }
        })
      ).toThrow(/discard_invalid/);

      // 2. create_trade_offer with negative give or negative want
      const tradeState = createSeafarersState("base.standard", { seed: "neg-trade" });
      prepareTurnState(tradeState, "p1", "turn_action", 3);
      tradeState.players[0]!.resources = { brick: 4, lumber: 4, ore: 0, grain: 0, wool: 0 };

      expect(() =>
        applyAction(tradeState, "p1", {
          type: "create_trade_offer",
          toPlayerId: "p2",
          give: { brick: -1, lumber: 2, ore: 0, grain: 0, wool: 0 },
          want: { brick: 0, lumber: 0, ore: 1, grain: 0, wool: 0 }
        })
      ).toThrow();

      expect(() =>
        applyAction(tradeState, "p1", {
          type: "create_trade_offer",
          toPlayerId: "p2",
          give: { brick: 1, lumber: 0, ore: 0, grain: 0, wool: 0 },
          want: { brick: 0, lumber: 0, ore: -2, grain: 0, wool: 0 }
        })
      ).toThrow();

      // 3. maritime_trade with negative receive or negative giveCount
      expect(() =>
        applyAction(tradeState, "p1", {
          type: "maritime_trade",
          give: "brick",
          receive: { brick: 0, lumber: 0, ore: -1, grain: 2, wool: 0 },
          giveCount: 4
        })
      ).toThrow();

      expect(() =>
        applyAction(tradeState, "p1", {
          type: "maritime_trade",
          give: "brick",
          receive: { brick: 0, lumber: 0, ore: 1, grain: 0, wool: 0 },
          giveCount: -4
        })
      ).toThrow(/harbor_rate_invalid/);
    });
  });
});
