import { AsyncLocalStorage } from "node:async_hooks";

interface Purged {
  gone: string[];
  hosts: string[];
  stale: string[];
}

const purges = new AsyncLocalStorage<Purged>();
const REVALIDATE = "http://storefront/_internal/revalidate";
const SOCKET = "/tests/storefront.sock";

Bun.env.STOREFRONT_SOCKET = SOCKET;
Bun.env.VERCEL_ENV = "preview";

const isHost = (tag: string) => tag.startsWith("host:");

const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  (input: Parameters<typeof fetch>[0], init?: BunFetchRequestInit) => {
    if (input !== REVALIDATE) {
      return realFetch(input, init);
    }
    const { stale, gone } = JSON.parse(String(init?.body)) as {
      gone: string[];
      stale: string[];
    };
    if (init?.method !== "POST" || init.unix !== SOCKET) {
      return Promise.resolve(new Response(null, { status: 400 }));
    }
    const store = purges.getStore();
    store?.gone.push(...gone);
    store?.stale.push(...stale.filter((tag) => !isHost(tag)));
    store?.hosts.push(...stale.filter(isHost));
    return Promise.resolve(Response.json({ purged: true }));
  },
  realFetch,
);

export const recordPurges = async <T>(call: () => Promise<T>) => {
  const store: Purged = { stale: [], gone: [], hosts: [] };
  const result = await purges.run(store, call);
  const everyPurgeSoFar = () => ({
    stale: store.stale.toSorted(),
    gone: store.gone.toSorted(),
    hosts: store.hosts.toSorted(),
  });
  return { result, ...everyPurgeSoFar(), everyPurgeSoFar };
};
