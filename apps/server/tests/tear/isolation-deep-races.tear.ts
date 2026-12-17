import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";
import type { Choice } from "@anomaly/tear/mbt";

const { treaty } = await import("@elysia/eden");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { originOf } = await import("@rechop/server/lib/hosts/origins");
const { categoryRouter } = await import("@rechop/server/modules/categories");
const { collectionRouter } = await import("@rechop/server/modules/collections");
const { cartRouter } = await import("@rechop/server/modules/carts");
const { discountRouter } = await import("@rechop/server/modules/discounts");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { localeRouter } = await import("@rechop/server/modules/locales");
const { locationRouter, stockPoolRouter } =
  await import("@rechop/server/modules/locations");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { organizationRouter } = await import(
  "@rechop/server/modules/organizations"
);
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createMember,
  createSession,
  createTestCategory,
  createTestProducts,
  createTestVariant,
  LOCALE,
  mockStripe,
  named,
  shippingAddress,
  shopOrigin,
} = await import("../utils/helper");
const { serveDomains } = await import("../utils/stores");
const {
  allocationDrift,
  cartKeyDrift,
  discountUsedDrift,
  levelDrift,
  listingDrift,
  orderNumberDrift,
  priceListListingDrift,
  reservedDrift,
} = await import("../utils/drift");
const { spiceWorldStoreId } = await import("../tear/harness");
const { and, eq, inArray } = await import("drizzle-orm");
const {
  cartItemTable,
  categoryTable,
  categoryTranslationTable,
  collectionProductTable,
  collectionTable,
  discountCodeTable,
  discountTable,
  inventoryLevelTable,
  inventoryTable,
  localeTable,
  locationTable,
  orderTable,
  productTable,
  stockPoolLocationTable,
  stockPoolTable,
  storeDomainTable,
  storeLocaleTable,
  storeProductTable,
  storeTable,
} = await import("../../drizzle/schema");

await mockStripe();

const ALL_LOCALES = [
  "ar",
  "ca",
  "da",
  "de",
  "el",
  "en",
  "es",
  "eu",
  "fi",
  "fr",
  "ga",
  "hi",
  "hu",
  "hy",
  "id",
  "it",
  "lt",
  "nb",
  "ne",
  "nl",
  "pt",
  "ro",
  "ru",
  "sr",
  "sv",
  "ta",
  "tr",
  "yi",
] as const;
type LocaleCode = Exclude<(typeof ALL_LOCALES)[number], "fr">;
const OTHER_LOCALES = ALL_LOCALES.filter(
  (code): code is LocaleCode => code !== "fr",
);
const STARTS = new Date("2020-01-01T00:00:00.000Z");

const discountRule = (value: number) => ({
  type: "STANDARD" as const,
  kind: "PERCENT" as const,
  value,
  appliesTo: "ORDER" as const,
  combinable: false,
  targets: [],
  minSubtotal: 0,
  minQuantity: 1,
  getQuantity: null,
  gift: false,
  oncePerCustomer: false,
  active: true,
  startsAt: STARTS,
  endsAt: null,
});

const ready = async () => {
  const [memberA, memberB, shopMember, shoppers] = await Promise.all([
    createMember(testDb),
    createMember(testDb),
    createSession(testDb, "member"),
    Promise.all(
      Array.from({ length: 6 }, () => createSession(testDb, "customer")),
    ),
  ]);
  if (!(memberA.organizationId && memberB.organizationId)) {
    throw new Error("merchants need their own organization");
  }
  return {
    memberA,
    memberB,
    shopMember,
    shoppers,
    orgA: memberA.organizationId,
    orgB: memberB.organizationId,
    shopMemberCookie: shopMember.cookie,
  };
};

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};
type Ready = Awaited<ReturnType<typeof ready>>;

const makeKey = async (cookie: string, name: string) => {
  const { data, error } = await treaty(organizationRouter, {
    headers: { cookie },
  }).organization["api-keys"].post({
    name,
    scopes: ["mcp:write"],
    expiresInDays: 30,
  });
  if (error || !data) {
    throw new Error(`api key creation failed: ${JSON.stringify(error)}`);
  }
  return data;
};

type FailureKey =
  | "discounts"
  | "locations"
  | "stores"
  | "locales"
  | "apiKeys"
  | "carts";

interface PartyResources {
  categoryId: string;
  categoryName: string;
  code1: string;
  code1Id: string;
  code2: string;
  code2Id: string;
  collectionHandle: string;
  collectionId: string;
  discountId: string;
  discountName: string;
  inventoryId: string;
  inventoryName: string;
  keyId: string;
  localeCode: LocaleCode;
  locationId: string;
  locationName: string;
  mainLocationId: string;
  orgId: string;
  poolId: string;
  poolName: string;
  productId: string;
  productStatus: string;
  productVersion: number;
  storeHandle: string;
  storeId: string;
  storeName: string;
}

interface InitialStore {
  assortment: string;
  domains: string[];
  exceptions: number;
  handle: string;
  locales: { code: string; isDefault: boolean }[];
  name: string;
  priceListId: string;
  sharesPricesWith: string[];
  stockPoolId: string;
}

interface Initial {
  aCategoryName: string;
  aCategoryVersion: number;
  aCollectionHandle: string;
  aCollectionVersion: number;
  aDiscountCodes: { id: string; code: string }[];
  aDiscountValue: number;
  aDiscountVersion: number;
  aInventoryQty: number;
  aLocationName: string;
  aPoolLocations: string[];
  aPoolName: string;
  aProductStatus: string;
  aProductVersion: number;
  aStore: InitialStore;
  bCategoryName: string;
  bCategoryVersion: number;
  bCollectionHandle: string;
  bCollectionVersion: number;
  bDiscountCodes: { id: string; code: string }[];
  bDiscountValue: number;
  bDiscountVersion: number;
  bInventoryQty: number;
  bLocationName: string;
  bPoolLocations: string[];
  bPoolName: string;
  bProductStatus: string;
  bProductVersion: number;
  bStore: InitialStore;
  p1ProductId: string;
  p1VariantId: string;
  p2InventoryId: string;
  p2ProductId: string;
  p2VariantId: string;
  principalLocationId: string;
  shopLocationId: string;
  store1Id: string;
  store2Id: string;
}

interface Accepted {
  aCategoryBumps: number;
  aCollectionBumps: number;
  aCollectionHandle: string;
  aDiscountBumps: number;
  aDiscountValue: number;
  aInventoryDelta: number;
  aLocaleDeleted: boolean;
  aTranslationName: string | null;
  bCategoryBumps: number;
  bCollectionBumps: number;
  bCollectionHandle: string;
  bDiscountBumps: number;
  bDiscountValue: number;
  bInventoryDelta: number;
  bTranslationName: string | null;
  checkoutStore1: number;
  checkoutStore2: number;
  shopCartDone: boolean;
}

type Counts = Record<string, number>;

interface Trial {
  accepted: Accepted;
  attackCode: string;
  attackCreateCode: string;
  clients: Clients;
  counts: Counts;
  failures: Record<FailureKey, string[]>;
  initial: Initial;
  localeCode: LocaleCode;
  raceHandlesA: [string, string];
  raceHandlesB: [string, string];
  resources: {
    a: PartyResources;
    b: PartyResources;
    shop: {
      p1ProductId: string;
      p1VariantId: string;
      p1InventoryId: string;
      p2ProductId: string;
      p2VariantId: string;
      p2InventoryId: string;
      shopLocationId: string;
      shopPoolId: string;
      principalLocationId: string;
      store1Id: string;
      store2Id: string;
      origin1: string;
      origin2: string;
    };
    cartShopperUserId: string;
  };
  shopOrders: {
    store1OrderId: string | null;
    store2OrderId: string | null;
  };
  started: Record<string, boolean>;
  suffix: string;
  translateA: string;
  translateB: string;
  translateB2: string;
}

const errorValue = (error: unknown) => {
  const value = (error as { value?: unknown } | null | undefined)?.value;
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
};
const errorCode = (error: unknown) => {
  const code = errorValue(error).code;
  return typeof code === "string" ? code : undefined;
};
const problemList = (error: unknown) => {
  const details = errorValue(error).details;
  const problems =
    details && typeof details === "object"
      ? (details as { problems?: unknown }).problems
      : undefined;
  return Array.isArray(problems)
    ? (problems as Record<string, unknown>[])
    : [];
};
const storeView = (
  store: {
    name: string;
    handle: string;
    assortment: string;
    exceptions: number;
    stockPoolId: string;
    sharesPricesWith: string[];
    locales: { code: string; isDefault: boolean }[];
    domains: string[];
  },
  priceListId: string,
): InitialStore => ({
  name: store.name,
  handle: store.handle,
  assortment: store.assortment,
  exceptions: store.exceptions,
  stockPoolId: store.stockPoolId,
  sharesPricesWith: [...store.sharesPricesWith].sort(),
  locales: store.locales
    .map(({ code, isDefault }) => ({ code, isDefault }))
    .sort((a, b) => a.code.localeCompare(b.code)),
  domains: [...store.domains].sort(),
  priceListId,
});
const discountPatch = (value: number) => discountRule(value);

const makeClients = (
  headersA: { headers: { cookie: string } },
  headersB: { headers: { cookie: string } },
  shopHeaders: { headers: { cookie: string } },
  keyAKey: string,
  keyBKey: string,
) => ({
  discountsA: treaty(discountRouter, headersA).discounts,
  discountsB: treaty(discountRouter, headersB).discounts,
  collectionsA: treaty(collectionRouter, headersA).collections,
  collectionsB: treaty(collectionRouter, headersB).collections,
  categoriesA: treaty(categoryRouter, headersA).categories,
  categoriesB: treaty(categoryRouter, headersB).categories,
  productsA: treaty(productsRouter, headersA).products,
  productsB: treaty(productsRouter, headersB).products,
  locationsA: treaty(locationRouter, headersA).locations,
  locationsB: treaty(locationRouter, headersB).locations,
  poolsA: treaty(stockPoolRouter, headersA)["stock-pools"],
  poolsB: treaty(stockPoolRouter, headersB)["stock-pools"],
  inventoriesA: treaty(inventoryRouter, headersA).inventories,
  inventoriesB: treaty(inventoryRouter, headersB).inventories,
  storesA: treaty(storeRouter, headersA).stores,
  storesB: treaty(storeRouter, headersB).stores,
  localesA: treaty(localeRouter, headersA).locales,
  localesB: treaty(localeRouter, headersB).locales,
  apiKeysA: treaty(organizationRouter, headersA).organization["api-keys"],
  apiKeysB: treaty(organizationRouter, headersB).organization["api-keys"],
  shopLocations: treaty(locationRouter, shopHeaders).locations,
  shopPools: treaty(stockPoolRouter, shopHeaders)["stock-pools"],
  shopInventories: treaty(inventoryRouter, shopHeaders).inventories,
  shopStores: treaty(storeRouter, shopHeaders).stores,
  storefront: treaty(storeRouter),
  keyAProducts: treaty(productsRouter, {
    headers: { "x-api-key": keyAKey },
  }).products,
  keyBProducts: treaty(productsRouter, {
    headers: { "x-api-key": keyBKey },
  }).products,
  keyACategories: treaty(categoryRouter, {
    headers: { "x-api-key": keyAKey },
  }).categories,
  keyBCategories: treaty(categoryRouter, {
    headers: { "x-api-key": keyBKey },
  }).categories,
  keyACollections: treaty(collectionRouter, {
    headers: { "x-api-key": keyAKey },
  }).collections,
  keyBCollections: treaty(collectionRouter, {
    headers: { "x-api-key": keyBKey },
  }).collections,
  keyADiscounts: treaty(discountRouter, {
    headers: { "x-api-key": keyAKey },
  }).discounts,
  keyBDiscounts: treaty(discountRouter, {
    headers: { "x-api-key": keyBKey },
  }).discounts,
  keyALocations: treaty(locationRouter, {
    headers: { "x-api-key": keyAKey },
  }).locations,
  keyBLocations: treaty(locationRouter, {
    headers: { "x-api-key": keyBKey },
  }).locations,
  keyAPools: treaty(stockPoolRouter, {
    headers: { "x-api-key": keyAKey },
  })["stock-pools"],
  keyBPools: treaty(stockPoolRouter, {
    headers: { "x-api-key": keyBKey },
  })["stock-pools"],
  keyAInventories: treaty(inventoryRouter, {
    headers: { "x-api-key": keyAKey },
  }).inventories,
  keyBInventories: treaty(inventoryRouter, {
    headers: { "x-api-key": keyBKey },
  }).inventories,
  keyAStores: treaty(storeRouter, {
    headers: { "x-api-key": keyAKey },
  }).stores,
  keyBStores: treaty(storeRouter, {
    headers: { "x-api-key": keyBKey },
  }).stores,
});

