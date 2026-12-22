import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as ProductModel from "@rechop/server/modules/products/model";

import { query, spiceWorldMerchant } from "./clients";
import { newSingle, uniqueName } from "./fixtures";
import { spiceWorldStoreId } from "./harness";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";
import type { Round, WriteReply } from "./rounds";
import { assertWrite, newRound, replyOf, roundOf, startRound } from "./rounds";

const { treaty } = await import("@elysia/eden");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { LOCALE } = await import("../utils/helper");

const shop = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const GONE = { status: 404, code: "PRODUCT_NOT_FOUND" };

const oneWinner = (rs: readonly Outcome[], loser: Outcome, name: string) =>
  rs.length > 0 && assertOneWinner(rs, loser, name);

const EDITS = ["reprice", "publish", "join", "leave"] as const;
type Edit = (typeof EDITS)[number];
type Act =
  | {
      op: Edit;
      id: string;
      body: ProductModel.patchBody;
      version: number;
      want: Partial<Shown>;
    }
  | { op: "delete"; id: string }
  | { op: "order"; ids: string[]; version: number };
interface Shown {
  member: boolean;
  price: number | null;
  status: ProductModel.productStatus;
}
interface Reply extends WriteReply {
  id?: string;
  ids?: readonly string[];
  want?: Partial<Shown>;
}

const openProducts = async () => {
  const { api } = await spiceWorldMerchant();
  const prices = { [spiceWorldStoreId]: 1000 };
  const made = [0, 1, 2].map(() => newSingle(api, { prices, quantity: 2 }));
  const items = await Promise.all(made);
  const ids = items.map(({ productId }) => productId);
  const handle = uniqueName("set", "-");
  const { data, error } = await api.collections.post({
    handle,
    translations: [{ locale: LOCALE, name: handle }],
    productIds: ids.slice(0, 2),
  });
  assert(data, "open-collection", JSON.stringify(error?.value));
  const baseline = await driftBaseline();
  return { api, items, ids, set: data.id, handle, baseline };
};
const readProducts = async (app: Awaited<ReturnType<typeof openProducts>>) => {
  const { ids } = app;
  const [set, inSet, listed, read, sold] = await Promise.all([
    app.api.collections({ id: app.set }).get(),
    app.api.products.get({
      query: { locale: LOCALE, collection: app.handle },
    }),
    app.api.products.get({
      query: { locale: LOCALE, ids, storeId: spiceWorldStoreId },
    }),
    Promise.all(ids.map((id) => app.api.products({ id }).get(query))),
    Promise.all(ids.map((id) => shop.products({ id }).get(query))),
  ]);
  assert(set.data && listed.data, "read-lists", JSON.stringify(set.error));
  const products = ids.map((id, index) => {
    const [p, shelf] = [read[index]?.data, sold[index]];
    const row = listed.data.find((one) => one.id === id);
    return {
      id,
      product: p && {
        version: p.version,
        status: p.status,
        price: p.variants[0]?.prices[spiceWorldStoreId] ?? null,
        member: p.collectionIds.includes(app.set),
      },
      listed: row ? [row.priceMin, row.priceMax, row.stockState] : null,
      sold: shelf?.data
        ? [shelf.data.priceMin, shelf.data.stockState]
        : codeOf(shelf?.error ?? null),
    };
  });
  return {
    products,
    members: set.data.productIds,
    version: set.data.version,
    inSet: inSet.data?.map(({ id }) => id) ?? null,
    drifts: await readDrifts(app.baseline),
  };
};

const productHost = host({
  open: openProducts,
  observe: readProducts,
  async act(app, a: Act): Promise<Reply> {
    if (a.op === "order") {
      const done = await app.api
        .collections({ id: app.set })
        .patch({ productIds: a.ids }, { headers: { "x-version": a.version } });
      const { version = null, productIds: ids } = done.data ?? {};
      return { ...replyOf(a.op, done, version, a.version), ids };
    }
    const product = app.api.products({ id: a.id });
    if (a.op === "delete") {
      return { ...replyOf(a.op, await product.delete()), id: a.id };
    }
    const headers = { "x-version": a.version };
    const done = await product.patch(a.body, { headers });
    const version = done.data?.version ?? null;
    const { id, want } = a;
    return { ...replyOf(a.op, done, version, a.version), id, want };
  },
});
type Hosts = { catalog: typeof productHost };
interface State {
  round: Round<Reply, Awaited<ReturnType<typeof readProducts>>>;
}

