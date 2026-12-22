import type { DeepReadonly } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as ProductModel from "@rechop/server/modules/products/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";

import { query, spiceWorldMerchant } from "./clients";
import { newPack, newShop, newSingle, uniqueName } from "./fixtures";
import { spiceWorldStoreId } from "./harness";
import type { Outcome } from "./invariants";
import { assertNoDrift, codeOf, driftBaseline, readDrifts } from "./invariants";
import type { Round, WriteReply } from "./rounds";
import { newRound, replyOf, roundOf, startRound } from "./rounds";

const { treaty } = await import("@elysia/eden");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { FR_SHIPPING, LOCALE } = await import("../utils/helper");

const anyone = treaty(storeRouter);
const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const SELLS_PUBLISHED = "STORE_PRICES_SELL_PUBLISHED";
const BUSY = "CATALOG_BUSY";
const UNPRICED = "PUBLISH_PRICE_REQUIRED";
const LATE = 3;

type Status = "DRAFT" | "PUBLISHED";
type StoreOp = "detach" | "leave" | "join" | "assort";
type Body = Omit<StoreModel.patchBody, "locales">;
interface Want {
  amount?: number;
  carried?: boolean;
  shares?: string;
  status?: Status;
}
type Act =
  | {
      op: "price" | "publish";
      storeId?: string;
      body: ProductModel.patchBody;
      version: number;
      want: Want;
    }
  | { op: StoreOp; storeId: string; change: Body; version: number; want: Want }
  | { op: "open"; handle: string };
interface Reply extends WriteReply<Act["op"]> {
  storeId?: string;
  want?: Want;
}
type App = Awaited<ReturnType<typeof openLists>>;
type Snap = Awaited<ReturnType<typeof readLists>>;
interface State {
  round: Round<Reply, Snap>;
}
type Hosts = { shop: typeof priceHost };

const openLists = async () => {
  const { api } = await spiceWorldMerchant();
  const base = await newShop(api);
  const sister = await newShop(api, { prices: { shareWith: base.id } });
  const spices = await Promise.all(
    [400, 800].map((amount) =>
      newSingle(api, {
        prices: { [base.id]: amount, [spiceWorldStoreId]: amount },
        quantity: 10,
      }),
    ),
  );
  const surcharge = (amount: number) => [{ storeId: base.id, amount }];
  const pack = await newPack(api, {
    prices: { [base.id]: 1000 },
    slots: [
      {
        quantity: 1,
        options: spices.map(({ variantId }, index) => ({
          variantId,
          surcharges: surcharge(index * 250),
        })),
      },
    ],
  });
  const late = uniqueName("late", "-");
  const baseline = await driftBaseline();
  return { api, base, sister, pack, late, baseline };
};

const readLists = async (app: App) => {
  const { productId: id } = app.pack;
  const [stores, pack] = await Promise.all([
    app.api.stores.get(),
    app.api.products({ id }).get(query),
  ]);
  assert(stores.data && pack.data, "read-pack", JSON.stringify(pack.error));
  const mine = stores.data.filter(
    (one) =>
      [app.base.id, app.sister.id].includes(one.id) ||
      one.handle.startsWith(app.late),
  );
  const [variant] = pack.data.variants;
  const options =
    variant && "slots" in variant ? variant.slots[0]?.options : [];
  return {
    status: pack.data.status,
    version: pack.data.version,
    stores: await Promise.all(
      mine.map(async ({ id: storeId, version, sharesPricesWith, handle }) => {
        const [listed, sold] = await Promise.all([
          app.api.products.get({
            query: { locale: LOCALE, ids: [id], storeId },
          }),
          anyone.stores({ storeId }).products({ id }).get(query),
        ]);
        const row = listed.data?.[0];
        return {
          id: storeId,
          late: handle.startsWith(app.late),
          version,
          shares: sharesPricesWith.toSorted(),
          price: variant?.prices[storeId] ?? null,
          surcharges: options?.map(
            ({ surcharges }) => surcharges[storeId] ?? null,
          ),
          listed: row && {
            range: [row.priceMin, row.priceMax],
            carried: row.carried,
          },
          sold: sold.data
            ? [sold.data.priceMin, sold.data.priceMax]
            : codeOf(sold.error),
        };
      }),
    ),
    drifts: await readDrifts(app.baseline),
  };
};