const makeShopClients = (
  shopFixture: {
    store1Id: string;
    store2Id: string;
    origin1: string;
    origin2: string;
  },
  shopper1: { cookie: string },
  shopper2: { cookie: string },
  cartShopper: { cookie: string },
) => ({
  cartStore1Shopper1: treaty(cartRouter, {
    headers: {
      cookie: shopper1.cookie,
      [PUBLIC_ORIGIN_HEADER]: shopFixture.origin1,
    },
  })
    .stores({ storeId: shopFixture.store1Id })
    .cart,
  cartStore2Shopper1: treaty(cartRouter, {
    headers: {
      cookie: shopper1.cookie,
      [PUBLIC_ORIGIN_HEADER]: shopFixture.origin1,
    },
  })
    .stores({ storeId: shopFixture.store2Id })
    .cart,
  cartStore1Shopper2: treaty(cartRouter, {
    headers: {
      cookie: shopper2.cookie,
      [PUBLIC_ORIGIN_HEADER]: shopFixture.origin2,
    },
  })
    .stores({ storeId: shopFixture.store1Id })
    .cart,
  cartStore2Shopper2: treaty(cartRouter, {
    headers: {
      cookie: shopper2.cookie,
      [PUBLIC_ORIGIN_HEADER]: shopFixture.origin2,
    },
  })
    .stores({ storeId: shopFixture.store2Id })
    .cart,
  foreignCart: treaty(cartRouter, {
    headers: {
      cookie: cartShopper.cookie,
      [PUBLIC_ORIGIN_HEADER]: shopOrigin,
    },
  })
    .stores({ storeId: spiceWorldStoreId })
    .cart,
  ordersStore1: treaty(ordersRouter, {
    headers: {
      cookie: shopper1.cookie,
      [PUBLIC_ORIGIN_HEADER]: shopFixture.origin1,
    },
  }).orders,
  ordersStore2: treaty(ordersRouter, {
    headers: {
      cookie: shopper2.cookie,
      [PUBLIC_ORIGIN_HEADER]: shopFixture.origin2,
    },
  }).orders,
  ordersShopper1InStore2: treaty(ordersRouter, {
    headers: {
      cookie: shopper1.cookie,
      [PUBLIC_ORIGIN_HEADER]: shopFixture.origin2,
    },
  }).orders,
  ordersShopper2InStore1: treaty(ordersRouter, {
    headers: {
      cookie: shopper2.cookie,
      [PUBLIC_ORIGIN_HEADER]: shopFixture.origin1,
    },
  }).orders,
});

type Clients = ReturnType<typeof makeClients> & ReturnType<typeof makeShopClients>;
type DiscountClient = ReturnType<typeof makeClients>["discountsA"];

const openTrial = async (base: Ready, suffix: string, trialNumber: number) => {
  const localeCode =
    OTHER_LOCALES[trialNumber % OTHER_LOCALES.length] ?? "de";
  const attackCode = `ATK${suffix.toUpperCase()}1`;
  const attackCreateCode = `CRS${suffix.toUpperCase()}1`;
  const translateA = `de a ${suffix}`;
  const translateB = `de b ${suffix}`;
  const translateB2 = `de bee ${suffix}`;
  const raceHandlesA: [string, string] = [
    `ca-${suffix}-ra`,
    `ca-${suffix}-rb`,
  ];
  const raceHandlesB: [string, string] = [
    `cb-${suffix}-ra`,
    `cb-${suffix}-rb`,
  ];
  const headersA = { headers: { cookie: base.memberA.cookie } };
  const headersB = { headers: { cookie: base.memberB.cookie } };
  const shopHeaders = { headers: { cookie: base.shopMemberCookie } };
  const [trialKeyA, trialKeyB] = await Promise.all([
    makeKey(base.memberA.cookie, `key a ${suffix}`),
    makeKey(base.memberB.cookie, `key b ${suffix}`),
  ]);
  const baseClients = makeClients(
    headersA,
    headersB,
    shopHeaders,
    trialKeyA.key,
    trialKeyB.key,
  );
  const clients = baseClients;

  const createDiscount = async (
    client: { discounts: DiscountClient },
    key: "a" | "b",
  ) => {
    const name = `disc ${key} ${suffix}`;
    const code1 = `D${key.toUpperCase()}${suffix.toUpperCase()}1`;
    const code2 = `D${key.toUpperCase()}${suffix.toUpperCase()}2`;
    const created = await client.discounts.post({
      ...discountRule(10),
      translations: named(name),
      codes: { code: code1 },
    });
    if (created.error || !created.data) {
      throw new Error(
        `discount ${key} create: ${JSON.stringify(created.error)}`,
      );
    }
    const added = await client
      .discounts({ id: created.data.id })
      .codes.post({ code: code2 });
    if (added.error || !added.data) {
      throw new Error(
        `discount ${key} code add: ${JSON.stringify(added.error)}`,
      );
    }
    const first = created.data.codes.find((c) => c.code === code1);
    const second = added.data.codes.find((c) => c.code === code2);
    if (!(first && second)) {
      throw new Error(`discount ${key} missing created codes`);
    }
    return {
      discount: created.data,
      name,
      code1,
      code1Id: first.id,
      code2,
      code2Id: second.id,
    };
  };
  const createParty = async (
    key: "a" | "b",
    cookie: string,
    organizationId: string,
    keyId: string,
  ) => {
    const headers = { headers: { cookie } };
    const discounts = treaty(discountRouter, headers).discounts;
    const collections = treaty(collectionRouter, headers).collections;
    const locations = treaty(locationRouter, headers).locations;
    const pools = treaty(stockPoolRouter, headers)["stock-pools"];
    const inventories = treaty(inventoryRouter, headers).inventories;
    const stores = treaty(storeRouter, headers).stores;
    const locales = treaty(localeRouter, headers).locales;
    const [discountInfo, existingLocations, productRow, category, collection] =
      await Promise.all([
        createDiscount({ discounts }, key),
        locations.get(),
        createTestProducts(testDb, 1, "PUBLISHED", organizationId),
        createTestCategory({
          testDb,
          organizationId,
          name: `c${key}t ${suffix}`,
        }),
        collections.post({
          handle: `c${key}-${suffix}`,
          translations: named(`coll ${key} ${suffix}`),
        }),
      ]);
    const mainLocation = existingLocations.data?.[0];
    if (!(mainLocation && productRow[0] ) || collection.error || !collection.data) {
      throw new Error(`party ${key} base fixtures missing`);
    }
    const [locationRes, storeRes, localeRes] = await Promise.all([
      locations.post({ name: `loc ${key} ${suffix}` }),
      stores.post({
        name: `store ${key} ${suffix}`,
        handle: `s${key}-${suffix}`,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
      }),
      locales.post({ code: localeCode }),
    ]);
    if (
      locationRes.error ||
      !locationRes.data ||
      storeRes.error ||
      !storeRes.data ||
      !(
        localeRes.status === 201 ||
        (localeRes.status === 409 &&
          errorCode(localeRes.error) === "LOCALE_ALREADY_EXISTS")
      )
    ) {
      throw new Error(
        `party ${key} second fixtures failed: ${JSON.stringify([
          locationRes.error,
          storeRes.error,
          localeRes.status,
        ])}`,
      );
    }
    const [poolRes, inventoryRes] = await Promise.all([
      pools.post({
        name: `pool ${key} ${suffix}`,
        locations: [locationRes.data.id],
      }),
      inventories.post({
        name: `inv ${key} ${suffix}`,
        dimension: "COUNT",
        quantity: 10,
        lowStockAt: 0,
        locationId: locationRes.data.id,
      }),
    ]);
    if (poolRes.error || !poolRes.data || inventoryRes.error || !inventoryRes.data) {
      throw new Error(
        `party ${key} pool/inventory failed: ${JSON.stringify([
          poolRes.error,
          inventoryRes.error,
        ])}`,
      );
    }
    const [storeRow] = await testDb.db
      .select({ priceListId: storeTable.priceListId })
      .from(storeTable)
      .where(eq(storeTable.id, storeRes.data.id));
    if (!storeRow) {
      throw new Error(`party ${key} store row missing`);
    }
    const resources: PartyResources = {
      discountId: discountInfo.discount.id,
      discountName: discountInfo.name,
      code1Id: discountInfo.code1Id,
      code1: discountInfo.code1,
      code2Id: discountInfo.code2Id,
      code2: discountInfo.code2,
      productId: productRow[0].id,
      productVersion: productRow[0].version,
      productStatus: productRow[0].status,
      categoryId: category.id,
      categoryName: `c${key}t ${suffix}`,
      collectionId: collection.data.id,
      collectionHandle: `c${key}-${suffix}`,
      localeCode,
      mainLocationId: mainLocation.id,
      locationId: locationRes.data.id,
      locationName: locationRes.data.name,
      orgId: organizationId,
      poolId: poolRes.data.id,
      poolName: poolRes.data.name,
      inventoryId: inventoryRes.data.id,
      inventoryName: inventoryRes.data.name,
      storeId: storeRes.data.id,
      storeName: storeRes.data.name,
      storeHandle: storeRes.data.handle,
      keyId,
    };
    return {
      resources,
      initial: {
        discountVersion: discountInfo.discount.version as number,
        discountValue: discountInfo.discount.value as number,
        discountCodes: [
          { id: discountInfo.code1Id, code: discountInfo.code1 },
          { id: discountInfo.code2Id, code: discountInfo.code2 },
        ].sort((left, right) => left.code.localeCompare(right.code)),
        collectionVersion: collection.data.version as number,
        collectionHandle: collection.data.handle as string,
        categoryVersion: category.version as number,
        categoryName: `c${key}t ${suffix}`,
        inventoryQty: inventoryRes.data.quantity as number,
        locationName: locationRes.data.name as string,
        poolName: poolRes.data.name as string,
        poolLocations: poolRes.data.locations as string[],
        store: storeView(storeRes.data, storeRow.priceListId),
        productVersion: productRow[0].version as number,
        productStatus: productRow[0].status as string,
      },
    };
  };

  const shopSetup = async () => {
    const [principalRes, p1, p2, shopLocRes, shopStore1Res, shopStore2Res] =
      await Promise.all([
        clients.shopLocations.get(),
        createTestVariant(testDb, { price: 1000, stock: 10 }),
        createTestVariant(testDb, { price: 1200, stock: 10 }),
        clients.shopLocations.post({ name: `sloc ${suffix}` }),
        clients.shopStores.post({
          name: `Shop1 ${suffix}`,
          handle: `s1-${suffix}`,
          locales: [LOCALE],
          defaultLocale: LOCALE,
          currency: "EUR",
          prices: { shareWith: spiceWorldStoreId },
        }),
        clients.shopStores.post({
          name: `Shop2 ${suffix}`,
          handle: `s2-${suffix}`,
          locales: [LOCALE],
          defaultLocale: LOCALE,
          currency: "EUR",
          prices: { shareWith: spiceWorldStoreId },
          assortment: "SELECTED",
        }),
      ]);
    const principal = principalRes.data?.[0];
    if (
      !principal ||
      shopLocRes.error ||
      !shopLocRes.data ||
      shopStore1Res.error ||
      !shopStore1Res.data ||
      shopStore2Res.error ||
      !shopStore2Res.data
    ) {
      throw new Error(
        `shop base fixtures failed: ${JSON.stringify([
          principalRes.error,
          shopLocRes.error,
          shopStore1Res.error,
          shopStore2Res.error,
        ])}`,
      );
    }
    const poolRes = await clients.shopPools.post({
      name: `spool ${suffix}`,
      locations: [shopLocRes.data.id],
    });
    if (poolRes.error || !poolRes.data) {
      throw new Error(`shop pool failed: ${JSON.stringify(poolRes.error)}`);
    }
    const transferRes = await clients
      .shopInventories({ id: p2.inventoryId })
      .transfers.post({
        from: principal.id,
        to: shopLocRes.data.id,
        quantity: 4,
      });
    if (transferRes.error) {
      throw new Error(`shop transfer failed: ${JSON.stringify(transferRes.error)}`);
    }
    const patchRes = await clients
      .shopStores({ storeId: shopStore2Res.data.id })
      .patch({
        products: { add: [p2.productId] },
        stockPoolId: poolRes.data.id,
      });
    if (patchRes.error) {
      throw new Error(`shop store2 patch failed: ${JSON.stringify(patchRes.error)}`);
    }
    const host1 = `${shopStore1Res.data.handle}.example.com`;
    const host2 = `${shopStore2Res.data.handle}.example.com`;
    await Promise.all([
      serveDomains(testDb, shopStore1Res.data.id, { add: [host1] }),
      serveDomains(testDb, shopStore2Res.data.id, { add: [host2] }),
    ]);
    return {
      p1ProductId: p1.productId,
      p1VariantId: p1.id,
      p1InventoryId: p1.inventoryId,
      p2ProductId: p2.productId,
      p2VariantId: p2.id,
      p2InventoryId: p2.inventoryId,
      shopLocationId: shopLocRes.data.id,
      shopPoolId: poolRes.data.id,
      principalLocationId: principal.id,
      store1Id: shopStore1Res.data.id,
      store2Id: shopStore2Res.data.id,
      origin1: originOf(host1),
      origin2: originOf(host2),
    };
  };

  const partyA = createParty(
    "a",
    base.memberA.cookie,
    base.orgA,
    trialKeyA.id,
  );
  const partyB = createParty(
    "b",
    base.memberB.cookie,
    base.orgB,
    trialKeyB.id,
  );
  const shop = shopSetup();
  const [a, b, shopRes] = await Promise.all([partyA, partyB, shop]);
  const shopFixture = shopRes;
  const pickShopper = (offset: number) => {
    const shopper =
      base.shoppers[(trialNumber + offset) % base.shoppers.length];
    if (!shopper) {
      throw new Error("missing shopper fixture");
    }
    return shopper;
  };
  const shopper1 = pickShopper(0);
  const shopper2 = pickShopper(1);
  const cartShopper = pickShopper(2);
  const shopClients = makeShopClients(shopFixture, shopper1, shopper2, cartShopper);

  const initial: Initial = {
    aDiscountVersion: a.initial.discountVersion,
    bDiscountVersion: b.initial.discountVersion,
    aDiscountValue: a.initial.discountValue,
    bDiscountValue: b.initial.discountValue,
    aDiscountCodes: a.initial.discountCodes,
    bDiscountCodes: b.initial.discountCodes,
    aCollectionVersion: a.initial.collectionVersion,
    bCollectionVersion: b.initial.collectionVersion,
    aCollectionHandle: a.initial.collectionHandle,
    bCollectionHandle: b.initial.collectionHandle,
    aCategoryVersion: a.initial.categoryVersion,
    bCategoryVersion: b.initial.categoryVersion,
    aCategoryName: a.initial.categoryName,
    bCategoryName: b.initial.categoryName,
    aInventoryQty: a.initial.inventoryQty,
    bInventoryQty: b.initial.inventoryQty,
    aLocationName: a.initial.locationName,
    bLocationName: b.initial.locationName,
    aPoolName: a.initial.poolName,
    bPoolName: b.initial.poolName,
    aPoolLocations: a.initial.poolLocations,
    bPoolLocations: b.initial.poolLocations,
    aStore: a.initial.store,
    bStore: b.initial.store,
    aProductVersion: a.initial.productVersion,
    bProductVersion: b.initial.productVersion,
    aProductStatus: a.initial.productStatus,
    bProductStatus: b.initial.productStatus,
    p1ProductId: shopFixture.p1ProductId,
    p1VariantId: shopFixture.p1VariantId,
    p2ProductId: shopFixture.p2ProductId,
    p2VariantId: shopFixture.p2VariantId,
    p2InventoryId: shopFixture.p2InventoryId,
    principalLocationId: shopFixture.principalLocationId,
    shopLocationId: shopFixture.shopLocationId,
    store1Id: shopFixture.store1Id,
    store2Id: shopFixture.store2Id,
  };
  const accepted: Accepted = {
    aDiscountBumps: 0,
    bDiscountBumps: 0,
    aDiscountValue: initial.aDiscountValue,
    bDiscountValue: initial.bDiscountValue,
    aCollectionBumps: 0,
    bCollectionBumps: 0,
    aCollectionHandle: initial.aCollectionHandle,
    bCollectionHandle: initial.bCollectionHandle,
    aInventoryDelta: 0,
    bInventoryDelta: 0,
    aCategoryBumps: 0,
    bCategoryBumps: 0,
    aTranslationName: null,
    bTranslationName: null,
    aLocaleDeleted: false,
    checkoutStore1: 0,
    checkoutStore2: 0,
    shopCartDone: false,
  };
  const failures: Record<FailureKey, string[]> = {
    discounts: [],
    locations: [],
    stores: [],
    locales: [],
    apiKeys: [],
    carts: [],
  };
  return {
    suffix,
    localeCode,
    attackCode,
    attackCreateCode,
    translateA,
    translateB,
    translateB2,
    raceHandlesA,
    raceHandlesB,
    resources: {
      a: a.resources,
      b: b.resources,
      shop: {
        p1ProductId: shopFixture.p1ProductId,
        p1VariantId: shopFixture.p1VariantId,
        p1InventoryId: shopFixture.p1InventoryId,
        p2ProductId: shopFixture.p2ProductId,
        p2VariantId: shopFixture.p2VariantId,
        p2InventoryId: shopFixture.p2InventoryId,
        shopLocationId: shopFixture.shopLocationId,
        shopPoolId: shopFixture.shopPoolId,
        principalLocationId: shopFixture.principalLocationId,
        store1Id: shopFixture.store1Id,
        store2Id: shopFixture.store2Id,
        origin1: shopFixture.origin1,
        origin2: shopFixture.origin2,
      },
      cartShopperUserId: cartShopper.userId,
    },
    initial,
    accepted,
    counts: {},
    started: {},
    failures,
    shopOrders: { store1OrderId: null, store2OrderId: null },
    clients: { ...baseClients, ...shopClients },
  };
};

