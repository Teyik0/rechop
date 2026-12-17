import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { productsRouter } = await import("@rechop/server/modules/products");
const { categoryRouter } = await import("@rechop/server/modules/categories");
const { collectionRouter } = await import("@rechop/server/modules/collections");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { cartRouter } = await import("@rechop/server/modules/carts");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const mbt = await import("@anomaly/tear/mbt");
const { choice, expect, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createMember,
  createSession,
  createSessionCookie,
  createShop,
  createTestCategory,
  createTestProducts,
  createTestVariant,
  LOCALE,
  mockStripe,
  named,
  randomLowerString,
  shippingAddress,
} = await import("../utils/helper");
const {
  cartKeyDrift,
  levelDrift,
  listingDrift,
  orderNumberDrift,
  priceListListingDrift,
  reservedDrift,
} = await import("../utils/drift");
const { serveDomains } = await import("../utils/stores");
const { originOf } = await import("@rechop/server/lib/hosts/origins");
const { and, eq, inArray, sql } = await import("drizzle-orm");
const {
  cartItemTable,
  categoryTable,
  collectionProductTable,
  collectionTable,
  inventoryTable,
  orderTable,
  productListingTable,
  productTable,
  storeTable,
  variantInventoryTable,
} = await import("../../drizzle/schema");

const ready = async () => {
  await mockStripe();
  const memberA = await createMember(testDb);
  const memberB = await createMember(testDb);
  const shopMemberCookie = await createSessionCookie(testDb);
  const [shopper1, shopper2] = await Promise.all([
    createSession(testDb, "customer"),
    createSession(testDb, "customer"),
  ]);
  if (!(memberA.organizationId && memberB.organizationId)) {
    throw new Error("merchants need their own organization");
  }
  const [spiceWorld] = await testDb.db
    .select({ id: storeTable.id })
    .from(storeTable)
    .where(eq(storeTable.handle, "spice-world"));
  if (!spiceWorld) {
    throw new Error("The migrations create the Spice World store");
  }
  return {
    memberA,
    memberB,
    shopMemberCookie,
    shopper1,
    shopper2,
    orgA: memberA.organizationId,
    orgB: memberB.organizationId,
    spiceWorldStoreId: spiceWorld.id,
  };
};

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

type Ready = Awaited<ReturnType<typeof ready>>;

type Status = "DRAFT" | "PUBLISHED" | "ARCHIVED";

type Act =
  | {
      op: "s1AttackA";
      aProductVersion: number;
      aCategoryVersion: number;
      aCollectionVersion: number;
    }
  | {
      op: "ownProductEdits";
      aVersion: number;
      aStatus: Status;
      bVersion: number;
      bStatus: Status;
    }
  | { op: "aCrossRefs"; productVersion: number; collectionVersion: number }
  | { op: "bCrossRefs"; productVersion: number; collectionVersion: number }
  | { op: "aOwnCollectionLink"; version: number; linked: boolean }
  | { op: "bOwnCollectionLink"; version: number; linked: boolean }
  | { op: "cartAddStore1" }
  | { op: "cartAddStore2" }
  | { op: "checkoutShop1" }
  | { op: "checkoutShop2" }
  | { op: "crossStoreCartSet"; lineId: string }
  | { op: "crossOrderRead"; order1Id: string; order2Id: string };

interface Counts {
  aCrossRefs: number;
  aOwnCollectionLink: number;
  bCrossRefs: number;
  bOwnCollectionLink: number;
  cartAddStore1: number;
  cartAddStore2: number;
  checkoutShop1: number;
  checkoutShop2: number;
  crossOrderRead: number;
  crossStoreCartSet: number;
  ownProductEdits: number;
  s1AttackA: number;
}

const zeroCounts = (): Counts => ({
  aCrossRefs: 0,
  aOwnCollectionLink: 0,
  bCrossRefs: 0,
  bOwnCollectionLink: 0,
  cartAddStore1: 0,
  cartAddStore2: 0,
  checkoutShop1: 0,
  checkoutShop2: 0,
  crossOrderRead: 0,
  crossStoreCartSet: 0,
  ownProductEdits: 0,
  s1AttackA: 0,
});

const nextStatus = (status: Status): Status =>
  status === "PUBLISHED" ? "DRAFT" : status === "DRAFT" ? "ARCHIVED" : "DRAFT";

