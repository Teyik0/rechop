import { hostStore } from "./db";
import { env } from "./env";
import { originOf, SHOP_MCP_PATH } from "./origins";

export interface HostStore {
  id: string;
  organizationId: string;
}

const TTL_MS = 30_000;
const MAX_HOSTS = 10_000;

export const platformOrigins = [
  ...new Set(
    [env.DASHBOARD_URL, env.BETTER_AUTH_URL].map((url) => new URL(url).origin),
  ),
];
const platformHosts = platformOrigins.map((origin) => new URL(origin).host);

const hosts = new Map<
  string,
  { expires: number; store: HostStore | undefined }
>();

export const allowedHosts = [...platformHosts];

let generation = 0;

const allow = (host: string, served: boolean) => {
  const at = allowedHosts.indexOf(host);
  if (served && at === -1) {
    allowedHosts.push(host);
  } else if (!served && at !== -1 && !platformHosts.includes(host)) {
    allowedHosts.splice(at, 1);
  }
};

export async function storeOfHost(
  host: string,
): Promise<HostStore | undefined> {
  const key = host.toLowerCase();
  const hit = hosts.get(key);
  if (hit && hit.expires > Date.now()) {
    return hit.store;
  }
  const read = generation;
  const store = await hostStore(key);
  if (read !== generation) {
    return await storeOfHost(key);
  }
  if (hosts.size >= MAX_HOSTS) {
    hosts.clear();
    allowedHosts.splice(0, allowedHosts.length, ...platformHosts);
  }
  hosts.set(key, { expires: Date.now() + TTL_MS, store });
  allow(key, Boolean(store));
  return store;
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
    hosts.delete(host);
    allow(host, false);
  }
};

export async function storeOfShopMcp(resource: string) {
  const url = URL.parse(resource);
  return url?.pathname === SHOP_MCP_PATH && url.href === resource
    ? await storeOfOrigin(url.origin)
    : undefined;
}