let trialSequence = 0;

const lettersOf = (value: number) => {
  let n = value;
  let letters = "";
  do {
    letters = String.fromCharCode(97 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
};
const suffixOf = (seed: bigint) => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  let rest = seed < 0n ? -seed : seed;
  let suffix = "";
  for (let index = 0; index < 12; index += 1) {
    suffix += alphabet[Number(rest % 26n)];
    rest /= 26n;
  }
  return suffix;
};

type Act =
  | { op: "discOwnRaceA"; version: number; value: number }
  | { op: "discOwnRaceB"; version: number; value: number }
  | { op: "discAttackOnA" }
  | { op: "discAttackOnB" }
  | { op: "inventoryOwnRaceA" }
  | { op: "inventoryOwnRaceB" }
  | { op: "locationsAttackOnA" }
  | { op: "locationsAttackOnB" }
  | { op: "collectionOwnRaceA"; version: number }
  | { op: "collectionOwnRaceB"; version: number }
  | { op: "storesAttackOnA"; selfCollectionVersion: number }
  | { op: "storesAttackOnB"; selfCollectionVersion: number }
  | { op: "localeCreateTranslationA"; version: number }
  | { op: "localeCreateTranslationB"; version: number }
  | { op: "localeDeleteA" }
  | { op: "localeEditTranslationB"; version: number }
  | { op: "apiKeyAttackOnA" }
  | { op: "apiKeyAttackOnB" }
  | { op: "localeCrossAttackOnA" }
  | { op: "cartForeignDiscountUse" }
  | { op: "shopProductsAndCart" }
  | { op: "shopStockPoolsAvailability" }
  | { op: "shopCheckoutStore1" }
  | { op: "shopCheckoutStore2" }
  | { op: "shopCrossOrderRead" }
  | { op: "shopOrderLists" }
  | { op: "discRacesBoth"; versionA: number; versionB: number }
  | { op: "discAttacksBoth" }
  | { op: "inventoryRacesBoth" }
  | { op: "locationsAttacksBoth" }
  | { op: "collectionRacesBoth"; versionA: number; versionB: number }
  | { op: "localeCreateBoth"; versionA: number; versionB: number }
  | { op: "storesAttacksBoth"; versionA: number; versionB: number }
  | { op: "localeOpsBoth"; versionB: number }
  | { op: "apiKeyAttacksBoth" }
  | { op: "shopCheckoutAndOrders" };


interface Reply {
  op: string;
}

const failOf =
  (trial: Trial) =>
  (key: FailureKey, name: string, detail: string) => {
    trial.failures[key].push(`${name}:${detail}`);
  };

const checkStatus = (
  _trial: Trial,
  fail: ReturnType<typeof failOf>,
  key: FailureKey,
  name: string,
  res: { status: number; error: unknown },
  expectedStatus: number,
  expectedCode?: string,
) => {
  if (
    res.status !== expectedStatus ||
    (expectedCode !== undefined && errorCode(res.error) !== expectedCode)
  ) {
    fail(
      key,
      name,
      `status=${res.status} expected=${expectedStatus} code=${errorCode(res.error) ?? ""} expectedCode=${expectedCode ?? ""}`,
    );
  }
};

const checkProblem = (
  _trial: Trial,
  fail: ReturnType<typeof failOf>,
  key: FailureKey,
  name: string,
  res: { status: number; error: unknown },
  code: string,
  field: string,
  ids: string[],
) => {
  const ok =
    res.status === 422 &&
    errorCode(res.error) === "PATCH_REJECTED" &&
    problemList(res.error).some(
      (problem) =>
        problem.code === code &&
        problem.field === field &&
        Array.isArray(problem.ids) &&
        ids.every((id) => (problem.ids as unknown[]).includes(id)),
    );
  if (!ok) {
    fail(key, name, `status=${res.status} error=${JSON.stringify(errorValue(res.error))}`);
  }
};

const raceDiscount = async (
  trial: Trial,
  which: "a" | "b",
  action:
    | { op: "discOwnRaceA"; version: number; value: number }
    | { op: "discOwnRaceB"; version: number; value: number },
) => {
  const fail = failOf(trial);
  const client =
    which === "a" ? trial.clients.discountsA : trial.clients.discountsB;
  const id =
    which === "a"
      ? trial.resources.a.discountId
      : trial.resources.b.discountId;
  const values = [action.value, action.value + 1];
  const results = await Promise.all(
    values.map((value) =>
      client({ id }).patch(discountPatch(value), {
        headers: { "x-version": action.version },
      }),
    ),
  );
  const outcomes = results.map((res, index) => ({
    res,
    value: values[index] as number,
  }));
  const ok = outcomes.filter(({ res }) => res.status === 200);
  const conflicts = outcomes.filter(({ res }) => res.status === 409);
  const others = outcomes.filter(
    ({ res }) => res.status !== 200 && res.status !== 409,
  );
  if (others.length > 0) {
    fail(
      "discounts",
      `${which}-discount-race-status`,
      others.map(({ res }) => res.status).join(","),
    );
  }
  if (ok.length !== 1 || conflicts.length !== 1) {
    fail(
      "discounts",
      `${which}-discount-race-single-winner`,
      `ok=${ok.length} conflicts=${conflicts.length}`,
    );
  }
  const winner = ok[0];
  if (winner) {
    const { res, value } = winner;
    if (res.data?.version !== action.version + 1) {
      fail(
        "discounts",
        `${which}-discount-version-bumped-once`,
        `${res.data?.version} != ${action.version + 1}`,
      );
    }
    if (res.data?.value !== value) {
      fail(
        "discounts",
        `${which}-discount-value-applied`,
        `${res.data?.value} != ${value}`,
      );
    }
    if (which === "a") {
      trial.accepted.aDiscountBumps += 1;
      trial.accepted.aDiscountValue = value;
    } else {
      trial.accepted.bDiscountBumps += 1;
      trial.accepted.bDiscountValue = value;
    }
  }
  for (const { res } of conflicts) {
    const value = errorValue(res.error);
    if (value.code !== "VERSION_CONFLICT" || value.version !== action.version + 1) {
      fail(
        "discounts",
        `${which}-discount-conflict-current-version`,
        `code=${String(value.code)} version=${String(value.version)}`,
      );
    }
  }
};

const attackDiscounts = async (trial: Trial, attacker: "a" | "b") => {
  const fail = failOf(trial);
  const targetKey = attacker === "a" ? "b" : "a";
  const target =
    targetKey === "a" ? trial.resources.a : trial.resources.b;
  const attClient =
    attacker === "a" ? trial.clients.discountsA : trial.clients.discountsB;
  const [
    getRes,
    patchRes,
    deleteRes,
    codesRes,
    addCodeRes,
    deleteCodeRes,
    listRes,
    crossCreateRes,
  ] = await Promise.all([
    attClient({ id: target.discountId }).get(),
    attClient({ id: target.discountId }).patch(discountPatch(50), {
      headers: { "x-version": 1 },
    }),
    attClient({ id: target.discountId }).delete(),
    attClient({ id: target.discountId }).codes.get({ query: {} }),
    attClient({ id: target.discountId }).codes.post({ code: trial.attackCode }),
    attClient({ id: target.discountId })
      .codes({ codeId: target.code1Id })
      .delete(),
    attClient.get({ query: { q: target.discountName } }),
    attClient.post({
      ...discountPatch(10),
      appliesTo: "ITEMS",
      targets: [{ productId: target.productId }],
      translations: named(`cross ${trial.suffix}`),
      codes: { code: trial.attackCreateCode },
    }),
  ]);
  const tag = attacker === "a" ? "b" : "a";
  checkStatus(trial, fail, "discounts", `disc-${tag}-get-404`, getRes, 404, "DISCOUNT_NOT_FOUND");
  checkStatus(trial, fail, "discounts", `disc-${tag}-patch-404`, patchRes, 404, "DISCOUNT_NOT_FOUND");
  checkStatus(trial, fail, "discounts", `disc-${tag}-delete-404`, deleteRes, 404, "DISCOUNT_NOT_FOUND");
  checkStatus(trial, fail, "discounts", `disc-${tag}-codes-404`, codesRes, 404, "DISCOUNT_NOT_FOUND");
  checkStatus(trial, fail, "discounts", `disc-${tag}-add-code-404`, addCodeRes, 404, "DISCOUNT_NOT_FOUND");
  checkStatus(trial, fail, "discounts", `disc-${tag}-delete-code-404`, deleteCodeRes, 404, "DISCOUNT_CODE_NOT_FOUND");
  checkStatus(trial, fail, "discounts", `disc-${tag}-list-empty`, listRes, 200);
  if ((listRes.data ?? []).length !== 0) {
    fail(
      "discounts",
      `disc-${tag}-list-leaked`,
      JSON.stringify((listRes.data ?? []).map((d) => d.id)),
    );
  }
  checkStatus(trial, fail, "discounts", `disc-${tag}-cross-target-400`, crossCreateRes, 400, "DISCOUNT_TARGET_NOT_FOUND");
};

const raceInventory = async (trial: Trial, which: "a" | "b") => {
  const fail = failOf(trial);
  const client =
    which === "a" ? trial.clients.inventoriesA : trial.clients.inventoriesB;
  const party = which === "a" ? trial.resources.a : trial.resources.b;
  const results = await Promise.all([
    client({ id: party.inventoryId }).patch({
      adjust: 1,
      locationId: party.locationId,
    }),
    client({ id: party.inventoryId }).patch({
      adjust: 1,
      locationId: party.locationId,
    }),
  ]);
  for (const [index, res] of results.entries()) {
    if (res.status !== 200) {
      fail(
        "locations",
        `${which}-inventory-adjust-${index}`,
        `status=${res.status} code=${errorCode(res.error) ?? ""}`,
      );
    } else if (which === "a") {
      trial.accepted.aInventoryDelta += 1;
    } else {
      trial.accepted.bInventoryDelta += 1;
    }
  }
};

const attackLocations = async (trial: Trial, attacker: "a" | "b") => {
  const fail = failOf(trial);
  const targetKey = attacker === "a" ? "b" : "a";
  const target = targetKey === "a" ? trial.resources.a : trial.resources.b;
  const self = attacker === "a" ? trial.resources.a : trial.resources.b;
  const loc =
    attacker === "a" ? trial.clients.locationsA : trial.clients.locationsB;
  const pools =
    attacker === "a" ? trial.clients.poolsA : trial.clients.poolsB;
  const inv =
    attacker === "a" ? trial.clients.inventoriesA : trial.clients.inventoriesB;
  const [
    locGet,
    locPatch,
    locDelete,
    poolGet,
    poolPatch,
    poolDelete,
    invGet,
    invPatchOwnLoc,
    invPatchTargetLoc,
    invDelete,
    invProducts,
    invLevels,
    transferTargetInv,
    transferOwnInv,
    poolPostCross,
    invPostCross,
  ] = await Promise.all([
    loc({ locationId: target.locationId }).get(),
    loc({ locationId: target.locationId }).patch({ name: "Stolen" }),
    loc({ locationId: target.locationId }).delete(),
    pools({ stockPoolId: target.poolId }).get(),
    pools({ stockPoolId: target.poolId }).patch({ name: "Stolen" }),
    pools({ stockPoolId: target.poolId }).delete(),
    inv({ id: target.inventoryId }).get(),
    inv({ id: target.inventoryId }).patch({
      adjust: 1,
      locationId: self.locationId,
    }),
    inv({ id: target.inventoryId }).patch({
      adjust: 1,
      locationId: target.locationId,
    }),
    inv({ id: target.inventoryId }).delete(),
    inv({ id: target.inventoryId }).products.get({ query: {} }),
    inv({ id: target.inventoryId }).levels.get(),
    inv({ id: target.inventoryId }).transfers.post({
      from: self.mainLocationId,
      to: self.locationId,
      quantity: 1,
    }),
    inv({ id: self.inventoryId }).transfers.post({
      from: target.locationId,
      to: self.locationId,
      quantity: 1,
    }),
    pools.post({
      name: `mix ${self.locationName} ${trial.suffix}`,
      locations: [target.locationId],
    }),
    inv.post({
      name: `mixinv ${self.inventoryName} ${trial.suffix}`,
      dimension: "COUNT",
      quantity: 1,
      locationId: target.locationId,
    }),
  ]);
  const tag = targetKey;
  checkStatus(trial, fail, "locations", `loc-${tag}-get-404`, locGet, 404, "LOCATION_NOT_FOUND");
  checkStatus(trial, fail, "locations", `loc-${tag}-patch-404`, locPatch, 404, "LOCATION_NOT_FOUND");
  checkStatus(trial, fail, "locations", `loc-${tag}-delete-404`, locDelete, 404, "LOCATION_NOT_FOUND");
  checkStatus(trial, fail, "locations", `pool-${tag}-get-404`, poolGet, 404, "STOCK_POOL_NOT_FOUND");
  checkStatus(trial, fail, "locations", `pool-${tag}-patch-404`, poolPatch, 404, "STOCK_POOL_NOT_FOUND");
  checkStatus(trial, fail, "locations", `pool-${tag}-delete-404`, poolDelete, 404, "STOCK_POOL_NOT_FOUND");
  checkStatus(trial, fail, "locations", `inv-${tag}-get-404`, invGet, 404, "INVENTORY_NOT_FOUND");
  checkStatus(trial, fail, "locations", `inv-${tag}-patch-own-loc-404`, invPatchOwnLoc, 404, "INVENTORY_NOT_FOUND");
  checkStatus(trial, fail, "locations", `inv-${tag}-patch-target-loc-422`, invPatchTargetLoc, 422, "LOCATION_NOT_FOUND");
  checkStatus(trial, fail, "locations", `inv-${tag}-delete-404`, invDelete, 404, "INVENTORY_NOT_FOUND");
  checkStatus(trial, fail, "locations", `inv-${tag}-products-404`, invProducts, 404, "INVENTORY_NOT_FOUND");
  checkStatus(trial, fail, "locations", `inv-${tag}-levels-404`, invLevels, 404, "INVENTORY_NOT_FOUND");
  checkStatus(trial, fail, "locations", `inv-${tag}-transfer-404`, transferTargetInv, 404, "INVENTORY_NOT_FOUND");
  checkStatus(trial, fail, "locations", `transfer-${tag}-loc-422`, transferOwnInv, 422, "LOCATION_NOT_FOUND");
  checkStatus(trial, fail, "locations", `pool-${tag}-post-cross-422`, poolPostCross, 422, "LOCATION_NOT_FOUND");
  checkStatus(trial, fail, "locations", `inv-${tag}-post-cross-422`, invPostCross, 422, "LOCATION_NOT_FOUND");
};

const raceCollection = async (
  trial: Trial,
  which: "a" | "b",
  action:
    | { op: "collectionOwnRaceA"; version: number }
    | { op: "collectionOwnRaceB"; version: number },
) => {
  const fail = failOf(trial);
  const client =
    which === "a" ? trial.clients.collectionsA : trial.clients.collectionsB;
  const id =
    which === "a"
      ? trial.resources.a.collectionId
      : trial.resources.b.collectionId;
  const handles = which === "a" ? trial.raceHandlesA : trial.raceHandlesB;
  const results = await Promise.all(
    handles.map((handle) =>
      client({ id }).patch(
        { handle },
        { headers: { "x-version": action.version } },
      ),
    ),
  );
  const outcomes = results.map((res, index) => ({
    res,
    handle: handles[index] as string,
  }));
  const ok = outcomes.filter(({ res }) => res.status === 200);
  const conflicts = outcomes.filter(({ res }) => res.status === 409);
  const others = outcomes.filter(
    ({ res }) => res.status !== 200 && res.status !== 409,
  );
  if (others.length > 0) {
    fail(
      "stores",
      `${which}-collection-race-status`,
      others.map(({ res }) => res.status).join(","),
    );
  }
  if (ok.length !== 1 || conflicts.length !== 1) {
    fail(
      "stores",
      `${which}-collection-race-single-winner`,
      `ok=${ok.length} conflicts=${conflicts.length}`,
    );
  }
  const winner = ok[0];
  if (winner) {
    const { res, handle } = winner;
    if (res.data?.version !== action.version + 1) {
      fail(
        "stores",
        `${which}-collection-version-bumped-once`,
        `${res.data?.version} != ${action.version + 1}`,
      );
    }
    if (res.data?.handle !== handle) {
      fail(
        "stores",
        `${which}-collection-handle-applied`,
        `${res.data?.handle} != ${handle}`,
      );
    }
    if (which === "a") {
      trial.accepted.aCollectionBumps += 1;
      trial.accepted.aCollectionHandle = handle;
    } else {
      trial.accepted.bCollectionBumps += 1;
      trial.accepted.bCollectionHandle = handle;
    }
  }
  for (const { res } of conflicts) {
    const value = errorValue(res.error);
    if (value.code !== "VERSION_CONFLICT" || value.version !== action.version + 1) {
      fail(
        "stores",
        `${which}-collection-conflict-current-version`,
        `code=${String(value.code)} version=${String(value.version)}`,
      );
    }
  }
};

const attackStores = async (
  trial: Trial,
  attacker: "a" | "b",
  selfCollectionVersion: number,
) => {
  const fail = failOf(trial);
  const targetKey = attacker === "a" ? "b" : "a";
  const target = targetKey === "a" ? trial.resources.a : trial.resources.b;
  const self = attacker === "a" ? trial.resources.a : trial.resources.b;
  const stores =
    attacker === "a" ? trial.clients.storesA : trial.clients.storesB;
  const collections =
    attacker === "a"
      ? trial.clients.collectionsA
      : trial.clients.collectionsB;
  const [
    storeGet,
    storePatch,
    priceShareCross,
    productAddCross,
    poolCross,
    collectionGet,
    collectionPatch,
    collectionDelete,
    collectionList,
    collectionAddCross,
  ] = await Promise.all([
    stores({ storeId: target.storeId }).get(),
    stores({ storeId: target.storeId }).patch({ name: "Stolen" }),
    stores({ storeId: self.storeId }).patch({
      prices: { shareWith: target.storeId },
    }),
    stores({ storeId: self.storeId }).patch({
      products: { add: [target.productId] },
    }),
    stores({ storeId: self.storeId }).patch({
      stockPoolId: target.poolId,
    }),
    collections({ id: target.collectionId }).get(),
    collections({ id: target.collectionId }).patch(
      { handle: `stolen-${trial.suffix}` },
      { headers: { "x-version": 1 } },
    ),
    collections({ id: target.collectionId }).delete(),
    collections.get(),
    collections({ id: self.collectionId }).patch(
      { products: { add: [target.productId] } },
      { headers: { "x-version": selfCollectionVersion } },
    ),
  ]);
  const tag = targetKey;
  checkStatus(trial, fail, "stores", `store-${tag}-get-404`, storeGet, 404, "STORE_NOT_FOUND");
  checkStatus(trial, fail, "stores", `store-${tag}-patch-404`, storePatch, 404, "STORE_NOT_FOUND");
  checkProblem(trial, fail, "stores", `store-${tag}-price-share-422`, priceShareCross, "STORE_NOT_FOUND", "prices", [target.storeId]);
  checkProblem(trial, fail, "stores", `store-${tag}-product-add-422`, productAddCross, "PRODUCT_NOT_FOUND", "products", [target.productId]);
  checkProblem(trial, fail, "stores", `store-${tag}-pool-422`, poolCross, "STOCK_POOL_NOT_FOUND", "stockPoolId", [target.poolId]);
  checkStatus(trial, fail, "stores", `coll-${tag}-get-404`, collectionGet, 404, "COLLECTION_NOT_FOUND");
  checkStatus(trial, fail, "stores", `coll-${tag}-patch-404`, collectionPatch, 404, "COLLECTION_NOT_FOUND");
  checkStatus(trial, fail, "stores", `coll-${tag}-delete-404`, collectionDelete, 404, "COLLECTION_NOT_FOUND");
  checkStatus(trial, fail, "stores", `coll-${tag}-list`, collectionList, 200);
  const listed = (collectionList.data ?? []).map((c) => c.id);
  if (listed.includes(target.collectionId) || !listed.includes(self.collectionId)) {
    fail(
      "stores",
      `coll-${tag}-list-isolated`,
      JSON.stringify({ includesForeign: listed.includes(target.collectionId), includesOwn: listed.includes(self.collectionId) }),
    );
  }
  const problems = problemList(collectionAddCross.error);
  const found = problems.some(
    (p) =>
      p.code === "COLLECTION_PRODUCT_NOT_FOUND" &&
      p.field === "products" &&
      Array.isArray(p.ids) &&
      (p.ids as unknown[]).includes(target.productId),
  );
  if (
    collectionAddCross.status !== 422 ||
    errorCode(collectionAddCross.error) !== "PATCH_REJECTED" ||
    !found
  ) {
    fail(
      "stores",
      `coll-${tag}-add-own-products-422`,
      `status=${collectionAddCross.status} error=${JSON.stringify(errorValue(collectionAddCross.error))}`,
    );
  }
};

const createTranslation = async (
  trial: Trial,
  which: "a" | "b",
  action:
    | { op: "localeCreateTranslationA"; version: number }
    | { op: "localeCreateTranslationB"; version: number },
) => {
  const fail = failOf(trial);
  const client =
    which === "a" ? trial.clients.categoriesA : trial.clients.categoriesB;
  const categoryId =
    which === "a"
      ? trial.resources.a.categoryId
      : trial.resources.b.categoryId;
  const name = which === "a" ? trial.translateA : trial.translateB;
  const res = await client({ id: categoryId }).patch(
    { translations: { create: [{ locale: trial.localeCode, name }] } },
    { headers: { "x-version": action.version } },
  );
  if (res.status !== 200 || !res.data) {
    fail(
      "locales",
      `${which}-translation-create`,
      `status=${res.status} code=${errorCode(res.error) ?? ""} error=${JSON.stringify(errorValue(res.error))}`,
    );
    return;
  }
  if (res.data.version !== action.version + 1) {
    fail(
      "locales",
      `${which}-translation-create-version`,
      `${res.data.version} != ${action.version + 1}`,
    );
  }
  if (res.data.name?.[trial.localeCode] !== name) {
    fail(
      "locales",
      `${which}-translation-create-name`,
      `${res.data.name?.[trial.localeCode] ?? ""} != ${name}`,
    );
  }
  if (which === "a") {
    trial.accepted.aCategoryBumps += 1;
    trial.accepted.aTranslationName = name;
  } else {
    trial.accepted.bCategoryBumps += 1;
    trial.accepted.bTranslationName = name;
  }
};

const deleteLocaleA = async (trial: Trial) => {
  const fail = failOf(trial);
  const res = await trial.clients.localesA({
    code: trial.localeCode,
  }).delete();
  if (res.status !== 200) {
    fail(
      "locales",
      "a-locale-delete",
      `status=${res.status} code=${errorCode(res.error) ?? ""}`,
    );
    return;
  }
  trial.accepted.aLocaleDeleted = true;
  trial.accepted.aTranslationName = null;
};

const editTranslationB = async (
  trial: Trial,
  action: { op: "localeEditTranslationB"; version: number },
) => {
  const fail = failOf(trial);
  const res = await trial.clients.categoriesB({ id: trial.resources.b.categoryId }).patch(
    {
      translations: {
        update: [{ locale: trial.localeCode, name: trial.translateB2 }],
      },
    },
    { headers: { "x-version": action.version } },
  );
  if (res.status !== 200 || !res.data) {
    fail(
      "locales",
      "b-translation-edit",
      `status=${res.status} code=${errorCode(res.error) ?? ""} error=${JSON.stringify(errorValue(res.error))}`,
    );
    return;
  }
  if (res.data.version !== action.version + 1) {
    fail(
      "locales",
      "b-translation-edit-version",
      `${res.data.version} != ${action.version + 1}`,
    );
  }
  if (res.data.name?.[trial.localeCode] !== trial.translateB2) {
    fail(
      "locales",
      "b-translation-edit-name",
      `${res.data.name?.[trial.localeCode] ?? ""} != ${trial.translateB2}`,
    );
  }
  trial.accepted.bCategoryBumps += 1;
  trial.accepted.bTranslationName = trial.translateB2;
};

const attackWithKey = async (trial: Trial, attacker: "a" | "b") => {
  const fail = failOf(trial);
  const targetKey = attacker === "a" ? "b" : "a";
  const target = targetKey === "a" ? trial.resources.a : trial.resources.b;
  const self = attacker === "a" ? trial.resources.a : trial.resources.b;
  const pre = attacker === "a" ? "A" : "B";
  const products = trial.clients[`key${pre}Products`];
  const categories = trial.clients[`key${pre}Categories`];
  const collections = trial.clients[`key${pre}Collections`];
  const discounts = trial.clients[`key${pre}Discounts`];
  const locations = trial.clients[`key${pre}Locations`];
  const pools = trial.clients[`key${pre}Pools`];
  const inventories = trial.clients[`key${pre}Inventories`];
  const stores = trial.clients[`key${pre}Stores`];
  const targetKeyProducts =
    targetKey === "a" ? trial.clients.keyAProducts : trial.clients.keyBProducts;
  const otherApiKeys =
    attacker === "a" ? trial.clients.apiKeysA : trial.clients.apiKeysB;
  const keyIdToAttack = target.keyId;
  const [
    prodList,
    prodGet,
    prodPatch,
    prodDelete,
    catGet,
    collGet,
    collList,
    discGet,
    discPatch,
    discDelete,
    discList,
    locGet,
    locList,
    poolGet,
    poolList,
    invGet,
    invList,
    storeGet,
    storeList,
    ownKeyList,
    targetKeyList,
    rollCross,
    deleteCross,
  ] = await Promise.all([
    products.get({ query: { locale: LOCALE, ids: [target.productId] } }),
    products({ id: target.productId }).get({ query: { locale: LOCALE } }),
    products({ id: target.productId }).patch(
      { status: "DRAFT" },
      { headers: { "x-version": target.productVersion } },
    ),
    products({ id: target.productId }).delete(),
    categories({ id: target.categoryId }).get(),
    collections({ id: target.collectionId }).get(),
    collections.get(),
    discounts({ id: target.discountId }).get(),
    discounts({ id: target.discountId }).patch(discountPatch(55), {
      headers: { "x-version": 1 },
    }),
    discounts({ id: target.discountId }).delete(),
    discounts.get({ query: { q: target.discountName } }),
    locations({ locationId: target.locationId }).get(),
    locations.get(),
    pools({ stockPoolId: target.poolId }).get(),
    pools.get(),
    inventories({ id: target.inventoryId }).get(),
    inventories.get({ query: { name: target.inventoryName } }),
    stores({ storeId: target.storeId }).get(),
    stores.get(),
    products.get({ query: { locale: LOCALE, ids: [self.productId] } }),
    targetKeyProducts.get({
      query: { locale: LOCALE, ids: [target.productId] },
    }),
    otherApiKeys({ id: keyIdToAttack }).roll.post(),
    otherApiKeys({ id: keyIdToAttack }).delete(),
  ]);
  const tag = targetKey;
  checkStatus(trial, fail, "apiKeys", `key-${tag}-prod-list`, prodList, 200);
  if ((prodList.data ?? []).length !== 0) {
    fail("apiKeys", `key-${tag}-prod-list-leaked`, JSON.stringify((prodList.data ?? []).map((p) => p.id)));
  }
  checkStatus(trial, fail, "apiKeys", `key-${tag}-prod-get-404`, prodGet, 404, "PRODUCT_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-prod-patch-404`, prodPatch, 404, "PRODUCT_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-prod-delete-404`, prodDelete, 404, "PRODUCT_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-cat-get-404`, catGet, 404, "CATEGORY_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-coll-get-404`, collGet, 404, "COLLECTION_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-coll-list`, collList, 200);
  const collIds = (collList.data ?? []).map((c) => c.id);
  if (collIds.includes(target.collectionId) || !collIds.includes(self.collectionId)) {
    fail("apiKeys", `key-${tag}-coll-list-isolated`, JSON.stringify({ foreign: collIds.includes(target.collectionId), own: collIds.includes(self.collectionId) }));
  }
  checkStatus(trial, fail, "apiKeys", `key-${tag}-disc-get-404`, discGet, 404, "DISCOUNT_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-disc-patch-404`, discPatch, 404, "DISCOUNT_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-disc-delete-404`, discDelete, 404, "DISCOUNT_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-disc-list`, discList, 200);
  if ((discList.data ?? []).length !== 0) {
    fail("apiKeys", `key-${tag}-disc-list-leaked`, JSON.stringify((discList.data ?? []).map((d) => d.id)));
  }
  checkStatus(trial, fail, "apiKeys", `key-${tag}-loc-get-404`, locGet, 404, "LOCATION_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-loc-list`, locList, 200);
  if ((locList.data ?? []).some((l) => l.id === target.locationId)) {
    fail("apiKeys", `key-${tag}-loc-list-leaked`, target.locationId);
  }
  checkStatus(trial, fail, "apiKeys", `key-${tag}-pool-get-404`, poolGet, 404, "STOCK_POOL_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-pool-list`, poolList, 200);
  if ((poolList.data ?? []).some((p) => p.id === target.poolId)) {
    fail("apiKeys", `key-${tag}-pool-list-leaked`, target.poolId);
  }
  checkStatus(trial, fail, "apiKeys", `key-${tag}-inv-get-404`, invGet, 404, "INVENTORY_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-inv-list`, invList, 200);
  if ((invList.data ?? []).length !== 0) {
    fail("apiKeys", `key-${tag}-inv-list-leaked`, JSON.stringify((invList.data ?? []).map((i) => i.id)));
  }
  checkStatus(trial, fail, "apiKeys", `key-${tag}-store-get-404`, storeGet, 404, "STORE_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-store-list`, storeList, 200);
  if ((storeList.data ?? []).some((s) => s.id === target.storeId)) {
    fail("apiKeys", `key-${tag}-store-list-leaked`, target.storeId);
  }
  checkStatus(trial, fail, "apiKeys", `key-${tag}-own-key-works`, ownKeyList, 200);
  if (!(ownKeyList.data ?? []).some((p) => p.id === self.productId)) {
    fail("apiKeys", `key-${tag}-own-key-missing`, JSON.stringify((ownKeyList.data ?? []).map((p) => p.id)));
  }
  checkStatus(trial, fail, "apiKeys", `key-${tag}-target-key-valid`, targetKeyList, 200);
  if (!(targetKeyList.data ?? []).some((p) => p.id === target.productId)) {
    fail("apiKeys", `key-${tag}-target-key-missing`, JSON.stringify((targetKeyList.data ?? []).map((p) => p.id)));
  }
  checkStatus(trial, fail, "apiKeys", `key-${tag}-roll-cross-404`, rollCross, 404, "API_KEY_NOT_FOUND");
  checkStatus(trial, fail, "apiKeys", `key-${tag}-delete-cross-404`, deleteCross, 404, "API_KEY_NOT_FOUND");
};

const attackCategoryLocale = async (trial: Trial) => {
  const fail = failOf(trial);
  const res = await trial.clients
    .categoriesB({ id: trial.resources.a.categoryId })
    .patch(
      {
        translations: {
          update: [{ locale: trial.localeCode, name: "stolen" }],
        },
      },
      { headers: { "x-version": 1 } },
    );
  checkStatus(
    trial,
    fail,
    "locales",
    "b-category-on-a-404",
    res,
    404,
    "CATEGORY_NOT_FOUND",
  );
};

const actTrial = async (trial: Trial, action: Act): Promise<Reply> => {
  if (trial.started[action.op]) {
    return { op: action.op };
  }
  trial.started[action.op] = true;
  trial.counts[action.op] = (trial.counts[action.op] ?? 0) + 1;
  const fail = failOf(trial);
  switch (action.op) {
    case "discOwnRaceA":
      await raceDiscount(trial, "a", action);
      return { op: action.op };
    case "discOwnRaceB":
      await raceDiscount(trial, "b", action);
      return { op: action.op };
    case "discAttackOnA":
      await attackDiscounts(trial, "b");
      return { op: action.op };
    case "discAttackOnB":
      await attackDiscounts(trial, "a");
      return { op: action.op };
    case "inventoryOwnRaceA":
      await raceInventory(trial, "a");
      return { op: action.op };
    case "inventoryOwnRaceB":
      await raceInventory(trial, "b");
      return { op: action.op };
    case "locationsAttackOnA":
      await attackLocations(trial, "b");
      return { op: action.op };
    case "locationsAttackOnB":
      await attackLocations(trial, "a");
      return { op: action.op };
    case "collectionOwnRaceA":
      await raceCollection(trial, "a", action);
      return { op: action.op };
    case "collectionOwnRaceB":
      await raceCollection(trial, "b", action);
      return { op: action.op };
    case "storesAttackOnA":
      await attackStores(trial, "b", action.selfCollectionVersion);
      return { op: action.op };
    case "storesAttackOnB":
      await attackStores(trial, "a", action.selfCollectionVersion);
      return { op: action.op };
    case "localeCreateTranslationA":
      await createTranslation(trial, "a", action);
      return { op: action.op };
    case "localeCreateTranslationB":
      await createTranslation(trial, "b", action);
      return { op: action.op };
    case "localeDeleteA":
      await deleteLocaleA(trial);
      return { op: action.op };
    case "localeEditTranslationB":
      await editTranslationB(trial, action);
      return { op: action.op };
    case "apiKeyAttackOnA":
      await attackWithKey(trial, "b");
      return { op: action.op };
    case "apiKeyAttackOnB":
      await attackWithKey(trial, "a");
      return { op: action.op };
    case "localeCrossAttackOnA": {
      const res = await trial.clients
        .categoriesB({ id: trial.resources.a.categoryId })
        .patch(
          {
            translations: {
              update: [{ locale: trial.localeCode, name: "stolen" }],
            },
          },
          { headers: { "x-version": 1 } },
        );
      checkStatus(trial, fail, "locales", "b-category-on-a-404", res, 404, "CATEGORY_NOT_FOUND");
      return { op: action.op };
    }
    case "cartForeignDiscountUse": {
      const shop = trial.resources.shop;
      const results = await Promise.all([
        trial.clients.foreignCart.patch(
          {
            items: { add: [{ variantId: shop.p1VariantId, quantity: 1 }] },
            discountCode: trial.resources.a.code1,
          },
          { query: { locale: LOCALE } },
        ),
        trial.clients.foreignCart.patch(
          {
            items: { add: [{ variantId: shop.p1VariantId, quantity: 1 }] },
            discountCode: trial.resources.b.code1,
          },
          { query: { locale: LOCALE } },
        ),
      ]);
      for (const [index, res] of results.entries()) {
        checkStatus(
          trial,
          fail,
          "carts",
          `foreign-discount-code-${index}-404`,
          res,
          404,
          "DISCOUNT_CODE_NOT_FOUND",
        );
      }
      return { op: action.op };
    }
    case "shopProductsAndCart": {
      const shop = trial.resources.shop;
      const [p1s1, p1s2, p2s1, p2s2] = await Promise.all([
        trial.clients.storefront.stores({ storeId: shop.store1Id }).products({ id: shop.p1ProductId }).get({ query: { locale: LOCALE } }),
        trial.clients.storefront.stores({ storeId: shop.store2Id }).products({ id: shop.p1ProductId }).get({ query: { locale: LOCALE } }),
        trial.clients.storefront.stores({ storeId: shop.store1Id }).products({ id: shop.p2ProductId }).get({ query: { locale: LOCALE } }),
        trial.clients.storefront.stores({ storeId: shop.store2Id }).products({ id: shop.p2ProductId }).get({ query: { locale: LOCALE } }),
      ]);
      checkStatus(trial, fail, "carts", "store1-sees-p1", p1s1, 200);
      checkStatus(trial, fail, "carts", "store2-hides-p1-404", p1s2, 404, "PRODUCT_NOT_FOUND");
      checkStatus(trial, fail, "carts", "store1-sees-p2", p2s1, 200);
      checkStatus(trial, fail, "carts", "store2-sees-p2", p2s2, 200);
      const [addP1Store1, addP1Store2, addP2Store2] = await Promise.all([
        trial.clients.cartStore1Shopper1.patch(
          { items: { add: [{ variantId: shop.p1VariantId, quantity: 1 }] } },
          { query: { locale: LOCALE } },
        ),
        trial.clients.cartStore2Shopper1.patch(
          { items: { add: [{ variantId: shop.p1VariantId, quantity: 1 }] } },
          { query: { locale: LOCALE } },
        ),
        trial.clients.cartStore2Shopper1.patch(
          { items: { add: [{ variantId: shop.p2VariantId, quantity: 1 }] } },
          { query: { locale: LOCALE } },
        ),
      ]);
      checkStatus(trial, fail, "carts", "store1-cart-add-p1", addP1Store1, 200);
      checkStatus(trial, fail, "carts", "store2-cart-add-p1-409", addP1Store2, 409, "VARIANT_NOT_AVAILABLE");
      checkStatus(trial, fail, "carts", "store2-cart-add-p2", addP2Store2, 200);
      trial.accepted.shopCartDone = true;
      return { op: action.op };
    }
    case "shopStockPoolsAvailability": {
      const shop = trial.resources.shop;
      const [short1, short2] = await Promise.all([
        trial.clients.cartStore1Shopper2.patch(
          { items: { add: [{ variantId: shop.p2VariantId, quantity: 7 }] } },
          { query: { locale: LOCALE } },
        ),
        trial.clients.cartStore2Shopper2.patch(
          { items: { add: [{ variantId: shop.p2VariantId, quantity: 7 }] } },
          { query: { locale: LOCALE } },
        ),
      ]);
      for (const [label, res, available] of [
        ["store1", short1, 6],
        ["store2", short2, 4],
      ] as const) {
        if (
          res.status !== 409 ||
          errorCode(res.error) !== "INSUFFICIENT_STOCK" ||
          errorValue(res.error).available !== available
        ) {
          fail(
            "carts",
            `${label}-stock-pool-available`,
            `status=${res.status} code=${errorCode(res.error) ?? ""} available=${String(errorValue(res.error).available)} expected=${available}`,
          );
        }
      }
      return { op: action.op };
    }
    case "shopCheckoutStore1":
    case "shopCheckoutStore2": {
      const shop = trial.resources.shop;
      const isFirst = action.op === "shopCheckoutStore1";
      const res = await (isFirst
        ? trial.clients.ordersStore1
        : trial.clients.ordersStore2
      ).checkout.post({
        items: [{ variantId: shop.p2VariantId, quantity: 2 }],
        shippingAddress,
        locale: LOCALE,
      });
      const expectedStore = isFirst ? shop.store1Id : shop.store2Id;
      if (res.status !== 201 || !res.data?.order) {
        fail(
          "carts",
          `${action.op}-created`,
          `status=${res.status} code=${errorCode(res.error) ?? ""} error=${JSON.stringify(errorValue(res.error))}`,
        );
      } else {
        if (res.data.order.storeId !== expectedStore) {
          fail(
            "carts",
            `${action.op}-store`,
            `${res.data.order.storeId} != ${expectedStore}`,
          );
        }
        if (isFirst) {
          trial.shopOrders.store1OrderId = res.data.order.id;
          trial.accepted.checkoutStore1 += 1;
        } else {
          trial.shopOrders.store2OrderId = res.data.order.id;
          trial.accepted.checkoutStore2 += 1;
        }
      }
      return { op: action.op };
    }
    case "shopCrossOrderRead": {
      const order1 = trial.shopOrders.store1OrderId;
      const order2 = trial.shopOrders.store2OrderId;
      if (!(order1 && order2)) {
        fail("carts", "cross-order-missing-orders", JSON.stringify(trial.shopOrders));
        return { op: action.op };
      }
      const [own1, cross1, cross2, own2] = await Promise.all([
        trial.clients.ordersStore1({ id: order1 }).get(),
        trial.clients.ordersShopper1InStore2({ id: order1 }).get(),
        trial.clients.ordersShopper2InStore1({ id: order2 }).get(),
        trial.clients.ordersStore2({ id: order2 }).get(),
      ]);
      checkStatus(trial, fail, "carts", "store1-own-order-read", own1, 200);
      checkStatus(trial, fail, "carts", "cross-order-read-1-404", cross1, 404, "ORDER_NOT_FOUND");
      checkStatus(trial, fail, "carts", "cross-order-read-2-404", cross2, 404, "ORDER_NOT_FOUND");
      checkStatus(trial, fail, "carts", "store2-own-order-read", own2, 200);
      return { op: action.op };
    }
    case "shopOrderLists": {
      const shop = trial.resources.shop;
      const [list1, list2] = await Promise.all([
        trial.clients.ordersStore1.get({ query: {} }),
        trial.clients.ordersStore2.get({ query: {} }),
      ]);
      checkStatus(trial, fail, "carts", "store1-order-list", list1, 200);
      checkStatus(trial, fail, "carts", "store2-order-list", list2, 200);
      const rows1 = list1.data ?? [];
      const rows2 = list2.data ?? [];
      if (
        rows1.length !== trial.accepted.checkoutStore1 ||
        rows1.some((row) => row.storeId !== shop.store1Id)
      ) {
        fail(
          "carts",
          "store1-order-list-isolated",
          JSON.stringify({ length: rows1.length, stores: rows1.map((row) => row.storeId) }),
        );
      }
      if (
        rows2.length !== trial.accepted.checkoutStore2 ||
        rows2.some((row) => row.storeId !== shop.store2Id)
      ) {
        fail(
          "carts",
          "store2-order-list-isolated",
          JSON.stringify({ length: rows2.length, stores: rows2.map((row) => row.storeId) }),
        );
      }
      return { op: action.op };
    }
    case "discRacesBoth":
      await Promise.all([
        raceDiscount(trial, "a", {
          op: "discOwnRaceA",
          version: action.versionA,
          value: 21,
        }),
        raceDiscount(trial, "b", {
          op: "discOwnRaceB",
          version: action.versionB,
          value: 25,
        }),
      ]);
      return { op: action.op };
    case "discAttacksBoth":
      await Promise.all([
        attackDiscounts(trial, "b"),
        attackDiscounts(trial, "a"),
      ]);
      return { op: action.op };
    case "inventoryRacesBoth":
      await Promise.all([
        raceInventory(trial, "a"),
        raceInventory(trial, "b"),
      ]);
      return { op: action.op };
    case "locationsAttacksBoth":
      await Promise.all([
        attackLocations(trial, "b"),
        attackLocations(trial, "a"),
      ]);
      return { op: action.op };
    case "collectionRacesBoth":
      await Promise.all([
        raceCollection(trial, "a", {
          op: "collectionOwnRaceA",
          version: action.versionA,
        }),
        raceCollection(trial, "b", {
          op: "collectionOwnRaceB",
          version: action.versionB,
        }),
      ]);
      return { op: action.op };
    case "localeCreateBoth":
      await Promise.all([
        createTranslation(trial, "a", {
          op: "localeCreateTranslationA",
          version: action.versionA,
        }),
        createTranslation(trial, "b", {
          op: "localeCreateTranslationB",
          version: action.versionB,
        }),
      ]);
      return { op: action.op };
    case "storesAttacksBoth":
      await Promise.all([
        attackStores(trial, "b", action.versionB),
        attackStores(trial, "a", action.versionA),
      ]);
      return { op: action.op };
    case "localeOpsBoth":
      await Promise.all([
        deleteLocaleA(trial),
        editTranslationB(trial, {
          op: "localeEditTranslationB",
          version: action.versionB,
        }),
        attackCategoryLocale(trial),
      ]);
      return { op: action.op };
    case "apiKeyAttacksBoth":
      await Promise.all([
        attackWithKey(trial, "b"),
        attackWithKey(trial, "a"),
      ]);
      return { op: action.op };
    case "shopCheckoutAndOrders": {
      const shop = trial.resources.shop;
      const [res1, res2] = await Promise.all([
        trial.clients.ordersStore1.checkout.post({
          items: [{ variantId: shop.p2VariantId, quantity: 2 }],
          shippingAddress,
          locale: LOCALE,
        }),
        trial.clients.ordersStore2.checkout.post({
          items: [{ variantId: shop.p2VariantId, quantity: 2 }],
          shippingAddress,
          locale: LOCALE,
        }),
      ]);
      for (const [isFirst, res, expectedStore] of [
        [true, res1, shop.store1Id],
        [false, res2, shop.store2Id],
      ] as const) {
        const label = isFirst ? "shopCheckoutStore1" : "shopCheckoutStore2";
        if (res.status !== 201 || !res.data?.order) {
          fail(
            "carts",
            `${label}-created`,
            `status=${res.status} code=${errorCode(res.error) ?? ""} error=${JSON.stringify(errorValue(res.error))}`,
          );
        } else {
          if (res.data.order.storeId !== expectedStore) {
            fail(
              "carts",
              `${label}-store`,
              `${res.data.order.storeId} != ${expectedStore}`,
            );
          }
          if (isFirst) {
            trial.shopOrders.store1OrderId = res.data.order.id;
            trial.accepted.checkoutStore1 += 1;
          } else {
            trial.shopOrders.store2OrderId = res.data.order.id;
            trial.accepted.checkoutStore2 += 1;
          }
        }
      }
      const order1 = trial.shopOrders.store1OrderId;
      const order2 = trial.shopOrders.store2OrderId;
      if (!(order1 && order2)) {
        fail(
          "carts",
          "cross-order-missing-orders",
          JSON.stringify(trial.shopOrders),
        );
        return { op: action.op };
      }
      const [own1, cross1, cross2, own2, list1, list2] = await Promise.all([
        trial.clients.ordersStore1({ id: order1 }).get(),
        trial.clients.ordersShopper1InStore2({ id: order1 }).get(),
        trial.clients.ordersShopper2InStore1({ id: order2 }).get(),
        trial.clients.ordersStore2({ id: order2 }).get(),
        trial.clients.ordersStore1.get({ query: {} }),
        trial.clients.ordersStore2.get({ query: {} }),
      ]);
      checkStatus(trial, fail, "carts", "store1-own-order-read", own1, 200);
      checkStatus(trial, fail, "carts", "cross-order-read-1-404", cross1, 404, "ORDER_NOT_FOUND");
      checkStatus(trial, fail, "carts", "cross-order-read-2-404", cross2, 404, "ORDER_NOT_FOUND");
      checkStatus(trial, fail, "carts", "store2-own-order-read", own2, 200);
      checkStatus(trial, fail, "carts", "store1-order-list", list1, 200);
      checkStatus(trial, fail, "carts", "store2-order-list", list2, 200);
      const rows1 = list1.data ?? [];
      const rows2 = list2.data ?? [];
      if (
        rows1.length !== trial.accepted.checkoutStore1 ||
        rows1.some((row: { storeId: string }) => row.storeId !== shop.store1Id)
      ) {
        fail(
          "carts",
          "store1-order-list-isolated",
          JSON.stringify({ length: rows1.length, stores: rows1.map((row: { storeId: string }) => row.storeId) }),
        );
      }
      if (
        rows2.length !== trial.accepted.checkoutStore2 ||
        rows2.some((row: { storeId: string }) => row.storeId !== shop.store2Id)
      ) {
        fail(
          "carts",
          "store2-order-list-isolated",
          JSON.stringify({ length: rows2.length, stores: rows2.map((row: { storeId: string }) => row.storeId) }),
        );
      }
      return { op: action.op };
    }
    default:
      throw new Error(`unhandled action ${JSON.stringify(action)}`);
  }
};

const ROUNDS: Act["op"][][] = [
  ["discRacesBoth", "discAttacksBoth"],
  ["inventoryRacesBoth", "locationsAttacksBoth"],
  ["collectionRacesBoth", "localeCreateBoth"],
  ["storesAttacksBoth", "localeOpsBoth"],
  ["apiKeyAttacksBoth", "cartForeignDiscountUse"],
  ["shopProductsAndCart", "shopStockPoolsAvailability"],
  ["shopCheckoutAndOrders"],
];
const observeTrial = async (trial: Trial) => {
  const db = testDb.db;
  const r = trial.resources;
  const partyA = r.a;
  const partyB = r.b;
  const shop = r.shop;
  const allDone = ROUNDS.every((round) =>
    round.every((op) => (trial.counts[op] ?? 0) >= 1),
  );
  const [
    discountRows,
    codeRows,
    collectionRows,
    collectionLinkRows,
    categoryRows,
    categoryTranslationRows,
    productRows,
    storeRows,
    orgStoreRows,
    storeLocaleRows,
    storeDomainRows,
    storeProductRows,
    attackRows,
    locationRows,
    poolRows,
    poolLocationRows,
    inventoryRows,
    localeRows,
    levelRows,
    cartRows,
    foreignCartRows,
    orderRows,
  ] = await Promise.all([
    db
      .select({
        id: discountTable.id,
        version: discountTable.version,
        value: discountTable.value,
      })
      .from(discountTable)
      .where(inArray(discountTable.id, [partyA.discountId, partyB.discountId])),
    db
      .select({
        id: discountCodeTable.id,
        code: discountCodeTable.code,
        discountId: discountCodeTable.discountId,
      })
      .from(discountCodeTable)
      .where(
        inArray(discountCodeTable.discountId, [
          partyA.discountId,
          partyB.discountId,
        ]),
      ),
    db
      .select({
        id: collectionTable.id,
        version: collectionTable.version,
        handle: collectionTable.handle,
      })
      .from(collectionTable)
      .where(
        inArray(collectionTable.id, [
          partyA.collectionId,
          partyB.collectionId,
        ]),
      ),
    db
      .select({
        collectionId: collectionProductTable.collectionId,
        productId: collectionProductTable.productId,
      })
      .from(collectionProductTable)
      .where(
        inArray(collectionProductTable.collectionId, [
          partyA.collectionId,
          partyB.collectionId,
        ]),
      ),
    db
      .select({ id: categoryTable.id, version: categoryTable.version })
      .from(categoryTable)
      .where(
        inArray(categoryTable.id, [partyA.categoryId, partyB.categoryId]),
      ),
    db
      .select({
        categoryId: categoryTranslationTable.categoryId,
        locale: categoryTranslationTable.locale,
        name: categoryTranslationTable.name,
      })
      .from(categoryTranslationTable)
      .where(
        inArray(categoryTranslationTable.categoryId, [
          partyA.categoryId,
          partyB.categoryId,
        ]),
      ),
    db
      .select({
        id: productTable.id,
        version: productTable.version,
        status: productTable.status,
      })
      .from(productTable)
      .where(inArray(productTable.id, [partyA.productId, partyB.productId])),
    db
      .select({
        id: storeTable.id,
        organizationId: storeTable.organizationId,
        priceListId: storeTable.priceListId,
        name: storeTable.name,
        handle: storeTable.handle,
        assortment: storeTable.assortment,
        stockPoolId: storeTable.stockPoolId,
      })
      .from(storeTable)
      .where(inArray(storeTable.id, [partyA.storeId, partyB.storeId])),
    db
      .select({
        id: storeTable.id,
        priceListId: storeTable.priceListId,
      })
      .from(storeTable)
      .where(inArray(storeTable.organizationId, [partyA.orgId, partyB.orgId])),
    db
      .select({
        storeId: storeLocaleTable.storeId,
        locale: storeLocaleTable.locale,
        isDefault: storeLocaleTable.isDefault,
      })
      .from(storeLocaleTable)
      .where(inArray(storeLocaleTable.storeId, [partyA.storeId, partyB.storeId])),
    db
      .select({
        storeId: storeDomainTable.storeId,
        host: storeDomainTable.host,
      })
      .from(storeDomainTable)
      .where(inArray(storeDomainTable.storeId, [partyA.storeId, partyB.storeId])),
    db
      .select({
        storeId: storeProductTable.storeId,
        productId: storeProductTable.productId,
      })
      .from(storeProductTable)
      .where(inArray(storeProductTable.storeId, [partyA.storeId, partyB.storeId])),
    db
      .select({ id: discountCodeTable.id })
      .from(discountCodeTable)
      .where(
        inArray(discountCodeTable.code, [
          trial.attackCode,
          trial.attackCreateCode,
        ]),
      ),
    db
      .select({
        id: locationTable.id,
        name: locationTable.name,
      })
      .from(locationTable)
      .where(inArray(locationTable.id, [partyA.locationId, partyB.locationId])),
    db
      .select({
        id: stockPoolTable.id,
        name: stockPoolTable.name,
      })
      .from(stockPoolTable)
      .where(inArray(stockPoolTable.id, [partyA.poolId, partyB.poolId])),
    db
      .select({
        stockPoolId: stockPoolLocationTable.stockPoolId,
        locationId: stockPoolLocationTable.locationId,
        priority: stockPoolLocationTable.priority,
      })
      .from(stockPoolLocationTable)
      .where(
        inArray(stockPoolLocationTable.stockPoolId, [
          partyA.poolId,
          partyB.poolId,
        ]),
      ),
    db
      .select({
        id: inventoryTable.id,
        name: inventoryTable.name,
        onHand: inventoryTable.onHand,
        reserved: inventoryTable.reserved,
      })
      .from(inventoryTable)
      .where(
        inArray(inventoryTable.id, [
          partyA.inventoryId,
          partyB.inventoryId,
        ]),
      ),
    db
      .select({
        organizationId: localeTable.organizationId,
        code: localeTable.code,
        enabled: localeTable.enabled,
        isDefault: localeTable.isDefault,
      })
      .from(localeTable)
      .where(
        and(
          inArray(localeTable.organizationId, [partyA.orgId, partyB.orgId]),
          eq(localeTable.code, trial.localeCode),
        ),
      ),
    db
      .select({
        inventoryId: inventoryLevelTable.inventoryId,
        locationId: inventoryLevelTable.locationId,
        onHand: inventoryLevelTable.onHand,
        reserved: inventoryLevelTable.reserved,
      })
      .from(inventoryLevelTable)
      .where(
        inArray(inventoryLevelTable.inventoryId, [
          partyA.inventoryId,
          partyB.inventoryId,
          shop.p2InventoryId,
        ]),
      ),
    db
      .select({
        id: cartItemTable.id,
        storeId: cartItemTable.storeId,
        userId: cartItemTable.userId,
        variantId: cartItemTable.variantId,
        quantity: cartItemTable.quantity,
      })
      .from(cartItemTable)
      .where(inArray(cartItemTable.storeId, [shop.store1Id, shop.store2Id])),
    db
      .select({ id: cartItemTable.id })
      .from(cartItemTable)
      .where(
        and(
          eq(cartItemTable.storeId, spiceWorldStoreId),
          eq(cartItemTable.userId, r.cartShopperUserId),
          eq(cartItemTable.variantId, shop.p1VariantId),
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
      .where(inArray(orderTable.storeId, [shop.store1Id, shop.store2Id])),
  ]);
  const emptyDrifts = {
    listing: [] as string[],
    priceListListing: [] as string[],
    cartKey: [] as string[],
    level: [] as string[],
    reserved: [] as string[],
    allocation: [] as string[],
    discountUsed: [] as string[],
    orderNumber: [] as string[],
  };
  let drifts = emptyDrifts;
  if (allDone) {
    const [
      listing,
      priceList,
      cartKey,
      level,
      reserved,
      allocation,
      discountUsed,
      orderNumber,
    ] = await Promise.all([
      listingDrift(testDb),
      priceListListingDrift(testDb),
      cartKeyDrift(testDb),
      levelDrift(testDb),
      reservedDrift(testDb),
      allocationDrift(testDb),
      discountUsedDrift(testDb),
      orderNumberDrift(testDb),
    ]);
    drifts = {
      listing: listing.map(String),
      priceListListing: priceList.map(String),
      cartKey: cartKey.map(String),
      level: level.map(String),
      reserved: reserved.map(String),
      allocation: allocation.map(String),
      discountUsed: discountUsed.map(String),
      orderNumber: orderNumber.map(String),
    };
  }
  const codeById = Map.groupBy(codeRows, (row) => row.discountId);
  const discountCodes = (rows: typeof codeRows) =>
    rows
      .map(({ id, code }) => ({ id, code }))
      .sort((a, b) => a.code.localeCompare(b.code));
  const discountView = (id: string) => {
    const row = discountRows.find((one) => one.id === id);
    const rows = codeById.get(id) ?? [];
    return {
      version: row?.version ?? -1,
      value: row?.value ?? null,
      codeCount: rows.length,
      codes: discountCodes(rows),
      dbCodeIds: rows.map(({ id: codeId }) => codeId).sort(),
    };
  };
  const productView = (id: string) => {
    const row = productRows.find((one) => one.id === id);
    return { version: row?.version ?? -1, status: row?.status ?? "" };
  };
  const levelsOf = (inventoryId: string) =>
    levelRows
      .filter((row) => row.inventoryId === inventoryId)
      .map(({ locationId, onHand, reserved: reservedQty }) => ({
        locationId,
        onHand,
        reserved: reservedQty,
      }))
      .sort((a, b) => a.locationId.localeCompare(b.locationId));
  const collectionView = (id: string) => {
    const row = collectionRows.find((one) => one.id === id);
    return {
      version: row?.version ?? -1,
      handle: row?.handle ?? "",
      productIds: collectionLinkRows
        .filter((link) => link.collectionId === id)
        .map((link) => link.productId)
        .sort(),
    };
  };
  const categoryView = (id: string) => {
    const row = categoryRows.find((one) => one.id === id);
    const translations = categoryTranslationRows.filter(
      (translation) => translation.categoryId === id,
    );
    const nameOf = (locale: string) =>
      translations.find((translation) => translation.locale === locale)?.name ??
      null;
    return {
      version: row?.version ?? -1,
      fr: nameOf(LOCALE),
      locale: nameOf(trial.localeCode),
    };
  };
  const storeSnap = (id: string) => {
    const row = storeRows.find((one) => one.id === id);
    if (!row) {
      return null;
    }
    const locales = storeLocaleRows
      .filter((locale) => locale.storeId === id)
      .map(({ locale, isDefault }) => ({ code: locale, isDefault }))
      .sort((a, b) => a.code.localeCompare(b.code));
    const domains = storeDomainRows
      .filter((domain) => domain.storeId === id)
      .map((domain) => domain.host)
      .sort();
    const sharesPricesWith = orgStoreRows
      .filter(
        (other) =>
          other.priceListId === row.priceListId && other.id !== row.id,
      )
      .map((other) => other.id)
      .sort();
    return {
      name: row.name,
      handle: row.handle,
      assortment: row.assortment,
      exceptions: storeProductRows.filter((entry) => entry.storeId === id).length,
      stockPoolId: row.stockPoolId,
      sharesPricesWith,
      locales,
      domains,
      priceListId: row.priceListId,
    };
  };
  const localeRowsOf = (orgId: string) =>
    localeRows
      .filter((row) => row.organizationId === orgId)
      .map(({ code, enabled, isDefault }) => ({
        code,
        enabled,
        isDefault,
      }));
  const locationView = (id: string) => {
    const row = locationRows.find((one) => one.id === id);
    return { id: row?.id ?? "", name: row?.name ?? "" };
  };
  const poolView = (id: string) => {
    const row = poolRows.find((one) => one.id === id);
    const locations = poolLocationRows
      .filter((link) => link.stockPoolId === id)
      .sort((a, b) => a.priority - b.priority)
      .map((link) => link.locationId);
    return { id: row?.id ?? "", name: row?.name ?? "", locations };
  };
  const inventoryView = (id: string) => {
    const row = inventoryRows.find((one) => one.id === id);
    return {
      id: row?.id ?? "",
      name: row?.name ?? "",
      quantity: row?.onHand ?? -1,
      reserved: row?.reserved ?? -1,
      levels: levelsOf(id),
    };
  };
  return {
    suffix: trial.suffix,
    locale: trial.localeCode,
    counts: { ...trial.counts },
    failures: {
      discounts: [...trial.failures.discounts],
      locations: [...trial.failures.locations],
      stores: [...trial.failures.stores],
      locales: [...trial.failures.locales],
      apiKeys: [...trial.failures.apiKeys],
      carts: [...trial.failures.carts],
    },
    initial: trial.initial,
    accepted: { ...trial.accepted },
    discounts: {
      a: discountView(partyA.discountId),
      b: discountView(partyB.discountId),
      attackRows: attackRows.length,
    },
    collections: {
      a: collectionView(partyA.collectionId),
      b: collectionView(partyB.collectionId),
    },
    stores: {
      a: storeSnap(partyA.storeId),
      b: storeSnap(partyB.storeId),
    },
    locations: {
      a: locationView(partyA.locationId),
      b: locationView(partyB.locationId),
    },
    pools: {
      a: poolView(partyA.poolId),
      b: poolView(partyB.poolId),
    },
    inventories: {
      a: inventoryView(partyA.inventoryId),
      b: inventoryView(partyB.inventoryId),
    },
    categories: {
      a: categoryView(partyA.categoryId),
      b: categoryView(partyB.categoryId),
    },
    locales: {
      a: localeRowsOf(partyA.orgId),
      b: localeRowsOf(partyB.orgId),
    },
    products: {
      a: productView(partyA.productId),
      b: productView(partyB.productId),
    },
    shop: {
      levels: levelsOf(shop.p2InventoryId),
      carts: cartRows,
      foreignCartLines: foreignCartRows.length,
      orders: orderRows,
    },
    drifts,
  };
};
type Snap = Awaited<ReturnType<typeof observeTrial>>;

const world = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const base = await ensureReady();
    const current = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(current)}`;
    return await openTrial(base, suffix, current);
  },
  act: actTrial,
  observe: observeTrial,
  close: () => {},
});



const makeAct = (op: Act["op"], s: Snap): Act => {
  switch (op) {
    case "discOwnRaceA":
      return { op, version: s.discounts.a.version, value: 21 };
    case "discOwnRaceB":
      return { op, version: s.discounts.b.version, value: 25 };
    case "discAttackOnA":
    case "discAttackOnB":
    case "inventoryOwnRaceA":
    case "inventoryOwnRaceB":
    case "locationsAttackOnA":
    case "locationsAttackOnB":
    case "localeDeleteA":
    case "apiKeyAttackOnA":
    case "apiKeyAttackOnB":
    case "localeCrossAttackOnA":
    case "cartForeignDiscountUse":
    case "shopProductsAndCart":
    case "shopStockPoolsAvailability":
    case "shopCheckoutStore1":
    case "shopCheckoutStore2":
    case "shopCrossOrderRead":
    case "shopOrderLists":
    case "discAttacksBoth":
    case "inventoryRacesBoth":
    case "locationsAttacksBoth":
    case "apiKeyAttacksBoth":
    case "shopCheckoutAndOrders":
      return { op };
    case "collectionOwnRaceA":
      return { op, version: s.collections.a.version };
    case "collectionOwnRaceB":
      return { op, version: s.collections.b.version };
    case "storesAttackOnA":
      return { op, selfCollectionVersion: s.collections.b.version };
    case "storesAttackOnB":
      return { op, selfCollectionVersion: s.collections.a.version };
    case "localeCreateTranslationA":
      return { op, version: s.categories.a.version };
    case "localeCreateTranslationB":
      return { op, version: s.categories.b.version };
    case "localeEditTranslationB":
      return { op, version: s.categories.b.version };
    case "discRacesBoth":
      return {
        op,
        versionA: s.discounts.a.version,
        versionB: s.discounts.b.version,
      };
    case "collectionRacesBoth":
      return {
        op,
        versionA: s.collections.a.version,
        versionB: s.collections.b.version,
      };
    case "localeCreateBoth":
      return {
        op,
        versionA: s.categories.a.version,
        versionB: s.categories.b.version,
      };
    case "storesAttacksBoth":
      return {
        op,
        versionA: s.collections.a.version,
        versionB: s.collections.b.version,
      };
    case "localeOpsBoth":
      return { op, versionB: s.categories.b.version };
  }
};

export default test<Act, {}, { world: typeof world }>({
  id: "isolation-deep-races",
  maxSteps: 16,
  concurrency: 2,
  hosts: { world },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.world;
    const done = (op: string) => s.counts[op] ?? 0;
    for (const round of ROUNDS) {
      const pending = round.filter((op) => done(op) < 1);
      if (pending.length > 0) {
        return pending.map((op) => choice(makeAct(op, s)));
      }
    }
    return [];
  },
  act(w, a) {
    w.hosts.world.send(a);
  },
  check(w) {
    const s = w.snapshots.world;
    assert(
      s.failures.discounts.length === 0,
      "discounts-isolated",
      s.failures.discounts.join("; "),
    );
    assert(
      s.failures.locations.length === 0,
      "locations-isolated",
      s.failures.locations.join("; "),
    );
    assert(
      s.failures.stores.length === 0,
      "stores-collections-isolated",
      s.failures.stores.join("; "),
    );
    assert(
      s.failures.locales.length === 0,
      "locales-isolated",
      s.failures.locales.join("; "),
    );
    assert(
      s.failures.apiKeys.length === 0,
      "api-keys-isolated",
      s.failures.apiKeys.join("; "),
    );
    assert(
      s.failures.carts.length === 0,
      "carts-orders-stores-isolated",
      s.failures.carts.join("; "),
    );
    assert(
      s.discounts.a.version ===
        s.initial.aDiscountVersion + s.accepted.aDiscountBumps,
      "a-discount-version-own-writes-only",
      `${s.discounts.a.version} != ${s.initial.aDiscountVersion} + ${s.accepted.aDiscountBumps}`,
    );
    assert(
      s.discounts.b.version ===
        s.initial.bDiscountVersion + s.accepted.bDiscountBumps,
      "b-discount-version-own-writes-only",
      `${s.discounts.b.version} != ${s.initial.bDiscountVersion} + ${s.accepted.bDiscountBumps}`,
    );
    assert(
      s.discounts.a.value === s.accepted.aDiscountValue,
      "a-discount-value-matches-winner",
      `${String(s.discounts.a.value)} != ${String(s.accepted.aDiscountValue)}`,
    );
    assert(
      s.discounts.b.value === s.accepted.bDiscountValue,
      "b-discount-value-matches-winner",
      `${String(s.discounts.b.value)} != ${String(s.accepted.bDiscountValue)}`,
    );
    assert(
      s.discounts.a.codeCount === 2 && s.discounts.a.dbCodeIds.length === 2,
      "a-discount-codes-untouched",
      `${s.discounts.a.codeCount}/${s.discounts.a.dbCodeIds.length}`,
    );
    assert(
      JSON.stringify(s.discounts.a.codes) ===
        JSON.stringify(s.initial.aDiscountCodes),
      "a-discount-code-ids-untouched",
      JSON.stringify(s.discounts.a.codes),
    );
    assert(
      JSON.stringify(s.discounts.b.codes) ===
        JSON.stringify(s.initial.bDiscountCodes),
      "b-discount-code-ids-untouched",
      JSON.stringify(s.discounts.b.codes),
    );
    assert(
      s.discounts.attackRows === 0,
      "no-cross-tenant-discount-code-rows",
      String(s.discounts.attackRows),
    );
    assert(
      s.collections.a.version ===
        s.initial.aCollectionVersion + s.accepted.aCollectionBumps,
      "a-collection-version-own-writes-only",
      `${s.collections.a.version} != ${s.initial.aCollectionVersion} + ${s.accepted.aCollectionBumps}`,
    );
    assert(
      s.collections.b.version ===
        s.initial.bCollectionVersion + s.accepted.bCollectionBumps,
      "b-collection-version-own-writes-only",
      `${s.collections.b.version} != ${s.initial.bCollectionVersion} + ${s.accepted.bCollectionBumps}`,
    );
    assert(
      s.collections.a.handle === s.accepted.aCollectionHandle,
      "a-collection-handle-matches-winner",
      `${s.collections.a.handle} != ${s.accepted.aCollectionHandle}`,
    );
    assert(
      s.collections.b.handle === s.accepted.bCollectionHandle,
      "b-collection-handle-matches-winner",
      `${s.collections.b.handle} != ${s.accepted.bCollectionHandle}`,
    );
    assert(
      s.collections.a.productIds.length === 0 &&
        s.collections.b.productIds.length === 0,
      "cross-tenant-collection-products-absent",
      JSON.stringify({
        a: s.collections.a.productIds,
        b: s.collections.b.productIds,
      }),
    );
    assert(
      JSON.stringify(s.stores.a) === JSON.stringify(s.initial.aStore),
      "a-store-unchanged",
      JSON.stringify(s.stores.a),
    );
    assert(
      JSON.stringify(s.stores.b) === JSON.stringify(s.initial.bStore),
      "b-store-unchanged",
      JSON.stringify(s.stores.b),
    );
    assert(
      s.locations.a.name === s.initial.aLocationName &&
        s.locations.b.name === s.initial.bLocationName,
      "locations-unchanged",
      `${s.locations.a.name}/${s.locations.b.name}`,
    );
    assert(
      s.pools.a.name === s.initial.aPoolName &&
        JSON.stringify(s.pools.a.locations) ===
          JSON.stringify(s.initial.aPoolLocations),
      "a-pool-unchanged",
      JSON.stringify(s.pools.a),
    );
    assert(
      s.pools.b.name === s.initial.bPoolName &&
        JSON.stringify(s.pools.b.locations) ===
          JSON.stringify(s.initial.bPoolLocations),
      "b-pool-unchanged",
      JSON.stringify(s.pools.b),
    );
    const expectedAInventory =
      s.initial.aInventoryQty + s.accepted.aInventoryDelta;
    const expectedBInventory =
      s.initial.bInventoryQty + s.accepted.bInventoryDelta;
    assert(
      s.inventories.a.quantity === expectedAInventory &&
        s.inventories.a.reserved === 0 &&
        s.inventories.a.levels.length === 1 &&
        s.inventories.a.levels[0]?.locationId === s.initial.aPoolLocations[0] &&
        s.inventories.a.levels[0]?.onHand === expectedAInventory &&
        s.inventories.a.levels[0]?.reserved === 0,
      "a-inventory-levels-exact",
      JSON.stringify(s.inventories.a),
    );
    assert(
      s.inventories.b.quantity === expectedBInventory &&
        s.inventories.b.reserved === 0 &&
        s.inventories.b.levels.length === 1 &&
        s.inventories.b.levels[0]?.locationId === s.initial.bPoolLocations[0] &&
        s.inventories.b.levels[0]?.onHand === expectedBInventory &&
        s.inventories.b.levels[0]?.reserved === 0,
      "b-inventory-levels-exact",
      JSON.stringify(s.inventories.b),
    );
    assert(
      s.categories.a.version ===
        s.initial.aCategoryVersion + s.accepted.aCategoryBumps,
      "a-category-version-own-writes-only",
      `${s.categories.a.version} != ${s.initial.aCategoryVersion} + ${s.accepted.aCategoryBumps}`,
    );
    assert(
      s.categories.b.version ===
        s.initial.bCategoryVersion + s.accepted.bCategoryBumps,
      "b-category-version-own-writes-only",
      `${s.categories.b.version} != ${s.initial.bCategoryVersion} + ${s.accepted.bCategoryBumps}`,
    );
    assert(
      s.categories.a.fr === s.initial.aCategoryName &&
        s.categories.b.fr === s.initial.bCategoryName,
      "category-translations-preserved",
      `${String(s.categories.a.fr)}/${String(s.categories.b.fr)}`,
    );
    assert(
      s.categories.a.locale === s.accepted.aTranslationName,
      "a-locale-translation-state-exact",
      `${String(s.categories.a.locale)} != ${String(s.accepted.aTranslationName)}`,
    );
    assert(
      s.categories.b.locale === s.accepted.bTranslationName,
      "b-locale-translation-state-exact",
      `${String(s.categories.b.locale)} != ${String(s.accepted.bTranslationName)}`,
    );
    const aTrialLocale = s.locales.a.filter(
      (locale) => locale.code === s.locale,
    );
    const bTrialLocale = s.locales.b.filter(
      (locale) => locale.code === s.locale,
    );
    assert(
      aTrialLocale.length === (s.accepted.aLocaleDeleted ? 0 : 1),
      "a-locale-presence-exact",
      JSON.stringify(aTrialLocale),
    );
    assert(
      bTrialLocale.length === 1,
      "b-locale-presence-exact",
      JSON.stringify(bTrialLocale),
    );
    assert(
      s.products.a.version === s.initial.aProductVersion &&
        s.products.a.status === s.initial.aProductStatus,
      "a-product-unchanged",
      JSON.stringify(s.products.a),
    );
    assert(
      s.products.b.version === s.initial.bProductVersion &&
        s.products.b.status === s.initial.bProductStatus,
      "b-product-unchanged",
      JSON.stringify(s.products.b),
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
      s.drifts.allocation.length === 0,
      "allocation-drift-empty",
      s.drifts.allocation.join(","),
    );
    assert(
      s.drifts.discountUsed.length === 0,
      "discount-used-drift-empty",
      s.drifts.discountUsed.join(","),
    );
    assert(
      s.drifts.orderNumber.length === 0,
      "order-number-drift-empty",
      s.drifts.orderNumber.join(","),
    );
    const p2Levels = (locationId: string) =>
      s.shop.levels.find((row) => row.locationId === locationId);
    const principalLevel = p2Levels(s.initial.principalLocationId);
    const shopLevel = p2Levels(s.initial.shopLocationId);
    assert(
      principalLevel?.onHand === 6 &&
        principalLevel?.reserved === 2 * s.accepted.checkoutStore1,
      "store1-pool-level-exact",
      JSON.stringify({ principalLevel, expectedReserved: 2 * s.accepted.checkoutStore1 }),
    );
    assert(
      shopLevel?.onHand === 4 &&
        shopLevel?.reserved === 2 * s.accepted.checkoutStore2,
      "store2-pool-level-exact",
      JSON.stringify({ shopLevel, expectedReserved: 2 * s.accepted.checkoutStore2 }),
    );
    const store1Orders = s.shop.orders.filter(
      (row) => row.storeId === s.initial.store1Id,
    );
    const store2Orders = s.shop.orders.filter(
      (row) => row.storeId === s.initial.store2Id,
    );
    assert(
      store1Orders.length === s.accepted.checkoutStore1 &&
        store1Orders.every((row) => row.number === 1001),
      "store1-orders-exact",
      JSON.stringify(store1Orders),
    );
    assert(
      store2Orders.length === s.accepted.checkoutStore2 &&
        store2Orders.every((row) => row.number === 1001),
      "store2-orders-exact",
      JSON.stringify(store2Orders),
    );
    if (s.accepted.shopCartDone) {
      const store1Carts = s.shop.carts.filter(
        (row) => row.storeId === s.initial.store1Id,
      );
      const store2Carts = s.shop.carts.filter(
        (row) => row.storeId === s.initial.store2Id,
      );
      assert(
        store1Carts.length === 1 &&
          store1Carts[0]?.variantId === s.initial.p1VariantId,
        "store1-cart-line-exact",
        JSON.stringify(store1Carts),
      );
      assert(
        store2Carts.length === 1 &&
          store2Carts[0]?.variantId === s.initial.p2VariantId,
        "store2-cart-line-exact",
        JSON.stringify(store2Carts),
      );
    } else {
      assert(
        s.shop.carts.length === 0,
        "shop-carts-empty-before-writes",
        JSON.stringify(s.shop.carts),
      );
    }
    assert(
      s.shop.foreignCartLines === 0,
      "foreign-discount-cart-empty",
      String(s.shop.foreignCartLines),
    );
  },
});
