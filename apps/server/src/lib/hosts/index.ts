import { HOST_TTL_MS } from "../../modules/stores/constants";
import { hostStore } from "../db";
import { env } from "../env";
import { originOf, SHOP_MCP_PATH } from "./origins";

export interface HostStore {
  id: string;
  organizationId: string;
}

const MAX_SERVED = 10_000;
const MAX_UNSERVED = 1000;

export const platformOrigins = [
  ...new Set(
    [env.DASHBOARD_URL, env.BETTER_AUTH_URL].map((url) => new URL(url).origin),
  ),
];
const platformHosts = platformOrigins.map((origin) => new URL(origin).host);

const served = new Map<string, { expires: number; store: HostStore }>();
const unserved = new Map<string, number>();

export const allowedHosts = [...platformHosts];

const syncAllowed = () => {
  allowedHosts.splice(
    platformHosts.length,
    allowedHosts.length,
    ...served.keys(),
  );
};

let generation = 0;
let nextExpiry = Number.POSITIVE_INFINITY;

const evictOldest = (map: Map<string, unknown>, max: number) => {
  const [oldest] = map.keys();
  if (map.size >= max && oldest !== undefined) {
    map.delete(oldest);
  }
};

function remember(host: string, store: HostStore | undefined, expires: number) {
  const wasServed = served.delete(host);
  unserved.delete(host);
  nextExpiry = Math.min(nextExpiry, expires);
  if (store) {
    evictOldest(served, MAX_SERVED);
    served.set(host, { expires, store });
  } else {
    evictOldest(unserved, MAX_UNSERVED);
    unserved.set(host, expires);
  }
  if (store || wasServed) {
    syncAllowed();
  }
}

export async function storeOfHost(
  host: string,
): Promise<HostStore | undefined> {
  const key = host.toLowerCase();
  const now = Date.now();
  const hit = served.get(key);
  if (hit && hit.expires > now) {
    return hit.store;
  }
  if ((unserved.get(key) ?? 0) > now) {
    return undefined;
  }
  const read = generation;
  const expires = Date.now() + HOST_TTL_MS;
  const store = await hostStore(key);
  if (read !== generation || expires <= Date.now()) {
    return await storeOfHost(key);
  }
  remember(key, store, expires);
  return store;
}

export function sweepHosts() {
  const now = Date.now();
  if (nextExpiry > now) {
    return;
  }
  nextExpiry = Number.POSITIVE_INFINITY;
  let changed = false;
  for (const [host, { expires }] of served) {
    if (expires > now) {
      nextExpiry = Math.min(nextExpiry, expires);
    } else {
      served.delete(host);
      changed = true;
    }
  }
  for (const [host, expires] of unserved) {
    if (expires > now) {
      nextExpiry = Math.min(nextExpiry, expires);
    } else {
      unserved.delete(host);
    }
  }
  if (changed) {
    syncAllowed();
  }
}

const parse = (origin: string | null | undefined) => {
  const url = origin ? URL.parse(origin) : null;
  return url?.origin === origin ? url : undefined;
};

export async function storeOfOrigin(origin: string | null | undefined) {
  const url = parse(origin);
  return url && originOf(url.host) === origin
    ? await storeOfHost(url.host)
    : undefined;
}

export const isTrustedOrigin = async (origin: string | null | undefined) =>
  Boolean(
    origin &&
    (platformOrigins.includes(origin) || (await storeOfOrigin(origin))),
  );

export const forgetHosts = (written: readonly string[]) => {
  generation += 1;
  for (const host of written) {
    served.delete(host);
    unserved.delete(host);
  }
  syncAllowed();
};

export async function storeOfShopMcp(resource: string) {
  const url = URL.parse(resource);
  return url?.pathname === SHOP_MCP_PATH && url.href === resource
    ? await storeOfOrigin(url.origin)
    : undefined;
}
