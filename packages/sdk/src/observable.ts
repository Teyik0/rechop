export interface Observable<State> {
  get: () => State;
  subscribe: (listener: () => void) => () => void;
}

export const observable = <State extends object>(
  initial: State,
): Observable<State> & { set: (patch: Partial<State>) => void } => {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (patch) => {
      state = { ...state, ...patch };
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};
