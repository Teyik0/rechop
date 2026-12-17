import { PROXY_SECRET_HEADER } from "@rechop/server/client";
import { withTenant } from "@rechop/server/lib/db";
import { deployed, env } from "@rechop/server/lib/env";
import { meter } from "@rechop/server/lib/observability/telemetry";
import { REVALIDATE_PATH } from "@rechop/server/revalidate";
import { eq } from "drizzle-orm";
import { log } from "evlog";

import { storeDomainTable } from "../../../drizzle/schema";
import { tag } from "./tags";

/**
 * CDN cache tags. A list tag covers every listing and count of a resource. An entity tag
 * covers every response that embeds the entity:
 * - `product:<id>`: the product page.
 * - `category:<id>`: the category page, the pages of its attributes and the pages of its
 *   products, since all of them embed the category or its attributes and values.
 * - `attribute:<id>`: the attribute page.
 */
export { tag } from "./tags";

const FRESH_SECONDS = 3600;
const STALE_SECONDS = 86_400;
/** After this, no CDN copy can still be served: a file it references can be deleted. */
export const MAX_CDN_AGE_MINUTES = (FRESH_SECONDS + STALE_SECONDS) / 60;

const ATTEMPTS = 3;
const REPURGE_MS = 5000; // longer than a read that started before the commit
const TIMEOUT_MS = 5000;

const purgeFailures = meter.createCounter("cdn.purge.failures", {
  description:
    "Purges still rejected after every retry: the storefront serves stale data",
});

const { PROXY_SECRET, SOCKET_PATH, STOREFRONT_SOCKET } = env;
if (deployed && SOCKET_PATH && !STOREFRONT_SOCKET) {
  throw new Error(
    "STOREFRONT_SOCKET is required: without it, no write would refresh the storefront",
  );
}

const toRepeat = new Set<Purge>();

export interface Purge {
  gone?: string[];
  stale?: string[];
}

function failed(tags: Purge, error: string) {
  purgeFailures.add(1);
  log.error({ action: "storefront_purge", ...tags, error });
  return false;
}

async function send(tags: Purge, attempt = 1): Promise<boolean> {
  let response: unknown;
  try {
    response = await fetch(`http://storefront${REVALIDATE_PATH}`, {
      method: "POST",
      headers: {
        [PROXY_SECRET_HEADER]: PROXY_SECRET ?? "",
        "content-type": "application/json",
      },
      body: JSON.stringify(tags),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      unix: STOREFRONT_SOCKET,
    });
  } catch (error) {
    response = error;
  }
  if (response instanceof Response && response.ok) {
    return true;
  }
  if (attempt < ATTEMPTS) {
    await Bun.sleep(1000 * attempt);
    return send(tags, attempt + 1);
  }
  return failed(tags, await failure(response));
}

async function shopTags(
  organizationId: string,
  attempt = 1,
): Promise<string[]> {
  try {
    const domains = await withTenant(organizationId, (tx) =>
      tx
        .select({ host: storeDomainTable.host })
        .from(storeDomainTable)
        .where(eq(storeDomainTable.organizationId, organizationId)),
    );
    return domains.map(({ host }) => tag.host(host));
  } catch (error) {
    if (attempt === ATTEMPTS) {
      throw error;
    }
    await Bun.sleep(1000 * attempt);
    return shopTags(organizationId, attempt + 1);
  }
}

export async function purge(
  organizationId: string,
  { stale = [], gone = [] }: Purge,
) {
  if (!STOREFRONT_SOCKET || stale.length + gone.length === 0) {
    return true;
  }
  let shops: string[];
  try {
    shops = await shopTags(organizationId);
  } catch (error) {
    return failed({ stale, gone }, String(error));
  }
  const body = { stale: [...new Set([...stale, ...shops])], gone };
  const purged = await send(body);
  toRepeat.add(body);
  // A read that started before the commit can store old data after the first purge.
  setTimeout(repeat, REPURGE_MS, body);
  return purged;
}

async function repeat(body: Purge) {
  await send(body);
  toRepeat.delete(body);
}

export const repeatPurgesNow = () => Promise.all([...toRepeat].map(repeat));

/** Purges once `result` is a success, then returns it. */
export async function purgeOnSuccess<T>(
  organizationId: string,
  result: T,
  tags: Purge,
) {
  if (!(result instanceof Error)) {
    await purge(organizationId, tags);
  }
  return result;
}

async function failure(response: unknown) {
  if (!(response instanceof Response)) {
    return String(response);
  }
  try {
    return `${response.status} ${await response.text()}`;
  } catch {
    return String(response.status);
  }
}
