import { useSyncExternalStore } from "react";

const MINUTE_MS = 60_000;
const CHECK_EVERY_MS = 5000;

const subscribe = (notify: () => void) => {
  const timer = setInterval(notify, CHECK_EVERY_MS);
  return () => clearInterval(timer);
};
const currentMinute = () => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
const onServer = () => null;

export function useMinute() {
  const minute = useSyncExternalStore<number | null>(
    subscribe,
    currentMinute,
    onServer,
  );
  return minute === null ? null : new Date(minute);
}
