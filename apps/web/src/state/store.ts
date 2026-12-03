import { useSyncExternalStore } from "react";

export type StoreListener = () => void;

export interface ExternalStore<TState> {
  getState(): TState;
  setState(updater: Partial<TState> | ((prev: TState) => TState)): void;
  subscribe(listener: StoreListener): () => void;
}

export function createStore<TState extends object>(initialState: TState): ExternalStore<TState> {
  let state = initialState;
  const listeners = new Set<StoreListener>();

  return {
    getState() {
      return state;
    },
    setState(updater) {
      const nextState =
        typeof updater === "function" ? updater(state) : { ...state, ...updater };
      if (Object.is(nextState, state)) {
        return;
      }
      state = nextState;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }
  };
}

export function useStore<TState extends object, TSlice = TState>(
  store: ExternalStore<TState>,
  selector: (state: TState) => TSlice = (state) => state as unknown as TSlice
): TSlice {
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState())
  );
}
