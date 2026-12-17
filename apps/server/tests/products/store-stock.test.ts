import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@rechop/server/modules/collections";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import {
  locationRouter,
  stockPoolRouter,
} from "@rechop/server/modules/locations";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { eq, sql } from "drizzle-orm";

import {
  productTable,
  shelfListingTable,
  shelfTable,
} from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createMember,
  createTestCategory,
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
  bundleOnly?: boolean;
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
      variants: variants.map(
        ({ storeIds, stock: inventoryId, ...rest }, i) => ({
          ...rest,
          prices: storeIds.map((storeId) => ({ storeId, amount: 500 })),
          attributeValueIds: variants.length > 1 ? [values[i]?.id ?? ""] : [],
          stock: inventoryId ? [{ inventoryId, quantityPerUnit: 1 }] : null,
        }),
      ),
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
    expect(counted.data.stock).toEqual({
      low: low.length,
      out: out.length,
      untracked: untracked.length,
    });
    expect(counted.data.stats).toMatchObject({
      all: rows.length,
      low: low.length,
      out: out.length,
    });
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
    collections,
    inventories,
    list,
    lyon,
    openStore,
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
        { stock: gone, storeIds: [one.id, all.id], bundleOnly: true },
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
      .patch({ products: { remove: [removed.id] } });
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
      .patch({ products: { add: [removed.id] } });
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
    const { error: anchored } = await m
      .stores({ storeId: away.id })
      .patch({ prices: { shareWith: home.id } });
    expect(anchored).toBeNull();
    expect(await m.states(away.id, ids)).toEqual(["low"]);

    const join = async (stockPoolId: string) => {
      const { error } = await m
        .stores({ storeId: home.id })
        .patch({ stockPoolId });
      expect(error).toBeNull();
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

    const { error: copied } = await m
      .stores({ storeId: away.id })
      .patch({ prices: { copyFrom: away.id } });
    expect(copied).toBeNull();
    expect(await m.states(away.id, ids)).toEqual(["in"]);
    const { error: emptied } = await m
      .stores({ storeId: away.id })
      .patch({ prices: {} });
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
    expect(counted?.stock).toMatchObject({ low: 1, out: 0 });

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
          .patch({ prices: { copyFrom: other.id } }),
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
});
