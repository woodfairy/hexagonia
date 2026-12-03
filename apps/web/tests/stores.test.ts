import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientMessage, MatchEvent, ServerMessage } from "@hexagonia/shared";
import { createTestRoom, createTestSnapshot } from "./fixtures";

class StoreTestWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static latest: StoreTestWebSocket | null = null;

  readyState = StoreTestWebSocket.OPEN;
  readonly sent: ClientMessage[] = [];
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(_url: string) {
    StoreTestWebSocket.latest = this;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as ClientMessage);
  }

  close(): void {
    this.readyState = StoreTestWebSocket.CLOSED;
  }

  emitOpen(): void {
    this.readyState = StoreTestWebSocket.OPEN;
    for (const listener of this.listeners.get("open") ?? []) {
      listener({});
    }
  }

  emitMessage(message: ServerMessage): void {
    for (const listener of this.listeners.get("message") ?? []) {
      listener({ data: JSON.stringify(message) });
    }
  }
}

describe("matchStore and roomStore", () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    StoreTestWebSocket.latest = null;
    globalThis.WebSocket = StoreTestWebSocket as unknown as typeof WebSocket;
  });

  afterEach(async () => {
    const { wsClient } = await import("../src/state/wsClient");
    const { leaveMatchView } = await import("../src/state/matchStore");
    const { clearRoomState } = await import("../src/state/roomStore");
    leaveMatchView();
    clearRoomState();
    wsClient.disconnect();
    globalThis.WebSocket = originalWebSocket;
    vi.useRealTimers();
  });

  it("filters stale match snapshots, deduplicates & caps event ticker, and clears state on match.terminated", async () => {
    const { wsClient } = await import("../src/state/wsClient");
    const {
      connectMatch,
      dispatchMatchAction,
      leaveMatchView,
      matchStore,
      subscribeMatchEvents
    } = await import("../src/state/matchStore");

    wsClient.connect();
    const sock = StoreTestWebSocket.latest!;
    sock.emitOpen();

    connectMatch("match-1");
    expect(matchStore.getState().activeMatchId).toBe("match-1");

    // Snapshot for a different match is ignored
    sock.emitMessage({ type: "match.snapshot", snapshot: createTestSnapshot({ matchId: "match-stale" }) });
    expect(matchStore.getState().snapshot).toBeNull();

    // Matching snapshot hydrates state and clears pendingActionType
    dispatchMatchAction({ type: "roll_dice" });
    expect(matchStore.getState().pendingActionType).toBe("roll_dice");
    const snap = createTestSnapshot({ matchId: "match-1", version: 2 });
    sock.emitMessage({ type: "match.snapshot", snapshot: snap });
    expect(matchStore.getState().snapshot?.version).toBe(2);
    expect(matchStore.getState().pendingActionType).toBeNull();

    // Events notify subscribers, deduplicate by id, and cap ticker at 6 items
    const receivedEvents: MatchEvent[] = [];
    const unsub = subscribeMatchEvents((ev) => receivedEvents.push(ev));
    for (let i = 1; i <= 8; i += 1) {
      sock.emitMessage({
        type: "match.event",
        event: { id: `ev-${i}`, type: "turn_ended", atTurn: i, byPlayerId: "u1", payload: { turn: i, nextPlayerId: "u2" } }
      });
    }
    sock.emitMessage({
      type: "match.event",
      event: { id: "ev-8", type: "turn_ended", atTurn: 8, byPlayerId: "u1", payload: { turn: 8, nextPlayerId: "u2" } }
    });
    unsub();

    expect(receivedEvents.length).toBe(9);
    expect(matchStore.getState().ticker.map((item) => item.id)).toEqual([
      "ev-8",
      "ev-7",
      "ev-6",
      "ev-5",
      "ev-4",
      "ev-3"
    ]);

    // Presence filters by active matchId
    sock.emitMessage({ type: "presence.state", matchId: "other-match", onlineUserIds: ["u9"] });
    expect(matchStore.getState().onlineUserIds).toEqual([]);
    sock.emitMessage({ type: "presence.state", matchId: "match-1", onlineUserIds: ["u1", "u2"] });
    expect(matchStore.getState().onlineUserIds).toEqual(["u1", "u2"]);

    // Terminated match error clears activeMatchId + snapshot and auto-clears notice after 5.5s
    sock.emitMessage({ type: "match.error", errorCode: "match.terminated.admin_repair" });
    expect(matchStore.getState().activeMatchId).toBeNull();
    expect(matchStore.getState().snapshot).toBeNull();
    expect(matchStore.getState().errorNotice?.errorCode).toBe("match.terminated.admin_repair");

    vi.advanceTimersByTime(6000);
    expect(matchStore.getState().errorNotice).toBeNull();

    // Reconnect and leaveMatchView triggers match.unsubscribe on the socket
    connectMatch("match-2");
    sock.sent.length = 0;
    leaveMatchView();
    expect(sock.sent).toEqual([{ type: "match.unsubscribe", matchId: "match-2" }]);
  });

  it("updates roomStore on room.state and removes closed rooms cleanly", async () => {
    const { wsClient } = await import("../src/state/wsClient");
    const { roomStore } = await import("../src/state/roomStore");

    wsClient.connect();
    const sock = StoreTestWebSocket.latest!;
    sock.emitOpen();

    const room1 = createTestRoom({ id: "room-1", status: "open" });
    roomStore.setState({ activeRoom: room1, myRooms: [room1] });

    sock.emitMessage({ type: "presence.state", roomId: "room-other", onlineUserIds: ["u9"] });
    expect(roomStore.getState().onlineUserIds).toEqual([]);
    sock.emitMessage({ type: "presence.state", roomId: "room-1", onlineUserIds: ["u1", "u2"] });
    expect(roomStore.getState().onlineUserIds).toEqual(["u1", "u2"]);

    const updatedRoom1 = createTestRoom({ id: "room-1", status: "in_match", matchId: "match-99" });
    sock.emitMessage({ type: "room.state", room: updatedRoom1 });
    expect(roomStore.getState().activeRoom?.matchId).toBe("match-99");
    expect(roomStore.getState().myRooms[0]?.status).toBe("in_match");

    const closedRoom1 = createTestRoom({ id: "room-1", status: "closed", matchId: null });
    sock.emitMessage({ type: "room.state", room: closedRoom1 });
    expect(roomStore.getState().activeRoom).toBeNull();
    expect(roomStore.getState().myRooms).toEqual([]);
  });
});
