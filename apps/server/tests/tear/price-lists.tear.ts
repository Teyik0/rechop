import type { World } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as StoreModel from "@rechop/server/modules/stores/model";

import { query, spiceWorldMerchant } from "./clients";
import { newPack, newShop, newSingle, uniqueName } from "./fixtures";
import { spiceWorldStoreId } from "./harness";
import type { Outcome } from "./invariants";
import { assertNoDrift, codeOf, driftBaseline, readDrifts } from "./invariants";

const { treaty } = await import("@elysia/eden");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { FR_SHIPPING, LOCALE } = await import("../utils/helper");

const anyone = treaty(storeRouter);
const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const SELLS_PUBLISHED = "STORE_PRICES_SELL_PUBLISHED";
// A write keyed by store ids is refused, to be sent again, when a store it read moved list meanwhile.
const BUSY = "CATALOG_BUSY";

type Act =
  | { op: "price"; storeId: string; amount: number; version: number }
  | { op: "publish"; status: "DRAFT" | "PUBLISHED"; version: number }
  | {
      op: "detach" | "leave" | "join" | "assort";
      storeId: string;
      body: Omit<StoreModel.patchBody, "locales">;
      version: number;
    }
  | { op: "open" };
interface Reply extends Outcome {
  op: Act["op"];
  sent: number | null;
  storeId: string | null;
  version: number | null;
}
interface State {
  /** The replies of this step's round, and who shared prices before it. */
  round: { step: number; shares: Record<string, string[]>; replies: Reply[] };
}
type Hosts = { shop: typeof priceHost };

/** Two stores on one price list, selling a published pack of two published spices. */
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

