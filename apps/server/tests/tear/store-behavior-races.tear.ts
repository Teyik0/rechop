import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { productsRouter } = await import("@rechop/server/modules/products");
const { localeRouter } = await import("@rechop/server/modules/locales");
const { locationRouter, stockPoolRouter } =
  await import("@rechop/server/modules/locations");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { originOf } = await import("@rechop/server/lib/hosts/origins");
const { refreshListing } = await import(
  "@rechop/server/modules/products/helpers/listing"
);
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSession,
  createSessionCookie,
  createTestVariant,
  LOCALE,
  mockStripe,
  randomLowerString,
  shippingAddress,
} = await import("../utils/helper");
const { serveDomains, shopPriceListId } = await import("../utils/stores");
const { spiceWorldPriceListId, spiceWorldStoreId } = await import(
  "../tear/harness"
);
const {
  allocationDrift,
  cartKeyDrift,
  levelDrift,
  listingDrift,
  orderNumberDrift,
  priceListListingDrift,
  reservedDrift,
  unusedPriceListDrift,
} = await import("../utils/drift");
const {
  fulfillmentTable,
  inventoryLevelTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  priceTable,
  productTable,
  productTranslationTable,
  storeProductTable,
} = await import("../../drizzle/schema");
const { and, eq, inArray } = await import("drizzle-orm");

await mockStripe();

const cookie = await createSessionCookie(testDb);
const adminHeaders = { headers: { cookie } };
const adminStores = treaty(storeRouter, adminHeaders);
const adminProducts = treaty(productsRouter, adminHeaders);
const adminLocales = treaty(localeRouter, adminHeaders);
const adminLocations = treaty(locationRouter, adminHeaders);
const adminPools = treaty(stockPoolRouter, adminHeaders)["stock-pools"];
const adminOrders = treaty(ordersRouter, adminHeaders);
const anyoneStores = treaty(storeRouter);
const ENGLISH = "en" as const;

interface Base {
  locBId: string;
  mainLocationId: string;
  poolAId: string;
  poolBId: string;
  shopperCookie: string;
}

async function ready(): Promise<Base> {
  const listed = await adminLocales.locales.get();
  if (listed.error || !listed.data) {
    throw new Error(`locales list failed: ${listed.status}`);
  }
  const english = listed.data.find(({ code }) => code === ENGLISH);
  if (!english) {
    const created = await adminLocales.locales.post({ code: ENGLISH });
    if (created.status !== 201 && created.status !== 409) {
      throw new Error(`locale create failed: ${created.status}`);
    }
  }
  if (!english?.enabled) {
    const enabled = await adminLocales
      .locales({ code: ENGLISH })
      .patch({ enabled: true });
    if (enabled.status !== 200 && enabled.status !== 409) {
      throw new Error(`locale enable failed: ${enabled.status}`);
    }
  }
  const locations = await adminLocations.locations.get();
  if (locations.error || !locations.data?.[0]) {
    throw new Error(`locations failed: ${locations.status}`);
  }
  const mainLocationId = locations.data[0].id;
  const locB = await adminLocations.locations.post({
    name: `Race Loc ${randomLowerString(8)}`,
  });
  if (locB.error || !locB.data) {
    throw new Error(`location create failed: ${locB.status}`);
  }
  const [poolA, poolB] = await Promise.all([
    adminPools.post({
      name: `Race Pool A ${randomLowerString(8)}`,
      locations: [mainLocationId],
    }),
    adminPools.post({
      name: `Race Pool B ${randomLowerString(8)}`,
      locations: [locB.data.id],
    }),
  ]);
  if (poolA.error || !poolA.data || poolB.error || !poolB.data) {
    throw new Error(`pool create failed: ${poolA.status}/${poolB.status}`);
  }
  const shopper = await createSession(testDb, "customer");
  return {
    locBId: locB.data.id,
    mainLocationId,
    poolAId: poolA.data.id,
    poolBId: poolB.data.id,
    shopperCookie: shopper.cookie,
  };
}

let readyPromise: Promise<Base> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

const makeProduct = async ({
  enName,
  stock,
}: {
  enName?: string;
  stock: number;
}) => {
  const variant = await createTestVariant(testDb, { price: 500, stock });
  if (enName) {
    await testDb.db.insert(productTranslationTable).values({
      productId: variant.productId,
      locale: ENGLISH,
      searchConfig: "english",
      name: enName,
      slug: enName.replaceAll(" ", "-"),
      description: "Test product description",
    });
  }
  const [row] = await testDb.db
    .select({ version: productTable.version })
    .from(productTable)
    .where(eq(productTable.id, variant.productId));
  if (!row) {
    throw new Error("product row missing");
  }
  return {
    inventoryId: variant.inventoryId,
    productId: variant.productId,
    variantId: variant.id,
    version: row.version,
  };
};

type Action =
  | { s: "s1"; op: "name" }
  | { s: "s1"; op: "localePool" }
  | { s: "s1"; op: "defaultFr" }
  | { s: "s1"; op: "removeFr" }
  | { s: "s2"; op: "removeEn" }
  | { s: "s2"; op: "productEn" }
  | { s: "s2"; op: "restoreEn" }
  | { s: "s2"; op: "checkoutEn" }
  | { s: "s3"; op: "poolB" }
  | { s: "s3"; op: "checkout" }
  | { s: "s4"; op: "addA" }
  | { s: "s4"; op: "deleteA" }
  | { s: "s4"; op: "addB" }
  | { s: "s4"; op: "draftB" }
  | { s: "s5"; op: "createSister" }
  | { s: "s5"; op: "priceEdit" }
  | { s: "s5"; op: "detachSister" }
  | { s: "s5"; op: "leaveBase" };

interface Outcome {
  code: string | null;
  kind: string;
  status: number;
}

interface LocaleEntry {
  code: string;
  isDefault: boolean;
}

interface HostView {
  id: string;
  locales: LocaleEntry[];
  name: string;
  status: number;
}

interface ShelfItem {
  id: string;
  priceMax: number | null;
  priceMin: number | null;
  stockState: string | null;
}

interface S1Snap {
  altPoolId: string;
  host: HostView;
  initialName: string;
  initialPoolId: string;
  locales: LocaleEntry[];
  name: string;
  newName: string;
  outcomes: Outcome[];
  publicLocales: LocaleEntry[];
  shares: string[];
  stockPoolId: string;
  storeId: string;
}

interface S2Snap {
  adminEnName: string | null;
  adminFrName: string | null;
  enCode: string | null;
  enName: string | null;
  enStatus: number;
  frName: string | null;
  frStatus: number;
  host: HostView;
  initialEnName: string;
  initialName: string;
  locales: LocaleEntry[];
  order: {
    id: string;
    locale: string;
    productName: string | null;
    status: string;
    storeId: string;
  } | null;
  outcomes: Outcome[];
  publicLocales: LocaleEntry[];
  storeId: string;
  updatedEnName: string;
}

interface S3Snap {
  levels: { locationId: string; onHand: number; reserved: number }[];
  mainLocationId: string;
  orderCount: number;
  orderItems: {
    locale: string;
    locationId: string;
    quantity: number;
    status: string;
    storeId: string;
  }[];
  outcomes: Outcome[];
  poolAId: string;
  poolBId: string;
  poolId: string;
  product: {
    price: number | null;
    status: number;
    stockState: string | null;
  };
  productId: string;
  shelf: ShelfItem[];
  storeId: string;
}