export default test<Act, State, Hosts>({
  id: "catalog-products",
  description: "One edit per version; list, shop and collection show it.",
  maxSteps: 12,
  concurrency: 2,
  cover: {
    "edit-race": 10,
    "order-race": 20,
    "order-vs-member": 10,
    "edit-vs-delete": 5,
  },
  hosts: { catalog: productHost },
  state: () => ({ round: newRound() }),
  choices({ snapshots: { catalog: s }, apps: { catalog: app } }) {
    const live = s.products.flatMap(({ id, product: p }) =>
      p ? [{ id, p }] : [],
    );
    const ids = live.map(({ id }) => id);
    const order = (to: string[]) =>
      choice<Act>({ op: "order", ids: to, version: s.version }, 4);
    return [
      ...[ids, ids.toReversed()]
        .filter((to) => to.join() !== s.members.join())
        .map(order),
      ...live.flatMap(({ id, p }) => {
        const edit = (
          op: Edit,
          want: Partial<Shown>,
          body: ProductModel.patchBody,
        ) => choice<Act>({ op, id, body, version: p.version, want });
        const status = p.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED";
        const amount = p.price === 1200 ? 1500 : 1200;
        const update = [{ storeId: spiceWorldStoreId, amount }];
        const variant = app.items[app.ids.indexOf(id)]?.variantId ?? "";
        return [
          edit(
            "reprice",
            { price: amount },
            {
              variants: { update: [{ id: variant, prices: { update } }] },
            },
          ),
          edit("publish", { status }, { status }),
          p.member
            ? edit(
                "leave",
                { member: false },
                { collections: { remove: [app.set] } },
              )
            : edit(
                "join",
                { member: true },
                { collections: { add: [app.set] } },
              ),
          choice<Act>({ op: "delete", id }),
        ];
      }),
    ];
  },
  act(w, a) {
    startRound(w, w.snapshots.catalog);
    w.hosts.catalog.send(a);
  },
  reply(w, sent, raw) {
    const r = raw as Reply;
    const a = sent.action;
    const edit = [CONFLICT.code, GONE.code];
    w.state.round.replies.push(r);
    assertWrite(r, {
      ...Object.fromEntries(EDITS.map((op) => [op, edit])),
      delete: [GONE.code],
      order: [CONFLICT.code, "PATCH_REJECTED"],
    });
    if (a.op === "order" && r.status === 200) {
      expect(r.ids, "order-applied").toEqual(a.ids);
    }
  },
  check(w) {
    const s = w.snapshots.catalog;
    assertNoDrift(s.drifts);
    const live = s.products.flatMap(({ id, product }) => (product ? [id] : []));
    expect(
      s.members.filter((id) => live.includes(id)),
      "members-live-once",
    ).toEqual([...new Set(s.members)]);
    expect(s.inSet, "collection-list-follows-members").toEqual(s.members);
    const { before, of } = roundOf(w);
    const deletes = of("delete");
    const edits = of(...EDITS);
    const orders = of("order");
    const ordered = orders.find(({ status }) => status === 200)?.ids;
    const listedIn = ordered ?? (before ?? s).members;
    expect(
      s.members.filter((id) => listedIn.includes(id)),
      "order-is-what-was-sent",
    ).toEqual(listedIn.filter((id) => s.members.includes(id)));
    for (const [
      index,
      { id, product: p, listed, sold },
    ] of s.products.entries()) {
      const mine = edits.filter((r) => r.id === id);
      const deleted = deletes.filter((r) => r.id === id);
      oneWinner(deleted, GONE, "delete-one-winner");
      if (mine.length === 2 && !deleted.length) {
        w.collect("edit-race");
        assertOneWinner(mine, CONFLICT, "edit-one-winner");
      }
      if (mine.length && deleted.length) {
        w.collect("edit-vs-delete");
      }
      assert(
        deleted.length || mine.every(({ code }) => code !== GONE.code),
        "edit-gone-only-when-deleted",
        JSON.stringify(mine),
      );
      const was = (before ?? s).products[index]?.product;
      const removed = deleted.some(({ status }) => status === 200);
      expect(!p, "gone-once-deleted").toEqual(!was || removed);
      if (!p) {
        expect([listed, sold], "deleted-unlisted").toEqual([null, GONE.code]);
        continue;
      }
      const won = mine.find(({ status }) => status === 200);
      expect(
        { member: p.member, price: p.price, status: p.status },
        "product-is-what-was-sent",
      ).toEqual({
        member: Boolean(ordered) || (was ?? p).member,
        price: (was ?? p).price,
        status: (was ?? p).status,
        ...won?.want,
      });
      expect(p.version, "version-of-winner").toEqual(won?.version ?? p.version);
      const [low, high, state = null] = listed ?? [];
      expect([low, high], "list-row-prices").toEqual([p.price, p.price]);
      expect(sold, "shop-shows-published-only").toEqual(
        p.status === "PUBLISHED" ? [p.price, state] : GONE.code,
      );
      expect(p.member, "membership").toEqual(s.members.includes(id));
    }
    if (orders.length === 2) {
      w.collect("order-race");
      assertOneWinner(orders, CONFLICT, "order-one-winner");
    }
    if (orders.length && of("join", "leave").length) {
      w.collect("order-vs-member");
    }
    for (const { code } of orders) {
      assert(
        (code !== "PATCH_REJECTED" || deletes.length) &&
          (code !== CONFLICT.code ||
            orders.length + of("join", "leave").length === 2),
        "order-refused-only-for-a-round-write",
        JSON.stringify([...orders, ...edits, ...deletes]),
      );
    }
  },
});
