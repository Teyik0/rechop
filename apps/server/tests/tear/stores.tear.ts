import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as StoreModel from "@rechop/server/modules/stores/model";

import { newMerchant, newShopper, query } from "./clients";
import { fillCart, newLocation, newShop, uniqueName } from "./fixtures";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  onePerCustomer,
  OVERLAPPED,
  readDrifts,
} from "./invariants";
import type { Round, WriteReply } from "./rounds";
import { assertWrite, newRound, replyOf, roundOf, startRound } from "./rounds";

const { treaty } = await import("@elysia/eden");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { file, LOCALE, ownStock, delivery } = await import("../utils/helper");

const anyone = treaty(storeRouter).stores;
const image = `${import.meta.dir}/../public/cumin.webp`;
const ENGLISH = "en" as const;
const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const UNSERVED = "STORE_LOCALE_NOT_SERVED";

const sorted = (locales: readonly StoreModel.servedLocale[]) =>
  locales.toSorted((a, b) => a.code.localeCompare(b.code));

const STORE_OPS = ["addEn", "dropEn", "default", "locations"] as const;
type StoreOp = (typeof STORE_OPS)[number];
type Act =
  | {
      op: StoreOp;
      body: StoreModel.patchBody;
      version: number;
      want: Partial<Served>;
    }
  | { op: "edit"; name: string; version: number }
  | { op: "checkout" };

interface Reply extends WriteReply {
  want?: Partial<Served>;
}
interface Served {
  default: string;
  english: boolean;
  locations: string;
  name: string | null;
}

const openStore = async () => {
  const { api } = await newMerchant();
  const locationId = await newLocation(api);
  const lists = [[locationId], [locationId, await newLocation(api)]];
  const added = await api.locales.post({ code: ENGLISH });
  assert(added.data, "open-english", JSON.stringify(added.error?.value));
  const shop = await newShop(api, { locations: lists[0] });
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
    locationId,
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
  assert(live.data && served.data, "open-served", JSON.stringify(live.error));
  const shopper = await newShopper(shop);
  await fillCart(shopper, [{ variantId: variant.id, quantity: 1 }]);
  return {
    api,
    shop,
    host: new URL(shop.origin).host,
    lists,
    names: [`${spice} en`, `${spice} en two`],
    productId: made.data.id,
    shopper,
    baseline: await driftBaseline(),
  };
};

const storeHost = host({
  open: openStore,
  async act(app, a: Act): Promise<Reply> {
    if (a.op === "checkout") {
      const inEnglish = { query: { locale: ENGLISH } };
      const { checkout } = app.shopper;
      return replyOf(a.op, await checkout.post({ delivery }, inEnglish));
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
    const want = a.op === "edit" ? { name: a.name } : a.want;
    const version = done.data?.version ?? null;
    return { ...replyOf(a.op, done, version, a.version), want };
  },
  async observe(app) {
    const shop = anyone({ storeId: app.shop.id });
    const sold = { query: { locale: ENGLISH } };
    const [store, served, onHost, product, en, drifts] = await Promise.all([
      app.api.stores({ storeId: app.shop.id }).get(),
      shop.profile.get(),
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
    const locales = [
      store.data.locales,
      served.data.locales,
      onHost.data.locales,
    ];
    const [admin = []] = locales;
    return {
      version: store.data.version,
      locales: locales.map(sorted),
      product: product.data.version,
      shown: {
        default: admin.find(({ isDefault }) => isDefault)?.code ?? "",
        english: admin.some(({ code }) => code === ENGLISH),
        name: product.data.translations.en?.name ?? null,
        locations: store.data.locations.join(),
      },
      sold: en.data?.name ?? codeOf(en.error),
      drifts,
    };
  },
});
type Hosts = { store: typeof storeHost };
interface State {
  round: Round<Reply, Served>;
}
export default test<Act, State, Hosts>({
  id: "stores-languages",
  description:
    "Every route serves the store's languages, a store edit from one version wins once, and an English checkout follows them.",
  maxSteps: 12,
  concurrency: 2,
  cover: { "store-race": 20, "english-vs-checkout": 10, "english-vs-edit": 10 },
  hosts: { store: storeHost },
  state: () => ({ round: newRound() }),
  choices(w) {
    const { product, shown, version } = w.snapshots.store;
    const { lists, names } = w.apps.store;
    const store = (
      op: StoreOp,
      want: Partial<Served>,
      body: StoreModel.patchBody,
      weight = 1,
    ) => choice<Act>({ op, body, version, want }, weight);
    const name = names.find((one) => one !== shown.name) ?? "";
    const sold = lists.find((ids) => ids.join() !== shown.locations) ?? [];
    const other = shown.default === ENGLISH ? LOCALE : ENGLISH;
    const languages = { add: [ENGLISH] };
    return [
      ...(shown.english
        ? [store("default", { default: other }, { defaultLocale: other })]
        : [store("addEn", { english: true }, { locales: languages }, 2)]),
      ...(shown.english && shown.default !== ENGLISH
        ? [
            store(
              "dropEn",
              { english: false },
              { locales: { remove: [ENGLISH] } },
              3,
            ),
          ]
        : []),
      store("locations", { locations: sold.join() }, { locations: [...sold] }),
      choice<Act>({ op: "edit", name, version: product }, 2),
      choice<Act>({ op: "checkout" }, 2),
    ];
  },
  act(w, a) {
    startRound(w, w.snapshots.store.shown);
    w.hosts.store.send(a);
  },
  reply(w, _sent, raw) {
    const stale = [...STORE_OPS, "edit"].map((op) => [op, [CONFLICT.code]]);
    const r = raw as Reply;
    w.state.round.replies.push(r);
    assertWrite(r, {
      ...Object.fromEntries(stale),
      checkout: [UNSERVED, OVERLAPPED],
    });
  },
  check(w) {
    const s = w.snapshots.store;
    assertNoDrift(s.drifts);
    const [admin = [], ...others] = s.locales;
    expect(others, "served-everywhere").toEqual([admin, admin]);
    expect(admin.filter((l) => l.isDefault).length, "one-default").toEqual(1);
    expect(s.sold, "shop-reads-english-when-served").toEqual(
      s.shown.english ? s.shown.name : UNSERVED,
    );
    const { before, of, replies } = roundOf(w);
    const won = replies.filter(({ status }) => status === 200);
    expect(s.shown, "store-is-what-was-sent").toEqual(
      Object.assign({ ...(before ?? s.shown) }, ...won.map(({ want }) => want)),
    );
    const stores = of(...STORE_OPS);
    const [edits, checkouts] = [of("edit"), onePerCustomer(of("checkout"))];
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
    const moved = languages.some(({ status }) => status === 200);
    const started = before?.english ? 201 : 404;
    for (const r of checkouts) {
      assert(
        moved || r.status === started,
        "checkout-follows-languages",
        JSON.stringify(replies),
      );
    }
  },
});
