import { withTenant } from "@rechop/server/lib/db";
import { txtRecords } from "@rechop/server/lib/dns";
import type { HostStore } from "@rechop/server/lib/hosts";
import { returnsHome } from "@rechop/server/lib/hosts/return-url";
import { and, eq, isNotNull } from "drizzle-orm";
import { log } from "evlog";

import { storeSiteTable } from "../../../../drizzle/schema";
import { DNS_RETRY_MS, PROOF_DAYS, PROOF_UNREAD_DAYS } from "../constants";
import { recheckSite } from "./site-writes";
import { proofOf } from "./sites";

const DAY_MS = 24 * 60 * 60 * 1000;
const PROOF_MS = PROOF_DAYS * DAY_MS;
const UNREAD_MS = PROOF_UNREAD_DAYS * DAY_MS;
const unanswered = new Map<string, number>();

async function proofFound({ name, value }: ReturnType<typeof proofOf>) {
  if ((unanswered.get(name) ?? 0) > Date.now()) {
    return;
  }
  try {
    const found = (await txtRecords(name)).includes(value);
    unanswered.delete(name);
    return found;
  } catch {
    unanswered.set(name, Date.now() + DNS_RETRY_MS);
  }
}

async function lastRead(shop: HostStore, host: string) {
  const [proven] = await withTenant(shop.organizationId, (tx) =>
    tx
      .select({ checkedAt: storeSiteTable.checkedAt })
      .from(storeSiteTable)
      .where(
        and(
          eq(storeSiteTable.storeId, shop.id),
          eq(storeSiteTable.host, host),
          isNotNull(storeSiteTable.verifiedAt),
        ),
      ),
  );
  return proven?.checkedAt;
}

async function stillProven(shop: HostStore, host: string) {
  const site = { host, storeId: shop.id };
  const readAt = await lastRead(shop, host);
  if (!readAt) {
    return false;
  }
  const age = Date.now() - readAt.getTime();
  if (age < PROOF_MS) {
    return true;
  }
  const found = await proofFound(proofOf(shop.organizationId, host));
  const written =
    found !== undefined &&
    (await withTenant(shop.organizationId, (tx) =>
      recheckSite(tx, site, { found, readAt }),
    ));
  if (written) {
    if (!found) {
      log.warn({ action: "site_proof_lost", ...site });
    }
    return found;
  }
  const now = await lastRead(shop, host);
  if (!now) {
    return false;
  }
  if (now.getTime() !== readAt.getTime() || age < UNREAD_MS) {
    return true;
  }
  log.warn({ action: "site_proof_unread", ...site });
  return false;
}

export async function entryOrigin(shop: HostStore, origin: string | null) {
  const page = origin ? await returnsHome(shop, origin, null) : undefined;
  if (!page || page.url.origin !== origin) {
    return;
  }
  const proven =
    page.home === "served" ||
    page.url.protocol === "http:" ||
    (await stillProven(shop, page.url.host));
  return proven ? origin : undefined;
}