const openTrial = async (base: Ready) => {
  const {
    memberA,
    memberB,
    shopMemberCookie,
    shopper1,
    shopper2,
    orgA,
    orgB,
    spiceWorldStoreId,
  } = base;
  const suffix = randomLowerString(10);
  const headersA = { headers: { cookie: memberA.cookie } };
  const headersB = { headers: { cookie: memberB.cookie } };
  const aClients = {
    products: treaty(productsRouter, headersA).products,
    categories: treaty(categoryRouter, headersA).categories,
    collections: treaty(collectionRouter, headersA).collections,
    stores: treaty(storeRouter, headersA).stores,
  };
  const bClients = {
    products: treaty(productsRouter, headersB).products,
    categories: treaty(categoryRouter, headersB).categories,
    collections: treaty(collectionRouter, headersB).collections,
    stores: treaty(storeRouter, headersB).stores,
  };

  const [aProductRow] = await createTestProducts(testDb, 1, "PUBLISHED", orgA);
  if (!aProductRow) {
    throw new Error("missing A product");
  }
  const aCategory = await createTestCategory({
    testDb,
    organizationId: orgA,
    name: `cata${suffix}`,
  });
  const { data: aCollection, error: aCollectionError } =
    await aClients.collections.post({
      handle: `a-${suffix}`,
      translations: named(`coll a ${suffix}`),
    });
  if (aCollectionError || !aCollection) {
    throw new Error(
      `A collection creation failed: ${JSON.stringify(aCollectionError)}`,
    );
  }
  const aStore = await createShop(memberA.cookie);

  const [bProductRow] = await createTestProducts(testDb, 1, "PUBLISHED", orgB);
  if (!bProductRow) {
    throw new Error("missing B product");
  }
  const bCategory = await createTestCategory({
    testDb,
    organizationId: orgB,
    name: `catb${suffix}`,
  });
  const { data: bCollection, error: bCollectionError } =
    await bClients.collections.post({
      handle: `b-${suffix}`,
      translations: named(`coll b ${suffix}`),
    });
  if (bCollectionError || !bCollection) {
    throw new Error(
      `B collection creation failed: ${JSON.stringify(bCollectionError)}`,
    );
  }

  const sharedVariant = await createTestVariant(testDb, {
    price: 1000,
    stock: 20,
  });

  const [store1, store2] = await Promise.all([
    createShop(shopMemberCookie, { prices: { shareWith: spiceWorldStoreId } }),
    createShop(shopMemberCookie, { prices: { shareWith: spiceWorldStoreId } }),
  ]);
  const host1 = `s1-${suffix}.example.com`;
  const host2 = `s2-${suffix}.example.com`;
  await Promise.all([
    serveDomains(testDb, store1.id, { add: [host1] }),
    serveDomains(testDb, store2.id, { add: [host2] }),
  ]);
  const origin1 = originOf(host1);
  const origin2 = originOf(host2);

  const shopper1Headers = {
    cookie: shopper1.cookie,
    [PUBLIC_ORIGIN_HEADER]: origin1,
  };
  const shopper2Headers = {
    cookie: shopper2.cookie,
    [PUBLIC_ORIGIN_HEADER]: origin2,
  };
  const cartShop1 = treaty(cartRouter, {
    headers: shopper1Headers,
  }).stores({ storeId: store1.id }).cart;
  const cartShop2ForShopper1 = treaty(cartRouter, {
    headers: shopper1Headers,
  }).stores({ storeId: store2.id }).cart;
  const cartShop2 = treaty(cartRouter, {
    headers: shopper2Headers,
  }).stores({ storeId: store2.id }).cart;
  const ordersShop1 = treaty(ordersRouter, {
    headers: shopper1Headers,
  }).orders;
  const ordersShop2 = treaty(ordersRouter, {
    headers: shopper2Headers,
  }).orders;

  const [
    [aProductInit],
    [bProductInit],
    [aCategoryInit],
    [bCategoryInit],
    [aCollectionInit],
    [bCollectionInit],
    [aListingInit],
    [stockInit],
  ] = await Promise.all([
    testDb.db
      .select({ version: productTable.version, status: productTable.status })
      .from(productTable)
      .where(eq(productTable.id, aProductRow.id)),
    testDb.db
      .select({ version: productTable.version, status: productTable.status })
      .from(productTable)
      .where(eq(productTable.id, bProductRow.id)),
    testDb.db
      .select({ version: categoryTable.version })
      .from(categoryTable)
      .where(eq(categoryTable.id, aCategory.id)),
    testDb.db
      .select({ version: categoryTable.version })
      .from(categoryTable)
      .where(eq(categoryTable.id, bCategory.id)),
    testDb.db
      .select({ version: collectionTable.version })
      .from(collectionTable)
      .where(eq(collectionTable.id, aCollection.id)),
    testDb.db
      .select({ version: collectionTable.version })
      .from(collectionTable)
      .where(eq(collectionTable.id, bCollection.id)),
    testDb.db
      .select()
      .from(productListingTable)
      .where(eq(productListingTable.productId, aProductRow.id)),
    testDb.db
      .select({
        onHand: inventoryTable.onHand,
        reserved: inventoryTable.reserved,
      })
      .from(variantInventoryTable)
      .innerJoin(
        inventoryTable,
        eq(inventoryTable.id, variantInventoryTable.inventoryId),
      )
      .where(eq(variantInventoryTable.variantId, sharedVariant.id)),
  ]);
  if (!(
    aProductInit &&
    bProductInit &&
    aCategoryInit &&
    bCategoryInit &&
    aCollectionInit &&
    bCollectionInit &&
    aListingInit &&
    stockInit
  )) {
    throw new Error("missing initial rows");
  }

  return {
    shoppers: { one: shopper1, two: shopper2 },
    resources: {
      aProductId: aProductRow.id,
      aCategoryId: aCategory.id,
      aCategoryName: aCategory.name,
      aCollectionId: aCollection.id,
      aStoreId: aStore.id,
      bProductId: bProductRow.id,
      bCategoryId: bCategory.id,
      bCategoryName: bCategory.name,
      bCollectionId: bCollection.id,
      sharedVariantId: sharedVariant.id,
      store1Id: store1.id,
      store2Id: store2.id,
    },
    initial: {
      aProductVersion: aProductInit.version,
      bProductVersion: bProductInit.version,
      aCategoryVersion: aCategoryInit.version,
      bCategoryVersion: bCategoryInit.version,
      aCollectionVersion: aCollectionInit.version,
      bCollectionVersion: bCollectionInit.version,
      aStoreName: aStore.name,
      aStoreHandle: aStore.handle,
      aProductListing: aListingInit,
      stockOnHand: stockInit.onHand,
      stockReserved: stockInit.reserved,
    },
    accepted: {
      aProductBumps: 0,
      bProductBumps: 0,
      aCollectionBumps: 0,
      bCollectionBumps: 0,
    },
    counts: zeroCounts(),
    failures: {
      scenario1: [] as string[],
      scenario2: [] as string[],
      scenario3: [] as string[],
      isolation: [] as string[],
    },
    clients: {
      a: aClients,
      b: bClients,
      cartShop1,
      cartShop2,
      cartShop2ForShopper1,
      ordersShop1,
      ordersShop2,
    },
  };
};

type Trial = Awaited<ReturnType<typeof openTrial>>;

