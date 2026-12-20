import { HOST_TTL_MS } from "../../modules/stores/constants";
import { isStoreSite } from "../db";

const MAX_KNOWN = 10_000;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export const STORE_PATH = new RegExp(`/stores/(?<storeId>${UUID})(?:/|$)`, "u");

const known = new Map<string, { expires: number; proven: boolean }>();
let generation = 0;

export async function isSiteOf(storeId: string, origin: string) {
  const url = URL.parse(origin);
  if (!(url?.protocol === "https:" && url.origin === origin)) {
    return false;
  }
  const key = `${storeId} ${url.host}`;
  const hit = known.get(key);
  if (hit && hit.expires > Date.now()) {
    return hit.proven;
  }
  const read = generation;
  const proven = await isStoreSite(storeId, url.host);
  if (read === generation) {
    const [oldest] = known.keys();
    if (known.size >= MAX_KNOWN && oldest !== undefined) {
      known.delete(oldest);
    }
    known.set(key, { expires: Date.now() + HOST_TTL_MS, proven });
  }
  return proven;
}

export const forgetSites = (storeIds: readonly string[]) => {
  generation += 1;
  for (const key of known.keys()) {
    if (storeIds.includes(key.slice(0, key.indexOf(" ")))) {
      known.delete(key);
    }
  }
};
