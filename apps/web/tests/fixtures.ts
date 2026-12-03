import {
  RESOURCES,
  createEmptyResourceMap,
  createGameConfig,
  createRoomGameConfig,
  type AllowedMoves,
  type GameConfig,
  type MatchSnapshot,
  type PlayerView,
  type RoomDetails
} from "@hexagonia/shared";
import type { HudState } from "../src/state/hudStore";

export function createTestHudState(overrides: Partial<HudState> = {}): HudState {
  return {
    activeTool: "none",
    selectedShipEdgeId: null,
    selectedPortTokenType: null,
    robberMoveMode: "robber",
    stealPrompt: null,
    coastalPrompt: null,
    hoveredTarget: null,
    openPanel: "none",
    cameraRequest: null,
    showcaseMode: false,
    previewScenarioId: "seafarers.heading_for_new_shores",
    previewPlayerCount: 4,
    newWorldBrush: {
      mode: "tile",
      terrain: "lumber",
      token: 6,
      portType: "generic"
    },
    ...overrides
  };
}

export function createEmptyAllowedMoves(overrides: Partial<AllowedMoves> = {}): AllowedMoves {
  return {
    initialSettlementVertexIds: [],
    initialRoadEdgeIds: [],
    initialRouteOptions: [],
    roadEdgeIds: [],
    shipEdgeIds: [],
    movableShipEdgeIds: [],
    movableShipTargets: {},
    freeRoadEdgeIds: [],
    freeRouteOptions: [],
    settlementVertexIds: [],
    cityVertexIds: [],
    robberMoveOptions: [],
    pirateMoveOptions: [],
    pirateStealTargetPlayerIds: [],
    playableDevelopmentCards: [],
    canRoll: false,
    canBuyDevelopmentCard: false,
    canEndTurn: false,
    canCreateTradeOffer: false,
    canMaritimeTrade: false,
    maritimeRates: RESOURCES.map((resource) => ({ resource, ratio: 4 })),
    acceptableTradeOfferIds: [],
    declineableTradeOfferIds: [],
    withdrawableTradeOfferIds: [],
    pendingDiscardCount: 0,
    goldResourceChoiceCount: 0,
    goldResourceChoiceSource: null,
    placeablePortEdgeIds: [],
    placeablePortVertexIds: [],
    claimableWonderIds: [],
    buildableWonderIds: [],
    wonderVertexIds: [],
    fortressVertexIds: [],
    ...overrides
  };
}

export function createTestPlayer(
  id: string,
  overrides: Partial<PlayerView> = {}
): PlayerView {
  const base: PlayerView = {
    id,
    username: `Player_${id}`,
    color: "red",
    seatIndex: 0,
    connected: true,
    disconnectDeadlineAt: null,
    resourceCount: 0,
    resources: createEmptyResourceMap(),
    developmentCardCount: 0,
    developmentCards: [],
    playedKnightCount: 0,
    hasLargestArmy: false,
    hasLongestRoad: false,
    routeLength: 0,
    roadsBuilt: 0,
    shipsBuilt: 0,
    warshipsBuilt: 0,
    settlementsBuilt: 2,
    citiesBuilt: 0,
    publicVictoryPoints: 2,
    totalVictoryPoints: 2,
    hiddenVictoryPoints: 0,
    specialVictoryPoints: 0,
    clothCount: 0,
    wonderProgress: 0,
    harborTokens: []
  };

  return {
    ...base,
    ...overrides
  };
}

export function createTestSnapshot(overrides: {
  matchId?: string;
  phase?: MatchSnapshot["phase"];
  you?: string;
  currentPlayerId?: string;
  gameConfig?: GameConfig;
  players?: PlayerView[];
  allowedMoves?: Partial<AllowedMoves>;
  pendingDevelopmentEffect?: MatchSnapshot["pendingDevelopmentEffect"];
  scenarioSetup?: MatchSnapshot["scenarioSetup"];
  version?: number;
} = {}): MatchSnapshot {
  const u2 = createTestPlayer("u2", {
    username: "Bjorn",
    color: "blue",
    seatIndex: 1,
    resourceCount: 3,
    clothCount: 2
  });
  delete u2.resources;

  const u3 = createTestPlayer("u3", {
    username: "Cleo",
    color: "orange",
    seatIndex: 2,
    resourceCount: 0,
    clothCount: 2
  });
  delete u3.resources;

  const players = overrides.players ?? [
    createTestPlayer("u1", {
      username: "Ada",
      color: "red",
      seatIndex: 0,
      resources: { brick: 2, lumber: 2, wool: 2, grain: 2, ore: 3 },
      resourceCount: 11
    }),
    u2,
    u3
  ];

  return {
    matchId: overrides.matchId ?? "match-1",
    roomId: "room-1",
    schemaVersion: 12,
    version: overrides.version ?? 1,
    seed: "unit-seed",
    gameConfig:
      overrides.gameConfig ??
      createGameConfig({ rulesFamily: "seafarers", scenarioId: "seafarers.heading_for_new_shores" }),
    phase: overrides.phase ?? "turn_action",
    previousPhase: null,
    turn: 4,
    you: overrides.you ?? "u1",
    currentPlayerId: overrides.currentPlayerId ?? "u1",
    dice: [3, 5],
    winnerId: null,
    bank: { brick: 19, lumber: 19, ore: 19, grain: 19, wool: 19 },
    board: {
      tiles: [],
      vertices: [],
      edges: [],
      ports: [],
      sites: [],
      scenarioMarkers: []
    },
    players,
    tradeOffers: [],
    robberDiscardStatus: [],
    pendingDevelopmentEffect: overrides.pendingDevelopmentEffect ?? null,
    scenarioSetup: overrides.scenarioSetup ?? null,
    publicInitialSettlementVertexIds: [],
    eventLog: [],
    allowedMoves: createEmptyAllowedMoves(overrides.allowedMoves)
  };
}

export function createTestRoom(overrides: Partial<RoomDetails> = {}): RoomDetails {
  return {
    id: "room-1",
    code: "HEX123",
    ownerUserId: "u1",
    status: "open",
    matchId: null,
    createdAt: "2026-12-03T12:00:00.000Z",
    gameConfig: createRoomGameConfig(),
    seats: [
      { index: 0, userId: "u1", username: "Ada", color: "red", ready: true },
      { index: 1, userId: "u2", username: "Bjorn", color: "blue", ready: false },
      { index: 2, userId: null, username: null, color: "white", ready: false },
      { index: 3, userId: null, username: null, color: "orange", ready: false }
    ],
    ...overrides
  };
}