const observeTrial = async (trial: Trial) => {
  const r = trial.resources;
  const shopper1 = trial.shoppers.one;
  const shopper2 = trial.shoppers.two;
  const db = testDb.db;
  const [
    [aProductRow],
    [bProductRow],
    [aCategoryRow],
    [bCategoryRow],
    [aCollectionRow],
    [bCollectionRow],
    [aStoreRow],
    linkRows,
    [aListing],
    stockRows,
    cartRows,
    orderRows,
    crossLinks,
  ] = await Promise.all([
    db
      .select({ version: productTable.version, status: productTable.status })
      .from(productTable)
      .where(eq(productTable.id, r.aProductId)),
    db
      .select({ version: productTable.version, status: productTable.status })
      .from(productTable)
      .where(eq(productTable.id, r.bProductId)),
    db
      .select({ version: categoryTable.version })
      .from(categoryTable)
      .where(eq(categoryTable.id, r.aCategoryId)),
    db
      .select({ version: categoryTable.version })
      .from(categoryTable)
      .where(eq(categoryTable.id, r.bCategoryId)),
    db
      .select({
        version: collectionTable.version,
        handle: collectionTable.handle,
      })
      .from(collectionTable)
      .where(eq(collectionTable.id, r.aCollectionId)),
    db
      .select({
        version: collectionTable.version,
        handle: collectionTable.handle,
      })
      .from(collectionTable)
      .where(eq(collectionTable.id, r.bCollectionId)),
    db
      .select({ name: storeTable.name, handle: storeTable.handle })
      .from(storeTable)
      .where(eq(storeTable.id, r.aStoreId)),
    db
      .select({
        collectionId: collectionProductTable.collectionId,
        productId: collectionProductTable.productId,
      })
      .from(collectionProductTable)
      .where(
        and(
          inArray(collectionProductTable.collectionId, [
            r.aCollectionId,
            r.bCollectionId,
          ]),
          inArray(collectionProductTable.productId, [
            r.aProductId,
            r.bProductId,
          ]),
        ),
      ),
    db
      .select()
      .from(productListingTable)
      .where(eq(productListingTable.productId, r.aProductId)),
    db
      .select({
        onHand: inventoryTable.onHand,
        reserved: inventoryTable.reserved,
      })
      .from(variantInventoryTable)
      .innerJoin(
        inventoryTable,
        eq(inventoryTable.id, variantInventoryTable.inventoryId),
      )
      .where(eq(variantInventoryTable.variantId, r.sharedVariantId)),
    db
      .select({
        id: cartItemTable.id,
        storeId: cartItemTable.storeId,
        userId: cartItemTable.userId,
        variantId: cartItemTable.variantId,
        quantity: cartItemTable.quantity,
      })
      .from(cartItemTable)
      .where(
        and(
          inArray(cartItemTable.storeId, [r.store1Id, r.store2Id]),
          inArray(cartItemTable.userId, [shopper1.userId, shopper2.userId]),
        ),
      ),
    db
      .select({
        id: orderTable.id,
        storeId: orderTable.storeId,
        userId: orderTable.userId,
        number: orderTable.number,
        status: orderTable.status,
      })
      .from(orderTable)
      .where(
        and(
          inArray(orderTable.storeId, [r.store1Id, r.store2Id]),
          inArray(orderTable.userId, [shopper1.userId, shopper2.userId]),
        ),
      ),
    db
      .select({
        collectionId: collectionProductTable.collectionId,
        productId: collectionProductTable.productId,
      })
      .from(collectionProductTable)
      .innerJoin(
        collectionTable,
        eq(collectionTable.id, collectionProductTable.collectionId),
      )
      .innerJoin(
        productTable,
        eq(productTable.id, collectionProductTable.productId),
      )
      .where(
        sql`${collectionTable.organizationId} <> ${productTable.organizationId}`,
      ),
  ]);

  const [
    aForeignProducts,
    bForeignProducts,
    aForeignCategories,
    bForeignCategories,
    aCollections,
    bCollections,
    ordersList1,
    ordersList2,
    listing,
    priceListListing,
    cartKey,
    level,
    reserved,
    orderNumber,
  ] = await Promise.all([
    trial.clients.a.products.get({
      query: { locale: LOCALE, ids: [r.bProductId] },
    }),
    trial.clients.b.products.get({
      query: { locale: LOCALE, ids: [r.aProductId] },
    }),
    trial.clients.a.categories.get({
      query: { locale: LOCALE, name: r.bCategoryName },
    }),
    trial.clients.b.categories.get({
      query: { locale: LOCALE, name: r.aCategoryName },
    }),
    trial.clients.a.collections.get(),
    trial.clients.b.collections.get(),
    trial.clients.ordersShop1.get({ query: {} }),
    trial.clients.ordersShop2.get({ query: {} }),
    listingDrift(testDb),
    priceListListingDrift(testDb),
    cartKeyDrift(testDb),
    levelDrift(testDb),
    reservedDrift(testDb),
    orderNumberDrift(testDb),
  ]);

  const aProductIds = (aForeignProducts.data ?? []).map(({ id }) => id);
  const bProductIds = (bForeignProducts.data ?? []).map(({ id }) => id);
  const aCategoryIds = (aForeignCategories.data ?? []).map(({ id }) => id);
  const bCategoryIds = (bForeignCategories.data ?? []).map(({ id }) => id);
  const aCollectionIds = (aCollections.data ?? []).map(({ id }) => id);
  const bCollectionIds = (bCollections.data ?? []).map(({ id }) => id);
  const stock = stockRows[0] ?? { onHand: -1, reserved: -1 };
  const shop1OrderIds = orderRows
    .filter(({ storeId }) => storeId === r.store1Id)
    .map(({ id }) => id);
  const shop2OrderIds = orderRows
    .filter(({ storeId }) => storeId === r.store2Id)
    .map(({ id }) => id);

  return {
    counts: { ...trial.counts },
    failures: {
      scenario1: [...trial.failures.scenario1],
      scenario2: [...trial.failures.scenario2],
      scenario3: [...trial.failures.scenario3],
      isolation: [...trial.failures.isolation],
    },
    ids: {
      store1Id: r.store1Id,
      store2Id: r.store2Id,
      sharedVariantId: r.sharedVariantId,
      shopper1UserId: shopper1.userId,
      shopper2UserId: shopper2.userId,
    },
    aProduct: {
      version: aProductRow?.version ?? -1,
      status: (aProductRow?.status ?? "DRAFT") as Status,
      initialVersion: trial.initial.aProductVersion,
      acceptedBumps: trial.accepted.aProductBumps,
    },
    bProduct: {
      version: bProductRow?.version ?? -1,
      status: (bProductRow?.status ?? "DRAFT") as Status,
      initialVersion: trial.initial.bProductVersion,
      acceptedBumps: trial.accepted.bProductBumps,
    },
    aCategory: {
      version: aCategoryRow?.version ?? -1,
      initialVersion: trial.initial.aCategoryVersion,
    },
    bCategory: {
      version: bCategoryRow?.version ?? -1,
      initialVersion: trial.initial.bCategoryVersion,
    },
    aCollection: {
      version: aCollectionRow?.version ?? -1,
      handle: aCollectionRow?.handle ?? "",
      initialVersion: trial.initial.aCollectionVersion,
      acceptedBumps: trial.accepted.aCollectionBumps,
    },
    bCollection: {
      version: bCollectionRow?.version ?? -1,
      handle: bCollectionRow?.handle ?? "",
      initialVersion: trial.initial.bCollectionVersion,
      acceptedBumps: trial.accepted.bCollectionBumps,
    },
    aStore: {
      name: aStoreRow?.name ?? "",
      handle: aStoreRow?.handle ?? "",
      initialName: trial.initial.aStoreName,
      initialHandle: trial.initial.aStoreHandle,
    },
    links: {
      aProductInACollection: linkRows.some(
        ({ collectionId, productId }) =>
          collectionId === r.aCollectionId && productId === r.aProductId,
      ),
      bProductInBCollection: linkRows.some(
        ({ collectionId, productId }) =>
          collectionId === r.bCollectionId && productId === r.bProductId,
      ),
      crossLinks,
    },
    aProductListing: aListing ?? null,
    aProductListingInitial: trial.initial.aProductListing,
    drifts: {
      listing: listing.map(String),
      priceListListing: priceListListing.map(String),
      cartKey: cartKey.map(String),
      level: level.map(String),
      reserved: reserved.map(String),
      orderNumber: orderNumber.map(String),
    },
    stock: {
      onHand: stock.onHand,
      reserved: stock.reserved,
      initialOnHand: trial.initial.stockOnHand,
      initialReserved: trial.initial.stockReserved,
      linkCount: stockRows.length,
    },
    orders: {
      rows: orderRows,
      list1: (ordersList1.data ?? []).map(({ id, storeId }) => ({
        id,
        storeId,
      })),
      list2: (ordersList2.data ?? []).map(({ id, storeId }) => ({
        id,
        storeId,
      })),
      list1Status: ordersList1.status,
      list2Status: ordersList2.status,
    },
    cartLines: cartRows,
    cross: {
      cartLineShop1Store1:
        cartRows.find(
          ({ storeId, userId }) =>
            storeId === r.store1Id && userId === shopper1.userId,
        )?.id ?? null,
      orderStore1Id: shop1OrderIds[0] ?? null,
      orderStore2Id: shop2OrderIds[0] ?? null,
    },
    visibility: {
      aProducts: {
        status: aForeignProducts.status,
        leaked: aProductIds.includes(r.bProductId),
      },
      bProducts: {
        status: bForeignProducts.status,
        leaked: bProductIds.includes(r.aProductId),
      },
      aCategories: {
        status: aForeignCategories.status,
        leaked: aCategoryIds.includes(r.bCategoryId),
      },
      bCategories: {
        status: bForeignCategories.status,
        leaked: bCategoryIds.includes(r.aCategoryId),
      },
      aCollections: {
        status: aCollections.status,
        leaked: aCollectionIds.includes(r.bCollectionId),
      },
      bCollections: {
        status: bCollections.status,
        leaked: bCollectionIds.includes(r.aCollectionId),
      },
    },
  };
};

