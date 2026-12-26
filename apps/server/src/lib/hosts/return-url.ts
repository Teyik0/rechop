import { and, eq, isNotNull } from "drizzle-orm";

import { storeSiteTable } from "../../../drizzle/schema";
import { withTenant } from "../db";
import type { HostStore } from "./index";
import { storeOfOrigin } from "./index";

const WEB = new Set(["http:", "https:"]);
const LOOPBACK = new Set(["localhost", "127.0.0.1"]);

export type Home = "served" | "site";

const isProvenSite = async (shop: HostStore, { host, protocol }: URL) =>
  protocol === "https:" &&
  (await withTenant(shop.organizationId, (tx) =>
    tx.$count(
      storeSiteTable,
      and(
        eq(storeSiteTable.storeId, shop.id),
        eq(storeSiteTable.host, host),
        isNotNull(storeSiteTable.verifiedAt),
      ),
    ),
  )) > 0;

export async function returnsHome(
  shop: HostStore,
  address: string,
  origin: string | null,
): Promise<{ home: Home; url: URL } | undefined> {
  const url = URL.parse(address);
  if (
    !(url && WEB.has(url.protocol)) ||
    url.username ||
    url.password ||
    (origin && origin !== url.origin)
  ) {
    return;
  }
  if ((await storeOfOrigin(url.origin))?.id === shop.id) {
    return { home: "served", url };
  }
  return (url.protocol === "http:" && LOOPBACK.has(url.hostname)) ||
    (await isProvenSite(shop, url))
    ? { home: "site", url }
    : undefined;
}