const priceHost = host({
  open: openLists,
  observe: readLists,
  async act(app, a: Act): Promise<Reply> {
    if (a.op === "open") {
      const done = await app.api.stores.post({
        name: a.handle,
        handle: a.handle,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
        shipping: FR_SHIPPING,
        prices: { shareWith: app.base.id },
      });
      return replyOf(a.op, done);
    }
    const headers = { headers: { "x-version": a.version } };
    const { op, storeId, want } = a;
    const done =
      "body" in a
        ? await app.api
            .products({ id: app.pack.productId })
            .patch(a.body, headers)
        : await app.api.stores({ storeId: a.storeId }).patch(a.change, headers);
    const wrote = done.data?.version ?? null;
    return { ...replyOf(op, done, wrote, a.version), storeId, want };
  },
});

const LOST = [CONFLICT.code, SELLS_PUBLISHED];
const lostToWinner = (rs: readonly Outcome[], name: string) => {
  const won = rs.filter(({ status }) => status === 200);
  assert(
    (won.length === 0 && rs.some(({ code }) => code !== CONFLICT.code)) ||
      (won.length === 1 &&
        rs.every((r) => won.includes(r) || LOST.includes(r.code ?? ""))),
    name,
    JSON.stringify(rs),
  );
};

const choices = (s: Snap, app: App) => {
  const opened = s.stores.filter(({ late }) => late).length;
  const handle = `${app.late}-${opened}`;
  const status = s.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED";
  const ids = [app.pack.productId];
  const edit = { version: s.version };
  return [
    ...(opened < LATE ? [choice<Act>({ op: "open", handle }, 6)] : []),
    choice<Act>(
      { ...edit, op: "publish", body: { status }, want: { status } },
      4,
    ),
    ...s.stores.flatMap(({ id: storeId, version, shares, price, listed }) => {
      const store = (op: StoreOp, change: Body, want: Want = {}) =>
        choice<Act>(
          { op, storeId, change, version, want },
          shares.length && op !== "assort" ? 2 : 1,
        );
      const other = s.stores.find(
        (one) => one.id !== storeId && !shares.includes(one.id),
      );
      const amount = price === 1200 ? 1500 : 1200;
      const prices = { update: [{ storeId, amount }] };
      const body = {
        variants: { update: [{ id: app.pack.variantId, prices }] },
      };
      return [
        ...(price === null
          ? []
          : [
              choice<Act>(
                { ...edit, op: "price", storeId, body, want: { amount } },
                3,
              ),
            ]),
        ...(shares.length
          ? [store("detach", { prices: { copyFrom: storeId } })]
          : []),
        store("leave", { prices: {} }),
        ...(other
          ? [
              store(
                "join",
                { prices: { shareWith: other.id } },
                { shares: other.id },
              ),
            ]
          : []),
        store(
          "assort",
          {
            products: listed?.carried ? { remove: ids } : { add: ids },
          },
          { carried: !listed?.carried },
        ),
      ];
    }),
  ];
};

const checkWrites = (
  s: DeepReadonly<Snap>,
  before: DeepReadonly<Snap>,
  replies: readonly DeepReadonly<Reply>[],
) => {
  const done = replies.filter(({ code }) => code === null);
  const priced = done.find(({ op }) => op === "price");
  const published = done.find(({ op }) => op === "publish");
  expect(s.status, "status-is-what-was-sent").toEqual(
    published?.want?.status ?? before.status,
  );
  const lists = done.filter(({ op }) =>
    ["detach", "leave", "join"].includes(op),
  );
  for (const was of before.stores) {
    const now = s.stores.find(({ id }) => id === was.id);
    const { op, want } =
      done.find((r) => r.storeId === was.id && r !== priced) ?? {};
    expect(now?.listed?.carried, "carried-is-what-was-sent").toEqual(
      want?.carried ?? was.listed?.carried,
    );
    const changed = [was.id, ...was.shares].includes(priced?.storeId ?? "");
    const sent = changed ? priced?.want?.amount : was.price;
    if (op !== "join") {
      expect(now?.price, "price-is-what-was-sent").toEqual(
        op === "leave" ? null : sent,
      );
    }
    if (lists.length === 1 && op && op !== "assort") {
      const joined = now?.shares.includes(want?.shares ?? "");
      const left = was.shares.every((id) => !now?.shares.includes(id));
      assert(op === "join" ? joined : left, `${op}-changes-the-list`, was.id);
    }
  }
};

