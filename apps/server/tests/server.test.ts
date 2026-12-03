import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyAction,
  createMatchState,
  createSnapshot,
  SeededRandom,
  type GameState
} from "@hexagonia/rules";
import {
  PLAYER_COLORS,
  createEmptyResourceMap,
  createGameConfig,
  createRoomGameConfig,
  mergeRoomGameConfig,
  resolveRoomGameConfig,
  sanitizeRoomGameConfig,
  type AuthUser,
  type MatchEvent,
  type RoomDetails,
  type ServerMessage
} from "@hexagonia/shared";
import { roomSettingsSchema, toGameConfigPatch } from "../src/app.js";
import {
  RealtimeHub,
  type RealtimeHubDatabase,
  type RealtimeHubLogger,
  type RealtimeSocket
} from "../src/realtime.js";
import {
  actionIntentSchema,
  clientMessageSchema,
  extractRawActionType,
  resourceMapSchema
} from "../src/wsSchemas.js";

function findRandomStateForTotal(targetTotal: number): string {
  for (let attempt = 0; attempt < 10_000; attempt += 1) {
    const rng = new SeededRandom(`server-test-roll-${targetTotal}-${attempt}`);
    const initialState = rng.state;
    const first = rng.nextInt(1, 6);
    const second = rng.nextInt(1, 6);
    if (first + second === targetTotal) {
      return initialState;
    }
  }

  throw new Error(`Could not find random state for dice total ${targetTotal}`);
}

function createTestUsers(): AuthUser[] {
  return [
    { id: "p1", username: "Alice", role: "user", locale: "en" },
    { id: "p2", username: "Bob", role: "user", locale: "en" },
    { id: "p3", username: "Cara", role: "user", locale: "en" }
  ];
}

function createBaseMatch(matchId: string, seed = "server-test-seed"): GameState {
  const users = createTestUsers();
  return createMatchState({
    matchId,
    roomId: "room-1",
    seed,
    gameConfig: createGameConfig({
      setupMode: "official_variable",
      startingPlayer: {
        mode: "manual",
        seatIndex: 0
      }
    }),
    players: users.map((user, index) => ({
      id: user.id,
      username: user.username,
      color: PLAYER_COLORS[index]!,
      seatIndex: index
    }))
  });
}

class MockSocket implements RealtimeSocket {
  readyState = 1;
  readonly sentMessages: ServerMessage[] = [];

  send(data: string): void {
    this.sentMessages.push(JSON.parse(data) as ServerMessage);
  }

  clear(): void {
    this.sentMessages.length = 0;
  }
}

class InMemoryRealtimeDatabase implements RealtimeHubDatabase {
  readonly matches = new Map<string, GameState>();
  readonly persistedEvents: Array<{ matchId: string; seq: number; event: MatchEvent }> = [];
  saveDelayMs = 0;
  inFlightSaves = 0;
  maxInFlightSaves = 0;
  failNextTransition = false;

  async getRoom(_roomId: string): Promise<RoomDetails | null> {
    return null;
  }

  async loadMatchState(matchId: string): Promise<GameState | null> {
    const state = this.matches.get(matchId);
    return state ? structuredClone(state) : null;
  }

  async saveMatchState(state: GameState): Promise<void> {
    await this.saveMatchTransition(state, []);
  }

  async saveMatchTransition(
    state: GameState,
    events: ReadonlyArray<{ seq: number; event: MatchEvent }>
  ): Promise<void> {
    this.inFlightSaves += 1;
    if (this.inFlightSaves > this.maxInFlightSaves) {
      this.maxInFlightSaves = this.inFlightSaves;
    }

    try {
      if (this.saveDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.saveDelayMs));
      }
      if (this.failNextTransition) {
        this.failNextTransition = false;
        throw new Error("Simulated transactional DB write failure");
      }
      this.matches.set(state.matchId, structuredClone(state));
      for (const entry of events) {
        this.persistedEvents.push({
          matchId: state.matchId,
          seq: entry.seq,
          event: structuredClone(entry.event)
        });
      }
    } finally {
      this.inFlightSaves -= 1;
    }
  }
}

const silentLogger: RealtimeHubLogger = {
  warn() {}
};

