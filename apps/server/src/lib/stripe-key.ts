const LIVE_KEY = /^(?:sk|rk)_live_/u;

export const isLiveKey = (key: string) => LIVE_KEY.test(key);