interface S4Snap {
  aStatus: number;
  bStatus: string | null;
  exceptions: number;
  outcomes: Outcome[];
  productAId: string;
  productBId: string;
  rows: string[];
  shelf: ShelfItem[];
  storefrontA: number;
  storefrontB: number;
  storeId: string;
}

interface S5Snap {
  baseShares: string[];
  baseShelf: ShelfItem[];
  outcomes: Outcome[];
  prices: Record<string, number>;
  productId: string;
  productStatus: number;
  sisterId: string | null;
  sisterShares: string[];
  sisterShelf: ShelfItem[];
  storeId: string;
}

interface Drifts {
  allocation: string[];
  cartKey: string[];
  level: string[];
  listing: string[];
  orderNumber: string[];
  priceListListing: string[];
  reserved: string[];
  unusedPriceList: string[];
}

interface Snap {
  drifts: Drifts;
  s1: S1Snap;
  s2: S2Snap;
  s3: S3Snap;
  s4: S4Snap;
  s5: S5Snap;
}

interface Reply {
  status: number;
}

interface S1Trial {
  altPoolId: string;
  host: string;
  initialName: string;
  initialPoolId: string;
  newName: string;
  outcomes: Outcome[];
  storeId: string;
}

interface S2Trial {
  host: string;
  initialEnName: string;
  initialName: string;
  orderId: string | null;
  outcomes: Outcome[];
  productId: string;
  productVersion: number;
  storeId: string;
  updatedEnName: string;
  variantId: string;
}

interface S3Trial {
  host: string;
  inventoryId: string;
  mainLocationId: string;
  orderIds: string[];
  outcomes: Outcome[];
  poolAId: string;
  poolBId: string;
  productId: string;
  storeId: string;
  variantId: string;
}

interface S4Trial {
  outcomes: Outcome[];
  productAId: string;
  productBId: string;
  productBVersion: number;
  storeId: string;
}

interface S5Trial {
  handle: string;
  outcomes: Outcome[];
  priceVersion: number;
  productId: string;
  sisterId: string | null;
  sisterName: string;
  storeId: string;
  variantId: string;
}

interface Trial {
  cache: {
    s1: S1Snap | null;
    s2: S2Snap | null;
    s3: S3Snap | null;
    s4: S4Snap | null;
    s5: S5Snap | null;
  };
  dirty: {
    s1: boolean;
    s2: boolean;
    s3: boolean;
    s4: boolean;
    s5: boolean;
  };
  s1: S1Trial;
  s2: S2Trial;
  s3: S3Trial;
  s4: S4Trial;
  s5: S5Trial;
}

