import type { DeepReadonly } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as StoreModel from "@rechop/server/modules/stores/model";

import { newMerchant, newShopper, query, spiceWorldMerchant } from "./clients";
import { newShop, newSingle, uniqueName } from "./fixtures";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";

const { treaty } = await import("@elysia/eden");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { file, LOCALE, ownStock, shippingAddress } =
  await import("../utils/helper");

const anyone = treaty(storeRouter).stores;
const image = `${import.meta.dir}/../public/cumin.webp`;
const ENGLISH = "en" as const;
const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const GONE = { status: 404, code: "PRODUCT_NOT_FOUND" };
const UNSERVED = "STORE_LOCALE_NOT_SERVED";

interface Reply extends Outcome {
  id?: string;
  op: string;
  sent: number | null;
  version: number | null;
}
interface Round {
  english: boolean; // served before the round
  replies: Reply[];
  step: number;
}

const replyOf = (
  op: string,
  { status, error }: { status: number; error: { value: unknown } | null },
  version: number | null = null,
  sent: number | null = null,
): Reply => ({ op, status, code: codeOf(error), version, sent });
/** Keeps the reply with its round, then asserts it won, bumping the version once, or was refused as allowed. */
const record = (
  w: { state: Round },
  r: Reply,
  refusals: Record<string, string[]>,
) => {
  w.state.replies.push(r);
  assert(
    r.status !== null && r.status < 300
      ? r.sent === null || r.version === r.sent + 1
      : (refusals[r.op] ?? []).includes(r.code ?? ""),
    `${r.op}-outcome`,
    JSON.stringify(r),
  );
};
/** Starts the round's replies at its first act. */
const startRound = (w: { step: number; state: Round }, served = false) => {
  if (w.state.step !== w.step) {
    w.state = { english: served, replies: [], step: w.step };
  }
};
/** The current round's replies of these ops. */
const roundOf =
  (w: { step: number; state: DeepReadonly<Round> }) =>
  (...ops: string[]) =>
    w.state.step === w.step
      ? w.state.replies.filter(({ op }) => ops.includes(op))
      : [];
const sorted = (locales: readonly StoreModel.servedLocale[]) =>
  locales.toSorted((a, b) => a.code.localeCompare(b.code));

const STORE_OPS = ["addEn", "dropEn", "default", "pool"] as const;
type StoreOp = (typeof STORE_OPS)[number];
type LanguageAct =
  | { op: StoreOp; body: StoreModel.patchBody; version: number }
  | { op: "edit"; name: string; version: number }
  | { op: "checkout" };

/** A merchant of its own with English live, a store on two pools of one location, and a product in both languages. */
const openLanguages = async () => {
  const { api } = await newMerchant();
  const where = await api.locations.post({ name: uniqueName("depot") });
  assert(where.data, "open-location", JSON.stringify(where.error?.value));
  const locations = [where.data.id];
  const pool = async () =>
    (await api.pools.post({ name: uniqueName("pool"), locations })).data?.id;
  const pools = await Promise.all([pool(), pool()]);
  const poolIds = pools.flatMap((id) => id ?? []);
  const added = await api.locales.post({ code: ENGLISH });
  assert(poolIds.length === 2 && added.data, "open-pools", "");
  const shop = await newShop(api, { stockPoolId: poolIds[0] });
  const spice = uniqueName("spice");
  const both = (name: string) => [
    { locale: LOCALE, name },
    { locale: ENGLISH, name: `${name} en` },
  ];
  const category = await api.categories.post({
    translations: both(uniqueName("spices")),
    file: file(image),
  });
  assert(category.data, "open-category", JSON.stringify(category.error));
  const prices = [{ storeId: shop.id, amount: 500 }];
  const made = await api.products.post({
    translations: both(spice).map((t) => ({ ...t, description: t.name })),
    status: "PUBLISHED",
    categoryId: category.data.id,
    images: [{ position: 0, file: file(image) }],
    locationId: where.data.id,
    ...ownStock([
      { prices, inventory: { quantity: 100 }, attributeValueIds: [] },
    ]),
  });
  const [variant] = made.data?.kind === "SINGLE" ? made.data.variants : [];
  assert(made.data && variant, "open-product", JSON.stringify(made.error));
  const live = await api.locales({ code: ENGLISH }).patch({ enabled: true });
  const served = await api
    .stores({ storeId: shop.id })
    .patch(
      { locales: { add: [ENGLISH] } },
      { headers: { "x-version": shop.version } },
    );
  assert(live.data && served.data, "open-english", JSON.stringify(live.error));
  return {
    api,
    shop,
    host: new URL(shop.origin).host,
    poolIds,
    names: [`${spice} en`, `${spice} en two`],
    productId: made.data.id,
    variantId: variant.id,
    shopper: await newShopper(shop),
    baseline: await driftBaseline(),
  };
};

