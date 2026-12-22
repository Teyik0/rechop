import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { pgArray } from "@rechop/server/lib/db";
import { collectionRouter } from "@rechop/server/modules/collections";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { LANGUAGES } from "@rechop/server/modules/locales/model";
import {
  locationRouter,
  stockPoolRouter,
} from "@rechop/server/modules/locations";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { SKIP_MAX } from "@rechop/server/modules/shared";
import { storeRouter } from "@rechop/server/modules/stores";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { eq, inArray, sql } from "drizzle-orm";

import {
  productListingTable,
  productTable,
  productTranslationTable,
  shelfListingTable,
  shelfTable,
} from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createMember,
  createTestCategory,
  exactly,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  randomLowerString,
  runBlocked,
  translated,
  waitFor,
} from "../utils/helper";

await mockUtapi();
const image = `${import.meta.dir}/../public/cumin.webp`;
const anyone = treaty(storeRouter);

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

type Options = ProductModel.bundleVariantCreate["slots"][number]["options"];

interface Variant {
  stock: string | null;
  storeIds: string[];
}

const figuresOf = (rows: ProductModel.productListItem[]) =>
  new Map(
    rows.map(({ id, stockState, totalStock, lowestStock }) => [
      id,
      { stockState, totalStock, lowest: lowestStock?.available ?? null },
    ]),
  );

const openMerchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  const own = { headers: { cookie } };
  const { products } = treaty(productsRouter, own);
  const { stores } = treaty(storeRouter, own);
  const { inventories } = treaty(inventoryRouter, own);
  const { collections } = treaty(collectionRouter, own);
  const { locations } = treaty(locationRouter, own);
  const pools = treaty(stockPoolRouter, own)["stock-pools"];
  const [category, { data: started }, { data: lyon }] = await Promise.all([
    createTestCategory({
      testDb,
      organizationId,
      attributeCount: 1,
      attributeValueCount: 3,
    }),
    locations.get(),
    locations.post({ name: "Lyon" }),
  ]);
  const paris = started?.find(({ name }) => name === "Principal");
  expectDefined(paris);
  expectDefined(lyon);
  const values = category.attributes[0]?.values ?? [];

  const openStore = async (
    locationIds: string[],
    options: Pick<StoreModel.postBody, "assortment" | "prices"> = {},
  ) => {
    const handle = `shop-${randomLowerString(10)}`;
    const { data: pool, error: poolError } = await pools.post({
      name: handle,
      locations: locationIds,
    });
    expect(poolError).toBeNull();
    expectDefined(pool);
    const { data, error } = await stores.post({
      name: handle,
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      currency: "EUR",
      stockPoolId: pool.id,
      ...options,
    });
    expect(error).toBeNull();
    expectDefined(data);
    return data;
  };

  const stock = async (
    held: { lyon?: number; paris?: number },
    lowStockAt = 5,
  ) => {
    const { data, error } = await inventories.post({
      name: randomLowerString(12),
      dimension: "COUNT",
      quantity: held.paris ?? 0,
      lowStockAt,
      locationId: paris.id,
    });
    expect(error).toBeNull();
    expectDefined(data);
    if (held.lyon) {
      const { error: countError } = await inventories({ id: data.id }).patch({
        count: held.lyon,
        locationId: lyon.id,
      });
      expect(countError).toBeNull();
    }
    return data.id;
  };

  const sell = async (
    variants: Variant[],
    status: ProductModel.productStatus = "PUBLISHED",
  ) => {
    const { data, error } = await products.post({
      translations: translated(`poivre ${randomLowerString(8)}`),
      status,
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      variants: variants.map(({ storeIds, stock: inventoryId }, i) => ({
        prices: storeIds.map((storeId) => ({ storeId, amount: 500 })),
        attributeValueIds: variants.length > 1 ? [values[i]?.id ?? ""] : [],
        stock: inventoryId ? [{ inventoryId, quantityPerUnit: 1 }] : null,
      })),
    });
    expect(error).toBeNull();
    expectDefined(data);
    return { id: data.id, variantIds: data.variants.map(({ id }) => id) };
  };

  const ownProduct = async (
    held: { lyon?: number; paris?: number },
    storeIds: string[],
    status: ProductModel.productStatus = "PUBLISHED",
  ) => {
    const { data, error } = await products.post({
      translations: translated(`poivre ${randomLowerString(8)}`),
      status,
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      locationId: paris.id,
      inventories: [
        {
          ref: "pot",
          name: "pot",
          dimension: "COUNT",
          quantity: held.paris ?? 0,
          lowStockAt: 5,
        },
      ],
      variants: [
        {
          prices: storeIds.map((storeId) => ({ storeId, amount: 500 })),
          attributeValueIds: [],
          stock: [{ ref: "pot", quantityPerUnit: 1 }],
        },
      ],
    });
    expect(error).toBeNull();
    expectSingle(data);
    const [inventory] = data.inventories;
    expectDefined(inventory);
    if (held.lyon) {
      const { error: countError } = await inventories({
        id: inventory.id,
      }).patch({ count: held.lyon, locationId: lyon.id });
      expect(countError).toBeNull();
    }
    return {
      id: data.id,
      inventoryId: inventory.id,
      variantIds: data.variants.map(({ id }) => id),
    };
  };

  const pack = async (slots: Options[], storeIds: string[]) => {
    const { data, error } = await products.post({
      kind: "BUNDLE",
      translations: translated(`coffret ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(image) }],
      variants: [
        {
          prices: storeIds.map((storeId) => ({ storeId, amount: 1500 })),
          names: named("coffret"),
          slots: slots.map((options) => ({ quantity: 1, options })),
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(data);
    const [variant] = data.variants;
    expectDefined(variant);
    return { id: data.id, variantId: variant.id };
  };

  const list = async (query: Omit<ProductModel.getQuery, "locale"> = {}) => {
    const { data, error } = await products.get({
      query: { take: 100, ...query, locale: LOCALE },
    });
    expect(error).toBeNull();
    expectDefined(data);
    return data;
  };

  const recounted = async (storeId: string) => {
    for (let tries = 0; tries < 200; tries += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: waits for the recount the read started
      const { data } = await products.facets.get({
        query: { locale: LOCALE, storeId },
      });
      if (data && !data.preparing) {
        return;
      }
      await Bun.sleep(50);
    }
    throw new Error("the store's stock is still being recounted");
  };

  const shelf = async (storeId: string) => {
    await recounted(storeId);
    const [rows, low, out, untracked, worst, best, counted, shop] =
      await Promise.all([
        list({ storeId }),
        list({ storeId, stock: "low" }),
        list({ storeId, stock: "out" }),
        list({ storeId, stock: "untracked" }),
        list({ storeId, sortBy: "stock", sortDir: "asc" }),
        list({ storeId, sortBy: "stock", sortDir: "desc" }),
        products.facets.get({ query: { locale: LOCALE, storeId } }),
        anyone
          .stores({ storeId })
          .products.get({ query: { locale: LOCALE, take: 100 } }),
      ]);
    expect(counted.error).toBeNull();
    expect(shop.error).toBeNull();
    expectDefined(counted.data);
    const badged = (state: ProductModel.productListItem["stockState"]) =>
      rows.flatMap((row) => (row.stockState === state ? [row.id] : [])).sort();
    const idsOf = (listed: { id: string }[]) => listed.map(({ id }) => id);
    expect(idsOf(low).toSorted()).toEqual(badged("low"));
    expect(idsOf(out).toSorted()).toEqual(badged("out"));
    expect(low.every(({ stockState }) => stockState === "low")).toBe(true);
    expect(out.every(({ stockState }) => stockState === "out")).toBe(true);
    expect(counted.data.stock).toEqual(
      exactly({
        low: low.length,
        out: out.length,
        untracked: untracked.length,
      }),
    );
    expect(counted.data.stats).toMatchObject(
      exactly({ all: rows.length, low: low.length, out: out.length }),
    );
    const stateOf = new Map(rows.map(({ id, stockState }) => [id, stockState]));
    const sorted = (
      listed: ProductModel.productListItem[],
      order: ProductModel.productListItem["stockState"][],
    ) => {
      const ranks = listed.map(({ id }) =>
        order.indexOf(stateOf.get(id) ?? null),
      );
      expect(ranks).toEqual(ranks.toSorted((a, b) => a - b));
      expect(listed).toHaveLength(rows.length);
    };
    sorted(worst, ["out", "low", "in", null]);
    sorted(best, ["in", "low", "out", null]);
    expect(
      Object.fromEntries(
        (shop.data ?? []).map(({ id, stockState }) => [id, stockState]),
      ),
    ).toEqual(
      Object.fromEntries(
        rows.flatMap(({ id, stockState, status }) =>
          stockState && status === "PUBLISHED" ? [[id, stockState]] : [],
        ),
      ),
    );
    return figuresOf(rows);
  };

  const states = async (storeId: string, ids: string[]) => {
    const shown = await shelf(storeId);
    return ids.map((id) => shown.get(id)?.stockState);
  };

  return {
    category,
    collections,
    inventories,
    list,
    lyon,
    openStore,
    organizationId,
    own: ownProduct,
    pack,
    paris,
    pools,
    products,
    sell,
    shelf,
    states,
    stock,
    stores,
  };
};

const queriesOf = (response: Response) =>
  response.headers.get("x-furin-queries") ?? "";

describe.concurrent("Stock of a store on the products list", () => {
  it("shows each store the stock of its own locations, and every location without a store", async () => {
    const m = await openMerchant();
    const paris = await m.openStore([m.paris.id]);
    const shared = { prices: { shareWith: paris.id } };
    const [lyon, both] = await Promise.all([
      m.openStore([m.lyon.id], shared),
      m.openStore([m.lyon.id, m.paris.id], shared),
    ]);
    const [away, split, here, free] = [
      await m.own({ lyon: 40 }, [paris.id]),
      await m.own({ paris: 3, lyon: 4 }, [paris.id]),
      await m.own({ paris: 50 }, [paris.id]),
      await m.sell([{ stock: null, storeIds: [paris.id] }]),
    ];

    const [atParis, atLyon, atBoth] = [
      await m.shelf(paris.id),
      await m.shelf(lyon.id),
      await m.shelf(both.id),
    ];
    const shown = (shelf: typeof atParis) =>
      [away, split, here, free].map(({ id }) => shelf.get(id));
    const figures = (
      stockState: "in" | "low" | "out",
      left: number | null,
    ) => ({ stockState, totalStock: left, lowest: left });
    const untracked = figures("in", null);
    expect(shown(atParis)).toEqual([
      figures("out", 0),
      figures("low", 3),
      figures("in", 50),
      untracked,
    ]);
    expect(shown(atLyon)).toEqual([
      figures("in", 40),
      figures("low", 4),
      figures("out", 0),
      untracked,
    ]);
    const total = [
      figures("in", 40),
      figures("in", 7),
      figures("in", 50),
      untracked,
    ];
    expect(shown(atBoth)).toEqual(total);
    expect(shown(figuresOf(await m.list()))).toEqual(total);
    const sorted = await m.list({ storeId: lyon.id, sortBy: "stock" });
    expect(sorted.map(({ id }) => id)).toEqual([
      here.id,
      split.id,
      away.id,
      free.id,
    ]);
  });

  it("follows a transfer and a change of the pool's locations at once, and refreshes the list and its counters", async () => {
    const m = await openMerchant();
    const store = await m.openStore([m.paris.id]);
    const product = await m.own({ paris: 10 }, [store.id]);
    expect(await m.states(store.id, [product.id])).toEqual(["in"]);

    const moved = await m
      .inventories({ id: product.inventoryId })
      .transfers.post({ from: m.paris.id, to: m.lyon.id, quantity: 7 });
    expect(moved.error).toBeNull();
    expect(await m.states(store.id, [product.id])).toEqual(["low"]);

    const widened = await m
      .pools({ stockPoolId: store.stockPoolId })
      .patch({ locations: [m.paris.id, m.lyon.id] });
    expect(widened.error).toBeNull();
    expect(await m.states(store.id, [product.id])).toEqual(["in"]);

    for (const { response } of [moved, widened]) {
      expect(queriesOf(response)).toContain('"/products"');
      expect(queriesOf(response)).toContain('"/products/facets"');
    }
  });

  it("counts only the variants the store prices and sells alone", async () => {
    const m = await openMerchant();
    const [one, all] = await Promise.all([
      m.openStore([m.paris.id]),
      m.openStore([m.paris.id]),
    ]);
    const [full, empty, gone] = [
      await m.stock({ paris: 50 }),
      await m.stock({ lyon: 50 }),
      await m.stock({}),
    ];
    const [priced, unpriced, hidden] = [
      await m.sell([
        { stock: full, storeIds: [one.id, all.id] },
        { stock: empty, storeIds: [all.id] },
      ]),
      await m.sell([
        { stock: gone, storeIds: [one.id, all.id] },
        { stock: full, storeIds: [all.id] },
      ]),
      await m.sell([
        { stock: full, storeIds: [one.id, all.id] },
        { stock: gone, storeIds: [] },
      ]),
    ];
    const ids = [priced.id, unpriced.id, hidden.id];
    expect(await m.states(one.id, ids)).toEqual(["in", "out", "in"]);
    expect(await m.states(all.id, ids)).toEqual(["low", "low", "in"]);

    const { error } = await m
      .pools({ stockPoolId: one.stockPoolId })
      .patch({ locations: [m.paris.id, m.lyon.id] });
    expect(error).toBeNull();
    expect(await m.states(one.id, ids)).toEqual(["in", "out", "in"]);
  });

  it("gives no state to a product the store does not sell, keeps its quantity and lists it last", async () => {
    const m = await openMerchant();
    const store = await m.openStore([m.paris.id]);
    const other = await m.openStore([m.lyon.id]);
    const [sold, removed, unpriced, draft] = [
      await m.own({ paris: 50 }, [store.id]),
      await m.own({ paris: 2, lyon: 9 }, [store.id]),
      await m.own({ lyon: 9 }, [other.id]),
      await m.own({ paris: 1 }, [store.id], "DRAFT"),
    ];
    const { error } = await m
      .stores({ storeId: store.id })
      .patch(
        { products: { remove: [removed.id] } },
        { headers: { "x-version": store.version } },
      );
    expect(error).toBeNull();

    const shown = await m.shelf(store.id);
    expect(
      [sold, removed, unpriced, draft].map(({ id }) => shown.get(id)),
    ).toEqual([
      { stockState: "in", totalStock: 50, lowest: 50 },
      { stockState: null, totalStock: 2, lowest: 2 },
      { stockState: null, totalStock: 0, lowest: 0 },
      { stockState: "low", totalStock: 1, lowest: 1 },
    ]);
    const sorted = await Promise.all(
      (["asc", "desc"] as const).map((sortDir) =>
        m.list({ storeId: store.id, sortBy: "stock", sortDir }),
      ),
    );
    const unsold = [removed.id, unpriced.id].toSorted();
    expect(
      sorted.map((listed) =>
        listed
          .slice(-2)
          .map(({ id }) => id)
          .toSorted(),
      ),
    ).toEqual([unsold, unsold]);

    const selected = await m.openStore([m.paris.id], {
      assortment: "SELECTED",
      prices: { shareWith: store.id },
    });
    expect(await m.states(selected.id, [sold.id, removed.id])).toEqual([
      null,
      null,
    ]);
    await m
      .stores({ storeId: selected.id })
      .patch(
        { products: { add: [removed.id] } },
        { headers: { "x-version": selected.version } },
      );
    expect(await m.states(selected.id, [sold.id, removed.id])).toEqual([
      null,
      "low",
    ]);
  });

  it("assembles a pack only from the store's locations, or sells one made ready there", async () => {
    const m = await openMerchant();
    const store = await m.openStore([m.paris.id]);
    const far = await m.openStore([m.lyon.id], {
      prices: { shareWith: store.id },
    });
    const [spice, box] = [
      await m.own({ paris: 50, lyon: 50 }, [store.id]),
      await m.stock({ paris: 20 }),
    ];
    const [variantId] = spice.variantIds;
    expectDefined(variantId);
    const pack = await m.pack(
      [[{ variantId }], [{ inventoryId: box }]],
      [store.id],
    );
    const ids = [pack.id, spice.id];
    expect(await m.states(store.id, ids)).toEqual(["in", "in"]);
    expect(await m.states(far.id, ids)).toEqual(["out", "in"]);

    const { data: made, error } = await m.inventories
      .assembly({ variantId: pack.variantId })
      .post({ quantity: 8 });
    expect(error).toBeNull();
    expectDefined(made);
    const { error: moveError } = await m
      .inventories({ id: made.id })
      .transfers.post({ from: m.paris.id, to: m.lyon.id, quantity: 8 });
    expect(moveError).toBeNull();
    expect((await m.states(far.id, ids))[0]).not.toBe("out");

    const { error: emptied } = await m
      .inventories({ id: made.id })
      .transfers.post({ from: m.lyon.id, to: m.paris.id, quantity: 8 });
    expect(emptied).toBeNull();
    expect(await m.states(far.id, ids)).toEqual(["out", "in"]);
    expect(await m.states(store.id, ids)).toEqual(["in", "in"]);
  });

  it("sells a pack with choices while one pick of each slot is left at the store's locations", async () => {
    const m = await openMerchant();
    const store = await m.openStore([m.paris.id]);
    const far = await m.openStore([m.lyon.id], {
      prices: { shareWith: store.id },
    });
    const [near, away] = [
      await m.own({ paris: 50 }, [store.id]),
      await m.own({ lyon: 50 }, [store.id]),
    ];
    const [nearVariant, awayVariant] = [near.variantIds[0], away.variantIds[0]];
    expectDefined(nearVariant);
    expectDefined(awayVariant);
    const { data: picks, error } = await m.collections.post({
      handle: `picks-${randomLowerString(10)}`,
      translations: named("picks"),
      productIds: [away.id],
    });
    expect(error).toBeNull();
    expectDefined(picks);
    const [either, fromFar] = [
      await m.pack(
        [[{ variantId: nearVariant }, { variantId: awayVariant }]],
        [store.id],
      ),
      await m.pack(
        [[{ variantId: awayVariant }, { collectionId: picks.id }]],
        [store.id],
      ),
    ];
    const ids = [either.id, fromFar.id];
    expect((await m.states(store.id, ids))[0]).not.toBe("out");
    expect((await m.states(store.id, ids))[1]).toBe("out");
    expect(await m.states(far.id, ids)).not.toContain("out");
  });

  it("pages through the stock sort from the products it sells to the others, without a gap", async () => {
    const m = await openMerchant();
    const store = await m.openStore([m.paris.id]);
    const other = await m.openStore([m.paris.id]);
    for (const [paris, storeId] of [
      [0, store.id],
      [3, store.id],
      [40, store.id],
      [9, other.id],
      [2, other.id],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: products of one merchant are created one at a time
      await m.own({ paris }, [storeId]);
    }
    for (const sortDir of ["asc", "desc"] as const) {
      for (const sortBy of ["stock", "level"] as const) {
        const query = { storeId: store.id, sortBy, sortDir };
        // biome-ignore lint/performance/noAwaitInLoops: one sort at a time keeps the failure readable
        const whole = await m.list(query);
        const pages = await Promise.all(
          [0, 1, 2, 3, 4, 5].map((page) =>
            m.list({ ...query, skip: page, take: 1 }),
          ),
        );
        const pairs = await Promise.all(
          [0, 2, 4].map((skip) => m.list({ ...query, skip, take: 2 })),
        );
        const ids = whole.map(({ id }) => id);
        expect(ids).toHaveLength(5);
        expect(whole.slice(3).map(({ stockState }) => stockState)).toEqual([
          null,
          null,
        ]);
        expect(pages.flat().map(({ id }) => id)).toEqual(ids);
        expect(pairs.flat().map(({ id }) => id)).toEqual(ids);
      }
    }
  });

  it("follows a store that changes stock pool or prices, and one that comes back after the stock moved", async () => {
    const m = await openMerchant();
    const home = await m.openStore([m.paris.id]);
    const away = await m.openStore([m.lyon.id]);
    const product = await m.own({ paris: 10, lyon: 2 }, [home.id]);
    const ids = [product.id];
    const { data: shared, error: anchored } = await m
      .stores({ storeId: away.id })
      .patch(
        { prices: { shareWith: home.id } },
        { headers: { "x-version": away.version } },
      );
    expect(anchored).toBeNull();
    expectDefined(shared);
    expect(await m.states(away.id, ids)).toEqual(["low"]);

    let homeVersion = home.version;
    const join = async (stockPoolId: string) => {
      const { data, error } = await m
        .stores({ storeId: home.id })
        .patch({ stockPoolId }, { headers: { "x-version": homeVersion } });
      expect(error).toBeNull();
      expectDefined(data);
      homeVersion = data.version;
    };
    await join(away.stockPoolId);
    expect(await m.states(home.id, ids)).toEqual(["low"]);
    const { error: moveError } = await m
      .inventories({ id: product.inventoryId })
      .transfers.post({ from: m.paris.id, to: m.lyon.id, quantity: 10 });
    expect(moveError).toBeNull();
    expect(await m.states(home.id, ids)).toEqual(["in"]);
    await join(home.stockPoolId);
    expect(await m.states(home.id, ids)).toEqual(["out"]);
    expect(await m.states(away.id, ids)).toEqual(["in"]);

    const { data: own, error: copied } = await m
      .stores({ storeId: away.id })
      .patch(
        { prices: { copyFrom: away.id } },
        { headers: { "x-version": shared.version } },
      );
    expect(copied).toBeNull();
    expectDefined(own);
    expect(await m.states(away.id, ids)).toEqual(["in"]);
    const { error: emptied } = await m
      .stores({ storeId: away.id })
      .patch({ prices: {} }, { headers: { "x-version": own.version } });
    expect(emptied).toBeNull();
    expect(await m.states(away.id, ids)).toEqual([null]);
  });

  it("finishes an interrupted recount on the next read, and shows exact badges meanwhile", async () => {
    const m = await openMerchant();
    const store = await m.openStore([m.paris.id]);
    const [first, second] = [
      await m.own({ paris: 3 }, [store.id]),
      await m.own({ paris: 0 }, [store.id]),
    ];
    const shelf = eq(shelfTable.stockPoolId, store.stockPoolId);
    await testDb.db
      .update(shelfTable)
      .set({ ready: false, filledTo: first.id })
      .where(shelf);
    await testDb.db
      .delete(shelfListingTable)
      .where(eq(shelfListingTable.productId, second.id));

    const query = { locale: LOCALE, storeId: store.id } as const;
    const { data: counted } = await m.products.facets.get({ query });
    const rows = await m.list({ storeId: store.id });
    expect(figuresOf(rows).get(second.id)?.stockState).toBe("out");
    expect(counted?.preparing).toBe(true);
    expect(counted?.stock).toMatchObject(exactly({ low: 1, out: 0 }));

    expect(await m.states(store.id, [first.id, second.id])).toEqual([
      "low",
      "out",
    ]);
  });

  it("starts a recount only once the edits already under way are saved", async () => {
    const m = await openMerchant();
    const store = await m.openStore([m.paris.id]);
    const product = await m.own({ paris: 10, lyon: 2 }, [store.id]);
    const query = { locale: LOCALE, storeId: store.id } as const;
    await testDb.db.transaction(async (edit) => {
      await edit
        .select({ id: productTable.id })
        .from(productTable)
        .where(eq(productTable.id, product.id))
        .for("key share");
      const { error } = await m
        .pools({ stockPoolId: store.stockPoolId })
        .patch({ locations: [m.lyon.id] });
      expect(error).toBeNull();
      const { data: held } = await m.products.facets.get({ query });
      expect(held?.preparing).toBe(true);
    });
    expect(await m.states(store.id, [product.id])).toEqual(["low"]);
  });

  it("stays exact when stock moves while the locations of its pool change", async () => {
    const m = await openMerchant();
    const store = await m.openStore([m.paris.id]);
    const spices = [
      await m.own({ paris: 30, lyon: 30 }, [store.id]),
      await m.own({ paris: 6, lyon: 6 }, [store.id]),
      await m.own({ paris: 5, lyon: 5 }, [store.id]),
    ];
    const variants = spices.flatMap(({ variantIds }) => variantIds);
    const pack = await m.pack(
      [
        variants.map((variantId) => ({ variantId })),
        variants.slice(1).map((variantId) => ({ variantId })),
      ],
      [store.id],
    );
    const pool = m.pools({ stockPoolId: store.stockPoolId });
    const [paris, lyon] = [m.paris.id, m.lyon.id];
    const changes = [
      [lyon, paris],
      [paris],
      [lyon],
      [paris],
      [paris, lyon],
      [lyon],
    ];
    for (const [round, locations] of changes.entries()) {
      const [from, to] = round % 2 ? [lyon, paris] : [paris, lyon];
      // biome-ignore lint/performance/noAwaitInLoops: each round races one change against the others
      const outcomes = await Promise.all([
        pool.patch({ locations }),
        ...spices.map(({ inventoryId }) =>
          m
            .inventories({ id: inventoryId })
            .transfers.post({ from, to, quantity: 4 }),
        ),
      ]);
      expect(outcomes.map(({ error }) => error)).toEqual(
        outcomes.map(() => null),
      );
    }
    const shown = await m.shelf(store.id);
    expect(
      [...spices, pack].map(({ id }) => shown.get(id)?.stockState),
    ).toEqual(["in", "in", "low", "in"]);
  });

  it("changes a store's prices while its pool changes locations, without a deadlock", async () => {
    const m = await openMerchant();
    const store = await m.openStore([m.paris.id]);
    const other = await m.openStore([m.paris.id]);
    const product = await m.own({ paris: 10, lyon: 2 }, [store.id, other.id]);
    const pool = m.pools({ stockPoolId: store.stockPoolId });
    const racing: PromiseLike<{ error: unknown }>[] = [];
    const repriced = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: productTable.id })
          .from(productTable)
          .where(eq(productTable.id, product.id))
          .for("update"),
      () =>
        m
          .stores({ storeId: store.id })
          .patch(
            { prices: { copyFrom: other.id } },
            { headers: { "x-version": store.version } },
          ),
      async (tx) => {
        racing.push(Promise.resolve(pool.patch({ locations: [m.lyon.id] })));
        await waitFor(async () => {
          const [queued] = await tx.execute(
            sql`select 1 from pg_stat_activity as behind, unnest(pg_blocking_pids(behind.pid)) as ahead where pg_backend_pid() = any(pg_blocking_pids(ahead))`,
          );
          expect(queued).toBeDefined();
        });
      },
    );
    const [moved] = await Promise.all(racing);
    expect([repriced.error, moved?.error]).toEqual([null, null]);
    expect(await m.states(store.id, [product.id])).toEqual(["low"]);
  });

  it("never reads another merchant's store or stock", async () => {
    const [m, stranger] = await Promise.all([openMerchant(), openMerchant()]);
    const store = await m.openStore([m.paris.id]);
    const theirs = await stranger.openStore([stranger.lyon.id]);
    const product = await m.own({ paris: 10 }, [store.id]);
    const { id: foreign } = await stranger.own({ lyon: 10 }, [theirs.id]);

    const [listed, counted] = await Promise.all([
      stranger.products.get({ query: { locale: LOCALE, storeId: store.id } }),
      stranger.products.facets.get({
        query: { locale: LOCALE, storeId: store.id },
      }),
    ]);
    expect(listed.error).toMatchObject({ status: 422 });
    expect(counted.error).toMatchObject({ status: 422 });
    const shown = await stranger.shelf(theirs.id);
    expect([...shown.keys()]).toEqual([foreign]);
    expect([...(await m.shelf(store.id)).keys()]).toEqual([product.id]);
  });

  it("counts what the list shows under every filter, with a search or without", async () => {
    const m = await openMerchant();
    const store = await m.openStore([m.paris.id]);
    const other = await m.openStore([m.lyon.id]);
    const word = randomLowerString(12);
    const [plenty, few, none, left] = [
      await m.own({ paris: 20, lyon: 20 }, [store.id]),
      await m.own({ paris: 2, lyon: 20 }, [store.id], "DRAFT"),
      await m.own({ lyon: 20 }, [store.id], "ARCHIVED"),
      await m.own({ paris: 2 }, [store.id]),
      await m.own({ paris: 20 }, [other.id]),
      await m.sell([{ storeIds: [store.id], stock: null }]),
    ];
    const [variantId = ""] = plenty.variantIds;
    const pack = await m.pack([[{ variantId }]], [store.id]);
    await testDb.db
      .update(productTranslationTable)
      .set({ name: sql`${word} || ' ' || ${productTranslationTable.name}` })
      .where(
        inArray(
          productTranslationTable.productId,
          testDb.db
            .select({ id: productTable.id })
            .from(productTable)
            .where(eq(productTable.organizationId, m.organizationId)),
        ),
      );
    const { error } = await m
      .stores({ storeId: store.id })
      .patch(
        { products: { remove: [left.id] } },
        { headers: { "x-version": store.version } },
      );
    expect(error).toBeNull();
    await m.shelf(store.id);

    const storeId = store.id;
    const categories = [m.category.id];
    const filters: Omit<ProductModel.facetsQuery, "locale">[] = [
      {},
      { status: "DRAFT" },
      { kind: "BUNDLE" },
      { categories },
      { stock: "low" },
      { stock: "untracked", status: "PUBLISHED" },
      { storeId },
      { storeId, stock: "low" },
      { storeId, stock: "out", kind: "SINGLE" },
      { storeId, stock: "untracked" },
      { storeId, assortment: "in", categories },
      { storeId, assortment: "in", stock: "low", status: "DRAFT" },
      { storeId, assortment: "out", status: "PUBLISHED" },
      { storeId, assortment: "out", stock: "low" },
    ];
    const found = async (query: Omit<ProductModel.facetsQuery, "locale">) =>
      (await m.list(query)).length;
    await Promise.all(
      filters.map(async (query) => {
        const [plain, searched] = await Promise.all([
          m.products.facets.get({ query: { ...query, locale: LOCALE } }),
          m.products.facets.get({
            query: { ...query, name: word, locale: LOCALE },
          }),
        ]);
        expect(plain.error).toBeNull();
        expect(searched.data).toEqual(plain.data);
        expect(plain.data).toMatchObject({
          status: exactly({
            ALL: await found({ ...query, status: undefined }),
            PUBLISHED: await found({ ...query, status: "PUBLISHED" }),
            DRAFT: await found({ ...query, status: "DRAFT" }),
            ARCHIVED: await found({ ...query, status: "ARCHIVED" }),
          }),
          kind: exactly({
            ALL: await found({ ...query, kind: undefined }),
            SINGLE: await found({ ...query, kind: "SINGLE" }),
            BUNDLE: await found({ ...query, kind: "BUNDLE" }),
          }),
          stock: exactly({
            low: await found({ ...query, stock: "low" }),
            out: await found({ ...query, stock: "out" }),
            untracked: await found({ ...query, stock: "untracked" }),
          }),
          stats: exactly({
            all: 7,
            published: 5,
            draft: 1,
            low: await found({ storeId: query.storeId, stock: "low" }),
            out: await found({ storeId: query.storeId, stock: "out" }),
          }),
        });
        const inCategory = await found({ ...query, categories });
        expect(plain.data?.category).toEqual(
          inCategory ? exactly({ [m.category.id]: inCategory }) : {},
        );
      }),
    );
    const shown = await m.list({ storeId, stock: "low" });
    expect(shown.map(({ id }) => id)).toEqual([few.id]);
    const gone = await m.list({ storeId, stock: "out" });
    expect(gone.map(({ id }) => id)).toEqual([none.id]);
    const packs = await m.list({ kind: "BUNDLE" });
    expect(packs.map(({ id }) => id)).toEqual([pack.id]);
  });

  it("stops counting at 10,000 products", async () => {
    const m = await openMerchant();
    const word = randomLowerString(12);
    const add = async (amount: number, status: ProductModel.productStatus) => {
      const ids = Array.from({ length: amount }, () => Bun.randomUUIDv7());
      const { organizationId, category } = m;
      const rows = sql`unnest(${pgArray(ids)}::uuid[]) as added(id)`;
      await testDb.db.transaction(async (tx) => {
        await tx.execute(
          sql`insert into ${productTable} ("id", "organizationId", "status", "categoryId") select id, ${organizationId}, ${status}, ${category.id} from ${rows}`,
        );
        await tx.execute(
          sql`insert into ${productTranslationTable} ("productId", "organizationId", "locale", "name", "slug", "description", "c_searchConfig") select id, ${organizationId}, ${LOCALE}, ${word} || ' ' || id, id, '', ${LANGUAGES[LOCALE]}::regconfig from ${rows}`,
        );
        await tx.execute(
          sql`insert into ${productListingTable} ("productId", "organizationId", "stockState", "stockCount", "variantCount") select id, ${organizationId}, 'out', 0, 0 from ${rows}`,
        );
      });
    };
    await add(SKIP_MAX, "DRAFT");
    const read = async () => {
      const [plain, searched] = await Promise.all([
        m.products.facets.get({ query: { locale: LOCALE } }),
        m.products.facets.get({ query: { locale: LOCALE, name: word } }),
      ]);
      expect(plain.error).toBeNull();
      expect(searched.data).toEqual(plain.data);
      return plain.data;
    };
    const full = { count: SKIP_MAX, more: false };
    const over = { count: SKIP_MAX, more: true };
    expect(await read()).toMatchObject({
      status: { ALL: full, DRAFT: full },
      stats: { all: full, draft: full, out: full },
    });

    await add(1, "ARCHIVED");
    expect(await read()).toMatchObject({
      status: {
        ALL: over,
        DRAFT: full,
        ARCHIVED: { count: 1, more: false },
      },
      kind: { ALL: over, SINGLE: over, BUNDLE: { count: 0, more: false } },
      stock: { low: { count: 0, more: false }, out: over, untracked: over },
      category: { [m.category.id]: over },
      stats: { all: over, draft: full, out: over },
    });
  });
});
