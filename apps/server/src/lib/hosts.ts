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

const syncAllowedHosts = () => {
  const now = Date.now();
  const live = [...hosts].flatMap(([host, { expires, store }]) =>
    store && expires > now ? [host] : [],
  );
  allowedHosts.splice(0, allowedHosts.length, ...platformHosts, ...live);
};

export async function storeOfHost(host: string) {
  const key = host.toLowerCase();
  const hit = hosts.get(key);
  if (hit && hit.expires > Date.now()) {
    return hit.store;
  }
  if (hosts.size >= MAX_HOSTS) {
    hosts.clear();
  }
  const store = await hostStore(key);
  hosts.set(key, { expires: Date.now() + TTL_MS, store });
  syncAllowedHosts();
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

export const wasTrusted = (origin: string | null) => {
  const url = parse(origin);
  if (!(origin && url)) {
    return false;
  }
  const hit = hosts.get(url.host);
  return (
    platformOrigins.includes(origin) ||
    Boolean(
      hit?.store && hit.expires > Date.now() && originOf(url.host) === origin,
    )
  );
};

export const forgetHosts = (written: readonly string[]) => {
  for (const host of written) {
    hosts.delete(host);
  }
  syncAllowedHosts();
};

export async function storeOfShopMcp(resource: string) {
  const url = URL.parse(resource);
  return url?.pathname === SHOP_MCP_PATH && url.href === resource
    ? await storeOfOrigin(url.origin)
    : undefined;
}