const languageHost = host({
  open: openLanguages,
  async act(app, a: LanguageAct): Promise<Reply> {
    if (a.op === "checkout") {
      const items = [{ variantId: app.variantId, quantity: 1 }];
      const sent = { items, shippingAddress, locale: ENGLISH };
      return replyOf(a.op, await app.shopper.order(sent));
    }
    const headers = { headers: { "x-version": a.version } };
    const done =
      a.op === "edit"
        ? await app.api
            .products({ id: app.productId })
            .patch(
              { translations: { update: [{ locale: ENGLISH, name: a.name }] } },
              headers,
            )
        : await app.api.stores({ storeId: app.shop.id }).patch(a.body, headers);
    return replyOf(a.op, done, done.data?.version ?? null, a.version);
  },
  async observe(app) {
    const shop = anyone({ storeId: app.shop.id });
    const sold = { query: { locale: ENGLISH } };
    const [store, served, onHost, product, en, drifts] = await Promise.all([
      app.api.stores({ storeId: app.shop.id }).get(),
      shop.locales.get(),
      anyone.host({ host: app.host }).get(),
      app.api.products({ id: app.productId }).get(query),
      shop.products({ id: app.productId }).get(sold),
      readDrifts(app.baseline),
    ]);
    assert(
      store.data && served.data && onHost.data && product.data,
      "read-store",
      JSON.stringify([store.error, served.error, onHost.error]),
    );
    const enText = product.data.translations.en?.name ?? null;
    const locales = [store.data.locales, served.data, onHost.data.locales];
    const [admin = []] = locales;
    return {
      version: store.data.version,
      pool: store.data.stockPoolId,
      locales: locales.map(sorted),
      english: admin.find(({ code }) => code === ENGLISH) ?? null,
      product: { version: product.data.version, en: enText },
      sold: en.data?.name ?? codeOf(en.error),
      drifts,
    };
  },
});
type LanguageHosts = { store: typeof languageHost };
export default test<LanguageAct, Round, LanguageHosts>({
  id: "stores-languages",
  description:
    "Every route serves the store's languages, a store edit from one version wins once, and an English checkout follows them.",
  maxSteps: 10,
  concurrency: 2,
  cover: { "store-race": 20, "english-vs-checkout": 10, "english-vs-edit": 10 },
  hosts: { store: languageHost },
  state: () => ({ english: true, replies: [], step: 0 }),
  /** Store settings from the version read, an English edit of the product, an English checkout. */
  choices(w) {
    const { english, pool, product, version } = w.snapshots.store;
    const { poolIds, names } = w.apps.store;
    const store = (op: StoreOp, body: StoreModel.patchBody, weight = 1) =>
      choice<LanguageAct>({ op, body, version }, weight);
    const name = names.find((one) => one !== product.en) ?? "";
    const other = english?.isDefault ? LOCALE : ENGLISH;
    return [
      ...(english
        ? [store("default", { defaultLocale: other })]
        : [store("addEn", { locales: { add: [ENGLISH] } }, 2)]),
      ...(english && !english.isDefault
        ? [store("dropEn", { locales: { remove: [ENGLISH] } }, 3)]
        : []),
      store("pool", { stockPoolId: poolIds.find((id) => id !== pool) }),
      choice<LanguageAct>({ op: "edit", name, version: product.version }, 2),
      choice<LanguageAct>({ op: "checkout" }, 2),
    ];
  },
  act(w, a) {
    startRound(w, !!w.snapshots.store.english);
    w.hosts.store.send(a);
  },
  reply(w, _sent, raw) {
    const stale = [...STORE_OPS, "edit"].map((op) => [op, [CONFLICT.code]]);
    const refusals = { ...Object.fromEntries(stale), checkout: [UNSERVED] };
    record(w, raw as Reply, refusals);
  },
  check(w) {
    const s = w.snapshots.store;
    assertNoDrift(s.drifts);
    const [admin = [], ...others] = s.locales;
    expect(others, "served-everywhere").toEqual([admin, admin]);
    expect(admin.filter((l) => l.isDefault).length, "one-default").toEqual(1);
    expect(s.sold, "shop-reads-english-when-served").toEqual(
      s.english ? s.product.en : UNSERVED,
    );
    const of = roundOf(w);
    const stores = of(...STORE_OPS);
    const [edits, checkouts] = [of("edit"), of("checkout")];
    if (stores.length === 2) {
      w.collect("store-race");
      assertOneWinner(stores, CONFLICT, "store-one-winner");
    }
    if (edits.length === 2) {
      assertOneWinner(edits, CONFLICT, "edit-one-winner");
    }
    const languages = of("addEn", "dropEn");
    if (languages.length && checkouts.length) {
      w.collect("english-vs-checkout");
    }
    if (languages.length && edits.length) {
      w.collect("english-vs-edit");
    }
    // The round order decides when English changes: a checkout may see it either way only when it did.
    const moved = languages.some(({ status }) => status === 200);
    const before = w.state.english ? 201 : 404;
    for (const r of checkouts) {
      assert(
        moved || r.status === before,
        "checkout-follows-languages",
        JSON.stringify(w.state),
      );
    }
  },
});

