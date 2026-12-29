import { useRouter } from "@tanstack/react-router";
import { useState, useSyncExternalStore } from "react";

type Entries<Value> = ReadonlyMap<string, Value>;

interface Store<Value> {
  readonly read: () => Entries<Value>;
  readonly change: (key: string, next: (now: Value) => Value) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

const makeStore = <Value>(initial: Value): Store<Value> => {
  let entries: Entries<Value> = new Map();
  const listeners = new Set<() => void>();
  return {
    read: () => entries,
    change: (key, next) => {
      entries = new Map(entries).set(key, next(entries.get(key) ?? initial));
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

/** One kind of thing that the window remembers, by a key that the page chooses. */
export interface WindowMemory<Value> {
  readonly initial: Value;
  readonly stores: WeakMap<object, Store<Value>>;
}

export const windowMemory = <Value>(initial: Value): WindowMemory<Value> => ({
  initial,
  stores: new WeakMap(),
});

/**
 * What the user has typed or chosen, also while another module or page is shown. A window has one
 * router, so the memory belongs to it. Without a router a component has its own.
 */
export function useWindowMemory<Value>(
  memory: WindowMemory<Value>,
): readonly [Entries<Value>, Store<Value>["change"]] {
  const router: object | undefined = useRouter({ warn: false });
  const [own] = useState(() => makeStore(memory.initial));
  let store = own;
  if (router !== undefined) {
    store = memory.stores.get(router) ?? own;
    memory.stores.set(router, store);
  }
  return [useSyncExternalStore(store.subscribe, store.read), store.change];
}

/** One entry of a memory, as `useState` gives it. */
export function useRemembered<Value>(memory: WindowMemory<Value>, key: string) {
  const [entries, change] = useWindowMemory(memory);
  return [
    entries.get(key) ?? memory.initial,
    (next: (now: Value) => Value) => change(key, next),
  ] as const;
}