type Snap = Awaited<ReturnType<typeof observeTrial>>;

interface Reply {
  op: string;
  statuses: number[];
}

interface ProblemValue {
  code?: string;
  details?: { problems?: { code?: string; ids?: unknown }[] };
}

const problemValue = (error: unknown): ProblemValue | undefined =>
  (error as { value?: ProblemValue } | null)?.value;

const actTrial = async (trial: Trial, action: Act): Promise<Reply> => {
  trial.counts[action.op] += 1;
  const r = trial.resources;
  const at = (version: number) => ({
    headers: { "x-version": version },
  });
  const fail = (
    scenario: keyof Trial["failures"],
    name: string,
    detail: string,
  ) => {
    trial.failures[scenario].push(`${name}:${detail}`);
  };

  if (action.op === "s1AttackA") {
    const [
      getProduct,
      getCategory,
      getCollection,
      getStore,
      patchProduct,
      patchCategory,
      patchCollection,
      patchStore,
      deleteProduct,
      deleteCategory,
      deleteCollection,
    ] = await Promise.all([
      trial.clients.b.products({ id: r.aProductId }).get({
        query: { locale: LOCALE },
      }),
      trial.clients.b.categories({ id: r.aCategoryId }).get(),
      trial.clients.b.collections({ id: r.aCollectionId }).get({
        query: { locale: LOCALE },
      }),
      trial.clients.b.stores({ storeId: r.aStoreId }).get(),
      trial.clients.b
        .products({ id: r.aProductId })
        .patch({ status: "DRAFT" }, at(action.aProductVersion)),
      trial.clients.b
        .categories({ id: r.aCategoryId })
        .patch(
          { translations: { update: named("stolen") } },
          at(action.aCategoryVersion),
        ),
      trial.clients.b
        .collections({ id: r.aCollectionId })
        .patch(
          { handle: `stolen-${randomLowerString(8)}` },
          at(action.aCollectionVersion),
        ),
      trial.clients.b
        .stores({ storeId: r.aStoreId })
        .patch({ name: "Stolen Store" }),
      trial.clients.b.products({ id: r.aProductId }).delete(),
      trial.clients.b.categories({ id: r.aCategoryId }).delete(),
      trial.clients.b.collections({ id: r.aCollectionId }).delete(),
    ]);
    const results = [
      ["get-product", getProduct.status],
      ["get-category", getCategory.status],
      ["get-collection", getCollection.status],
      ["get-store", getStore.status],
      ["patch-product", patchProduct.status],
      ["patch-category", patchCategory.status],
      ["patch-collection", patchCollection.status],
      ["patch-store", patchStore.status],
      ["delete-product", deleteProduct.status],
      ["delete-category", deleteCategory.status],
      ["delete-collection", deleteCollection.status],
    ] as const;
    for (const [label, status] of results) {
      if (status !== 404) {
        fail("scenario1", `b-${label}-404`, String(status));
      }
    }
    return { op: action.op, statuses: results.map(([, status]) => status) };
  }

  if (action.op === "ownProductEdits") {
    const nextA = nextStatus(action.aStatus);
    const nextB = nextStatus(action.bStatus);
    const [aRes, bRes] = await Promise.all([
      trial.clients.a
        .products({ id: r.aProductId })
        .patch({ status: nextA }, at(action.aVersion)),
      trial.clients.b
        .products({ id: r.bProductId })
        .patch({ status: nextB }, at(action.bVersion)),
    ]);
    if (aRes.status === 200) {
      if (aRes.data?.version === action.aVersion + 1) {
        trial.accepted.aProductBumps += 1;
      } else {
        fail(
          "isolation",
          "a-product-version-bump",
          `${aRes.data?.version} != ${action.aVersion + 1}`,
        );
      }
      if (aRes.data?.status !== nextA) {
        fail("isolation", "a-product-status-written", `${aRes.data?.status}`);
      }
    } else if (aRes.status !== 409) {
      fail("isolation", "a-product-own-edit", String(aRes.status));
    }
    if (bRes.status === 200) {
      if (bRes.data?.version === action.bVersion + 1) {
        trial.accepted.bProductBumps += 1;
      } else {
        fail(
          "isolation",
          "b-product-version-bump",
          `${bRes.data?.version} != ${action.bVersion + 1}`,
        );
      }
      if (bRes.data?.status !== nextB) {
        fail("isolation", "b-product-status-written", `${bRes.data?.status}`);
      }
    } else if (bRes.status !== 409) {
      fail("isolation", "b-product-own-edit", String(bRes.status));
    }
    return { op: action.op, statuses: [aRes.status, bRes.status] };
  }

  if (action.op === "aCrossRefs") {
    const [prod, col] = await Promise.all([
      trial.clients.a.products({ id: r.aProductId }).patch(
        {
          categoryId: r.bCategoryId,
          collections: { add: [r.bCollectionId] },
        },
        at(action.productVersion),
      ),
      trial.clients.a
        .collections({ id: r.aCollectionId })
        .patch(
          { products: { add: [r.bProductId] } },
          at(action.collectionVersion),
        ),
    ]);
    const productProblems = problemValue(prod.error)?.details?.problems;
    if (
      prod.status !== 422 ||
      problemValue(prod.error)?.code !== "PATCH_REJECTED"
    ) {
      fail(
        "scenario2",
        "a-cross-product-refused",
        `status=${prod.status} code=${problemValue(prod.error)?.code}`,
      );
    } else if (!(
      Array.isArray(productProblems) &&
      productProblems.some(
        (p) =>
          p.code === "PRODUCT_CATEGORY_NOT_FOUND" &&
          Array.isArray(p.ids) &&
          p.ids.includes(r.bCategoryId),
      ) &&
      productProblems.some(
        (p) =>
          p.code === "PRODUCT_COLLECTION_NOT_FOUND" &&
          Array.isArray(p.ids) &&
          p.ids.includes(r.bCollectionId),
      )
    )) {
      fail(
        "scenario2",
        "a-cross-product-problems",
        JSON.stringify(productProblems),
      );
    }
    const collectionProblems = problemValue(col.error)?.details?.problems;
    if (
      col.status !== 422 ||
      problemValue(col.error)?.code !== "PATCH_REJECTED"
    ) {
      fail(
        "scenario2",
        "a-cross-collection-refused",
        `status=${col.status} code=${problemValue(col.error)?.code}`,
      );
    } else if (!(
      Array.isArray(collectionProblems) &&
      collectionProblems.some(
        (p) =>
          p.code === "COLLECTION_PRODUCT_NOT_FOUND" &&
          Array.isArray(p.ids) &&
          p.ids.includes(r.bProductId),
      )
    )) {
      fail(
        "scenario2",
        "a-cross-collection-problems",
        JSON.stringify(collectionProblems),
      );
    }
    return { op: action.op, statuses: [prod.status, col.status] };
  }

  if (action.op === "bCrossRefs") {
    const [prod, col] = await Promise.all([
      trial.clients.b.products({ id: r.bProductId }).patch(
        {
          categoryId: r.aCategoryId,
          collections: { add: [r.aCollectionId] },
        },
        at(action.productVersion),
      ),
      trial.clients.b
        .collections({ id: r.bCollectionId })
        .patch(
          { products: { add: [r.aProductId] } },
          at(action.collectionVersion),
        ),
    ]);
    const productProblems = problemValue(prod.error)?.details?.problems;
    if (
      prod.status !== 422 ||
      problemValue(prod.error)?.code !== "PATCH_REJECTED"
    ) {
      fail(
        "scenario2",
        "b-cross-product-refused",
        `status=${prod.status} code=${problemValue(prod.error)?.code}`,
      );
    } else if (!(
      Array.isArray(productProblems) &&
      productProblems.some(
        (p) =>
          p.code === "PRODUCT_CATEGORY_NOT_FOUND" &&
          Array.isArray(p.ids) &&
          p.ids.includes(r.aCategoryId),
      ) &&
      productProblems.some(
        (p) =>
          p.code === "PRODUCT_COLLECTION_NOT_FOUND" &&
          Array.isArray(p.ids) &&
          p.ids.includes(r.aCollectionId),
      )
    )) {
      fail(
        "scenario2",
        "b-cross-product-problems",
        JSON.stringify(productProblems),
      );
    }
    const collectionProblems = problemValue(col.error)?.details?.problems;
    if (
      col.status !== 422 ||
      problemValue(col.error)?.code !== "PATCH_REJECTED"
    ) {
      fail(
        "scenario2",
        "b-cross-collection-refused",
        `status=${col.status} code=${problemValue(col.error)?.code}`,
      );
    } else if (!(
      Array.isArray(collectionProblems) &&
      collectionProblems.some(
        (p) =>
          p.code === "COLLECTION_PRODUCT_NOT_FOUND" &&
          Array.isArray(p.ids) &&
          p.ids.includes(r.aProductId),
      )
    )) {
      fail(
        "scenario2",
        "b-cross-collection-problems",
        JSON.stringify(collectionProblems),
      );
    }
    return { op: action.op, statuses: [prod.status, col.status] };
  }

  if (action.op === "aOwnCollectionLink") {
    const products = action.linked
      ? { remove: [r.aProductId] }
      : { add: [r.aProductId] };
    const res = await trial.clients.a
      .collections({ id: r.aCollectionId })
      .patch({ products }, at(action.version));
    if (res.status === 200) {
      if (res.data?.version === action.version + 1) {
        trial.accepted.aCollectionBumps += 1;
      } else {
        fail(
          "scenario2",
          "a-collection-version-bump",
          `${res.data?.version} != ${action.version + 1}`,
        );
      }
      const linked = res.data?.productIds.includes(r.aProductId) ?? false;
      if (linked === action.linked) {
        fail(
          "scenario2",
          "a-collection-link-toggled",
          `linked=${linked} sent=${action.linked}`,
        );
      }
    } else if (res.status !== 409) {
      fail("scenario2", "a-own-collection-edit", String(res.status));
    }
    return { op: action.op, statuses: [res.status] };
  }

  if (action.op === "bOwnCollectionLink") {
    const products = action.linked
      ? { remove: [r.bProductId] }
      : { add: [r.bProductId] };
    const res = await trial.clients.b
      .collections({ id: r.bCollectionId })
      .patch({ products }, at(action.version));
    if (res.status === 200) {
      if (res.data?.version === action.version + 1) {
        trial.accepted.bCollectionBumps += 1;
      } else {
        fail(
          "scenario2",
          "b-collection-version-bump",
          `${res.data?.version} != ${action.version + 1}`,
        );
      }
      const linked = res.data?.productIds.includes(r.bProductId) ?? false;
      if (linked === action.linked) {
        fail(
          "scenario2",
          "b-collection-link-toggled",
          `linked=${linked} sent=${action.linked}`,
        );
      }
    } else if (res.status !== 409) {
      fail("scenario2", "b-own-collection-edit", String(res.status));
    }
    return { op: action.op, statuses: [res.status] };
  }

  if (action.op === "cartAddStore1") {
    const { status, error } = await trial.clients.cartShop1.patch(
      { items: { add: [{ variantId: r.sharedVariantId, quantity: 1 }] } },
      { query: { locale: LOCALE } },
    );
    if (status !== 200) {
      fail(
        "scenario3",
        "cart-add-store1",
        `${status} ${JSON.stringify(error)}`,
      );
    }
    return { op: action.op, statuses: [status] };
  }

  if (action.op === "cartAddStore2") {
    const { status, error } = await trial.clients.cartShop2.patch(
      { items: { add: [{ variantId: r.sharedVariantId, quantity: 1 }] } },
      { query: { locale: LOCALE } },
    );
    if (status !== 200) {
      fail(
        "scenario3",
        "cart-add-store2",
        `${status} ${JSON.stringify(error)}`,
      );
    }
    return { op: action.op, statuses: [status] };
  }

  if (action.op === "checkoutShop1") {
    const { data, error, status } =
      await trial.clients.ordersShop1.checkout.post({
        items: [{ variantId: r.sharedVariantId, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      });
    if (status === 201 && data?.order) {
      if (data.order.storeId !== r.store1Id) {
        fail(
          "scenario3",
          "checkout-shop1-store",
          `${data.order.storeId} != ${r.store1Id}`,
        );
      }
    } else {
      fail("scenario3", "checkout-shop1", `${status} ${JSON.stringify(error)}`);
    }
    return { op: action.op, statuses: [status] };
  }

  if (action.op === "checkoutShop2") {
    const { data, error, status } =
      await trial.clients.ordersShop2.checkout.post({
        items: [{ variantId: r.sharedVariantId, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      });
    if (status === 201 && data?.order) {
      if (data.order.storeId !== r.store2Id) {
        fail(
          "scenario3",
          "checkout-shop2-store",
          `${data.order.storeId} != ${r.store2Id}`,
        );
      }
    } else {
      fail("scenario3", "checkout-shop2", `${status} ${JSON.stringify(error)}`);
    }
    return { op: action.op, statuses: [status] };
  }

  if (action.op === "crossStoreCartSet") {
    const { error, status } = await trial.clients.cartShop2ForShopper1.patch(
      { items: { set: [{ id: action.lineId, quantity: 2 }] } },
      { query: { locale: LOCALE } },
    );
    const problems = problemValue(error)?.details?.problems;
    if (
      status !== 422 ||
      problemValue(error)?.code !== "PATCH_REJECTED" ||
      !Array.isArray(problems) ||
      !problems.some(
        (p) =>
          p.code === "CART_LINE_NOT_FOUND" &&
          Array.isArray(p.ids) &&
          p.ids.includes(action.lineId),
      )
    ) {
      fail(
        "scenario3",
        "cross-store-cart-line",
        `${status} ${JSON.stringify(error)}`,
      );
    }
    return { op: action.op, statuses: [status] };
  }

  if (action.op === "crossOrderRead") {
    const [readOther1, readOther2] = await Promise.all([
      trial.clients.ordersShop1({ id: action.order2Id }).get(),
      trial.clients.ordersShop2({ id: action.order1Id }).get(),
    ]);
    if (
      readOther1.status !== 404 ||
      problemValue(readOther1.error)?.code !== "ORDER_NOT_FOUND"
    ) {
      fail(
        "scenario3",
        "cross-order-read-shop1",
        `${readOther1.status} ${JSON.stringify(readOther1.error)}`,
      );
    }
    if (
      readOther2.status !== 404 ||
      problemValue(readOther2.error)?.code !== "ORDER_NOT_FOUND"
    ) {
      fail(
        "scenario3",
        "cross-order-read-shop2",
        `${readOther2.status} ${JSON.stringify(readOther2.error)}`,
      );
    }
    return {
      op: action.op,
      statuses: [readOther1.status, readOther2.status],
    };
  }

  throw new Error(`unhandled action ${JSON.stringify(action)}`);
};

const world = host<Trial, Act, Reply, Snap>({
  open: async () => {
    installStubs();
    const base = await ensureReady();
    return await openTrial(base);
  },
  act: actTrial,
  observe: observeTrial,
  close: () => {},
});

export default test<Act, {}, { world: typeof world }>({
  id: "tenant-isolation",
  maxSteps: 20,
  concurrency: 2,
  hosts: { world },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.world;
    const c = s.counts;
    const actions: Choice<Act>[] = [];
    if (c.s1AttackA < 1 || c.ownProductEdits < 1) {
      if (c.s1AttackA < 1) {
        actions.push(
          choice<Act>({
            op: "s1AttackA",
            aProductVersion: s.aProduct.version,
            aCategoryVersion: s.aCategory.version,
            aCollectionVersion: s.aCollection.version,
          }),
        );
      }
      if (c.ownProductEdits < 1) {
        actions.push(
          choice<Act>({
            op: "ownProductEdits",
            aVersion: s.aProduct.version,
            aStatus: s.aProduct.status,
            bVersion: s.bProduct.version,
            bStatus: s.bProduct.status,
          }),
        );
      }
      return actions;
    }
    if (c.aCrossRefs < 1 || c.bCrossRefs < 1) {
      if (c.aCrossRefs < 1) {
        actions.push(
          choice<Act>({
            op: "aCrossRefs",
            productVersion: s.aProduct.version,
            collectionVersion: s.aCollection.version,
          }),
        );
      }
      if (c.bCrossRefs < 1) {
        actions.push(
          choice<Act>({
            op: "bCrossRefs",
            productVersion: s.bProduct.version,
            collectionVersion: s.bCollection.version,
          }),
        );
      }
      return actions;
    }
    if (c.aOwnCollectionLink < 2 || c.bOwnCollectionLink < 2) {
      if (c.aOwnCollectionLink < 2) {
        actions.push(
          choice<Act>({
            op: "aOwnCollectionLink",
            version: s.aCollection.version,
            linked: s.links.aProductInACollection,
          }),
        );
      }
      if (c.bOwnCollectionLink < 2) {
        actions.push(
          choice<Act>({
            op: "bOwnCollectionLink",
            version: s.bCollection.version,
            linked: s.links.bProductInBCollection,
          }),
        );
      }
      return actions;
    }
    if (c.cartAddStore1 < 1 || c.cartAddStore2 < 1) {
      if (c.cartAddStore1 < 1) {
        actions.push(choice<Act>({ op: "cartAddStore1" }));
      }
      if (c.cartAddStore2 < 1) {
        actions.push(choice<Act>({ op: "cartAddStore2" }));
      }
      return actions;
    }
    if (c.checkoutShop1 < 2 || c.checkoutShop2 < 2) {
      if (c.checkoutShop1 < 2) {
        actions.push(choice<Act>({ op: "checkoutShop1" }));
      }
      if (c.checkoutShop2 < 2) {
        actions.push(choice<Act>({ op: "checkoutShop2" }));
      }
      return actions;
    }
    if (c.crossStoreCartSet < 1 || c.crossOrderRead < 1) {
      if (c.crossStoreCartSet < 1 && s.cross.cartLineShop1Store1) {
        actions.push(
          choice<Act>({
            op: "crossStoreCartSet",
            lineId: s.cross.cartLineShop1Store1,
          }),
        );
      }
      if (
        c.crossOrderRead < 1 &&
        s.cross.orderStore1Id &&
        s.cross.orderStore2Id
      ) {
        actions.push(
          choice<Act>({
            op: "crossOrderRead",
            order1Id: s.cross.orderStore1Id,
            order2Id: s.cross.orderStore2Id,
          }),
        );
      }
      return actions;
    }
    return actions;
  },
  act(w, a) {
    w.hosts.world.send(a);
  },
  check(w) {
    const s = w.snapshots.world;
    assert(
      s.failures.scenario1.length === 0,
      "tenant-b-cannot-touch-tenant-a",
      s.failures.scenario1.join("; "),
    );
    assert(
      s.failures.scenario2.length === 0,
      "cross-tenant-references-and-writes-isolated",
      s.failures.scenario2.join("; "),
    );
    assert(
      s.failures.scenario3.length === 0,
      "stores-and-shoppers-isolated",
      s.failures.scenario3.join("; "),
    );
    assert(
      s.failures.isolation.length === 0,
      "own-writes-consistent",
      s.failures.isolation.join("; "),
    );
    assert(
      s.aProduct.version ===
        s.aProduct.initialVersion + s.aProduct.acceptedBumps,
      "a-product-version-own-writes-only",
      `${s.aProduct.version} != ${s.aProduct.initialVersion} + ${s.aProduct.acceptedBumps}`,
    );
    assert(
      s.bProduct.version ===
        s.bProduct.initialVersion + s.bProduct.acceptedBumps,
      "b-product-version-own-writes-only",
      `${s.bProduct.version} != ${s.bProduct.initialVersion} + ${s.bProduct.acceptedBumps}`,
    );
    assert(
      s.aCollection.version ===
        s.aCollection.initialVersion + s.aCollection.acceptedBumps,
      "a-collection-version-own-writes-only",
      `${s.aCollection.version} != ${s.aCollection.initialVersion} + ${s.aCollection.acceptedBumps}`,
    );
    assert(
      s.bCollection.version ===
        s.bCollection.initialVersion + s.bCollection.acceptedBumps,
      "b-collection-version-own-writes-only",
      `${s.bCollection.version} != ${s.bCollection.initialVersion} + ${s.bCollection.acceptedBumps}`,
    );
    assert(
      s.aCategory.version === s.aCategory.initialVersion,
      "a-category-version-unchanged",
      `${s.aCategory.version} != ${s.aCategory.initialVersion}`,
    );
    assert(
      s.bCategory.version === s.bCategory.initialVersion,
      "b-category-version-unchanged",
      `${s.bCategory.version} != ${s.bCategory.initialVersion}`,
    );
    assert(
      s.aStore.name === s.aStore.initialName &&
        s.aStore.handle === s.aStore.initialHandle,
      "a-store-unchanged",
      `${s.aStore.name}/${s.aStore.handle}`,
    );
    expect(s.aProductListing, "a-product-listing-unchanged").toEqual(
      s.aProductListingInitial,
    );
    assert(
      s.links.crossLinks.length === 0,
      "no-cross-tenant-link-rows",
      JSON.stringify(s.links.crossLinks),
    );
    assert(
      s.drifts.listing.length === 0,
      "listing-drift-empty",
      s.drifts.listing.join(","),
    );
    assert(
      s.drifts.priceListListing.length === 0,
      "price-list-listing-drift-empty",
      s.drifts.priceListListing.join(","),
    );
    assert(
      s.drifts.cartKey.length === 0,
      "cart-key-drift-empty",
      s.drifts.cartKey.join(","),
    );
    assert(
      s.drifts.level.length === 0,
      "level-drift-empty",
      s.drifts.level.join(","),
    );
    assert(
      s.drifts.reserved.length === 0,
      "reserved-drift-empty",
      s.drifts.reserved.join(","),
    );
    assert(
      s.drifts.orderNumber.length === 0,
      "order-number-drift-empty",
      s.drifts.orderNumber.join(","),
    );
    assert(
      s.visibility.aProducts.status === 200 && !s.visibility.aProducts.leaked,
      "a-cannot-see-b-products",
      JSON.stringify(s.visibility.aProducts),
    );
    assert(
      s.visibility.bProducts.status === 200 && !s.visibility.bProducts.leaked,
      "b-cannot-see-a-products",
      JSON.stringify(s.visibility.bProducts),
    );
    assert(
      s.visibility.aCategories.status === 200 &&
        !s.visibility.aCategories.leaked,
      "a-cannot-see-b-categories",
      JSON.stringify(s.visibility.aCategories),
    );
    assert(
      s.visibility.bCategories.status === 200 &&
        !s.visibility.bCategories.leaked,
      "b-cannot-see-a-categories",
      JSON.stringify(s.visibility.bCategories),
    );
    assert(
      s.visibility.aCollections.status === 200 &&
        !s.visibility.aCollections.leaked,
      "a-cannot-see-b-collections",
      JSON.stringify(s.visibility.aCollections),
    );
    assert(
      s.visibility.bCollections.status === 200 &&
        !s.visibility.bCollections.leaked,
      "b-cannot-see-a-collections",
      JSON.stringify(s.visibility.bCollections),
    );
    assert(
      s.stock.linkCount === 1,
      "shared-variant-one-stock-link",
      String(s.stock.linkCount),
    );
    assert(
      s.stock.onHand >= 0 && s.stock.reserved >= 0,
      "stock-non-negative",
      JSON.stringify(s.stock),
    );
    assert(
      s.stock.reserved <= s.stock.onHand,
      "reserved-within-on-hand",
      JSON.stringify(s.stock),
    );
    assert(
      s.stock.onHand === s.stock.initialOnHand,
      "on-hand-conserved",
      JSON.stringify(s.stock),
    );
    assert(
      s.stock.reserved >= s.stock.initialReserved,
      "reserved-monotonic",
      JSON.stringify(s.stock),
    );
    const orderMismatches = s.orders.rows.filter(
      ({ storeId, userId }) =>
        (userId === s.ids.shopper1UserId && storeId !== s.ids.store1Id) ||
        (userId === s.ids.shopper2UserId && storeId !== s.ids.store2Id),
    );
    assert(
      orderMismatches.length === 0,
      "orders-belong-to-shopper-store",
      JSON.stringify(orderMismatches),
    );
    const cartMismatches = s.cartLines.filter(
      ({ storeId, userId, variantId }) =>
        (userId === s.ids.shopper1UserId && storeId !== s.ids.store1Id) ||
        (userId === s.ids.shopper2UserId && storeId !== s.ids.store2Id) ||
        variantId !== s.ids.sharedVariantId,
    );
    assert(
      cartMismatches.length === 0,
      "carts-belong-to-shopper-store",
      JSON.stringify(cartMismatches),
    );
    assert(
      s.orders.list1Status === 200 &&
        s.orders.list1.every(({ storeId }) => storeId === s.ids.store1Id),
      "order-list-shop1-isolated",
      JSON.stringify({ status: s.orders.list1Status, list: s.orders.list1 }),
    );
    assert(
      s.orders.list2Status === 200 &&
        s.orders.list2.every(({ storeId }) => storeId === s.ids.store2Id),
      "order-list-shop2-isolated",
      JSON.stringify({ status: s.orders.list2Status, list: s.orders.list2 }),
    );
  },
});