describe("wsSchemas", () => {
  const validResources = { brick: 1, lumber: 2, ore: 0, grain: 3, wool: 0 };

  it("accepts valid client messages and action intents", () => {
    const validMessages = [
      { type: "room.subscribe", roomId: "room-1" },
      { type: "match.reconnect", matchId: "match-1" },
      { type: "match.unsubscribe" },
      { type: "match.unsubscribe", matchId: "match-1" },
      { type: "client.ping", at: 1700000000000 },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "place_initial_settlement", vertexId: "v-1" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "place_initial_road", edgeId: "e-1", routeType: "ship" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "discard_resources", resources: validResources }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "play_year_of_plenty", resources: ["brick", "ore"] }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "move_pirate", tileId: "__pirate_frame__", targetPlayerId: "p2", stealType: "cloth" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "choose_gold_resource", resources: ["grain", "ore"] }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "scenario_setup_place_token", tileId: "t-1", token: 8 }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "place_port_token", edgeId: "e-2", portType: "generic" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "place_port_token", vertexId: "v-2", portType: "ore" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "claim_wonder", wonderId: "lighthouse" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "build_wonder_level", vertexId: "v-9" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: {
          type: "create_trade_offer",
          toPlayerId: null,
          give: validResources,
          want: { brick: 0, lumber: 0, ore: 1, grain: 0, wool: 0 }
        }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: {
          type: "maritime_trade",
          give: "brick",
          receive: { brick: 0, lumber: 1, ore: 0, grain: 0, wool: 0 },
          giveCount: 4
        }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "end_turn" }
      }
    ];

    for (const message of validMessages) {
      const parsed = clientMessageSchema.safeParse(message);
      assert.equal(parsed.success, true, `Expected valid message to parse: ${JSON.stringify(message)}`);
    }
  });

  it("rejects negative, float, NaN, missing-key, extra-key, and out-of-range ResourceMaps", () => {
    const badMaps = [
      { brick: -5, lumber: 0, ore: 0, grain: 0, wool: 0 },
      { brick: 1.5, lumber: 0, ore: 0, grain: 0, wool: 0 },
      { brick: Number.NaN, lumber: 0, ore: 0, grain: 0, wool: 0 },
      { brick: Number.POSITIVE_INFINITY, lumber: 0, ore: 0, grain: 0, wool: 0 },
      { brick: 1000, lumber: 0, ore: 0, grain: 0, wool: 0 },
      { brick: 1, lumber: 0, ore: 0, grain: 0 },
      { brick: 1, lumber: 0, ore: 0, grain: 0, wool: 0, gold: 1 }
    ];

    for (const badMap of badMaps) {
      assert.equal(resourceMapSchema.safeParse(badMap).success, false);

      assert.equal(
        clientMessageSchema.safeParse({
          type: "match.action",
          matchId: "match-1",
          action: { type: "discard_resources", resources: badMap }
        }).success,
        false
      );

      assert.equal(
        clientMessageSchema.safeParse({
          type: "match.action",
          matchId: "match-1",
          action: {
            type: "create_trade_offer",
            toPlayerId: "p2",
            give: badMap,
            want: validResources
          }
        }).success,
        false
      );

      assert.equal(
        clientMessageSchema.safeParse({
          type: "match.action",
          matchId: "match-1",
          action: {
            type: "create_trade_offer",
            toPlayerId: "p2",
            give: validResources,
            want: badMap
          }
        }).success,
        false
      );

      assert.equal(
        clientMessageSchema.safeParse({
          type: "match.action",
          matchId: "match-1",
          action: {
            type: "maritime_trade",
            give: "brick",
            receive: badMap,
            giveCount: 4
          }
        }).success,
        false
      );
    }
  });

  it("rejects malformed actions, unknown types, invalid bounds, and missing targets", () => {
    const invalidMessages: unknown[] = [
      { type: "unknown.type", matchId: "match-1" },
      { type: "room.subscribe", roomId: "" },
      { type: "match.reconnect", matchId: "x".repeat(129) },
      { type: "match.unsubscribe", matchId: "" },
      { type: "match.unsubscribe", matchId: "x".repeat(129) },
      { type: "match.unsubscribe", extra: true },
      { type: "client.ping", at: Number.NaN },
      { type: "client.ping", at: Number.POSITIVE_INFINITY },
      { type: "client.ping", at: 100, extra: true },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "nonexistent_action" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "roll_dice", extraKey: 1 }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "choose_gold_resource", resources: [] }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: {
          type: "choose_gold_resource",
          resources: Array.from({ length: 21 }, () => "brick")
        }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "choose_gold_resource", resources: ["gold"] }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "scenario_setup_place_token", tileId: "t-1", token: 7 }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "scenario_setup_place_token", tileId: "t-1", token: 13 }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: {
          type: "maritime_trade",
          give: "brick",
          receive: validResources,
          giveCount: 0
        }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: {
          type: "maritime_trade",
          give: "brick",
          receive: validResources,
          giveCount: 101
        }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "place_port_token", portType: "generic" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "claim_wonder" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "build_wonder_level" }
      },
      {
        type: "match.action",
        matchId: "match-1",
        action: { type: "build_settlement", vertexId: "" }
      }
    ];

    for (const message of invalidMessages) {
      const parsed = clientMessageSchema.safeParse(message);
      assert.equal(parsed.success, false, `Expected invalid message to fail: ${JSON.stringify(message)}`);
    }

    assert.equal(
      actionIntentSchema.safeParse({ type: "place_port_token", portType: "brick" }).success,
      false
    );
    assert.equal(actionIntentSchema.safeParse({ type: "claim_wonder" }).success, false);
    assert.equal(actionIntentSchema.safeParse({ type: "build_wonder_level" }).success, false);
  });

  it("extracts raw actionType safely from parsed websocket frames", () => {
    assert.equal(
      extractRawActionType({
        type: "match.action",
        matchId: "m1",
        action: { type: "discard_resources", resources: { brick: -1 } }
      }),
      "discard_resources"
    );
    assert.equal(extractRawActionType({ type: "client.ping", at: 1 }), undefined);
    assert.equal(extractRawActionType({ type: "match.action", action: { type: "" } }), undefined);
    assert.equal(extractRawActionType(null), undefined);
  });
});