const priceHost = host({
  open: openLists,
  async act(app, a: Act): Promise<Reply> {
    const none = { storeId: null, version: null, sent: null };
    if (a.op === "open") {
      const { error, status } = await app.api.stores.post({
        name: app.late,
        handle: app.late,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
        shipping: FR_SHIPPING,
        prices: { shareWith: app.base.id },
      });
      return { ...none, op: a.op, status, code: codeOf(error) };
    }
    const headers = { headers: { "x-version": a.version } };
    if (a.op === "price" || a.op === "publish") {
      const { id, variantId } = { id: app.pack.productId, ...app.pack };
      const entry = a.op === "price" && [
        { storeId: a.storeId, amount: a.amount },
      ];
      const { data, error, status } = await app.api.products({ id }).patch(
        entry
          ? {
              variants: {
                update: [{ id: variantId, prices: { update: entry } }],
              },
            }
          : { status: a.op === "publish" ? a.status : undefined },
        headers,
      );
      const version = data?.version ?? null;
      const storeId = a.op === "price" ? a.storeId : null;
      return {
        op: a.op,
        status,
        code: codeOf(error),
        version,
        sent: a.version,
        storeId,
      };
    }
    const { data, error, status } = await app.api
      .stores({ storeId: a.storeId })
      .patch(a.body, headers);
    const version = data?.version ?? null;
    return {
      op: a.op,
      status,
      code: codeOf(error),
      version,
      sent: a.version,
      storeId: a.storeId,
    };
  },
  async observe(app) {
    const { productId: id } = app.pack;
    const [stores, pack] = await Promise.all([
      app.api.stores.get(),
      app.api.products({ id }).get(query),
    ]);
    assert(stores.data && pack.data, "read-pack", JSON.stringify(pack.error));
    const mine = stores.data.filter(
      (one) =>
        [app.base.id, app.sister.id].includes(one.id) ||
        one.handle === app.late,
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
            late: handle === app.late,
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
  },
});

/** Two copies of a write from one version: never both win, and a loser to a winner is stale. */
const lostToWinner = (rs: readonly Outcome[], name: string) => {
  const won = rs.filter(({ status }) => status === 200);
  assert(
    won.length === 0 ||
      (won.length === 1 &&
        rs.every((r) => won.includes(r) || r.code === CONFLICT.code)),
    name,
    JSON.stringify(rs),
  );
};

type Snap = World<State, Hosts>["snapshots"]["shop"];
type Body = Omit<StoreModel.patchBody, "locales">;

/** Each store edits the pack's price and its own list; the pack toggles; a late store may join. */
const choices = (s: Snap, packId: string) => [
  ...(s.stores.some(({ late }) => late)
    ? []
    : [choice<Act>({ op: "open" }, 6)]),
  choice<Act>(
    {
      op: "publish",
      status: s.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED",
      version: s.version,
    },
    2,
  ),
  ...s.stores.flatMap(({ id: storeId, version, shares, price, listed }) => {
    const store = (op: "detach" | "leave" | "join" | "assort", body: Body) =>
      choice<Act>({ op, storeId, body, version });
    const other = s.stores.find(
      (one) => one.id !== storeId && !shares.includes(one.id),
    );
    const amount = price === 1200 ? 1500 : 1200;
    return [
      ...(price === null
        ? []
        : [
            choice<Act>(
              { op: "price", storeId, amount, version: s.version },
              2,
            ),
          ]),
      ...(shares.length
        ? [store("detach", { prices: { copyFrom: storeId } })]
        : []),
      store("leave", { prices: {} }),
      ...(other ? [store("join", { prices: { shareWith: other.id } })] : []),
      store("assort", {
        products: listed?.carried ? { remove: [packId] } : { add: [packId] },
      }),
    ];
  }),
];

export default test<Act, State, Hosts>({
  id: "price-lists-shared",
  description:
    "Stores on one list show one price; a published pack keeps a price somewhere.",
  maxSteps: 10,
  concurrency: 2,
  cover: {
    "pack-race": 10,
    "price-vs-list": 20,
    "two-lists": 10,
    "price-vs-open": 5,
    "publish-vs-list": 10,
  },
  hosts: { shop: priceHost },
  state: () => ({ round: { step: 0, shares: {}, replies: [] } }),
  choices: (w) => choices(w.snapshots.shop, w.apps.shop.pack.productId),
  act(w, a) {
    if (w.state.round.step !== w.step) {
      const { stores } = w.snapshots.shop;
      const before = stores.map(({ id, shares }) => [id, [...shares]]);
      w.state.round = {
        step: w.step,
        shares: Object.fromEntries(before),
        replies: [],
      };
    }
    w.hosts.shop.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const list = [CONFLICT.code, SELLS_PUBLISHED, BUSY];
    const refusals: Record<Act["op"], string[]> = {
      price: [CONFLICT.code, "PATCH_REJECTED", BUSY],
      publish: [CONFLICT.code, "PUBLISH_PRICE_REQUIRED"],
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
            (r.op === "detach" && r.version === r.sent)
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
      expect(store.listed?.range[0] === null, "list-row-when-priced").toEqual(
        store.price === null,
      );
      const { listed } = store;
      const sells = status === "PUBLISHED" && store.price !== null;
      expect(store.sold, "shop-sells-priced-carried").toEqual(
        sells && listed?.carried ? listed.range : "PRODUCT_NOT_FOUND",
      );
    }
    assert(
      status !== "PUBLISHED" || stores.some(({ price }) => price !== null),
      "published-pack-priced",
      JSON.stringify(stores),
    );
    const { round } = w.state;
    const replies = round.step === w.step ? round.replies : [];
    const of = (...ops: Act["op"][]) =>
      replies.filter(({ op }) => ops.includes(op));
    const [pack, lists] = [
      of("price", "publish"),
      of("detach", "leave", "join"),
    ];
    if (pack.length === 2) {
      w.collect("pack-race");
      if (!lists.length) {
        lostToWinner(pack, "pack-one-winner");
      }
    }
    for (const label of ["price", "publish"] as const) {
      if (of(label).length && lists.length) {
        w.collect(`${label}-vs-list`);
      }
    }
    if (of("price").length && of("open").length) {
      w.collect("price-vs-open");
    }
    const [one, two] = of("detach", "leave", "join", "assort");
    if (one && two && one.storeId === two.storeId) {
      lostToWinner([one, two], "store-one-winner");
    }
    if (
      lists.length === 2 &&
      round.shares[lists[0]?.storeId ?? ""]?.includes(lists[1]?.storeId ?? "")
    ) {
      w.collect("two-lists");
    }
    for (const r of replies) {
      // Copying a list alone changes nothing: only the other store leaving in the round left it so.
      assert(
        r.op !== "detach" || r.version !== r.sent || lists.length === 2,
        "detach-changes-the-list",
        JSON.stringify({ round }),
      );
      const alone = !round.shares[r.storeId ?? ""]?.length;
      assert(
        r.code !== SELLS_PUBLISHED || alone || lists.length === 2,
        "refused-only-when-last-on-list",
        JSON.stringify({ round }),
      );
      assert(
        (r.code !== "PATCH_REJECTED" && r.code !== BUSY) || lists.length > 0,
        "price-refused-only-for-a-list-change",
        JSON.stringify({ round }),
      );
    }
  },
});
