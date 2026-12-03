import { describe, expect, it } from "vitest";
import { PIRATE_FRAME_TILE_ID, createEmptyResourceMap } from "@hexagonia/shared";
import { computeBoardHighlights } from "../src/scene/GameCanvas";
import { createTestHudState, createTestPlayer, createTestSnapshot } from "./fixtures";

describe("computeBoardHighlights", () => {
  it("returns empty highlights for null, room, and game_over snapshots", () => {
    const hud = createTestHudState({ activeTool: "road" });
    expect(computeBoardHighlights(null, hud).edgeKind).toBe("none");
    expect(computeBoardHighlights(createTestSnapshot({ phase: "room" }), hud).edgeKind).toBe("none");
    expect(
      computeBoardHighlights(
        createTestSnapshot({ phase: "game_over", allowedMoves: { roadEdgeIds: ["e1"] } }),
        hud
      ).edgeKind
    ).toBe("none");
  });

  it("highlights New World scenario_setup stages only when canEdit is true", () => {
    const hud = createTestHudState();
    const baseSetup = {
      scenarioId: "seafarers.new_world" as const,
      stage: "tiles" as const,
      canEdit: true,
      isReady: false,
      players: [{ playerId: "u1", ready: false }],
      tilePool: [],
      tokenPool: [],
      portPool: [],
      placeableTileIds: ["t1", "t2"],
      tokenTileIds: ["t3"],
      portEdgeIds: ["e9"],
      validationErrorCode: null
    };

    const tilesRes = computeBoardHighlights(
      createTestSnapshot({ phase: "scenario_setup", scenarioSetup: baseSetup }),
      hud
    );
    expect(tilesRes.tileKind).toBe("scenario_setup");
    expect([...tilesRes.tileIds]).toEqual(["t1", "t2"]);

    const tokensRes = computeBoardHighlights(
      createTestSnapshot({ phase: "scenario_setup", scenarioSetup: { ...baseSetup, stage: "tokens" } }),
      hud
    );
    expect(tokensRes.tileKind).toBe("scenario_setup");
    expect([...tokensRes.tileIds]).toEqual(["t3"]);

    const portsRes = computeBoardHighlights(
      createTestSnapshot({ phase: "scenario_setup", scenarioSetup: { ...baseSetup, stage: "ports" } }),
      hud
    );
    expect(portsRes.edgeKind).toBe("port");
    expect([...portsRes.edgeIds]).toEqual(["e9"]);

    const lockedRes = computeBoardHighlights(
      createTestSnapshot({ phase: "scenario_setup", scenarioSetup: { ...baseSetup, canEdit: false } }),
      hud
    );
    expect(lockedRes.tileKind).toBe("none");
    expect(lockedRes.tileIds.size).toBe(0);
  });

  it("classifies coastal road-vs-ship dual choice during setup and free road building", () => {
    const hud = createTestHudState();
    const setupSnap = createTestSnapshot({
      phase: "setup_forward",
      allowedMoves: {
        initialRoadEdgeIds: ["e-road"],
        initialRouteOptions: [
          { edgeId: "e-road", routeType: "road" },
          { edgeId: "e-coast", routeType: "road" },
          { edgeId: "e-coast", routeType: "ship" },
          { edgeId: "e-sea", routeType: "ship" }
        ]
      }
    });

    const result = computeBoardHighlights(setupSnap, hud);
    expect(result.edgeKind).toBe("coastal_choice");
    expect([...result.edgeIds].sort()).toEqual(["e-coast", "e-road", "e-sea"]);
    expect(result.edgeKindById?.get("e-road")).toBe("road");
    expect(result.edgeKindById?.get("e-coast")).toBe("coastal_choice");
    expect(result.edgeKindById?.get("e-sea")).toBe("ship");

    const freeSnap = createTestSnapshot({
      phase: "turn_action",
      pendingDevelopmentEffect: { type: "road_building", remainingRoads: 2 },
      allowedMoves: {
        freeRouteOptions: [{ edgeId: "e-sea-2", routeType: "ship" }]
      }
    });
    const freeRes = computeBoardHighlights(freeSnap, hud);
    expect(freeRes.edgeKind).toBe("ship");
    expect([...freeRes.edgeIds]).toEqual(["e-sea-2"]);
  });

  it("switches robber/pirate highlights and flags PIRATE_FRAME_TILE_ID cleanly", () => {
    const snap = createTestSnapshot({
      phase: "robber_interrupt",
      allowedMoves: {
        pendingDiscardCount: 0,
        robberMoveOptions: [{ tileId: "t-land", targetPlayerIds: ["u2"] }],
        pirateMoveOptions: [
          { tileId: "t-sea", targetPlayerIds: ["u2"], pirateStealTypes: ["resource", "cloth"] },
          { tileId: PIRATE_FRAME_TILE_ID, targetPlayerIds: [] }
        ]
      }
    });

    const robberRes = computeBoardHighlights(snap, createTestHudState({ robberMoveMode: "robber" }));
    expect(robberRes.tileKind).toBe("robber");
    expect([...robberRes.tileIds]).toEqual(["t-land"]);
    expect(robberRes.highlightPirateFrame).toBe(false);

    const pirateRes = computeBoardHighlights(snap, createTestHudState({ robberMoveMode: "pirate" }));
    expect(pirateRes.tileKind).toBe("pirate");
    expect([...pirateRes.tileIds]).toEqual(["t-sea"]);
    expect(pirateRes.highlightPirateFrame).toBe(true);

    // Must not highlight robber/pirate tiles while player still owes 7-discard cards
    const pendingDiscardSnap = createTestSnapshot({
      phase: "robber_interrupt",
      allowedMoves: {
        pendingDiscardCount: 4,
        robberMoveOptions: [{ tileId: "t-land", targetPlayerIds: [] }]
      }
    });
    expect(computeBoardHighlights(pendingDiscardSnap, createTestHudState()).tileKind).toBe("none");
  });

  it("gates build tool highlights by resource affordability and supports ship movement, port tokens, fortresses, and wonders", () => {
    const brokeSnap = createTestSnapshot({
      players: [createTestPlayer("u1", { resources: createEmptyResourceMap(), resourceCount: 0 })],
      allowedMoves: {
        roadEdgeIds: ["e1"],
        shipEdgeIds: ["e2"],
        settlementVertexIds: ["v1"],
        cityVertexIds: ["v2"]
      }
    });
    expect(computeBoardHighlights(brokeSnap, createTestHudState({ activeTool: "road" })).edgeKind).toBe("none");
    expect(computeBoardHighlights(brokeSnap, createTestHudState({ activeTool: "ship" })).edgeKind).toBe("none");
    expect(computeBoardHighlights(brokeSnap, createTestHudState({ activeTool: "settlement" })).vertexKind).toBe("none");
    expect(computeBoardHighlights(brokeSnap, createTestHudState({ activeTool: "city" })).vertexKind).toBe("none");

    const richSnap = createTestSnapshot({
      allowedMoves: {
        roadEdgeIds: ["e1"],
        shipEdgeIds: ["e2"],
        movableShipEdgeIds: ["e-s1", "e-s2"],
        movableShipTargets: { "e-s1": ["e-dest-1", "e-dest-2"] },
        settlementVertexIds: ["v1"],
        cityVertexIds: ["v2"],
        placeablePortEdgeIds: ["e-p1"],
        placeablePortVertexIds: ["v-p1"],
        fortressVertexIds: ["v-fort"],
        wonderVertexIds: ["v-wonder"]
      }
    });

    expect([...computeBoardHighlights(richSnap, createTestHudState({ activeTool: "road" })).edgeIds]).toEqual(["e1"]);
    expect([...computeBoardHighlights(richSnap, createTestHudState({ activeTool: "ship" })).edgeIds]).toEqual(["e2"]);
    expect([...computeBoardHighlights(richSnap, createTestHudState({ activeTool: "settlement" })).vertexIds]).toEqual(["v1"]);
    expect([...computeBoardHighlights(richSnap, createTestHudState({ activeTool: "city" })).vertexIds]).toEqual(["v2"]);

    // Move ship step 1 (select source) & step 2 (select target + expose other movable sources)
    const moveSource = computeBoardHighlights(richSnap, createTestHudState({ activeTool: "move_ship" }));
    expect(moveSource.edgeKind).toBe("move_ship_source");
    expect([...moveSource.edgeIds]).toEqual(["e-s1", "e-s2"]);

    const moveTarget = computeBoardHighlights(
      richSnap,
      createTestHudState({ activeTool: "move_ship", selectedShipEdgeId: "e-s1" })
    );
    expect(moveTarget.edgeKind).toBe("move_ship_target");
    expect(moveTarget.selectedShipEdgeId).toBe("e-s1");
    expect([...moveTarget.edgeIds]).toEqual(["e-dest-1", "e-dest-2"]);
    expect([...(moveTarget.movableShipSourceIds ?? [])]).toEqual(["e-s2"]);

    // Forgotten Tribe harbor token placement
    const portRes = computeBoardHighlights(richSnap, createTestHudState({ activeTool: "port_token" }));
    expect(portRes.edgeKind).toBe("port");
    expect(portRes.vertexKind).toBe("port");
    expect([...portRes.edgeIds]).toEqual(["e-p1"]);
    expect([...portRes.vertexIds]).toEqual(["v-p1"]);

    // Fortress & Wonders
    expect(computeBoardHighlights(richSnap, createTestHudState({ activeTool: "fortress" })).vertexKind).toBe("fortress");
    const wonderRes = computeBoardHighlights(richSnap, createTestHudState({ activeTool: "none" }));
    expect(wonderRes.vertexKind).toBe("wonder");
    expect([...wonderRes.vertexIds]).toEqual(["v-wonder"]);
  });
});
