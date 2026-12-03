import type {
  ActionIntent,
  ErrorDescriptor,
  MatchEvent,
  MatchSnapshot
} from "@hexagonia/shared";
import { createStore } from "./store";
import { wsClient } from "./wsClient";

export interface MatchErrorNotice extends ErrorDescriptor {
  id: number;
  actionType?: ActionIntent["type"];
}

export interface TickerItem {
  id: string;
  event: MatchEvent;
  receivedAt: number;
}

export interface MatchState {
  activeMatchId: string | null;
  snapshot: MatchSnapshot | null;
  onlineUserIds: string[];
  pendingActionType: ActionIntent["type"] | null;
  errorNotice: MatchErrorNotice | null;
  ticker: TickerItem[];
}

type MatchEventListener = (event: MatchEvent, snapshot: MatchSnapshot | null) => void;

const eventListeners = new Set<MatchEventListener>();
let errorNoticeSeq = 0;
let errorClearTimer: ReturnType<typeof setTimeout> | null = null;

export const matchStore = createStore<MatchState>({
  activeMatchId: null,
  snapshot: null,
  onlineUserIds: [],
  pendingActionType: null,
  errorNotice: null,
  ticker: []
});

export function subscribeMatchEvents(listener: MatchEventListener): () => void {
  eventListeners.add(listener);
  return () => {
    eventListeners.delete(listener);
  };
}

function scheduleErrorClear(id: number): void {
  if (errorClearTimer) {
    clearTimeout(errorClearTimer);
  }
  errorClearTimer = setTimeout(() => {
    if (matchStore.getState().errorNotice?.id === id) {
      matchStore.setState({ errorNotice: null });
    }
  }, 5500);
}

wsClient.subscribe((message) => {
  if (message.type === "match.snapshot") {
    const prev = matchStore.getState();
    if (prev.activeMatchId !== message.snapshot.matchId) {
      return;
    }
    matchStore.setState({
      activeMatchId: message.snapshot.matchId,
      snapshot: message.snapshot,
      pendingActionType: null
    });
    return;
  }

  if (message.type === "match.event") {
    const state = matchStore.getState();
    if (!state.activeMatchId) {
      return;
    }
    const nextItem: TickerItem = {
      id: message.event.id,
      event: message.event,
      receivedAt: Date.now()
    };
    const nextTicker = [nextItem, ...state.ticker.filter((item) => item.id !== nextItem.id)].slice(0, 6);
    matchStore.setState({ ticker: nextTicker });
    for (const listener of eventListeners) {
      listener(message.event, state.snapshot);
    }
    return;
  }

  if (message.type === "match.error") {
    errorNoticeSeq += 1;
    const noticeId = errorNoticeSeq;
    const notice: MatchErrorNotice = {
      id: noticeId,
      errorCode: message.errorCode,
      ...(message.errorParams ? { errorParams: message.errorParams } : {}),
      ...(message.actionType ? { actionType: message.actionType } : {})
    };
    const isTerminated = message.errorCode.startsWith("match.terminated");
    if (isTerminated) {
      wsClient.subscribeMatch(null);
    }
    matchStore.setState({
      pendingActionType: null,
      errorNotice: notice,
      ...(isTerminated ? { activeMatchId: null, snapshot: null } : {})
    });
    scheduleErrorClear(noticeId);
    return;
  }

  if (message.type === "presence.state" && message.matchId) {
    if (matchStore.getState().activeMatchId === message.matchId) {
      matchStore.setState({ onlineUserIds: message.onlineUserIds });
    }
  }
});

export function connectMatch(matchId: string): void {
  const prev = matchStore.getState();
  if (prev.activeMatchId !== matchId) {
    matchStore.setState({
      activeMatchId: matchId,
      snapshot: null,
      onlineUserIds: [],
      pendingActionType: null,
      errorNotice: null,
      ticker: []
    });
  }
  wsClient.subscribeMatch(matchId);
}

export function leaveMatchView(): void {
  wsClient.subscribeMatch(null);
  matchStore.setState({
    activeMatchId: null,
    snapshot: null,
    onlineUserIds: [],
    pendingActionType: null,
    errorNotice: null,
    ticker: []
  });
}

export function dispatchMatchAction(action: ActionIntent): void {
  const matchId = matchStore.getState().activeMatchId ?? matchStore.getState().snapshot?.matchId;
  if (!matchId) {
    return;
  }
  matchStore.setState({ pendingActionType: action.type, errorNotice: null });
  wsClient.send({
    type: "match.action",
    matchId,
    action
  });
}

export function dismissMatchError(): void {
  matchStore.setState({ errorNotice: null });
}
