import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { setTenant } from "@rechop/server/lib/db/tenant";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { locationRouter } from "@rechop/server/modules/locations";
import type * as PriceListModel from "@rechop/server/modules/price-lists/model";
import { productsRouter } from "@rechop/server/modules/products";
import { refreshListing } from "@rechop/server/modules/products/helpers/listing";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";
import { subscriptionRouter } from "@rechop/server/modules/subscriptions";
import {
  PLAN_NAMES,
  PLANS,
} from "@rechop/server/modules/subscriptions/constants";
import type * as SubscriptionModel from "@rechop/server/modules/subscriptions/model";
import { count, eq, sql } from "drizzle-orm";

import { productTable, storeTable } from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createMember,
  createTestCategory,
  expectDefined,
  file,
  LOCALE,
  mockUtapi,
  named,
  randomLowerString,
  translated,
} from "./utils/helper";
import { setPlan } from "./utils/stores";

const { uploadFiles } = await mockUtapi();

const image = `${import.meta.dir}/public/cumin.webp`;
const MAX_FREE = PLANS.FREE.products;

const merchant = async (plan: SubscriptionModel.plan = "FREE") => {
  const { cookie, organizationId } = await createMember(testDb);
  if (plan !== "FREE") {
    await setPlan(testDb, organizationId, plan);
  }
  const headers = { headers: { cookie } };
  const { products } = treaty(productsRouter, headers);
  const { inventories } = treaty(inventoryRouter, headers);
  const { stores } = treaty(storeRouter, headers);
  const { subscription } = treaty(subscriptionRouter, headers);
  const { id: categoryId } = await createTestCategory({
    testDb,
    organizationId,
  });

  const openStore = () =>
    stores.post({
      name: "Shop",
      handle: `shop-${randomLowerString(10)}`,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      currency: "EUR",
    });

  const addProduct = (
    status: ProductModel.productStatus = "DRAFT",
    prices: PriceListModel.priceEntry[] = [],
  ) =>
    products.post({
      translations: translated(`cumin ${randomLowerString(10)}`),
      status,
      categoryId,
      images: [],
      variants: [{ prices, stock: null, attributeValueIds: [] }],
    });

  const addPack = async () => {
    const { data: box } = await inventories.post({
      name: `box ${randomLowerString(10)}`,
      dimension: "COUNT",
      quantity: 10,
    });
    expectDefined(box);
    return await products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(10)}`),
      status: "DRAFT",
      images: [],
      variants: [
        {
          prices: [],
          names: named("box"),
          slots: [{ quantity: 1, options: [{ inventoryId: box.id }] }],
        },
      ],
    });
  };

  const stock = async (
    size: number,
    status: ProductModel.productStatus = "DRAFT",
  ) => {
    const ids = Array.from({ length: size }, () => Bun.randomUUIDv7());
    await testDb.db.transaction(async (tx) => {
      await setTenant(tx, organizationId);
      await tx
        .insert(productTable)
        .values(ids.map((id) => ({ id, categoryId, status })));
      await refreshListing(tx, ids);
    });
  };

  const usage = async () => {
    const { data, error } = await subscription.get();
    expect(error).toBeNull();
    expectDefined(data);
    return data.usage;
  };

  const owned = async (table: typeof productTable | typeof storeTable) => {
    const [row] = await testDb.db
      .select({ rows: count() })
      .from(table)
      .where(eq(table.organizationId, organizationId));
    return row?.rows;
  };

  return {
    addPack,
    addProduct,
    cookie,
    openStore,
    organizationId,
    owned,
    products,
    stock,
    stores,
    usage,
  };
};

const refusals = (results: { error: { value: unknown } | null }[]) =>
  results.flatMap(({ error }) => (error ? [error.value] : []));

const STORE_LIMIT = { status: 409, value: { code: "STORE_LIMIT" } };
const PRODUCT_LIMIT = { status: 409, value: { code: "PRODUCT_LIMIT" } };

describe.concurrent("Plan limits", () => {
  test("SQL holds the numbers of PLANS", async () => {
    const rows = await testDb.db.execute<{
      plan: SubscriptionModel.plan;
      products: number | null;
      stores: number;
    }>(
      sql`select plan, store_limit(plan) as stores, product_limit(plan) as products from unnest(enum_range(null::"Plan")) plan order by plan`,
    );
    expect([...rows]).toEqual(
      PLAN_NAMES.map((plan) => ({
        plan,
        stores: PLANS[plan].stores,
        products: PLANS[plan].products,
      })),
    );
  });

  test.each(PLAN_NAMES)(
    "caps the stores of %s, even when they open at once",
    async (plan) => {
      const { stores: max } = PLANS[plan];
      const { openStore, owned } = await merchant(plan);
      const opened = await Promise.all(
        Array.from({ length: max + 2 }, openStore),
      );
      expect(refusals(opened)).toMatchObject([
        { code: "STORE_LIMIT" },
        { code: "STORE_LIMIT" },
      ]);
      expect(await owned(storeTable)).toBe(max);
    },
  );

  test("a merchant back on Free keeps its stores open, edits them, and only opens no other", async () => {
    const { openStore, organizationId, stores, usage } = await merchant("MAX");
    const opened = await Promise.all([openStore(), openStore(), openStore()]);
    expect(refusals(opened)).toEqual([]);
    await setPlan(testDb, organizationId, "FREE");

    const store = opened[2].data;
    expectDefined(store);
    const { data: renamed } = await stores({ storeId: store.id }).patch(
      { name: "Renamed" },
      { headers: { "x-version": store.version } },
    );
    expect(renamed).toMatchObject({ name: "Renamed" });
    const visitor = treaty(storeRouter).stores({ storeId: store.id });
    expect((await visitor.profile.get()).data).toMatchObject({
      name: "Renamed",
    });
    expect(await usage()).toMatchObject({ stores: { used: 3, max: 1 } });
    expect((await openStore()).error).toMatchObject(STORE_LIMIT);
  });

  test("refuses the products added at once above the limit of Free, packs included", async () => {
    const { addPack, addProduct, owned, stock, usage } = await merchant();
    await stock(MAX_FREE - 3);
    const added = await Promise.all([
      addProduct(),
      addPack(),
      addProduct(),
      addPack(),
      addProduct(),
    ]);
    expect(refusals(added)).toMatchObject([
      { code: "PRODUCT_LIMIT" },
      { code: "PRODUCT_LIMIT" },
    ]);
    expect(await owned(productTable)).toBe(MAX_FREE);
    expect(await usage()).toMatchObject({
      products: { used: MAX_FREE, max: MAX_FREE },
    });
  });

  test("products added on Free never block the store that prices them while it changes locations", async () => {
    const { addProduct, cookie, openStore, owned, stock, stores } =
      await merchant();
    const { data: store } = await openStore();
    expectDefined(store);
    const { data: added } = await treaty(locationRouter, {
      headers: { cookie },
    }).locations.post({ name: "Lyon" });
    expectDefined(added);
    await stock(MAX_FREE - 10);

    const move = async (
      { version }: { version: number },
      [locations, ...later]: string[][],
    ): Promise<void> => {
      if (!locations) {
        return;
      }
      const { data, error } = await stores({ storeId: store.id }).patch(
        { locations },
        { headers: { "x-version": version } },
      );
      expect(error).toBeNull();
      expectDefined(data);
      await move(data, later);
    };
    const [products] = await Promise.all([
      Promise.all(
        Array.from({ length: 13 }, () =>
          addProduct("DRAFT", [{ storeId: store.id, amount: 500 }]),
        ),
      ),
      move(store, [[added.id], store.locations, [added.id], store.locations]),
    ]);
    expect(refusals(products)).toMatchObject(
      Array.from({ length: 3 }, () => ({ code: "PRODUCT_LIMIT" })),
    );
    expect(await owned(productTable)).toBe(MAX_FREE);
  });

  test("counts drafts and archived products, and deleting one makes room", async () => {
    const { addProduct, products, stock } = await merchant();
    await stock(MAX_FREE - 2, "ARCHIVED");
    const [first, last] = [await addProduct(), await addProduct()];
    expect(refusals([first, last])).toEqual([]);
    expect((await addProduct()).error).toMatchObject(PRODUCT_LIMIT);

    const { data } = last;
    expectDefined(data);
    const { data: archived } = await products({ id: data.id }).patch(
      { status: "ARCHIVED" },
      { headers: { "x-version": data.version } },
    );
    expect(archived).toMatchObject({ status: "ARCHIVED" });
    expect((await addProduct()).error).toMatchObject(PRODUCT_LIMIT);

    expect((await products({ id: data.id }).delete()).status).toBe(200);
    expect((await addProduct()).status).toBe(201);
    expect((await addProduct()).error).toMatchObject(PRODUCT_LIMIT);
  });

  test("a merchant back on Free edits every product it has, and only adds no other", async () => {
    const { addProduct, organizationId, products, stock, usage } =
      await merchant("PRO");
    await stock(MAX_FREE + 5);
    const { data } = await addProduct();
    expectDefined(data);
    expect(await usage()).toMatchObject({
      products: { used: MAX_FREE + 6, max: null },
    });
    await setPlan(testDb, organizationId, "FREE");

    const { data: renamed } = await products({ id: data.id }).patch(
      { translations: { update: [{ locale: LOCALE, name: "renamed" }] } },
      { headers: { "x-version": data.version } },
    );
    expect(renamed).toMatchObject({
      translations: { [LOCALE]: { name: "renamed" } },
    });
    expect((await addProduct()).error).toMatchObject(PRODUCT_LIMIT);

    await setPlan(testDb, organizationId, "PRO");
    expect((await addProduct()).status).toBe(201);
  });

  test("refuses rows inserted in one statement, whoever writes them", async () => {
    const { owned, stock } = await merchant();
    await stock(MAX_FREE);
    await expect(stock(1)).rejects.toThrow();
    expect(await owned(productTable)).toBe(MAX_FREE);

    const other = await merchant();
    await expect(other.stock(MAX_FREE + 1)).rejects.toThrow();
    expect(await other.owned(productTable)).toBe(0);
  });

  test("uploads no photo for a product it refuses", async () => {
    const { products, stock } = await merchant();
    await stock(MAX_FREE);
    const name = `refused ${randomLowerString(10)}`;
    const { error } = await products.post({
      translations: translated(name),
      status: "DRAFT",
      categoryId: Bun.randomUUIDv7(),
      images: [{ position: 0, file: file(image) }],
      variants: [{ prices: [], stock: null, attributeValueIds: [] }],
    });
    expect(error).toMatchObject(PRODUCT_LIMIT);
    const sent = uploadFiles.mock.calls.flatMap(([files]) => files);
    expect(
      sent.filter((upload) => upload.name.includes(name.replaceAll(" ", "-"))),
    ).toEqual([]);
  });

  test("gives each merchant its own usage", async () => {
    const [one, other] = await Promise.all([merchant(), merchant("MAX")]);
    await Promise.all([
      one.stock(2),
      other.stock(3),
      other.openStore(),
      other.openStore(),
    ]);
    expect(await one.usage()).toEqual({
      stores: { used: 0, max: 1 },
      products: { used: 2, max: MAX_FREE },
      messages: { used: 0, max: 20 },
    });
    expect(await other.usage()).toEqual({
      stores: { used: 2, max: 50 },
      products: { used: 3, max: null },
      messages: { used: 0, max: 300 },
    });
  });
});
