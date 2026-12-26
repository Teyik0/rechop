import { useEffect } from "react";

export function useAwake(awake: boolean) {
  useEffect(() => {
    if (!(awake && "wakeLock" in navigator)) {
      return;
    }
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const requestLock = async () => {
      try {
        return await navigator.wakeLock.request("screen");
      } catch (refusedOnLowBattery) {
        console.warn(refusedOnLowBattery);
        return null;
      }
    };
    const hold = async () => {
      if (document.hidden) {
        return;
      }
      const held = await requestLock();
      if (stopped) {
        await held?.release();
        return;
      }
      lock = held;
    };
    hold();
    document.addEventListener("visibilitychange", hold);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", hold);
      lock?.release();
    };
  }, [awake]);
}
