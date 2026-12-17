import "@teyik0/furin/server-only";
import { tag } from "@rechop/server/lib/cdn/tags";

import { env } from "./env";

const MAX_TAGS = 100;
const MAX_ATTEMPTS = 10;
const PAUSE_MS = 1000;
const FREE_PLAN_REFILL_MS = 12_000;
const TIMEOUT_MS = 5000;

const { EDGE_PURGE_TOKEN, EDGE_ZONE_ID } = env;
const SHOP = tag.host("");

const waiting = new Set<string>();
let flushing: Promise<void> | undefined;

async function send(tags: string[]) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/zones/${EDGE_ZONE_ID}/purge_cache`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${EDGE_PURGE_TOKEN}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ tags }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok) {
    throw new Error(`${response.status} ${await response.text()}`);
  }
}

async function flush(attempt = 1): Promise<void> {
  const tags = [...waiting].slice(0, MAX_TAGS);
  if (tags.length === 0) {
    flushing = undefined;
    return;
  }
  for (const shop of tags) {
    waiting.delete(shop);
  }
  try {
    await send(tags);
  } catch (error) {
    if (attempt === MAX_ATTEMPTS) {
      flushing = undefined;
      throw error;
    }
    for (const shop of tags) {
      waiting.add(shop);
    }
    await Bun.sleep(FREE_PLAN_REFILL_MS);
    return flush(attempt + 1);
  }
  await Bun.sleep(PAUSE_MS);
  return flush();
}

export const purgeEdge = EDGE_PURGE_TOKEN
  ? (tags: string[]) => {
      for (const shop of tags.filter((name) => name.startsWith(SHOP))) {
        waiting.add(shop);
      }
      if (waiting.size > 0) {
        flushing ??= flush();
      }
      return flushing ?? Promise.resolve();
    }
  : undefined;
