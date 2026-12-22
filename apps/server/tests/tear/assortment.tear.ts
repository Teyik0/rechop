import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import { spiceWorldMerchant } from "./clients";
import { newShop, newSingle } from "./fixtures";
import {
  assertNoDrift,
  assertOneWinner,
  driftBaseline,
  readDrifts,
} from "./invariants";
import type { Round, WriteReply } from "./rounds";
import { assertWrite, newRound, replyOf, roundOf, startRound } from "./rounds";

const { treaty } = await import("@elysia/eden");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { LOCALE } = await import("../utils/helper");

const anyone = treaty(storeRouter).stores;
const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const GONE = { status: 404, code: "PRODUCT_NOT_FOUND" };

type Status = "DRAFT" | "PUBLISHED";
type Act =
  | { op: "add" | "remove"; id: string; version: number }
  | { op: "delete"; id: string }
  | { op: "status"; id: string; status: Status; version: number };
interface Reply extends WriteReply {
  id: string;
  want?: { carried?: boolean; status?: Status };
}
interface Listed {
  carried: boolean;
  id: string;
  status: string;
}
interface State {
  round: Round<Reply, Listed[]>;
}

const assortHost = host({
  async open() {
    const { api } = await spiceWorldMerchant();
    const shop = await newShop(api);
    const selected = await api
      .stores({ storeId: shop.id })
      .patch(
        { assortment: "SELECTED" },
        { headers: { "x-version": shop.version } },
      );
    assert(selected.data, "open-selected", JSON.stringify(selected.error));
    const prices = { [shop.id]: 500 };
    const made = [0, 1, 2, 3].map(() =>
      newSingle(api, { prices, quantity: 2 }),
    );
    const ids = (await Promise.all(made)).map(({ productId }) => productId);
    return { api, shop, ids, baseline: await driftBaseline() };
  },
  async act(app, a: Act): Promise<Reply> {
    const product = app.api.products({ id: a.id });
    if (a.op === "delete") {
      return { ...replyOf(a.op, await product.delete()), id: a.id };
    }
    const headers = { headers: { "x-version": a.version } };
    const done =
      a.op === "status"
        ? await product.patch({ status: a.status }, headers)
        : await app.api
            .stores({ storeId: app.shop.id })
            .patch({ products: { [a.op]: [a.id] } }, headers);
    const version = done.data?.version ?? null;
    const want =
      a.op === "status" ? { status: a.status } : { carried: a.op === "add" };
    return { ...replyOf(a.op, done, version, a.version), id: a.id, want };
  },
  async observe(app) {
    const listed = { query: { locale: LOCALE, ids: app.ids } };
    const [store, rows, sold, drifts] = await Promise.all([
      app.api.stores({ storeId: app.shop.id }).get(),
      app.api.products.get({
        query: { ...listed.query, storeId: app.shop.id },
      }),
      anyone({ storeId: app.shop.id }).products.get(listed),
      readDrifts(app.baseline),
    ]);
    assert(store.data && rows.data && sold.data, "read-assortment", "");
    const products = rows.data
      .map(({ id, status, version, carried }) => ({
        id,
        status,
        version,
        carried: !!carried,
      }))
      .toSorted((a, b) => a.id.localeCompare(b.id));
    return {
      version: store.data.version,
      exceptions: store.data.exceptions,
      products,
      sold: sold.data.map(({ id }) => id).toSorted(),
      drifts,
    };
  },
});
type Hosts = { store: typeof assortHost };

export default test<Act, State, Hosts>({
  id: "assortment-sells-added",
  description:
    "A SELECTED store sells exactly its added published products while they are added, drafted and deleted.",
  maxSteps: 12,
  concurrency: 2,
  cover: { "store-race": 15, "add-vs-delete": 5, "add-vs-status": 5 },
  hosts: { store: assortHost },
  state: () => ({ round: newRound() }),
  choices(w) {
    const s = w.snapshots.store;
    const flip = (status: string): Status =>
      status === "PUBLISHED" ? "DRAFT" : "PUBLISHED";
    return s.products.flatMap(({ id, carried, status, version }) => [
      choice<Act>(
        { op: carried ? "remove" : "add", id, version: s.version },
        3,
      ),
      choice<Act>({ op: "delete", id }),
      choice<Act>({ op: "status", id, status: flip(status), version }),
    ]);
  },
  act(w, a) {
    const { products } = w.snapshots.store;
    startRound(
      w,
      products.map(({ version, ...product }) => product),
    );
    w.hosts.store.send(a);
  },
  reply(w, _sent, raw) {
    const store = [CONFLICT.code, "PATCH_REJECTED"];
    const product = { delete: [GONE.code], status: [CONFLICT.code, GONE.code] };
    const r = raw as Reply;
    w.state.round.replies.push(r);
    assertWrite(r, { add: store, remove: store, ...product });
  },
  check(w) {
    const s = w.snapshots.store;
    assertNoDrift(s.drifts);
    const carried = s.products.filter((p) => p.carried);
    expect(s.exceptions, "exceptions-count-carried").toEqual(carried.length);
    const selling = carried.filter(({ status }) => status === "PUBLISHED");
    expect(s.sold, "shop-sells-carried-published").toEqual(
      selling.map(({ id }) => id).toSorted(),
    );
    const { before, of, replies } = roundOf(w);
    const [stores, deletes] = [of("add", "remove"), of("delete")];
    const done = replies.filter(({ status }) => status === 200);
    const gone = done.flatMap((r) => (r.op === "delete" ? [r.id] : []));
    const listed = s.products.map(({ version, ...product }) => product);
    expect(listed, "products-are-what-was-sent").toEqual(
      (before ?? listed)
        .filter(({ id }) => !gone.includes(id))
        .map((was) => {
          const wants = done.filter(({ id }) => id === was.id);
          return Object.assign({ ...was }, ...wants.map(({ want }) => want));
        }),
    );
    if (stores.length === 2) {
      w.collect("store-race");
      assertOneWinner(stores, CONFLICT, "store-one-winner");
    }
    for (const r of replies) {
      const deleted = deletes.some((d) => d.id === r.id && d.status === 200);
      assert(
        (r.code !== "PATCH_REJECTED" && r.code !== GONE.code) || deleted,
        "refused-only-for-a-deleted-product",
        JSON.stringify(replies),
      );
      const other = replies.find((o) => o !== r && o.id === r.id);
      if (r.op === "add" && other) {
        w.collect(`add-vs-${other.op}`);
      }
    }
    if (deletes.length === 2 && deletes[0]?.id === deletes[1]?.id) {
      assertOneWinner(deletes, GONE, "delete-one-winner");
    }
  },
});