describe("RealtimeHub", () => {
  it("persists and broadcasts every emitted event when rolling dice distributes resources", async () => {
    const db = new InMemoryRealtimeDatabase();
    const hub = new RealtimeHub(db, silentLogger);
    const users = createTestUsers();
    const state = createBaseMatch("match-multi-roll");

    const producingTile = state.board.tiles.find(
      (tile) => tile.resource !== "desert" && tile.token === 8 && !tile.robber
    )!;
    const settlementVertexId = producingTile.vertexIds[0]!;
    const settlementVertex = state.board.vertices.find((vertex) => vertex.id === settlementVertexId)!;
    const player = state.players[0]!;
    settlementVertex.building = {
      ownerId: player.id,
      color: player.color,
      type: "settlement"
    };
    player.settlements = [settlementVertexId];
    player.resources = createEmptyResourceMap();
    state.phase = "turn_roll";
    state.previousPhase = null;
    state.setupState = null;
    state.robberState = null;
    state.tradeOffers = [];
    state.currentPlayerIndex = 0;
    state.turn = 1;
    state.dice = null;
    state.randomState = findRandomStateForTotal(8);

    const previousEventCount = state.eventLog.length;
    db.matches.set(state.matchId, structuredClone(state));

    const socket1 = new MockSocket();
    const ctx1 = hub.registerConnection(socket1, users[0]!);
    await hub.subscribeMatch(ctx1, state.matchId);
    socket1.clear();

    await hub.applyMatchAction("p1", state.matchId, { type: "roll_dice" });

    assert.equal(db.persistedEvents.length, 2);
    assert.deepEqual(
      db.persistedEvents.map((entry) => ({ seq: entry.seq, type: entry.event.type })),
      [
        { seq: previousEventCount + 1, type: "dice_rolled" },
        { seq: previousEventCount + 2, type: "resources_distributed" }
      ]
    );

    const sentEventFrames = socket1.sentMessages.filter(
      (message): message is Extract<ServerMessage, { type: "match.event" }> =>
        message.type === "match.event"
    );
    assert.equal(socket1.sentMessages[0]?.type, "match.snapshot");
    assert.deepEqual(
      sentEventFrames.map((frame) => frame.event.type),
      ["dice_rolled", "resources_distributed"]
    );
  });

  it("persists and broadcasts both development_card_bought and game_won on a winning 10th VP draw", async () => {
    const db = new InMemoryRealtimeDatabase();
    const hub = new RealtimeHub(db, silentLogger);
    const users = createTestUsers();
    const state = createBaseMatch("match-multi-win");

    state.phase = "turn_action";
    state.previousPhase = null;
    state.setupState = null;
    state.robberState = null;
    state.tradeOffers = [];
    state.currentPlayerIndex = 0;
    state.turn = 4;
    state.dice = [3, 5];

    const player = state.players[0]!;
    player.settlements = state.board.vertices.slice(0, 3).map((vertex) => vertex.id);
    player.cities = state.board.vertices.slice(3, 6).map((vertex) => vertex.id);
    player.resources = { brick: 0, lumber: 0, ore: 1, grain: 1, wool: 1 };
    state.developmentDeck = [
      {
        id: "vp-winning-card",
        type: "victory_point",
        boughtOnTurn: 0
      }
    ];

    const previousEventCount = state.eventLog.length;
    db.matches.set(state.matchId, structuredClone(state));

    const socket1 = new MockSocket();
    const ctx1 = hub.registerConnection(socket1, users[0]!);
    await hub.subscribeMatch(ctx1, state.matchId);
    socket1.clear();

    await hub.applyMatchAction("p1", state.matchId, { type: "buy_development_card" });

    assert.equal(db.persistedEvents.length, 2);
    assert.deepEqual(
      db.persistedEvents.map((entry) => ({ seq: entry.seq, type: entry.event.type })),
      [
        { seq: previousEventCount + 1, type: "development_card_bought" },
        { seq: previousEventCount + 2, type: "game_won" }
      ]
    );

    const sentEventFrames = socket1.sentMessages.filter(
      (message): message is Extract<ServerMessage, { type: "match.event" }> =>
        message.type === "match.event"
    );
    assert.deepEqual(
      sentEventFrames.map((frame) => frame.event.type),
      ["development_card_bought", "game_won"]
    );
  });

  it("serializes concurrent applyMatchAction calls per match so simultaneous discards never race", async () => {
    const db = new InMemoryRealtimeDatabase();
    db.saveDelayMs = 25;
    const hub = new RealtimeHub(db, silentLogger);
    const users = createTestUsers();

    const baseState = createBaseMatch("match-concurrent-discard");
    baseState.phase = "turn_roll";
    baseState.previousPhase = null;
    baseState.setupState = null;
    baseState.robberState = null;
    baseState.tradeOffers = [];
    baseState.currentPlayerIndex = 0;
    baseState.turn = 2;
    baseState.players[0]!.resources = { brick: 4, lumber: 4, ore: 0, grain: 0, wool: 0 };
    baseState.players[1]!.resources = { brick: 3, lumber: 3, ore: 1, grain: 1, wool: 0 };
    baseState.players[2]!.resources = createEmptyResourceMap();
    baseState.randomState = findRandomStateForTotal(7);

    const robberState = applyAction(baseState, "p1", { type: "roll_dice" });
    const initialEventCount = robberState.eventLog.length;
    db.matches.set(robberState.matchId, structuredClone(robberState));

    const socket1 = new MockSocket();
    const socket2 = new MockSocket();
    const ctx1 = hub.registerConnection(socket1, users[0]!);
    const ctx2 = hub.registerConnection(socket2, users[1]!);
    await hub.subscribeMatch(ctx1, robberState.matchId);
    await hub.subscribeMatch(ctx2, robberState.matchId);
    db.maxInFlightSaves = 0;

    await Promise.all([
      hub.applyMatchAction("p1", robberState.matchId, {
        type: "discard_resources",
        resources: { brick: 4, lumber: 0, ore: 0, grain: 0, wool: 0 }
      }),
      hub.applyMatchAction("p2", robberState.matchId, {
        type: "discard_resources",
        resources: { brick: 3, lumber: 1, ore: 0, grain: 0, wool: 0 }
      })
    ]);

    assert.equal(db.maxInFlightSaves, 1);

    const finalState = db.matches.get(robberState.matchId)!;
    const p1 = finalState.players.find((player) => player.id === "p1")!;
    const p2 = finalState.players.find((player) => player.id === "p2")!;
    assert.deepEqual(p1.resources, { brick: 0, lumber: 4, ore: 0, grain: 0, wool: 0 });
    assert.deepEqual(p2.resources, { brick: 0, lumber: 2, ore: 1, grain: 1, wool: 0 });

    const finalSnapshot = createSnapshot(finalState, "p1");
    assert.equal(finalSnapshot.allowedMoves.pendingDiscardCount, 0);
    assert.equal(
      finalSnapshot.robberDiscardStatus.every((status) => status.done),
      true
    );

    assert.equal(db.persistedEvents.length, 2);
    assert.deepEqual(
      db.persistedEvents.map((entry) => ({
        seq: entry.seq,
        type: entry.event.type,
        byPlayerId: entry.event.byPlayerId
      })),
      [
        { seq: initialEventCount + 1, type: "resources_discarded", byPlayerId: "p1" },
        { seq: initialEventCount + 2, type: "resources_discarded", byPlayerId: "p2" }
      ]
    );
  });

  it("releases the per-match lock cleanly after an error so subsequent actions still succeed", async () => {
    const db = new InMemoryRealtimeDatabase();
    db.saveDelayMs = 10;
    const hub = new RealtimeHub(db, silentLogger);

    const state = createBaseMatch("match-lock-error");
    state.phase = "turn_roll";
    state.setupState = null;
    state.currentPlayerIndex = 0;
    state.turn = 1;
    state.randomState = findRandomStateForTotal(8);
    db.matches.set(state.matchId, structuredClone(state));

    const results = await Promise.allSettled([
      hub.applyMatchAction("p2", state.matchId, { type: "roll_dice" }),
      hub.applyMatchAction("p1", state.matchId, { type: "roll_dice" })
    ]);

    assert.equal(results[0]?.status, "rejected");
    assert.equal(results[1]?.status, "fulfilled");
    assert.equal(db.matches.get(state.matchId)?.phase, "turn_action");
  });

  it("rejects non-member applyMatchAction (including decline_trade_offer on an open trade)", async () => {
    const db = new InMemoryRealtimeDatabase();
    const hub = new RealtimeHub(db, silentLogger);
    const state = createBaseMatch("match-auth-decline");
    state.phase = "turn_action";
    state.setupState = null;
    state.currentPlayerIndex = 0;
    state.turn = 3;
    state.dice = [2, 4];
    state.players[0]!.resources = { brick: 2, lumber: 0, ore: 0, grain: 0, wool: 0 };

    const withTrade = applyAction(state, "p1", {
      type: "create_trade_offer",
      toPlayerId: null,
      give: { brick: 1, lumber: 0, ore: 0, grain: 0, wool: 0 },
      want: { brick: 0, lumber: 1, ore: 0, grain: 0, wool: 0 }
    });
    const tradeId = withTrade.tradeOffers[0]!.id;
    const versionBefore = withTrade.version;
    db.matches.set(withTrade.matchId, structuredClone(withTrade));

    await assert.rejects(
      () =>
        hub.applyMatchAction("outsider-user", withTrade.matchId, {
          type: "decline_trade_offer",
          tradeId
        }),
      (error: unknown) => (error as { errorCode?: string })?.errorCode === "match.player_not_in_match"
    );

    assert.equal(db.matches.get(withTrade.matchId)?.version, versionBefore);
    assert.equal(db.persistedEvents.length, 0);
  });

  it("prevents racing non-member subscribeMatch from crashing broadcast or leaking snapshots", async () => {
    const db = new InMemoryRealtimeDatabase();
    db.saveDelayMs = 25;
    const hub = new RealtimeHub(db, silentLogger);
    const users = createTestUsers();
    const outsider: AuthUser = { id: "outsider", username: "Mallory", role: "user", locale: "en" };

    // Test both a normal turn_roll match and a New World scenario_setup match
    const normalState = createBaseMatch("match-sub-race-normal");
    normalState.phase = "turn_roll";
    normalState.setupState = null;
    normalState.currentPlayerIndex = 0;
    normalState.turn = 1;
    normalState.randomState = findRandomStateForTotal(8);
    db.matches.set(normalState.matchId, structuredClone(normalState));

    const p1Socket = new MockSocket();
    const p2Socket = new MockSocket();
    const outsiderSocket = new MockSocket();
    const p1Ctx = hub.registerConnection(p1Socket, users[0]!);
    const p2Ctx = hub.registerConnection(p2Socket, users[1]!);
    const outsiderCtx = hub.registerConnection(outsiderSocket, outsider);
    await hub.subscribeMatch(p1Ctx, normalState.matchId);
    await hub.subscribeMatch(p2Ctx, normalState.matchId);
    p1Socket.clear();
    p2Socket.clear();

    await Promise.all([
      hub.applyMatchAction("p1", normalState.matchId, { type: "roll_dice" }),
      hub.subscribeMatch(outsiderCtx, normalState.matchId)
    ]);

    assert.equal(
      p1Socket.sentMessages.some((message) => message.type === "match.snapshot"),
      true
    );
    assert.equal(
      p2Socket.sentMessages.some((message) => message.type === "match.snapshot"),
      true
    );
    assert.equal(
      outsiderSocket.sentMessages.some((message) => message.type === "match.snapshot"),
      false
    );
    assert.equal(
      outsiderSocket.sentMessages.some(
        (message) => message.type === "match.error" && message.errorCode === "match.player_not_in_match"
      ),
      true
    );

    const newWorldState = createMatchState({
      matchId: "match-sub-race-setup",
      roomId: "room-2",
      seed: "nw-secret-seed",
      gameConfig: createGameConfig({
        rulesFamily: "seafarers",
        scenarioId: "seafarers.new_world",
        scenarioOptions: { newWorldScenarioSetupEnabled: true },
        startingPlayer: { mode: "manual", seatIndex: 0 }
      }),
      players: users.map((user, index) => ({
        id: user.id,
        username: user.username,
        color: PLAYER_COLORS[index]!,
        seatIndex: index
      }))
    });
    assert.equal(newWorldState.phase, "scenario_setup");
    db.matches.set(newWorldState.matchId, structuredClone(newWorldState));

    const nwOutsiderSocket = new MockSocket();
    const nwOutsiderCtx = hub.registerConnection(nwOutsiderSocket, outsider);
    const nwP1Socket = new MockSocket();
    const nwP1Ctx = hub.registerConnection(nwP1Socket, users[0]!);
    await hub.subscribeMatch(nwP1Ctx, newWorldState.matchId);

    const editableTileId = newWorldState.board.tiles[0]!.id;
    assert.ok(editableTileId);
    await Promise.all([
      hub.applyMatchAction("p1", newWorldState.matchId, {
        type: "scenario_setup_place_tile",
        tileId: editableTileId,
        terrain: "brick"
      }),
      hub.subscribeMatch(nwOutsiderCtx, newWorldState.matchId)
    ]);

    assert.equal(
      nwOutsiderSocket.sentMessages.some((message) => message.type === "match.snapshot"),
      false
    );
    assert.equal(
      nwOutsiderSocket.sentMessages.some(
        (message) => message.type === "match.error" && message.errorCode === "match.player_not_in_match"
      ),
      true
    );
  });

  it("keeps DB and activeMatches consistent when transactional persistence fails", async () => {
    const db = new InMemoryRealtimeDatabase();
    const hub = new RealtimeHub(db, silentLogger);
    const state = createBaseMatch("match-atomic-fail");
    state.phase = "turn_roll";
    state.setupState = null;
    state.currentPlayerIndex = 0;
    state.turn = 1;
    state.randomState = findRandomStateForTotal(8);
    db.matches.set(state.matchId, structuredClone(state));

    db.failNextTransition = true;
    await assert.rejects(() => hub.applyMatchAction("p1", state.matchId, { type: "roll_dice" }));

    assert.equal(db.matches.get(state.matchId)?.phase, "turn_roll");
    assert.equal(db.persistedEvents.length, 0);

    // Next attempt succeeds cleanly from the unchanged pre-failure state
    await hub.applyMatchAction("p1", state.matchId, { type: "roll_dice" });
    assert.equal(db.matches.get(state.matchId)?.phase, "turn_action");
  });

  it("serializes runWithMatchLock termination against in-flight actions so deleted matches are never resurrected", async () => {
    const db = new InMemoryRealtimeDatabase();
    db.saveDelayMs = 25;
    const hub = new RealtimeHub(db, silentLogger);
    const state = createBaseMatch("match-terminate-race");
    state.phase = "turn_roll";
    state.setupState = null;
    state.currentPlayerIndex = 0;
    state.turn = 1;
    state.randomState = findRandomStateForTotal(8);
    db.matches.set(state.matchId, structuredClone(state));

    await Promise.all([
      hub.applyMatchAction("p1", state.matchId, { type: "roll_dice" }),
      hub.runWithMatchLock(state.matchId, async () => {
        hub.terminateMatch(state.matchId, { errorCode: "match.terminated.admin_deleted" });
        db.matches.delete(state.matchId);
      })
    ]);

    assert.equal(db.matches.has(state.matchId), false);
    await assert.rejects(
      () => hub.applyMatchAction("p1", state.matchId, { type: "end_turn" }),
      (error: unknown) => (error as { errorCode?: string })?.errorCode === "match.not_found"
    );
  });

  it("stops broadcasting snapshots/events after match.unsubscribe and ignores stale matchIds", async () => {
    const db = new InMemoryRealtimeDatabase();
    const hub = new RealtimeHub(db, silentLogger);
    const users = createTestUsers();
    const state = createBaseMatch("match-unsub-1");
    state.phase = "turn_roll";
    state.setupState = null;
    state.currentPlayerIndex = 0;
    state.turn = 1;
    state.randomState = findRandomStateForTotal(8);
    db.matches.set(state.matchId, structuredClone(state));

    const socket1 = new MockSocket();
    const socket2 = new MockSocket();
    const ctx1 = hub.registerConnection(socket1, users[0]!);
    const ctx2 = hub.registerConnection(socket2, users[1]!);

    try {
      await hub.subscribeMatch(ctx1, state.matchId);
      await hub.subscribeMatch(ctx2, state.matchId);
      socket1.clear();
      socket2.clear();

      // Stale unsubscribe for a different matchId must NOT affect the active subscription
      await hub.unsubscribeMatch(ctx2, "match-stale-other");
      assert.equal(ctx2.matchId, state.matchId);

      // Unsubscribe socket2 from the active match
      await hub.unsubscribeMatch(ctx2, state.matchId);
      assert.equal(ctx2.matchId, null);

      // socket1 receives updated presence (only p1 online); socket2 receives nothing further
      assert.equal(
        socket1.sentMessages.some(
          (m) => m.type === "presence.state" && m.matchId === state.matchId && m.onlineUserIds.length === 1 && m.onlineUserIds[0] === "p1"
        ),
        true
      );
      socket1.clear();
      socket2.clear();

      await hub.applyMatchAction("p1", state.matchId, { type: "roll_dice" });

      assert.equal(socket1.sentMessages.some((m) => m.type === "match.snapshot"), true);
      assert.equal(socket2.sentMessages.length, 0);
    } finally {
      hub.dispose();
    }
  });

  it("cancels an in-flight subscribeMatch when match.unsubscribe races with it", async () => {
    const db = new InMemoryRealtimeDatabase();
    db.saveDelayMs = 30;
    const hub = new RealtimeHub(db, silentLogger);
    const users = createTestUsers();
    const state = createBaseMatch("match-unsub-race");
    state.phase = "turn_roll";
    state.setupState = null;
    state.currentPlayerIndex = 0;
    state.turn = 1;
    state.randomState = findRandomStateForTotal(8);
    db.matches.set(state.matchId, structuredClone(state));

    const socket1 = new MockSocket();
    const ctx1 = hub.registerConnection(socket1, users[0]!);

    try {
      const subPromise = hub.subscribeMatch(ctx1, state.matchId);
      await new Promise((resolve) => setTimeout(resolve, 10));
      await hub.unsubscribeMatch(ctx1, state.matchId);
      await subPromise;

      assert.equal(ctx1.matchId, null);
      assert.equal(ctx1.pendingMatchId, null);
      socket1.clear();

      await hub.applyMatchAction("p1", state.matchId, { type: "roll_dice" });
      assert.equal(socket1.sentMessages.length, 0);
    } finally {
      hub.dispose();
    }
  });

  it("handles concurrent subscribeMatch(A) -> unsubscribeMatch(A) and subscribeMatch(A) -> subscribeMatch(B) without dropping unsubscribe or leaking subscribers", async () => {
    const db = new InMemoryRealtimeDatabase();
    db.saveDelayMs = 25;
    const hub = new RealtimeHub(db, silentLogger);
    const users = createTestUsers();

    const matchOld = createBaseMatch("match-switch-old");
    const matchA = createBaseMatch("match-switch-a");
    const matchB = createBaseMatch("match-switch-b");
    for (const m of [matchOld, matchA, matchB]) {
      m.phase = "turn_roll";
      m.setupState = null;
      m.currentPlayerIndex = 0;
      m.turn = 1;
      m.randomState = findRandomStateForTotal(8);
      db.matches.set(m.matchId, structuredClone(m));
    }

    const socket = new MockSocket();
    const ctx = hub.registerConnection(socket, users[0]!);

    try {
      await hub.subscribeMatch(ctx, matchOld.matchId);
      assert.equal(ctx.matchId, matchOld.matchId);

      // Race 1: switch from matchOld -> matchA while immediately unsubscribing matchA
      const subA = hub.subscribeMatch(ctx, matchA.matchId);
      await hub.unsubscribeMatch(ctx, matchA.matchId);
      await subA;
      assert.equal(ctx.matchId, null);
      assert.equal(ctx.pendingMatchId, null);

      // Race 2: subscribe to matchOld, then fire subscribeMatch(matchA) and subscribeMatch(matchB) concurrently
      await hub.subscribeMatch(ctx, matchOld.matchId);
      const raceA = hub.subscribeMatch(ctx, matchA.matchId);
      const raceB = hub.subscribeMatch(ctx, matchB.matchId);
      await Promise.all([raceA, raceB]);

      assert.equal(ctx.matchId, matchB.matchId);
      assert.equal(ctx.pendingMatchId, null);
      socket.clear();

      // Only matchB should broadcast to socket; matchA must NOT have a leaked subscriber
      await hub.applyMatchAction("p1", matchA.matchId, { type: "roll_dice" });
      assert.equal(socket.sentMessages.length, 0);
      await hub.applyMatchAction("p1", matchB.matchId, { type: "roll_dice" });
      assert.equal(socket.sentMessages.some((m) => m.type === "match.snapshot"), true);
    } finally {
      hub.dispose();
    }
  });

  it("stops post-dispose unregisterConnection and in-flight subscribeMatch from scheduling timers or querying DB", async () => {
    const db = new InMemoryRealtimeDatabase();
    db.saveDelayMs = 25;
    const hub = new RealtimeHub(db, silentLogger);
    const users = createTestUsers();
    const state = createBaseMatch("match-dispose-guard");
    db.matches.set(state.matchId, structuredClone(state));

    const socket1 = new MockSocket();
    const socket2 = new MockSocket();
    const ctx1 = hub.registerConnection(socket1, users[0]!);
    const ctx2 = hub.registerConnection(socket2, users[1]!);

    await hub.subscribeMatch(ctx1, state.matchId);
    const inFlightSub = hub.subscribeMatch(ctx2, state.matchId);
    await new Promise((resolve) => setTimeout(resolve, 10));

    let postDisposeQueries = 0;
    const origSave = db.saveMatchState.bind(db);
    db.saveMatchState = async (s) => {
      postDisposeQueries += 1;
      return origSave(s);
    };

    hub.dispose();
    await hub.unregisterConnection(ctx1);
    await inFlightSub;

    assert.equal(postDisposeQueries, 0);
    assert.equal(ctx1.matchId, null);
    assert.equal(ctx2.matchId, null);
  });
});

