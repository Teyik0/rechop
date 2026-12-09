import { expect } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";

interface Purged {
  gone: string[];
  stale: string[];
}

/**
 * Vercel REST API (third party) stand-in: `lib/cdn.ts` purges through it. Records the
 * purges made while `recordPurges` runs, isolated per call for concurrent tests.
 */
const purges = new AsyncLocalStorage<Map<string, Purged>>();
const EDGE_CACHE = "https://api.vercel.com/v1/edge-cache/";
const PROJECTS = ["prj_server", "prj_storefront"];

Bun.env.VERCEL_PURGE_TOKEN = "test-token";
Bun.env.VERCEL_PROJECT_IDS = PROJECTS.join(",");
Bun.env.VERCEL_TEAM_ID = "team_test";
Bun.env.VERCEL_ENV = "preview";

const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(EDGE_CACHE)) {
      return realFetch(input, init);
    }
    // Rejects what the real API would reject, so a malformed call fails the tests.
    const { searchParams } = new URL(url);
    const auth = new Headers(init?.headers).get("authorization");
    const { tags, target } = JSON.parse(String(init?.body)) as {
      tags: string[];
      target: string;
    };
    if (
      init?.method !== "POST" ||
      auth !== `Bearer ${Bun.env.VERCEL_PURGE_TOKEN}` ||
      !PROJECTS.includes(searchParams.get("projectIdOrName") ?? "") ||
      searchParams.get("teamId") !== Bun.env.VERCEL_TEAM_ID ||
      target !== Bun.env.VERCEL_ENV ||
      tags.length === 0 ||
      tags.length > 16
    ) {
      return Promise.resolve(new Response(null, { status: 400 }));
    }
    const store = purges
      .getStore()
      ?.get(searchParams.get("projectIdOrName") ?? "");
    if (store) {
      (url.includes("dangerously-delete") ? store.gone : store.stale).push(
        ...tags,
      );
    }
    return Promise.resolve(new Response(null, { status: 200 }));
  },
  realFetch,
);

const sameInEvery = (stores: Map<string, Purged>) => {
  const [first, ...others] = [...stores.values()].map(({ stale, gone }) => ({
    stale: stale.toSorted(),
    gone: gone.toSorted(),
  }));
  for (const other of others) {
    expect(other).toEqual(first as Purged);
  }
  return first as Purged;
};

export const recordPurges = async <T>(call: () => Promise<T>) => {
  const stores = new Map(
    PROJECTS.map((project) => [project, { stale: [], gone: [] } as Purged]),
  );
  const result = await purges.run(stores, call);
  return {
    result,
    ...sameInEvery(stores),
    /** Every purge so far, including the delayed repeat. */
    all: () => sameInEvery(stores),
  };
};
