import type { ClientMessage, ServerMessage } from "@hexagonia/shared";
import { createWebSocket } from "../api";
import { createStore } from "./store";

export type WsConnectionStatus = "disconnected" | "connecting" | "connected" | "reconnecting";

export interface WsClientState {
  status: WsConnectionStatus;
  latencyMs: number | null;
}

type ServerMessageListener = (message: ServerMessage) => void;

export const wsStore = createStore<WsClientState>({
  status: "disconnected",
  latencyMs: null
});

class RealtimeClient {
  private socket: WebSocket | null = null;
  private shouldBeConnected = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private activeRoomId: string | null = null;
  private activeMatchId: string | null = null;
  private readonly listeners = new Set<ServerMessageListener>();
  private readonly pendingQueue: ClientMessage[] = [];

  subscribe(listener: ServerMessageListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  connect(): void {
    if (this.shouldBeConnected && this.socket && this.socket.readyState <= WebSocket.OPEN) {
      return;
    }
    this.shouldBeConnected = true;
    this.openSocket();
  }

  disconnect(): void {
    this.shouldBeConnected = false;
    this.activeRoomId = null;
    this.activeMatchId = null;
    this.pendingQueue.length = 0;
    this.clearTimers();
    if (this.socket) {
      const s = this.socket;
      this.socket = null;
      try {
        s.close(1000, "Client logout");
      } catch {
        // Ignore close race
      }
    }
    wsStore.setState({ status: "disconnected", latencyMs: null });
  }

  subscribeRoom(roomId: string | null): void {
    this.activeRoomId = roomId;
    for (let i = this.pendingQueue.length - 1; i >= 0; i -= 1) {
      const queued = this.pendingQueue[i];
      if (queued?.type === "room.subscribe") {
        this.pendingQueue.splice(i, 1);
      }
    }
    if (roomId) {
      this.send({ type: "room.subscribe", roomId });
    }
  }

  subscribeMatch(matchId: string | null): void {
    const previousMatchId = this.activeMatchId;
    this.activeMatchId = matchId;
    for (let i = this.pendingQueue.length - 1; i >= 0; i -= 1) {
      const queued = this.pendingQueue[i];
      if (
        queued?.type === "match.reconnect" ||
        queued?.type === "match.unsubscribe" ||
        (queued?.type === "match.action" && queued.matchId !== matchId)
      ) {
        this.pendingQueue.splice(i, 1);
      }
    }
    if (matchId) {
      this.send({ type: "match.reconnect", matchId });
    } else if (previousMatchId && this.socket && this.socket.readyState === WebSocket.OPEN) {
      const message: ClientMessage = {
        type: "match.unsubscribe",
        matchId: previousMatchId
      };
      this.socket.send(JSON.stringify(message));
    }
  }

  send(message: ClientMessage): void {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
      return;
    }
    if (message.type !== "client.ping") {
      this.pendingQueue.push(message);
      if (this.pendingQueue.length > 24) {
        this.pendingQueue.shift();
      }
    }
    if (this.shouldBeConnected && (!this.socket || this.socket.readyState >= WebSocket.CLOSING)) {
      this.openSocket();
    }
  }

  private openSocket(): void {
    this.clearTimers();
    if (this.socket) {
      const prev = this.socket;
      this.socket = null;
      try {
        prev.close(1000, "Replacing socket");
      } catch {
        // Ignore close race
      }
    }
    wsStore.setState({
      status: this.reconnectAttempt > 0 ? "reconnecting" : "connecting"
    });

    let ws: WebSocket;
    try {
      ws = createWebSocket();
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = ws;

    ws.addEventListener("open", () => {
      if (this.socket !== ws) {
        return;
      }
      this.reconnectAttempt = 0;
      wsStore.setState({ status: "connected" });

      if (this.activeRoomId) {
        ws.send(JSON.stringify({ type: "room.subscribe", roomId: this.activeRoomId }));
      }
      if (this.activeMatchId) {
        ws.send(JSON.stringify({ type: "match.reconnect", matchId: this.activeMatchId }));
      }

      while (this.pendingQueue.length > 0) {
        const queued = this.pendingQueue.shift()!;
        if (
          queued.type === "room.subscribe" ||
          queued.type === "match.reconnect" ||
          queued.type === "match.unsubscribe" ||
          (queued.type === "match.action" && queued.matchId !== this.activeMatchId)
        ) {
          continue;
        }
        ws.send(JSON.stringify(queued));
      }

      this.pingTimer = setInterval(() => {
        if (this.socket === ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "client.ping", at: Date.now() }));
        }
      }, 20_000);
    });

    ws.addEventListener("message", (event) => {
      if (this.socket !== ws) {
        return;
      }
      if (typeof event.data !== "string") {
        return;
      }
      let parsed: ServerMessage;
      try {
        parsed = JSON.parse(event.data) as ServerMessage;
      } catch {
        return;
      }
      if (parsed.type === "server.pong") {
        wsStore.setState({ latencyMs: Math.max(0, Date.now() - parsed.at) });
        return;
      }
      for (const listener of this.listeners) {
        listener(parsed);
      }
    });

    ws.addEventListener("close", (event) => {
      if (this.socket !== ws) {
        return;
      }
      this.socket = null;
      this.clearTimers();
      if (!this.shouldBeConnected || event.code === 4401) {
        wsStore.setState({ status: "disconnected", latencyMs: null });
        return;
      }
      this.scheduleReconnect();
    });

    ws.addEventListener("error", () => {
      if (this.socket !== ws) {
        return;
      }
      // Close event handles reconnect
    });
  }

  private scheduleReconnect(): void {
    if (!this.shouldBeConnected || this.reconnectTimer) {
      return;
    }
    this.reconnectAttempt += 1;
    const delayMs = Math.min(12_000, 600 * Math.pow(1.65, Math.min(this.reconnectAttempt, 7)));
    wsStore.setState({ status: "reconnecting" });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shouldBeConnected) {
        this.openSocket();
      }
    }, delayMs);
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}

export const wsClient = new RealtimeClient();