const errorCode = (error: unknown): string | null => {
  if (!error || typeof error !== "object" || !("value" in error)) {
    return null;
  }
  const value = (error as { value?: unknown }).value;
  if (!value || typeof value !== "object" || !("code" in value)) {
    return null;
  }
  const code = (value as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
};

const sortedOutcomes = (outcomes: Outcome[]) =>
  outcomes.toSorted((a, b) =>
    `${a.kind}:${a.status}:${a.code ?? ""}`.localeCompare(
      `${b.kind}:${b.status}:${b.code ?? ""}`,
    ),
  );

const sortedPrices = (prices: Record<string, number>) =>
  Object.fromEntries(
    Object.entries(prices).sort(([a], [b]) => a.localeCompare(b)),
  );

const outcomesOf = (outcomes: Outcome[], kind: string) =>
  outcomes.filter((outcome) => outcome.kind === kind);

const hasOutcome = (outcomes: Outcome[], kind: string) =>
  outcomes.some((outcome) => outcome.kind === kind);

const won = (outcomes: Outcome[], kind: string, status = 200) =>
  outcomes.some((outcome) => outcome.kind === kind && outcome.status === status);

const localesOf = (locales: LocaleEntry[]): LocaleEntry[] =>
  locales.map(({ code, isDefault }) => ({ code, isDefault }));

const sameLocales = (left: LocaleEntry[], right: LocaleEntry[]) =>
  left.length === right.length &&
  left.every(
    (entry, index) =>
      entry.code === right[index]?.code &&
      entry.isDefault === right[index]?.isDefault,
  );

const shelfOf = (
  items: {
    id: string;
    priceMax?: number | null;
    priceMin?: number | null;
    stockState?: string | null;
  }[],
): ShelfItem[] =>
  items
    .map(({ id, priceMax, priceMin, stockState }) => ({
      id,
      priceMax: priceMax ?? null,
      priceMin: priceMin ?? null,
      stockState: stockState ?? null,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

const driftsNow = async (): Promise<Drifts> => {
  const [
    allocation,
    cartKey,
    level,
    listing,
    orderNumber,
    priceListListing,
    reserved,
    unusedPriceList,
  ] = await Promise.all([
    allocationDrift(testDb),
    cartKeyDrift(testDb),
    levelDrift(testDb),
    listingDrift(testDb),
    orderNumberDrift(testDb),
    priceListListingDrift(testDb),
    reservedDrift(testDb),
    unusedPriceListDrift(testDb),
  ]);
  return {
    allocation: allocation.map(String),
    cartKey: cartKey.map(String),
    level: level.map(String),
    listing: listing.map(String),
    orderNumber: orderNumber.map(String),
    priceListListing: priceListListing.map(
      ({ priceListId, productId }) => `${priceListId}:${productId}`,
    ),
    reserved: reserved.map(String),
    unusedPriceList: unusedPriceList.map(({ id }) => id),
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

const world = host<Trial, Action, Reply, Snap>({
  open: async () => {
    installStubs();
    const base = await ensureReady();
    const current = trialSequence;
    trialSequence += 1;
    const suffix = `${lettersOf(current)}${randomLowerString(8)}`;

    const handle1 = `shop-${suffix}-1`;
    const handle2 = `shop-${suffix}-2`;
    const handle3 = `shop-${suffix}-3`;
    const handle4 = `shop-${suffix}-4`;
    const handle5 = `shop-${suffix}-5`;
    const [made1, made2, made3, made4, made5] = await Promise.all([
      adminStores.stores.post({
        name: `Shop one ${suffix}`,
        handle: handle1,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
      }),
      adminStores.stores.post({
        name: `Shop two ${suffix}`,
        handle: handle2,
        locales: [LOCALE, ENGLISH],
        defaultLocale: LOCALE,
        currency: "EUR",
        prices: { shareWith: spiceWorldStoreId },
      }),
      adminStores.stores.post({
        name: `Shop three ${suffix}`,
        handle: handle3,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
        prices: { shareWith: spiceWorldStoreId },
        stockPoolId: base.poolAId,
      }),
      adminStores.stores.post({
        name: `Shop four ${suffix}`,
        handle: handle4,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
        prices: { shareWith: spiceWorldStoreId },
        assortment: "SELECTED",
      }),
      adminStores.stores.post({
        name: `Shop five ${suffix}`,
        handle: handle5,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
      }),
    ]);
    if (
      made1.error ||
      !made1.data ||
      made2.error ||
      !made2.data ||
      made3.error ||
      !made3.data ||
      made4.error ||
      !made4.data ||
      made5.error ||
      !made5.data
    ) {
      throw new Error(
        `store create failed: ${made1.status}/${made2.status}/${made3.status}/${made4.status}/${made5.status}`,
      );
    }
    const store1 = made1.data;
    const store2 = made2.data;
    const store3 = made3.data;
    const store4 = made4.data;
    const store5 = made5.data;
    const host1 = `${handle1}.example.com`;
    const host2 = `${handle2}.example.com`;
    const host3 = `${handle3}.example.com`;
    await Promise.all([
      serveDomains(testDb, store1.id, { add: [host1] }),
      serveDomains(testDb, store2.id, { add: [host2] }),
      serveDomains(testDb, store3.id, { add: [host3] }),
    ]);

    const p2EnName = `product two ${suffix} en`;
    const [p2, p3, p4a, p4b, p5Raw] = await Promise.all([
      makeProduct({ enName: p2EnName, stock: 10 }),
      makeProduct({ stock: 1 }),
      makeProduct({ stock: 10 }),
      makeProduct({ stock: 10 }),
      makeProduct({ stock: 10 }),
    ]);
    const store5ListId = await shopPriceListId(testDb, store5.id);
    await testDb.db.transaction(async (tx) => {
      await tx
        .delete(priceTable)
        .where(
          and(
            eq(priceTable.priceListId, spiceWorldPriceListId),
            eq(priceTable.variantId, p5Raw.variantId),
          ),
        );
      await tx.insert(priceTable).values({
        priceListId: store5ListId,
        variantId: p5Raw.variantId,
        amount: 500,
      });
      await refreshListing(tx, [p5Raw.productId]);
    });

    const s1NewName = `Shop one renamed ${suffix}`;
    const s2UpdatedEnName = `${p2EnName} updated`;
    return {
      s1: {
        altPoolId: base.poolAId,
        host: host1,
        initialName: store1.name,
        initialPoolId: store1.stockPoolId,
        newName: s1NewName,
        outcomes: [],
        storeId: store1.id,
      },
      s2: {
        host: host2,
        initialEnName: p2EnName,
        initialName: store2.name,
        orderId: null,
        outcomes: [],
        productId: p2.productId,
        productVersion: p2.version,
        storeId: store2.id,
        updatedEnName: s2UpdatedEnName,
        variantId: p2.variantId,
      },
      s3: {
        host: host3,
        inventoryId: p3.inventoryId,
        mainLocationId: base.mainLocationId,
        outcomes: [],
        orderIds: [],
        poolAId: base.poolAId,
        poolBId: base.poolBId,
        productId: p3.productId,
        storeId: store3.id,
        variantId: p3.variantId,
      },
      s4: {
        outcomes: [],
        productAId: p4a.productId,
        productBId: p4b.productId,
        productBVersion: p4b.version,
        storeId: store4.id,
      },
      s5: {
        handle: `shop-${suffix}-s`,
        outcomes: [],
        priceVersion: p5Raw.version,
        productId: p5Raw.productId,
        sisterId: null,
        sisterName: `Shop five sister ${suffix}`,
        storeId: store5.id,
        variantId: p5Raw.variantId,
      },
      dirty: { s1: true, s2: true, s3: true, s4: true, s5: true },
      cache: { s1: null, s2: null, s3: null, s4: null, s5: null },
    };
  },

  act: async (trial, a) => {
    if (a.s === "s1") {
      const store = adminStores.stores({ storeId: trial.s1.storeId });
      const result =
        a.op === "name"
          ? await store.patch({ name: trial.s1.newName })
          : a.op === "localePool"
            ? await store.patch({
                locales: { add: [ENGLISH] },
                defaultLocale: ENGLISH,
                stockPoolId: trial.s1.altPoolId,
              })
            : a.op === "defaultFr"
              ? await store.patch({ defaultLocale: LOCALE })
              : await store.patch({ locales: { remove: [LOCALE] } });
      trial.s1.outcomes.push({
        code: errorCode(result.error),
        kind: a.op,
        status: result.status,
      });
      trial.dirty.s1 = true;
      return { status: result.status };
    }
    if (a.s === "s2") {
      if (a.op === "removeEn") {
        const result = await adminStores
          .stores({ storeId: trial.s2.storeId })
          .patch({ locales: { remove: [ENGLISH] } });
        trial.s2.outcomes.push({
          code: errorCode(result.error),
          kind: a.op,
          status: result.status,
        });
        trial.dirty.s2 = true;
        return { status: result.status };
      }
      if (a.op === "productEn") {
        const result = await adminProducts
          .products({ id: trial.s2.productId })
          .patch(
            {
              translations: {
                update: [{ locale: ENGLISH, name: trial.s2.updatedEnName }],
              },
            },
            { headers: { "x-version": trial.s2.productVersion } },
          );
        trial.s2.outcomes.push({
          code: errorCode(result.error),
          kind: a.op,
          status: result.status,
        });
        trial.dirty.s2 = true;
        return { status: result.status };
      }
      if (a.op === "restoreEn") {
        const result = await adminStores
          .stores({ storeId: trial.s2.storeId })
          .patch({
            locales: { add: [ENGLISH] },
            defaultLocale: ENGLISH,
          });
        trial.s2.outcomes.push({
          code: errorCode(result.error),
          kind: a.op,
          status: result.status,
        });
        trial.dirty.s2 = true;
        return { status: result.status };
      }
      const base = await ensureReady();
      const { data, error, status } = await treaty(ordersRouter, {
        headers: {
          cookie: base.shopperCookie,
          [PUBLIC_ORIGIN_HEADER]: originOf(trial.s2.host),
        },
      }).orders.checkout.post({
        items: [{ variantId: trial.s2.variantId, quantity: 1 }],
        shippingAddress,
        locale: ENGLISH,
      });
      if (data?.order) {
        trial.s2.orderId = data.order.id;
      }
      trial.s2.outcomes.push({
        code: errorCode(error),
        kind: a.op,
        status,
      });
      trial.dirty.s2 = true;
      return { status };
    }
    if (a.s === "s3") {
      if (a.op === "poolB") {
        const result = await adminStores
          .stores({ storeId: trial.s3.storeId })
          .patch({ stockPoolId: trial.s3.poolBId });
        trial.s3.outcomes.push({
          code: errorCode(result.error),
          kind: a.op,
          status: result.status,
        });
        trial.dirty.s3 = true;
        return { status: result.status };
      }
      const base = await ensureReady();
      const { data, error, status } = await treaty(ordersRouter, {
        headers: {
          cookie: base.shopperCookie,
          [PUBLIC_ORIGIN_HEADER]: originOf(trial.s3.host),
        },
      }).orders.checkout.post({
        items: [{ variantId: trial.s3.variantId, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      });
      if (data?.order) {
        trial.s3.orderIds.push(data.order.id);
      }
      trial.s3.outcomes.push({
        code: errorCode(error),
        kind: a.op,
        status,
      });
      trial.dirty.s3 = true;
      return { status };
    }
    if (a.s === "s4") {
      if (a.op === "addA") {
        const result = await adminStores
          .stores({ storeId: trial.s4.storeId })
          .patch({ products: { add: [trial.s4.productAId] } });
        trial.s4.outcomes.push({
          code: errorCode(result.error),
          kind: a.op,
          status: result.status,
        });
        trial.dirty.s4 = true;
        return { status: result.status };
      }
      if (a.op === "deleteA") {
        const result = await adminProducts
          .products({ id: trial.s4.productAId })
          .delete();
        trial.s4.outcomes.push({
          code: errorCode(result.error),
          kind: a.op,
          status: result.status,
        });
        trial.dirty.s4 = true;
        return { status: result.status };
      }
      if (a.op === "addB") {
        const result = await adminStores
          .stores({ storeId: trial.s4.storeId })
          .patch({ products: { add: [trial.s4.productBId] } });
        trial.s4.outcomes.push({
          code: errorCode(result.error),
          kind: a.op,
          status: result.status,
        });
        trial.dirty.s4 = true;
        return { status: result.status };
      }
      const result = await adminProducts
        .products({ id: trial.s4.productBId })
        .patch(
          { status: "DRAFT" },
          { headers: { "x-version": trial.s4.productBVersion } },
        );
      trial.s4.outcomes.push({
        code: errorCode(result.error),
        kind: a.op,
        status: result.status,
      });
      trial.dirty.s4 = true;
      return { status: result.status };
    }
    if (a.op === "createSister") {
      const result = await adminStores.stores.post({
        name: trial.s5.sisterName,
        handle: trial.s5.handle,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
        prices: { shareWith: trial.s5.storeId },
      });
      if (result.data) {
        trial.s5.sisterId = result.data.id;
      }
      trial.s5.outcomes.push({
        code: errorCode(result.error),
        kind: a.op,
        status: result.status,
      });
      trial.dirty.s5 = true;
      return { status: result.status };
    }
    if (a.op === "priceEdit") {
      const result = await adminProducts
        .products({ id: trial.s5.productId })
        .patch(
          {
            variants: {
              update: [
                {
                  id: trial.s5.variantId,
                  prices: {
                    update: [{ storeId: trial.s5.storeId, amount: 700 }],
                  },
                },
              ],
            },
          },
          { headers: { "x-version": trial.s5.priceVersion } },
        );
      trial.s5.outcomes.push({
        code: errorCode(result.error),
        kind: a.op,
        status: result.status,
      });
      trial.dirty.s5 = true;
      return { status: result.status };
    }
    const sisterId = trial.s5.sisterId;
    if (!sisterId) {
      throw new Error("sister store missing");
    }
    const result =
      a.op === "detachSister"
        ? await adminStores
            .stores({ storeId: sisterId })
            .patch({ prices: { copyFrom: sisterId } })
        : await adminStores
            .stores({ storeId: trial.s5.storeId })
            .patch({ prices: {} });
    trial.s5.outcomes.push({
      code: errorCode(result.error),
      kind: a.op,
      status: result.status,
    });
    trial.dirty.s5 = true;
    return { status: result.status };
  },

  observe: async (trial) => {
    const refreshS1 = async () => {
      if (!trial.cache.s1 || trial.dirty.s1) {
        const fx = trial.s1;
        const [storeRes, hostRes, publicRes] = await Promise.all([
          adminStores.stores({ storeId: fx.storeId }).get(),
          anyoneStores.stores.host({ host: fx.host }).get(),
          anyoneStores.stores({ storeId: fx.storeId }).locales.get(),
        ]);
        if (storeRes.error || !storeRes.data) {
          throw new Error(`s1 store read failed: ${storeRes.status}`);
        }
        if (publicRes.error || !publicRes.data) {
          throw new Error(`s1 locales read failed: ${publicRes.status}`);
        }
        const store = storeRes.data;
        const hostData = hostRes.data;
        trial.cache.s1 = {
          altPoolId: fx.altPoolId,
          host: {
            id: hostData?.id ?? "",
            locales: hostData ? localesOf(hostData.locales) : [],
            name: hostData?.name ?? "",
            status: hostRes.status,
          },
          initialName: fx.initialName,
          initialPoolId: fx.initialPoolId,
          locales: localesOf(store.locales),
          name: store.name,
          newName: fx.newName,
          outcomes: sortedOutcomes(fx.outcomes),
          publicLocales: localesOf(publicRes.data),
          shares: store.sharesPricesWith.toSorted(),
          stockPoolId: store.stockPoolId,
          storeId: fx.storeId,
        };
        trial.dirty.s1 = false;
      }
    };
    const refreshS2 = async () => {
      if (!trial.cache.s2 || trial.dirty.s2) {
        const fx = trial.s2;
        const [storeRes, hostRes, publicRes, productRes, enRes, frRes] =
          await Promise.all([
            adminStores.stores({ storeId: fx.storeId }).get(),
            anyoneStores.stores.host({ host: fx.host }).get(),
            anyoneStores.stores({ storeId: fx.storeId }).locales.get(),
            adminProducts
              .products({ id: fx.productId })
              .get({ query: { locale: LOCALE } }),
            anyoneStores
              .stores({ storeId: fx.storeId })
              .products({ id: fx.productId })
              .get({ query: { locale: ENGLISH } }),
            anyoneStores
              .stores({ storeId: fx.storeId })
              .products({ id: fx.productId })
              .get({ query: { locale: LOCALE } }),
          ]);
        if (storeRes.error || !storeRes.data) {
          throw new Error(`s2 store read failed: ${storeRes.status}`);
        }
        if (publicRes.error || !publicRes.data) {
          throw new Error(`s2 locales read failed: ${publicRes.status}`);
        }
        if (productRes.error || !productRes.data) {
          throw new Error(`s2 product read failed: ${productRes.status}`);
        }
        const store = storeRes.data;
        const hostData = hostRes.data;
        const productView = productRes.data as unknown as {
          translations?: Record<string, { name?: string }>;
        };
        const enView = enRes.data as unknown as { name?: string } | null;
        const frView = frRes.data as unknown as { name?: string } | null;
        const order = fx.orderId
          ? await adminOrders.orders({ id: fx.orderId }).get()
          : null;
        const orderView = order?.data as unknown as
          | {
              id: string;
              items?: { productName?: string }[];
              locale: string;
              status: string;
              storeId: string;
            }
          | undefined;
        trial.cache.s2 = {
          adminEnName: productView.translations?.[ENGLISH]?.name ?? null,
          enCode: errorCode(enRes.error),
          enName: enView?.name ?? null,
          enStatus: enRes.status,
          frName: frView?.name ?? null,
          frStatus: frRes.status,
          host: {
            id: hostData?.id ?? "",
            locales: hostData ? localesOf(hostData.locales) : [],
            name: hostData?.name ?? "",
            status: hostRes.status,
          },
          adminFrName: productView.translations?.[LOCALE]?.name ?? null,
          initialEnName: fx.initialEnName,
          initialName: fx.initialName,
          locales: localesOf(store.locales),
          order: orderView
            ? {
                id: orderView.id,
                locale: orderView.locale,
                productName: orderView.items?.[0]?.productName ?? null,
                status: orderView.status,
                storeId: orderView.storeId,
              }
            : null,
          outcomes: sortedOutcomes(fx.outcomes),
          publicLocales: localesOf(publicRes.data),
          storeId: fx.storeId,
          updatedEnName: fx.updatedEnName,
        };
        trial.dirty.s2 = false;
      }
    };
    const refreshS3 = async () => {
      if (!trial.cache.s3 || trial.dirty.s3) {
        const fx = trial.s3;
        const [storeRes, productRes, shelfRes, levels, orderViews] =
          await Promise.all([
            adminStores.stores({ storeId: fx.storeId }).get(),
            anyoneStores
              .stores({ storeId: fx.storeId })
              .products({ id: fx.productId })
              .get({ query: { locale: LOCALE } }),
            anyoneStores
              .stores({ storeId: fx.storeId })
              .products.get({
                query: { locale: LOCALE, ids: [fx.productId], take: 1 },
              }),
            testDb.db
              .select({
                locationId: inventoryLevelTable.locationId,
                onHand: inventoryLevelTable.onHand,
                reserved: inventoryLevelTable.reserved,
              })
              .from(inventoryLevelTable)
              .where(eq(inventoryLevelTable.inventoryId, fx.inventoryId)),
            Promise.all(
              fx.orderIds.map(async (orderId) => {
                const { data } = await adminOrders.orders({ id: orderId }).get();
                return data;
              }),
            ),
          ]);
        if (storeRes.error || !storeRes.data) {
          throw new Error(`s3 store read failed: ${storeRes.status}`);
        }
        if (shelfRes.error || !shelfRes.data) {
          throw new Error(`s3 shelf read failed: ${shelfRes.status}`);
        }
        const orderRows = fx.orderIds.length
          ? await testDb.db
              .select({
                locale: orderTable.locale,
                locationId: fulfillmentTable.locationId,
                orderId: orderTable.id,
                quantity: orderItemInventoryTable.quantity,
                status: orderTable.status,
                storeId: orderTable.storeId,
              })
              .from(orderTable)
              .innerJoin(orderItemTable, eq(orderItemTable.orderId, orderTable.id))
              .innerJoin(
                orderItemInventoryTable,
                eq(orderItemInventoryTable.orderItemId, orderItemTable.id),
              )
              .innerJoin(
                fulfillmentTable,
                eq(fulfillmentTable.id, orderItemInventoryTable.fulfillmentId),
              )
              .where(inArray(orderTable.id, fx.orderIds))
          : [];
        const productView = productRes.data as unknown as
          | {
              stockState?: string;
              variants?: { price?: number }[];
            }
          | null
          | undefined;
        const orderViewsFiltered = orderViews.flatMap((view) =>
          view
            ? [
                {
                  id: view.id,
                  locale: view.locale,
                  status: view.status,
                  storeId: view.storeId,
                },
              ]
            : [],
        );
        const orderById = new Map(
          orderViewsFiltered.map((view) => [view.id, view]),
        );
        const items = orderRows.map((row) => {
          const view = orderById.get(row.orderId);
          return {
            locale: view?.locale ?? "",
            locationId: row.locationId,
            quantity: row.quantity,
            status: view?.status ?? "",
            storeId: view?.storeId ?? "",
          };
        });
        trial.cache.s3 = {
          levels: levels
            .map(({ locationId, onHand, reserved }) => ({
              locationId,
              onHand,
              reserved,
            }))
            .sort((a, b) => a.locationId.localeCompare(b.locationId)),
          mainLocationId: fx.mainLocationId,
          orderCount: new Set(orderRows.map(({ orderId }) => orderId)).size,
          orderItems: items,
          outcomes: sortedOutcomes(fx.outcomes),
          poolAId: fx.poolAId,
          poolBId: fx.poolBId,
          poolId: storeRes.data.stockPoolId,
          product: {
            price: productView?.variants?.[0]?.price ?? null,
            status: productRes.status,
            stockState: productView?.stockState ?? null,
          },
          productId: fx.productId,
          shelf: shelfOf(
            shelfRes.data as unknown as {
              id: string;
              priceMin?: number | null;
              priceMax?: number | null;
              stockState?: string | null;
            }[],
          ),
          storeId: fx.storeId,
        };
        trial.dirty.s3 = false;
      }
    };
    const refreshS4 = async () => {
      if (!trial.cache.s4 || trial.dirty.s4) {
        const fx = trial.s4;
        const [storeRes, aRes, bRes, storefrontARes, storefrontBRes, shelfRes, rows] =
          await Promise.all([
            adminStores.stores({ storeId: fx.storeId }).get(),
            adminProducts
              .products({ id: fx.productAId })
              .get({ query: { locale: LOCALE } }),
            adminProducts
              .products({ id: fx.productBId })
              .get({ query: { locale: LOCALE } }),
            anyoneStores
              .stores({ storeId: fx.storeId })
              .products({ id: fx.productAId })
              .get({ query: { locale: LOCALE } }),
            anyoneStores
              .stores({ storeId: fx.storeId })
              .products({ id: fx.productBId })
              .get({ query: { locale: LOCALE } }),
            anyoneStores
              .stores({ storeId: fx.storeId })
              .products.get({
                query: {
                  locale: LOCALE,
                  ids: [fx.productAId, fx.productBId],
                  take: 2,
                },
              }),
            testDb.db
              .select({ productId: storeProductTable.productId })
              .from(storeProductTable)
              .where(eq(storeProductTable.storeId, fx.storeId)),
          ]);
        if (storeRes.error || !storeRes.data) {
          throw new Error(`s4 store read failed: ${storeRes.status}`);
        }
        if (shelfRes.error || !shelfRes.data) {
          throw new Error(`s4 shelf read failed: ${shelfRes.status}`);
        }
        const bView = bRes.data as unknown as { status?: string } | null;
        trial.cache.s4 = {
          aStatus: aRes.status,
          bStatus: bView?.status ?? null,
          exceptions: storeRes.data.exceptions,
          outcomes: sortedOutcomes(fx.outcomes),
          productAId: fx.productAId,
          productBId: fx.productBId,
          rows: rows.map(({ productId }) => productId).toSorted(),
          shelf: shelfOf(
            shelfRes.data as unknown as {
              id: string;
              priceMin?: number | null;
              priceMax?: number | null;
              stockState?: string | null;
            }[],
          ),
          storefrontA: storefrontARes.status,
          storefrontB: storefrontBRes.status,
          storeId: fx.storeId,
        };
        trial.dirty.s4 = false;
      }
    };
    const refreshS5 = async () => {
      if (!trial.cache.s5 || trial.dirty.s5) {
        const fx = trial.s5;
        const [storeRes, productRes, baseShelfRes, sisterRes, sisterShelfRes] =
          await Promise.all([
            adminStores.stores({ storeId: fx.storeId }).get(),
            adminProducts
              .products({ id: fx.productId })
              .get({ query: { locale: LOCALE } }),
            anyoneStores
              .stores({ storeId: fx.storeId })
              .products.get({
                query: { locale: LOCALE, ids: [fx.productId], take: 1 },
              }),
            fx.sisterId
              ? adminStores.stores({ storeId: fx.sisterId }).get()
              : Promise.resolve(null),
            fx.sisterId
              ? anyoneStores
                  .stores({ storeId: fx.sisterId })
                  .products.get({
                    query: { locale: LOCALE, ids: [fx.productId], take: 1 },
                  })
              : Promise.resolve(null),
          ]);
        if (storeRes.error || !storeRes.data) {
          throw new Error(`s5 store read failed: ${storeRes.status}`);
        }
        if (productRes.error || !productRes.data) {
          throw new Error(`s5 product read failed: ${productRes.status}`);
        }
        if (baseShelfRes.error || !baseShelfRes.data) {
          throw new Error(`s5 base shelf failed: ${baseShelfRes.status}`);
        }
        if (sisterRes && (sisterRes.error || !sisterRes.data)) {
          throw new Error(`s5 sister store failed: ${sisterRes.status}`);
        }
        if (
          sisterShelfRes &&
          (sisterShelfRes.error || !sisterShelfRes.data)
        ) {
          throw new Error(`s5 sister shelf failed: ${sisterShelfRes.status}`);
        }
        const productView = productRes.data as unknown as {
          variants?: { prices?: Record<string, number> }[];
        };
        trial.cache.s5 = {
          baseShares: storeRes.data.sharesPricesWith.toSorted(),
          baseShelf: shelfOf(
            baseShelfRes.data as unknown as {
              id: string;
              priceMin?: number | null;
              priceMax?: number | null;
              stockState?: string | null;
            }[],
          ),
          outcomes: sortedOutcomes(fx.outcomes),
          prices: sortedPrices(productView.variants?.[0]?.prices ?? {}),
          productId: fx.productId,
          productStatus: productRes.status,
          sisterId: fx.sisterId,
          sisterShares: sisterRes?.data
            ? sisterRes.data.sharesPricesWith.toSorted()
            : [],
          sisterShelf: sisterShelfRes?.data
            ? shelfOf(
                sisterShelfRes.data as unknown as {
                  id: string;
                  priceMin?: number | null;
                  priceMax?: number | null;
                  stockState?: string | null;
                }[],
              )
            : [],
          storeId: fx.storeId,
        };
        trial.dirty.s5 = false;
      }
    };
    await Promise.all([
      refreshS1(),
      refreshS2(),
      refreshS3(),
      refreshS4(),
      refreshS5(),
    ]);
    if (
      !(
        trial.cache.s1 &&
        trial.cache.s2 &&
        trial.cache.s3 &&
        trial.cache.s4 &&
        trial.cache.s5
      )
    ) {
      throw new Error("snapshot missing");
    }
    const drifts = await driftsNow();
    return {
      drifts,
      s1: trial.cache.s1,
      s2: trial.cache.s2,
      s3: trial.cache.s3,
      s4: trial.cache.s4,
      s5: trial.cache.s5,
    };
  },

  close: () => {},
});

export default test<Action, {}, { world: typeof world }>({
  id: "store-behavior-races",
  maxSteps: 20,
  concurrency: 2,
  hosts: { world },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    const s = w.snapshots.world;
    const pending = (): Action[] => {
      const actions: Action[] = [];
      if (!hasOutcome(s.s1.outcomes, "name")) {
        actions.push({ s: "s1", op: "name" });
      }
      if (!hasOutcome(s.s1.outcomes, "localePool")) {
        actions.push({ s: "s1", op: "localePool" });
      }
      if (actions.length) {
        return actions;
      }
      if (!hasOutcome(s.s1.outcomes, "defaultFr")) {
        actions.push({ s: "s1", op: "defaultFr" });
      }
      if (!hasOutcome(s.s1.outcomes, "removeFr")) {
        actions.push({ s: "s1", op: "removeFr" });
      }
      if (actions.length) {
        return actions;
      }
      if (!hasOutcome(s.s2.outcomes, "removeEn")) {
        actions.push({ s: "s2", op: "removeEn" });
      }
      if (!hasOutcome(s.s2.outcomes, "productEn")) {
        actions.push({ s: "s2", op: "productEn" });
      }
      if (actions.length) {
        return actions;
      }
      if (!hasOutcome(s.s2.outcomes, "restoreEn")) {
        actions.push({ s: "s2", op: "restoreEn" });
      }
      if (!hasOutcome(s.s2.outcomes, "checkoutEn")) {
        actions.push({ s: "s2", op: "checkoutEn" });
      }
      if (actions.length) {
        return actions;
      }
      if (!hasOutcome(s.s3.outcomes, "poolB")) {
        actions.push({ s: "s3", op: "poolB" });
      }
      if (!hasOutcome(s.s3.outcomes, "checkout")) {
        actions.push({ s: "s3", op: "checkout" });
      }
      if (actions.length) {
        return actions;
      }
      if (!hasOutcome(s.s4.outcomes, "addA")) {
        actions.push({ s: "s4", op: "addA" });
      }
      if (!hasOutcome(s.s4.outcomes, "deleteA")) {
        actions.push({ s: "s4", op: "deleteA" });
      }
      if (actions.length) {
        return actions;
      }
      if (!hasOutcome(s.s4.outcomes, "addB")) {
        actions.push({ s: "s4", op: "addB" });
      }
      if (!hasOutcome(s.s4.outcomes, "draftB")) {
        actions.push({ s: "s4", op: "draftB" });
      }
      if (actions.length) {
        return actions;
      }
      if (!hasOutcome(s.s5.outcomes, "createSister")) {
        actions.push({ s: "s5", op: "createSister" });
      }
      if (!hasOutcome(s.s5.outcomes, "priceEdit")) {
        actions.push({ s: "s5", op: "priceEdit" });
      }
      if (actions.length) {
        return actions;
      }
      if (s.s5.sisterId) {
        if (!hasOutcome(s.s5.outcomes, "detachSister")) {
          actions.push({ s: "s5", op: "detachSister" });
        }
        if (!hasOutcome(s.s5.outcomes, "leaveBase")) {
          actions.push({ s: "s5", op: "leaveBase" });
        }
      }
      return actions;
    };
    return pending().map((action) => choice<Action>(action));
  },
  act(w, a) {
    w.hosts.world.send(a);
  },
  check(w) {
    const s = w.snapshots.world;
    assert(
      s.drifts.listing.length === 0,
      "no-listing-drift",
      s.drifts.listing.join(","),
    );
    assert(
      s.drifts.priceListListing.length === 0,
      "no-price-list-listing-drift",
      s.drifts.priceListListing.join(","),
    );
    assert(
      s.drifts.unusedPriceList.length === 0,
      "no-unused-price-list-drift",
      s.drifts.unusedPriceList.join(","),
    );
    assert(
      s.drifts.allocation.length === 0,
      "no-allocation-drift",
      s.drifts.allocation.join(","),
    );
    assert(
      s.drifts.level.length === 0,
      "no-level-drift",
      s.drifts.level.join(","),
    );
    assert(
      s.drifts.reserved.length === 0,
      "no-reserved-drift",
      s.drifts.reserved.join(","),
    );
    assert(
      s.drifts.cartKey.length === 0,
      "no-cart-key-drift",
      s.drifts.cartKey.join(","),
    );
    assert(
      s.drifts.orderNumber.length === 0,
      "no-order-number-drift",
      s.drifts.orderNumber.join(","),
    );
    {
      const x = s.s1;
      const nameOutcomes = outcomesOf(x.outcomes, "name");
      const localeOutcomes = outcomesOf(x.outcomes, "localePool");
      const defaultOutcomes = outcomesOf(x.outcomes, "defaultFr");
      const removeOutcomes = outcomesOf(x.outcomes, "removeFr");
      for (const outcome of nameOutcomes) {
        assert(outcome.status === 200, "s1-name-ok", `${outcome.status}`);
      }
      for (const outcome of localeOutcomes) {
        assert(
          outcome.status === 200,
          "s1-locale-pool-ok",
          `${outcome.status}`,
        );
      }
      for (const outcome of defaultOutcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 422 && outcome.code === "PATCH_REJECTED"),
          "s1-default-fr-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      for (const outcome of removeOutcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 409 &&
              outcome.code === "STORE_LOCALE_IS_DEFAULT"),
          "s1-remove-fr-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      const defaultWon = won(x.outcomes, "defaultFr");
      const removeWon = won(x.outcomes, "removeFr");
      if (defaultOutcomes.length > 0 && removeOutcomes.length > 0) {
        const wins = Number(defaultWon) + Number(removeWon);
        assert(wins === 1, "s1-default-race-one-winner", `${wins}`);
        if (defaultWon) {
          assert(
            !removeWon &&
              removeOutcomes.every(
                (outcome) =>
                  outcome.status === 409 &&
                  outcome.code === "STORE_LOCALE_IS_DEFAULT",
              ),
            "s1-remove-default-refused",
            JSON.stringify(removeOutcomes),
          );
        } else {
          assert(
            defaultOutcomes.every(
                (outcome) =>
                  outcome.status === 422 &&
                  outcome.code === "PATCH_REJECTED",
              ),
            "s1-default-not-served",
            JSON.stringify(defaultOutcomes),
          );
        }
      }
      const localePoolWon = won(x.outcomes, "localePool");
      const expectedName = won(x.outcomes, "name")
        ? x.newName
        : x.initialName;
      let expectedLocales: LocaleEntry[] = localePoolWon
        ? [
            { code: ENGLISH, isDefault: true },
            { code: LOCALE, isDefault: false },
          ]
        : [{ code: LOCALE, isDefault: true }];
      if (defaultWon) {
        expectedLocales = localePoolWon
          ? [
              { code: LOCALE, isDefault: true },
              { code: ENGLISH, isDefault: false },
            ]
          : [{ code: LOCALE, isDefault: true }];
      }
      if (removeWon) {
        expectedLocales = [{ code: ENGLISH, isDefault: true }];
      }
      const expectedPool = localePoolWon ? x.altPoolId : x.initialPoolId;
      assert(
        x.name === expectedName,
        "s1-name",
        `${x.name}, expected ${expectedName}`,
      );
      assert(
        sameLocales(x.locales, expectedLocales),
        "s1-locales",
        `${JSON.stringify(x.locales)} != ${JSON.stringify(expectedLocales)}`,
      );
      assert(
        sameLocales(x.publicLocales, expectedLocales),
        "s1-public-locales",
        `${JSON.stringify(x.publicLocales)} != ${JSON.stringify(expectedLocales)}`,
      );
      assert(
        x.host.status === 200 &&
          x.host.id === x.storeId &&
          x.host.name === expectedName &&
          sameLocales(x.host.locales, expectedLocales),
        "s1-host-route",
        JSON.stringify(x.host),
      );
      assert(
        x.locales.filter(({ isDefault }) => isDefault).length === 1,
        "s1-one-default",
        JSON.stringify(x.locales),
      );
      assert(x.shares.length === 0, "s1-no-price-shares", x.shares.join(","));
      assert(x.stockPoolId === expectedPool, "s1-stock-pool", x.stockPoolId);
    }
    {
      const x = s.s2;
      const removeOutcomes = outcomesOf(x.outcomes, "removeEn");
      const productOutcomes = outcomesOf(x.outcomes, "productEn");
      const restoreOutcomes = outcomesOf(x.outcomes, "restoreEn");
      const checkoutOutcomes = outcomesOf(x.outcomes, "checkoutEn");
      for (const outcome of removeOutcomes) {
        assert(outcome.status === 200, "s2-remove-en-ok", `${outcome.status}`);
      }
      for (const outcome of productOutcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 409 && outcome.code === "VERSION_CONFLICT"),
          "s2-product-en-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      if (productOutcomes.length > 0) {
        assert(
          won(x.outcomes, "productEn"),
          "s2-product-en-one-winner",
          JSON.stringify(productOutcomes),
        );
      }
      for (const outcome of restoreOutcomes) {
        assert(
          outcome.status === 200,
          "s2-restore-en-ok",
          `${outcome.status}`,
        );
      }
      for (const outcome of checkoutOutcomes) {
        assert(
          outcome.status === 201,
          "s2-checkout-en-ok",
          `${outcome.status}:${outcome.code}`,
        );
      }
      const removeDone = removeOutcomes.length > 0;
      const restoreWon = won(x.outcomes, "restoreEn");
      const productWon = won(x.outcomes, "productEn");
      const checkoutDone = checkoutOutcomes.length > 0;
      const enServed = restoreWon || !removeDone;
      const expectedLocales: LocaleEntry[] = restoreWon
        ? [
            { code: ENGLISH, isDefault: true },
            { code: LOCALE, isDefault: false },
          ]
        : removeDone
          ? [{ code: LOCALE, isDefault: true }]
          : [
              { code: LOCALE, isDefault: true },
              { code: ENGLISH, isDefault: false },
            ];
      const expectedEnName = productWon ? x.updatedEnName : x.initialEnName;
      assert(
        sameLocales(x.locales, expectedLocales),
        "s2-locales",
        `${JSON.stringify(x.locales)} != ${JSON.stringify(expectedLocales)}`,
      );
      assert(
        sameLocales(x.publicLocales, expectedLocales),
        "s2-public-locales",
        `${JSON.stringify(x.publicLocales)} != ${JSON.stringify(expectedLocales)}`,
      );
      assert(
        x.host.status === 200 &&
          x.host.id === x.storeId &&
          x.host.name === x.initialName &&
          sameLocales(x.host.locales, expectedLocales),
        "s2-host-route",
        JSON.stringify(x.host),
      );
      assert(
        x.adminEnName === expectedEnName,
        "s2-admin-en-name",
        `${x.adminEnName}, expected ${expectedEnName}`,
      );
      assert(
        x.frStatus === 200 &&
          x.frName !== null &&
          x.frName === x.adminFrName,
        "s2-fr-served",
        `${x.frStatus}:${x.frName}`,
      );
      if (enServed) {
        assert(
          x.enStatus === 200 && x.enName === expectedEnName,
          "s2-en-served",
          `${x.enStatus}:${x.enName}, expected ${expectedEnName}`,
        );
      } else {
        assert(
          x.enStatus === 404 && x.enCode === "STORE_LOCALE_NOT_SERVED",
          "s2-en-not-served",
          `${x.enStatus}:${x.enCode}`,
        );
      }
      if (checkoutDone) {
        assert(
          x.order !== null &&
            x.order.storeId === x.storeId &&
            x.order.locale === ENGLISH &&
            x.order.status === "PENDING" &&
            x.order.productName === expectedEnName,
          "s2-order-route",
          JSON.stringify(x.order),
        );
      } else {
        assert(x.order === null, "s2-no-order", JSON.stringify(x.order));
      }
    }
    {
      const x = s.s3;
      const poolOutcomes = outcomesOf(x.outcomes, "poolB");
      const checkoutOutcomes = outcomesOf(x.outcomes, "checkout");
      for (const outcome of poolOutcomes) {
        assert(outcome.status === 200, "s3-pool-b-ok", `${outcome.status}`);
      }
      for (const outcome of checkoutOutcomes) {
        assert(
          outcome.status === 201 ||
            (outcome.status === 409 &&
              outcome.code === "INSUFFICIENT_STOCK"),
          "s3-checkout-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      const expectedPool =
        poolOutcomes.length > 0 ? x.poolBId : x.poolAId;
      const checkoutWins = checkoutOutcomes.filter(
        ({ status }) => status === 201,
      ).length;
      assert(
        x.orderCount === checkoutWins,
        "s3-order-count",
        `${x.orderCount}, checkout wins ${checkoutWins}`,
      );
      assert(
        x.orderCount <= 1,
        "s3-at-most-one-order",
        `${x.orderCount}`,
      );
      assert(
        x.orderItems.length === x.orderCount,
        "s3-order-item-count",
        `${x.orderItems.length}/${x.orderCount}`,
      );
      for (const item of x.orderItems) {
        assert(
          item.locationId === x.mainLocationId &&
            item.quantity === 1 &&
            item.storeId === x.storeId &&
            item.locale === LOCALE &&
            item.status === "PENDING",
          "s3-order-item",
          JSON.stringify(item),
        );
      }
      assert(
        x.levels.length === 1 &&
          x.levels[0]?.locationId === x.mainLocationId &&
          x.levels[0]?.onHand === 1 &&
          x.levels[0]?.reserved === x.orderCount,
        "s3-levels",
        JSON.stringify(x.levels),
      );
      assert(
        x.poolId === expectedPool,
        "s3-stock-pool",
        `${x.poolId}, expected ${expectedPool}`,
      );
      const available = expectedPool === x.poolAId ? 1 - x.orderCount : 0;
      const expectedState = available <= 0 ? "out" : "in";
      assert(
        x.product.status === 200 &&
          x.product.stockState === expectedState &&
          x.product.price === 500,
        "s3-product-route",
        JSON.stringify(x.product),
      );
      assert(
        x.shelf.length === 1 &&
          x.shelf[0]?.id === x.productId &&
          x.shelf[0]?.stockState === expectedState &&
          x.shelf[0]?.priceMin === 500,
        "s3-shelf-route",
        JSON.stringify(x.shelf),
      );
    }
    {
      const x = s.s4;
      const addAOutcomes = outcomesOf(x.outcomes, "addA");
      const deleteAOutcomes = outcomesOf(x.outcomes, "deleteA");
      const addBOutcomes = outcomesOf(x.outcomes, "addB");
      const draftBOutcomes = outcomesOf(x.outcomes, "draftB");
      for (const outcome of addAOutcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 422 && outcome.code === "PATCH_REJECTED"),
          "s4-add-a-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      for (const outcome of deleteAOutcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 404 && outcome.code === "PRODUCT_NOT_FOUND"),
          "s4-delete-a-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      if (deleteAOutcomes.length > 0) {
        assert(
          won(x.outcomes, "deleteA"),
          "s4-delete-a-one-winner",
          JSON.stringify(deleteAOutcomes),
        );
      }
      for (const outcome of addBOutcomes) {
        assert(outcome.status === 200, "s4-add-b-ok", `${outcome.status}`);
      }
      for (const outcome of draftBOutcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 409 && outcome.code === "VERSION_CONFLICT"),
          "s4-draft-b-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      if (draftBOutcomes.length > 0) {
        assert(
          won(x.outcomes, "draftB"),
          "s4-draft-b-one-winner",
          JSON.stringify(draftBOutcomes),
        );
      }
      const existsA = !won(x.outcomes, "deleteA");
      const selectedA = won(x.outcomes, "addA") && existsA;
      const selectedB = won(x.outcomes, "addB");
      const bDraft = won(x.outcomes, "draftB");
      const expectedRows = [
        ...(selectedA ? [x.productAId] : []),
        ...(selectedB ? [x.productBId] : []),
      ].toSorted();
      const expectedExceptions = Number(selectedA) + Number(selectedB);
      assert(
        x.exceptions === expectedExceptions,
        "s4-exceptions",
        `${x.exceptions}, expected ${expectedExceptions}`,
      );
      assert(
        JSON.stringify(x.rows) === JSON.stringify(expectedRows),
        "s4-exception-rows",
        `${JSON.stringify(x.rows)} != ${JSON.stringify(expectedRows)}`,
      );
      assert(
        x.aStatus === (existsA ? 200 : 404),
        "s4-product-a-route",
        `${x.aStatus}`,
      );
      assert(
        x.bStatus === (bDraft ? "DRAFT" : "PUBLISHED"),
        "s4-product-b-route",
        `${x.bStatus}`,
      );
      assert(
        x.storefrontA === (selectedA ? 200 : 404),
        "s4-storefront-a",
        `${x.storefrontA}`,
      );
      assert(
        x.storefrontB === (selectedB && !bDraft ? 200 : 404),
        "s4-storefront-b",
        `${x.storefrontB}`,
      );
      const expectedShelf = [
        ...(selectedA ? [x.productAId] : []),
        ...(selectedB && !bDraft ? [x.productBId] : []),
      ].toSorted();
      assert(
        JSON.stringify(x.shelf.map(({ id }) => id)) ===
          JSON.stringify(expectedShelf) &&
          x.shelf.every(
            ({ priceMin, stockState }) =>
              priceMin === 500 && stockState === "in",
          ),
        "s4-shelf",
        JSON.stringify(x.shelf),
      );
    }
    {
      const x = s.s5;
      const createOutcomes = outcomesOf(x.outcomes, "createSister");
      const priceOutcomes = outcomesOf(x.outcomes, "priceEdit");
      const detachOutcomes = outcomesOf(x.outcomes, "detachSister");
      const leaveOutcomes = outcomesOf(x.outcomes, "leaveBase");
      for (const outcome of createOutcomes) {
        assert(
          outcome.status === 201 ||
            (outcome.status === 409 &&
              outcome.code === "STORE_HANDLE_TAKEN"),
          "s5-create-sister-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      if (createOutcomes.length > 0) {
        assert(
          won(x.outcomes, "createSister", 201),
          "s5-create-sister-one-winner",
          JSON.stringify(createOutcomes),
        );
      }
      for (const outcome of priceOutcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 409 && outcome.code === "VERSION_CONFLICT"),
          "s5-price-edit-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      if (priceOutcomes.length > 0) {
        assert(
          won(x.outcomes, "priceEdit"),
          "s5-price-edit-one-winner",
          JSON.stringify(priceOutcomes),
        );
      }
      for (const outcome of detachOutcomes) {
        assert(
          outcome.status === 200,
          "s5-detach-ok",
          `${outcome.status}:${outcome.code}`,
        );
      }
      for (const outcome of leaveOutcomes) {
        assert(
          outcome.status === 200,
          "s5-leave-ok",
          `${outcome.status}:${outcome.code}`,
        );
      }
      const sisterId = x.sisterId;
      assert(
        won(x.outcomes, "createSister", 201)
          ? sisterId !== null
          : sisterId === null,
        "s5-sister-created",
        String(sisterId),
      );
      const amount = won(x.outcomes, "priceEdit") ? 700 : 500;
      const detachDone = won(x.outcomes, "detachSister");
      const leaveDone = won(x.outcomes, "leaveBase");
      const expectedPrices: Record<string, number> = sisterId
        ? leaveDone
          ? { [sisterId]: amount }
          : { [x.storeId]: amount, [sisterId]: amount }
        : { [x.storeId]: amount };
      assert(
        JSON.stringify(x.prices) ===
          JSON.stringify(sortedPrices(expectedPrices)),
        "s5-prices",
        `${JSON.stringify(x.prices)} != ${JSON.stringify(sortedPrices(expectedPrices))}`,
      );
      const expectedBaseShares =
        sisterId && !detachDone && !leaveDone ? [sisterId] : [];
      const expectedSisterShares = sisterId
        ? detachDone || leaveDone
          ? []
          : [x.storeId]
        : [];
      assert(
        JSON.stringify(x.baseShares) === JSON.stringify(expectedBaseShares),
        "s5-base-shares",
        `${JSON.stringify(x.baseShares)} != ${JSON.stringify(expectedBaseShares)}`,
      );
      assert(
        JSON.stringify(x.sisterShares) ===
          JSON.stringify(expectedSisterShares),
        "s5-sister-shares",
        `${JSON.stringify(x.sisterShares)} != ${JSON.stringify(expectedSisterShares)}`,
      );
      const baseShelfExpected = leaveDone ? 0 : 1;
      assert(
        x.baseShelf.length === baseShelfExpected &&
          x.baseShelf.every(
            ({ id, priceMin }) => id === x.productId && priceMin === amount,
          ),
        "s5-base-shelf",
        JSON.stringify(x.baseShelf),
      );
      const sisterShelfExpected = sisterId ? 1 : 0;
      assert(
        x.sisterShelf.length === sisterShelfExpected &&
          x.sisterShelf.every(
            ({ id, priceMin }) => id === x.productId && priceMin === amount,
          ),
        "s5-sister-shelf",
        JSON.stringify(x.sisterShelf),
      );
      assert(
        x.productStatus === 200,
        "s5-product-route",
        `${x.productStatus}`,
      );
    }
  },
});

