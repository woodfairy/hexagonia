import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientMessage, ServerMessage } from "@hexagonia/shared";

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  readyState = FakeWebSocket.CONNECTING;
  readonly url: string;
  readonly sent: ClientMessage[] = [];
  closeCalls: Array<{ code?: number; reason?: string }> = [];
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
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

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ ...(code !== undefined ? { code } : {}), ...(reason !== undefined ? { reason } : {}) });
    this.readyState = FakeWebSocket.CLOSED;
  }

  emitOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    for (const listener of this.listeners.get("open") ?? []) {
      listener({});
    }
  }

  emitMessage(message: ServerMessage): void {
    for (const listener of this.listeners.get("message") ?? []) {
      listener({ data: JSON.stringify(message) });
    }
  }

  emitClose(code = 1006): void {
    this.readyState = FakeWebSocket.CLOSED;
    for (const listener of this.listeners.get("close") ?? []) {
      listener({ code });
    }
  }
}

describe("wsClient", () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
  });

  afterEach(async () => {
    const { wsClient } = await import("../src/state/wsClient");
    wsClient.disconnect();
    globalThis.WebSocket = originalWebSocket;
    vi.useRealTimers();
  });

  it("flushes active subscriptions & matching queued actions on open and sends match.unsubscribe when leaving", async () => {
    const { wsClient, wsStore } = await import("../src/state/wsClient");
    wsClient.disconnect();
    wsClient.connect();
    expect(wsStore.getState().status).toBe("connecting");
    expect(FakeWebSocket.instances.length).toBe(1);

    const sock1 = FakeWebSocket.instances[0]!;
    // Queue room, match, a stale action for another match, and a valid action before open
    wsClient.subscribeRoom("room-1");
    wsClient.subscribeMatch("match-A");
    wsClient.send({ type: "match.action", matchId: "match-A", action: { type: "roll_dice" } });
    // Switching to match-B must prune queued match-A reconnect & actions
    wsClient.subscribeMatch("match-B");
    wsClient.send({ type: "match.action", matchId: "match-B", action: { type: "end_turn" } });

    sock1.emitOpen();
    expect(wsStore.getState().status).toBe("connected");
    expect(sock1.sent).toEqual([
      { type: "room.subscribe", roomId: "room-1" },
      { type: "match.reconnect", matchId: "match-B" },
      { type: "match.action", matchId: "match-B", action: { type: "end_turn" } }
    ]);

    // Unsubscribing from an active match on an open socket sends match.unsubscribe once
    sock1.sent.length = 0;
    wsClient.subscribeMatch(null);
    expect(sock1.sent).toEqual([{ type: "match.unsubscribe", matchId: "match-B" }]);

    // Calling subscribeMatch(null) again is a clean no-op
    sock1.sent.length = 0;
    wsClient.subscribeMatch(null);
    expect(sock1.sent).toEqual([]);
  });

  it("measures latency on server.pong, reconnects with backoff after drops, and stops on 4401", async () => {
    const { wsClient, wsStore } = await import("../src/state/wsClient");
    wsClient.disconnect();
    wsClient.connect();
    const sock1 = FakeWebSocket.instances[0]!;
    wsClient.subscribeRoom("room-42");
    wsClient.subscribeMatch("match-42");
    sock1.emitOpen();

    vi.setSystemTime(new Date("2026-12-03T12:00:00.000Z"));
    sock1.emitMessage({ type: "server.pong", at: Date.now() - 47 });
    expect(wsStore.getState().latencyMs).toBe(47);

    // Unexpected close triggers reconnecting state and re-opens after backoff timer
    sock1.emitClose(1006);
    expect(wsStore.getState().status).toBe("reconnecting");
    expect(FakeWebSocket.instances.length).toBe(1);

    vi.advanceTimersByTime(1500);
    expect(FakeWebSocket.instances.length).toBe(2);
    const sock2 = FakeWebSocket.instances[1]!;
    sock2.emitOpen();
    expect(wsStore.getState().status).toBe("connected");
    expect(sock2.sent).toEqual([
      { type: "room.subscribe", roomId: "room-42" },
      { type: "match.reconnect", matchId: "match-42" }
    ]);

    // Auth-rejected close (4401) must stay disconnected and never schedule reconnect
    sock2.emitClose(4401);
    expect(wsStore.getState().status).toBe("disconnected");
    vi.advanceTimersByTime(20_000);
    expect(FakeWebSocket.instances.length).toBe(2);
  });
});