type Status = "DRAFT" | "PUBLISHED";
type AssortAct =
  | { op: "add" | "remove"; id: string; version: number }
  | { op: "delete"; id: string }
  | { op: "status"; id: string; status: Status; version: number };

/** A SELECTED store on its own list, selling nothing yet among three published spices it prices. */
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
    const made = [0, 1, 2].map(() => newSingle(api, { prices, quantity: 2 }));
    const ids = (await Promise.all(made)).map(({ productId }) => productId);
    return { api, shop, ids, baseline: await driftBaseline() };
  },
  async act(app, a: AssortAct): Promise<Reply> {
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
    return { ...replyOf(a.op, done, version, a.version), id: a.id };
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
type AssortHosts = { store: typeof assortHost };

export const assortment = test<AssortAct, Round, AssortHosts>({
  id: "stores-assortment",
  description:
    "A SELECTED store sells exactly its added published products while they are added, drafted and deleted.",
  maxSteps: 10,
  concurrency: 2,
  cover: { "store-race": 15, "add-vs-delete": 5, "add-vs-status": 5 },
  hosts: { store: assortHost },
  state: () => ({ english: false, replies: [], step: 0 }),
  choices(w) {
    const s = w.snapshots.store;
    const flip = (status: string): Status =>
      status === "PUBLISHED" ? "DRAFT" : "PUBLISHED";
    return s.products.flatMap(({ id, carried, status, version }) => [
      choice<AssortAct>(
        { op: carried ? "remove" : "add", id, version: s.version },
        3,
      ),
      choice<AssortAct>({ op: "delete", id }),
      choice<AssortAct>({ op: "status", id, status: flip(status), version }),
    ]);
  },
  act(w, a) {
    startRound(w);
    w.hosts.store.send(a);
  },
  reply(w, _sent, raw) {
    const store = [CONFLICT.code, "PATCH_REJECTED"];
    const product = { delete: [GONE.code], status: [CONFLICT.code, GONE.code] };
    record(w, raw as Reply, { add: store, remove: store, ...product });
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
    const of = roundOf(w);
    const [stores, deletes] = [of("add", "remove"), of("delete")];
    if (stores.length === 2) {
      w.collect("store-race");
      // A round holds two actions: two store edits from one version, with no delete to refuse either.
      assertOneWinner(stores, CONFLICT, "store-one-winner");
    }
    for (const r of of("add", "remove", "delete", "status")) {
      const deleted = deletes.some((d) => d.id === r.id && d.status === 200);
      assert(
        (r.code !== "PATCH_REJECTED" && r.code !== GONE.code) || deleted,
        "refused-only-for-a-deleted-product",
        JSON.stringify(w.state.replies),
      );
      const other = w.state.replies.find((o) => o !== r && o.id === r.id);
      if (r.op === "add" && other) {
        w.collect(`add-vs-${other.op}`);
      }
    }
    if (deletes.length === 2 && deletes[0]?.id === deletes[1]?.id) {
      assertOneWinner(deletes, GONE, "delete-one-winner");
    }
  },
});
