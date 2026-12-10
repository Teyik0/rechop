import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { sync } from "@spice-world/server/lib/sync";
import { inventoryRouter } from "@spice-world/server/modules/inventories";
import { syncStream } from "@spice-world/server/plugins/sync.plugin";
import { furinSync } from "@teyik0/furin/sync";
import { Elysia } from "elysia";

import { testDb } from "./setup";
import {
  createSessionCookie,
  expectDefined,
  randomLowerString,
} from "./utils/helper";

const app = new Elysia()
  .use(syncStream)
  .use(inventoryRouter)
  .use(furinSync(sync));
const cookie = await createSessionCookie(testDb);
const api = treaty(app, { headers: { cookie } });

const changes = async (after?: string) => {
  const query = after ? `?after=${after}` : "";
  const response = await app.handle(
    new Request(`http://localhost/_furin/sync/changes${query}`, {
      headers: { cookie },
    }),
  );
  return (await response.json()) as {
    cursor: string;
    changes: { invalidations: unknown[] }[];
  };
};

const createStock = async () => {
  const { data } = await api.inventories.post({
    name: `sachet ${randomLowerString()}`,
    dimension: "COUNT",
    quantity: 10,
  });
  expectDefined(data);
  return data;
};

describe.concurrent("Furin Sync", () => {
  test("opens the change stream for a signed-in user only", async () => {
    const events = (headers: Record<string, string>) =>
      app.handle(
        new Request("http://localhost/_furin/sync/events", {
          method: "HEAD",
          headers,
        }),
      );
    expect((await events({})).status).toBe(401);
    expect((await events({ cookie })).status).toBe(200);
  });

  test("journals a committed write for the other tabs", async () => {
    const { cursor } = await changes();
    const stock = await createStock();
    const { status } = await api
      .inventories({ id: stock.id })
      .patch({ lowStockAt: 3 });
    expect(status).toBe(200);
    const page = await changes(cursor);
    expect(JSON.stringify(page.changes)).toContain(stock.id);
  });

  test("rolls back a refused write without journaling it", async () => {
    const stock = await createStock();
    const { cursor } = await changes();
    const { status } = await api.inventories.post({
      name: stock.name,
      dimension: "COUNT",
      quantity: 1,
    });
    expect(status).toBe(409);
    const page = await changes(cursor);
    expect(JSON.stringify(page.changes)).not.toContain(stock.name);
  });

  test("replays a retried write instead of applying it twice", async () => {
    const stock = await createStock();
    const headers = { "idempotency-key": crypto.randomUUID() };
    const first = await api
      .inventories({ id: stock.id })
      .patch({ adjust: 5 }, { headers });
    const retried = await api
      .inventories({ id: stock.id })
      .patch({ adjust: 5 }, { headers });
    expect([first.status, retried.status]).toEqual([200, 200]);
    expect(retried.data).toEqual(first.data);
    const { data } = await api.inventories({ id: stock.id }).get();
    expect(data?.quantity).toBe(15);
  });
});