describe("room settings schema and game config merging", () => {
  const fourSeats = Array.from({ length: 4 }, (_, index) => ({
    index,
    userId: `user-${index + 1}`
  }));

  it("infers Seafarers rulesFamily, expansion, and default VP when switching scenarioId alone", () => {
    const parsedBody = roomSettingsSchema.parse({
      scenarioId: "seafarers.fog_islands"
    });
    const patch = toGameConfigPatch(parsedBody);
    const merged = mergeRoomGameConfig(createRoomGameConfig(), patch);
    const sanitized = sanitizeRoomGameConfig(merged, fourSeats);
    const resolved = resolveRoomGameConfig(sanitized, fourSeats);

    assert.equal(merged.rulesFamily, "seafarers");
    assert.deepEqual(merged.enabledExpansions, ["seafarers"]);
    assert.equal(merged.scenarioOptions.victoryPointsToWin, 12);

    assert.equal(sanitized.rulesFamily, "seafarers");
    assert.deepEqual(sanitized.enabledExpansions, ["seafarers"]);
    assert.equal(sanitized.scenarioOptions.victoryPointsToWin, 12);

    assert.equal(resolved.rulesFamily, "seafarers");
    assert.deepEqual(resolved.enabledExpansions, ["seafarers"]);
    assert.equal(resolved.scenarioOptions.victoryPointsToWin, 12);
  });

  it("preserves friendlyRobber, newWorldScenarioSetupEnabled on New World, and custom special_build_phase on Seafarers", () => {
    const parsedBody = roomSettingsSchema.parse({
      rulesPreset: "custom",
      scenarioId: "seafarers.new_world",
      turnRule: "special_build_phase",
      scenarioOptions: {
        friendlyRobber: true,
        newWorldScenarioSetupEnabled: true
      }
    });
    const patch = toGameConfigPatch(parsedBody);
    const merged = mergeRoomGameConfig(createRoomGameConfig(), patch);
    const sanitized = sanitizeRoomGameConfig(merged, fourSeats);
    const resolved = resolveRoomGameConfig(sanitized, fourSeats);

    assert.equal(sanitized.rulesFamily, "seafarers");
    assert.equal(sanitized.turnRule, "special_build_phase");
    assert.equal(sanitized.scenarioOptions.friendlyRobber, true);
    assert.equal(sanitized.scenarioOptions.newWorldScenarioSetupEnabled, true);

    assert.equal(resolved.rulesFamily, "seafarers");
    assert.equal(resolved.turnRule, "special_build_phase");
    assert.equal(resolved.scenarioOptions.friendlyRobber, true);
    assert.equal(resolved.scenarioOptions.newWorldScenarioSetupEnabled, true);
  });

  it("rejects non-boolean values for friendlyRobber and newWorldScenarioSetupEnabled", () => {
    assert.equal(
      roomSettingsSchema.safeParse({
        scenarioOptions: {
          friendlyRobber: "true"
        }
      }).success,
      false
    );
    assert.equal(
      roomSettingsSchema.safeParse({
        scenarioOptions: {
          newWorldScenarioSetupEnabled: 1
        }
      }).success,
      false
    );
  });

  it("cleanly switches back to base rulesFamily without leaking Seafarers expansions or VP, and rejects prototype scenarioId keys", () => {
    const seafarersRoom = mergeRoomGameConfig(createRoomGameConfig(), {
      scenarioId: "seafarers.fog_islands"
    });
    assert.equal(seafarersRoom.rulesFamily, "seafarers");
    assert.equal(seafarersRoom.scenarioOptions.victoryPointsToWin, 12);

    const switchedByFamilyAlone = mergeRoomGameConfig(seafarersRoom, {
      rulesFamily: "base"
    });
    assert.equal(switchedByFamilyAlone.rulesFamily, "base");
    assert.equal(switchedByFamilyAlone.scenarioId, "base.standard");
    assert.deepEqual(switchedByFamilyAlone.enabledExpansions, []);
    assert.equal(switchedByFamilyAlone.scenarioOptions.victoryPointsToWin, 10);

    const switchedWithStaleScenario = mergeRoomGameConfig(createRoomGameConfig(), {
      rulesFamily: "base",
      scenarioId: "seafarers.fog_islands"
    });
    assert.equal(switchedWithStaleScenario.rulesFamily, "base");
    assert.equal(switchedWithStaleScenario.scenarioId, "base.standard");
    assert.deepEqual(switchedWithStaleScenario.enabledExpansions, []);
    assert.equal(switchedWithStaleScenario.scenarioOptions.victoryPointsToWin, 10);

    for (const protoKey of ["toString", "constructor", "valueOf", "__proto__"]) {
      assert.equal(roomSettingsSchema.safeParse({ scenarioId: protoKey }).success, false);
    }
  });
});