export default test<Act, State, Hosts>({
  id: "price-lists-shared",
  description:
    "Stores on one list show one price; a published pack keeps a price somewhere.",
  maxSteps: 12,
  concurrency: 2,
  cover: {
    "pack-race": 10,
    "price-vs-list": 20,
    "two-lists": 10,
    "price-vs-open": 5,
    "publish-vs-list": 10,
  },
  hosts: { shop: priceHost },
  state: () => ({ round: newRound() }),
  choices: (w) => choices(w.snapshots.shop, w.apps.shop),
  act(w, a) {
    startRound(w, w.snapshots.shop);
    w.hosts.shop.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const list = [CONFLICT.code, SELLS_PUBLISHED, BUSY];
    const refusals: Record<Act["op"], string[]> = {
      price: [CONFLICT.code, "PATCH_REJECTED", BUSY],
      publish: [CONFLICT.code, UNPRICED],
      detach: list,
      leave: list,
      join: list,
      assort: [CONFLICT.code],
      open: ["STORE_HANDLE_TAKEN"],
    };
    assert(
      r.status !== null && r.status < 300
        ? r.sent === null ||
            r.version === r.sent + 1 ||
            (["detach", "join"].includes(r.op) && r.version === r.sent)
        : refusals[r.op].includes(r.code ?? ""),
      `${r.op}-outcome`,
      JSON.stringify(r),
    );
  },
  check(w) {
    const { stores, status, drifts } = w.snapshots.shop;
    assertNoDrift(drifts);
    for (const store of stores) {
      for (const other of stores) {
        expect(other.shares.includes(store.id), "shares-both-ways").toEqual(
          store.shares.includes(other.id),
        );
        if (store.shares.includes(other.id)) {
          expect(
            [other.price, other.surcharges, other.listed?.range],
            "one-list-one-price",
          ).toEqual([store.price, store.surcharges, store.listed?.range]);
        }
      }
      const { listed } = store;
      const unpriced = store.price === null;
      expect(listed?.range[0] === null, "list-row-when-priced").toEqual(
        unpriced,
      );
      const sells = status === "PUBLISHED" && !unpriced;
      expect(store.sold, "shop-sells-priced-carried").toEqual(
        sells && listed?.carried ? listed.range : "PRODUCT_NOT_FOUND",
      );
    }
    assert(
      status !== "PUBLISHED" || stores.some(({ price }) => price !== null),
      "published-pack-priced",
      JSON.stringify(stores),
    );
    const { before, of, replies } = roundOf(w);
    if (!before) {
      return;
    }
    checkWrites(w.snapshots.shop, before, replies);
    const sharedBy = (id = "") =>
      before.stores.find((store) => store.id === id)?.shares ?? [];
    const pack = of("price", "publish");
    const lists = of("detach", "leave", "join");
    if (pack.length === 2) {
      w.collect("pack-race");
      lostToWinner(pack, "pack-one-winner");
    }
    for (const label of ["price", "publish"] as const) {
      const [sent] = of(label);
      if (sent && sent.code !== UNPRICED && lists.length) {
        w.collect(`${label}-vs-list`);
      }
    }
    const base = w.apps.shop.base.id;
    const inBase = [base, ...sharedBy(base)];
    const [priced] = of("price");
    if (of("open").length && inBase.includes(priced?.storeId ?? "")) {
      w.collect("price-vs-open");
    }
    const [one, two] = of("detach", "leave", "join", "assort");
    if (one && two && one.storeId === two.storeId) {
      lostToWinner([one, two], "store-one-winner");
    }
    if (
      lists.length === 2 &&
      sharedBy(lists[0]?.storeId).includes(lists[1]?.storeId ?? "")
    ) {
      w.collect("two-lists");
    }
    const seen = JSON.stringify(replies);
    for (const r of replies) {
      assert(
        r.sent === null || r.version !== r.sent || lists.length === 2,
        "write-bumps-its-version",
        seen,
      );
      const alone = !sharedBy(r.storeId).length;
      assert(
        r.code !== SELLS_PUBLISHED || alone || lists.length === 2,
        "refused-only-when-last-on-list",
        seen,
      );
      assert(
        (r.code !== "PATCH_REJECTED" && r.code !== BUSY) || lists.length > 0,
        "price-refused-only-for-a-list-change",
        seen,
      );
    }
  },
});
