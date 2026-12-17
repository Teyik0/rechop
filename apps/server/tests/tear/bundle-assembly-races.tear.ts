import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { cartRouter } = await import("@rechop/server/modules/carts");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { productsRouter } = await import("@rechop/server/modules/products");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const { spiceWorldPriceListId, spiceWorldStoreId } = await import(
  "../tear/harness"
);
const {
  allocationDrift,
  bundleStockDrift,
  cartKeyDrift,
  levelDrift,
  listingDrift,
  priceListListingDrift,
  reservedDrift,
} = await import("../utils/drift");
const {
  createSession,
  createSessionCookie,
  createTestStock,
  createTestVariant,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  randomLowerString,
  shippingAddress,
  shopOrigin,
  translated,
} = await import("../utils/helper");

const cumin = `${import.meta.dir}/../public/cumin.webp`;

type ComponentKey = "a" | "b" | "box";
type ComponentProductKey = "a" | "b";

type S1SlotOption =
  | { inventoryId: string }
  | { variantId: string };

interface S1Act {
  buyer?: 0 | 1;
  component?: ComponentKey | ComponentProductKey;
  delta?: -1 | 1;
  op:
    | "setSlot"
    | "adjust"
    | "draftComponent"
    | "deleteComponent"
    | "sale"
    | "cancel";
  orderId?: string;
  quantity?: number;
  slot?: ComponentProductKey;
  slotId?: string;
  slots?: {
    id: string;
    options: S1SlotOption[];
    quantity: number;
  }[];
  version?: number;
}

interface S2Act {
  buyer?: 0 | 1;
  op: "assemble" | "disassemble" | "sale" | "cancel";
  orderId?: string;
  quantity?: number;
}

interface S3Act {
  amount?: number;
  buyer?: 0 | 1;
  lineId?: string;
  op: "priceEdit" | "sale" | "cancel" | "cartAdd" | "cartRemove";
  orderId?: string;
  target?: "duo" | "solo";
  version?: number;
}

type Act = S1Act | S2Act | S3Act;

interface Reply {
  code: string | null;
  orderId: string | null;
  status: number;
  version: number | null;
}

interface S1Trial {
  componentInventories: Record<ComponentKey, string>;
  componentProducts: Record<ComponentProductKey, string>;
  componentVariants: Record<ComponentProductKey, string>;
  orders: string[];
  packId: string;
  packVariantId: string;
  scenario: 0;
}

interface S2Trial {
  componentInventories: Record<ComponentKey, string>;
  orders: string[];
  packId: string;
  packVariantId: string;
  scenario: 1;
}

interface S3Trial {
  cartCookie: string;
  componentInventories: Record<"a" | "b", string>;
  orders: string[];
  packId: string;
  scenario: 2;
  variants: { duo: string; solo: string };
}

type Trial = S1Trial | S2Trial | S3Trial;

interface StockSnap {
  available: number;
  reserved: number;
}

interface OrderSnap {
  id: string;
  status: string;
}

interface OrderItemSnap {
  quantity: number;
  totalPrice: number;
  unitPrice: number;
  variantId: string;
}

interface S3OrderSnap extends OrderSnap {
  items: OrderItemSnap[];
}

interface SlotSnap {
  component: string;
  id: string;
  options: S1SlotOption[];
  quantity: number;
}

interface S1Snap {
  components: Record<ComponentKey, StockSnap>;
  orders: OrderSnap[];
  pack: {
    version: number;
    available: number | null;
    stockState: string;
    variantStockState: string;
    slots: SlotSnap[];
  };
  scenario: 0;
}

interface RecipeStockSnap {
  inventoryId: string;
  perPack: number;
  quantity: number;
}

interface S2Snap {
  componentInventories: Record<ComponentKey, string>;
  components: Record<ComponentKey, StockSnap>;
  orders: OrderSnap[];
  pack: {
    version: number;
    available: number | null;
    ready: number | null;
    stockState: string;
    variantStockState: string;
  };
  readyStock: StockSnap | null;
  recipe: {
    readyStockId: string | null;
    ready: number | null;
    available: number;
    stocks: RecipeStockSnap[];
  };
  scenario: 1;
}

interface S3VariantSnap {
  available: number | null;
  id: string;
  price: number;
  role: "duo" | "solo" | "other";
  stockState: string;
}

interface CartLineSnap {
  id: string | null;
  quantity: number;
  totalPrice: number;
  unitPrice: number;
  variantId: string;
}

interface S3CartSnap {
  discountAmount: number;
  lines: CartLineSnap[];
  shippingAmount: number;
  subtotalAmount: number;
  totalAmount: number;
}

interface S3Snap {
  cart: S3CartSnap;
  components: Record<"a" | "b", StockSnap>;
  orders: S3OrderSnap[];
  pack: {
    version: number;
    stockState: string;
    variants: S3VariantSnap[];
  };
  packId: string;
  scenario: 2;
  variantIds: { duo: string; solo: string };
}

type Snap = S1Snap | S2Snap | S3Snap;

interface Outcome {
  code: string | null;
  op: string;
  status: number;
  step: number;
}

interface State {
  outcomes: Outcome[];
}

const codeOf = (error: unknown): string | null => {
  if (!error || typeof error !== "object") {
    return null;
  }
  const value =
    "value" in error ? (error as { value?: unknown }).value : undefined;
  if (value && typeof value === "object" && "code" in value) {
    const code = (value as { code?: unknown }).code;
    return typeof code === "string" ? code : null;
  }
  return null;
};

async function ready() {
  await mockStripe();
  await mockUtapi();
  const headers = { cookie: await createSessionCookie(testDb) };
  const [first, second] = await Promise.all([
    createSession(testDb, "customer"),
    createSession(testDb, "customer"),
  ]);
  const buyerCookies = [first.cookie, second.cookie] as [string, string];
  const buyers = buyerCookies.map((cookie) =>
    treaty(ordersRouter, {
      headers: { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
    }),
  ) as [ReturnType<typeof treaty<typeof ordersRouter>>, ReturnType<typeof treaty<typeof ordersRouter>>];
  return {
    headers,
    buyers,
    adminOrders: treaty(ordersRouter, { headers }),
    inventoriesApi: treaty(inventoryRouter, { headers }),
    productsApi: treaty(productsRouter, { headers }),
  };
}

type Ready = Awaited<ReturnType<typeof ready>>;

const cartApiFor = (cookie: string) =>
  treaty(cartRouter, {
    headers: { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
  });

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

const scenarioOf = (seed: bigint): 0 | 1 | 2 =>
  Number(seed % 3n) as 0 | 1 | 2;

const replyOf = (
  status: number,
  error: unknown,
  version: number | null = null,
  orderId: string | null = null,
): Reply => ({
  status,
  code: codeOf(error),
  version,
  orderId,
});

const sell = async (
  orders: string[],
  buyer: 0 | 1,
  c: Ready,
  variantId: string,
): Promise<Reply> => {
  const { data, error, status } = await c.buyers[buyer].orders.checkout.post({
    items: [{ variantId, quantity: 1 }],
    shippingAddress,
    locale: LOCALE,
  });
  const orderId = data?.order?.id ?? null;
  if (orderId) {
    orders.push(orderId);
  }
  return replyOf(status, error, null, orderId);
};

const cancelOrder = async (
  orderId: string,
  c: Ready,
): Promise<Reply> => {
  const { error, status } = await c.adminOrders
    .orders({ id: orderId })
    .status.patch({ status: "CANCELLED" });
  return replyOf(status, error);
};

const actS1 = async (
  trial: S1Trial,
  a: S1Act,
  c: Ready,
): Promise<Reply> => {
  if (a.op === "setSlot") {
    const version = a.version as number;
    const { data, error, status } = await c.productsApi
      .products({ id: trial.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: trial.packVariantId,
                slots: a.slots ?? [],
              },
            ],
          },
        },
        { headers: { "x-version": version } },
      );
    const next = data as { version?: number } | null;
    return replyOf(status, error, next?.version ?? null);
  }
  if (a.op === "adjust") {
    const component = a.component as ComponentKey;
    const delta = a.delta as -1 | 1;
    const { error, status } = await c.inventoriesApi
      .inventories({ id: trial.componentInventories[component] })
      .patch({ adjust: delta });
    return replyOf(status, error);
  }
  if (a.op === "draftComponent") {
    const component = a.component as ComponentProductKey;
    const productId = trial.componentProducts[component];
    const { data: current, error: currentError } = await c.productsApi
      .products({ id: productId })
      .get({ query: { locale: LOCALE } });
    if (currentError || !current) {
      throw new Error(
        `component read failed: ${JSON.stringify(currentError)}`,
      );
    }
    const { error, status } = await c.productsApi
      .products({ id: productId })
      .patch(
        { status: "DRAFT" },
        { headers: { "x-version": current.version } },
      );
    return replyOf(status, error);
  }
  if (a.op === "deleteComponent") {
    const component = a.component as ComponentProductKey;
    const { error, status } = await c.productsApi
      .products({ id: trial.componentProducts[component] })
      .delete();
    return replyOf(status, error);
  }
  if (a.op === "sale") {
    return await sell(
      trial.orders,
      a.buyer as 0 | 1,
      c,
      trial.packVariantId,
    );
  }
  if (a.op === "cancel") {
    return await cancelOrder(a.orderId as string, c);
  }
  throw new Error("unknown s1 action");
};

const actS2 = async (
  trial: S2Trial,
  a: S2Act,
  c: Ready,
): Promise<Reply> => {
  if (a.op === "assemble") {
    const { error, status } = await c.inventoriesApi.inventories
      .assembly({ variantId: trial.packVariantId })
      .post({ quantity: a.quantity as number });
    return replyOf(status, error);
  }
  if (a.op === "disassemble") {
    const { error, status } = await c.inventoriesApi.inventories
      .assembly({ variantId: trial.packVariantId })
      .post({ quantity: -(a.quantity as number) });
    return replyOf(status, error);
  }
  if (a.op === "sale") {
    return await sell(
      trial.orders,
      a.buyer as 0 | 1,
      c,
      trial.packVariantId,
    );
  }
  if (a.op === "cancel") {
    return await cancelOrder(a.orderId as string, c);
  }
  throw new Error("unknown s2 action");
};

const actS3 = async (
  trial: S3Trial,
  a: S3Act,
  c: Ready,
): Promise<Reply> => {
  if (a.op === "priceEdit") {
    const variantId = trial.variants[a.target as "duo" | "solo"];
    const { data, error, status } = await c.productsApi
      .products({ id: trial.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: variantId,
                prices: {
                  update: [
                    {
                      storeId: spiceWorldStoreId,
                      amount: a.amount as number,
                    },
                  ],
                },
              },
            ],
          },
        },
        { headers: { "x-version": a.version as number } },
      );
    const next = data as { version?: number } | null;
    return replyOf(status, error, next?.version ?? null);
  }
  if (a.op === "sale") {
    return await sell(
      trial.orders,
      a.buyer as 0 | 1,
      c,
      trial.variants.duo,
    );
  }
  if (a.op === "cancel") {
    return await cancelOrder(a.orderId as string, c);
  }
  if (a.op === "cartAdd") {
    const { error, status } = await cartApiFor(trial.cartCookie)
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: trial.variants.duo, quantity: 1 }] } },
        { query: { locale: LOCALE } },
      );
    return replyOf(status, error);
  }
  if (a.op === "cartRemove") {
    const { error, status } = await cartApiFor(trial.cartCookie)
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { remove: [a.lineId as string] } },
        { query: { locale: LOCALE } },
      );
    return replyOf(status, error);
  }
  throw new Error("unknown s3 action");
};

interface RawSlot {
  id: string;
  options?: {
    collectionId?: string | null;
    variantId?: string | null;
    inventoryId?: string | null;
  }[];
  quantity: number;
}

interface RawVariant {
  available?: number | null;
  id?: string;
  prices?: Record<string, number>;
  ready?: number | null;
  slots?: RawSlot[];
  stockState?: string;
}

interface RawPack {
  stockState?: string;
  variants?: RawVariant[];
  version?: number;
}

const packView = async (
  c: Ready,
  packId: string,
): Promise<RawPack | null | undefined> => {
  const { data } = await c.productsApi
    .products({ id: packId })
    .get({ query: { locale: LOCALE } });
  return data as unknown as RawPack | null | undefined;
};

const ordersOf = async (
  c: Ready,
  ids: string[],
): Promise<OrderSnap[]> =>
  await Promise.all(
    ids.map(async (id) => {
      const { data } = await c.adminOrders.orders({ id }).get();
      return { id, status: data?.status ?? "MISSING" };
    }),
  );

const observeS1 = async (trial: S1Trial, c: Ready): Promise<S1Snap> => {
  const [view, aRes, bRes, boxRes, orders] = await Promise.all([
    packView(c, trial.packId),
    c.inventoriesApi.inventories({ id: trial.componentInventories.a }).get(),
    c.inventoriesApi.inventories({ id: trial.componentInventories.b }).get(),
    c.inventoriesApi.inventories({ id: trial.componentInventories.box }).get(),
    ordersOf(c, trial.orders),
  ]);
  const variant = view?.variants?.[0];
  const slots = (variant?.slots ?? []).map((slot) => {
    const option = slot.options?.[0];
    const component =
      option?.inventoryId === trial.componentInventories.box
        ? "box"
        : option?.variantId === trial.componentVariants.a
          ? "a"
          : option?.variantId === trial.componentVariants.b
            ? "b"
            : "unknown";
    return {
      id: slot.id,
      options: (slot.options ?? []).flatMap(({ inventoryId, variantId }): S1SlotOption[] =>
        inventoryId
          ? [{ inventoryId }]
          : variantId
            ? [{ variantId }]
            : [],
      ),
      quantity: slot.quantity,
      component,
    };
  });
  return {
    scenario: 0,
    pack: {
      version: view?.version ?? 0,
      available: variant?.available ?? null,
      stockState: view?.stockState ?? "MISSING",
      variantStockState: variant?.stockState ?? "MISSING",
      slots,
    },
    components: {
      a: {
        available: aRes.data?.quantity ?? -1,
        reserved: aRes.data?.reserved ?? -1,
      },
      b: {
        available: bRes.data?.quantity ?? -1,
        reserved: bRes.data?.reserved ?? -1,
      },
      box: {
        available: boxRes.data?.quantity ?? -1,
        reserved: boxRes.data?.reserved ?? -1,
      },
    },
    orders,
  };
};

const observeS2 = async (trial: S2Trial, c: Ready): Promise<S2Snap> => {
  const [view, recipeRes, aRes, bRes, boxRes, orders] = await Promise.all([
    packView(c, trial.packId),
    c.inventoriesApi.inventories
      .assembly({ variantId: trial.packVariantId })
      .get(),
    c.inventoriesApi.inventories({ id: trial.componentInventories.a }).get(),
    c.inventoriesApi.inventories({ id: trial.componentInventories.b }).get(),
    c.inventoriesApi.inventories({ id: trial.componentInventories.box }).get(),
    ordersOf(c, trial.orders),
  ]);
  const readyStockId = recipeRes.data?.readyStockId ?? null;
  const readyRes = readyStockId
    ? await c.inventoriesApi.inventories({ id: readyStockId }).get()
    : null;
  const variant = view?.variants?.[0];
  return {
    scenario: 1,
    componentInventories: { ...trial.componentInventories },
    pack: {
      version: view?.version ?? 0,
      available: variant?.available ?? null,
      ready: variant?.ready ?? null,
      stockState: view?.stockState ?? "MISSING",
      variantStockState: variant?.stockState ?? "MISSING",
    },
    recipe: {
      readyStockId,
      ready: recipeRes.data?.ready ?? null,
      available: recipeRes.data?.available ?? -1,
      stocks: (recipeRes.data?.stocks ?? []).map(
        ({ inventoryId, perPack, quantity }) => ({
          inventoryId,
          perPack,
          quantity,
        }),
      ),
    },
    components: {
      a: {
        available: aRes.data?.quantity ?? -1,
        reserved: aRes.data?.reserved ?? -1,
      },
      b: {
        available: bRes.data?.quantity ?? -1,
        reserved: bRes.data?.reserved ?? -1,
      },
      box: {
        available: boxRes.data?.quantity ?? -1,
        reserved: boxRes.data?.reserved ?? -1,
      },
    },
    readyStock: readyStockId
      ? {
          available: readyRes?.data?.quantity ?? -1,
          reserved: readyRes?.data?.reserved ?? -1,
        }
      : null,
    orders,
  };
};

const observeS3 = async (trial: S3Trial, c: Ready): Promise<S3Snap> => {
  const [view, aRes, bRes, cartRes, orderRows] = await Promise.all([
    packView(c, trial.packId),
    c.inventoriesApi.inventories({ id: trial.componentInventories.a }).get(),
    c.inventoriesApi.inventories({ id: trial.componentInventories.b }).get(),
    cartApiFor(trial.cartCookie)
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({ query: { locale: LOCALE } }),
    Promise.all(
      trial.orders.map(async (id) => {
        const { data } = await c.adminOrders.orders({ id }).get();
        return {
          id,
          status: data?.status ?? "MISSING",
          items: (data?.items ?? []).map((item) => ({
            variantId: item.variantId ?? "",
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            totalPrice: item.totalPrice,
          })),
        };
      }),
    ),
  ]);
  if (cartRes.error || !cartRes.data) {
    throw new Error(`cart read failed: ${JSON.stringify(cartRes.error)}`);
  }
  const role = (id: string): "duo" | "solo" | "other" =>
    id === trial.variants.duo
      ? "duo"
      : id === trial.variants.solo
        ? "solo"
        : "other";
  const cartData = cartRes.data;
  return {
    scenario: 2,
    packId: trial.packId,
    variantIds: { ...trial.variants },
    pack: {
      version: view?.version ?? 0,
      stockState: view?.stockState ?? "MISSING",
      variants: (view?.variants ?? []).map((variant) => {
        const id = variant.id ?? "";
        return {
          id,
          role: role(id),
          price: variant.prices?.[spiceWorldStoreId] ?? -1,
          available: variant.available ?? null,
          stockState: variant.stockState ?? "MISSING",
        };
      }),
    },
    components: {
      a: {
        available: aRes.data?.quantity ?? -1,
        reserved: aRes.data?.reserved ?? -1,
      },
      b: {
        available: bRes.data?.quantity ?? -1,
        reserved: bRes.data?.reserved ?? -1,
      },
    },
    cart: {
      lines: cartData.lines.map((line) => ({
        id: line.id ?? null,
        variantId: line.variantId,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        totalPrice: line.totalPrice,
      })),
      subtotalAmount: cartData.subtotalAmount,
      discountAmount: cartData.discountAmount,
      shippingAmount: cartData.shippingAmount,
      totalAmount: cartData.totalAmount,
    },
    orders: orderRows,
  };
};

const shop = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const c = await ensureReady();
    const scenario = scenarioOf(ctx.seed);
    if (scenario === 0) {
      const [spiceA, spiceB, boxes] = await Promise.all([
        createTestVariant(testDb, { price: 400, stock: 4, lowStockAt: 1 }),
        createTestVariant(testDb, { price: 700, stock: 4, lowStockAt: 1 }),
        createTestStock(testDb, { onHand: 4, lowStockAt: 1 }),
      ]);
      const { data: pack, error: packError } = await c.productsApi.products.post(
        {
          kind: "BUNDLE",
          translations: translated(`pack ${randomLowerString(10)}`),
          status: "PUBLISHED",
          images: [{ position: 0, file: file(cumin) }],
          variants: [
            {
              prices: [{ storeId: spiceWorldStoreId, amount: 2000 }],
              names: named("tasting box"),
              slots: [
                { quantity: 1, options: [{ variantId: spiceA.id }] },
                { quantity: 1, options: [{ variantId: spiceB.id }] },
                { quantity: 1, options: [{ inventoryId: boxes.id }] },
              ],
            },
          ],
        },
      );
      if (packError || !pack) {
        throw new Error(`pack: ${JSON.stringify(packError)}`);
      }
      const packVariantId = pack.variants[0]?.id;
      if (!packVariantId) {
        throw new Error("pack has no variant");
      }
      return {
        scenario: 0,
        packId: pack.id,
        packVariantId,
        componentInventories: {
          a: spiceA.inventoryId,
          b: spiceB.inventoryId,
          box: boxes.id,
        },
        componentVariants: { a: spiceA.id, b: spiceB.id },
        componentProducts: { a: spiceA.productId, b: spiceB.productId },
        orders: [],
      };
    }
    if (scenario === 1) {
      const [spiceA, spiceB, boxes] = await Promise.all([
        createTestVariant(testDb, { price: 400, stock: 8, lowStockAt: 1 }),
        createTestVariant(testDb, { price: 700, stock: 8, lowStockAt: 1 }),
        createTestStock(testDb, { onHand: 8, lowStockAt: 1 }),
      ]);
      const { data: pack, error: packError } = await c.productsApi.products.post(
        {
          kind: "BUNDLE",
          translations: translated(`pack ${randomLowerString(10)}`),
          status: "PUBLISHED",
          images: [{ position: 0, file: file(cumin) }],
          variants: [
            {
              prices: [{ storeId: spiceWorldStoreId, amount: 2000 }],
              names: named("tasting box"),
              slots: [
                { quantity: 2, options: [{ variantId: spiceA.id }] },
                { quantity: 1, options: [{ variantId: spiceB.id }] },
                { quantity: 1, options: [{ inventoryId: boxes.id }] },
              ],
            },
          ],
        },
      );
      if (packError || !pack) {
        throw new Error(`pack: ${JSON.stringify(packError)}`);
      }
      const packVariantId = pack.variants[0]?.id;
      if (!packVariantId) {
        throw new Error("pack has no variant");
      }
      return {
        scenario: 1,
        packId: pack.id,
        packVariantId,
        componentInventories: {
          a: spiceA.inventoryId,
          b: spiceB.inventoryId,
          box: boxes.id,
        },
        orders: [],
      };
    }
    const [spiceA, spiceB] = await Promise.all([
      createTestVariant(testDb, { price: 400, stock: 50, lowStockAt: 1 }),
      createTestVariant(testDb, { price: 700, stock: 50, lowStockAt: 1 }),
    ]);
    const { data: pack, error: packError } = await c.productsApi.products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(10)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: [{ storeId: spiceWorldStoreId, amount: 1500 }],
          names: named("duo box"),
          slots: [
            { quantity: 1, options: [{ variantId: spiceA.id }] },
            { quantity: 1, options: [{ variantId: spiceB.id }] },
          ],
        },
        {
          prices: [{ storeId: spiceWorldStoreId, amount: 900 }],
          names: named("solo box"),
          slots: [{ quantity: 1, options: [{ variantId: spiceA.id }] }],
        },
      ],
    });
    if (packError || !pack) {
      throw new Error(`pack: ${JSON.stringify(packError)}`);
    }
    const duo = pack.variants[0]?.id;
    const solo = pack.variants[1]?.id;
    if (!(duo && solo)) {
      throw new Error("pack variants missing");
    }
    const cartSession = await createSession(testDb, "customer");
    return {
      cartCookie: cartSession.cookie,
      componentInventories: { a: spiceA.inventoryId, b: spiceB.inventoryId },
      orders: [],
      packId: pack.id,
      scenario: 2,
      variants: { duo, solo },
    };
  },
  act: async (trial, a) => {
    const c = await ensureReady();
    if (trial.scenario === 0) {
      return await actS1(trial, a as S1Act, c);
    }
    if (trial.scenario === 1) {
      return await actS2(trial, a as S2Act, c);
    }
    return await actS3(trial, a as S3Act, c);
  },
  observe: async (trial) => {
    const c = await ensureReady();
    if (trial.scenario === 0) {
      return await observeS1(trial, c);
    }
    if (trial.scenario === 1) {
      return await observeS2(trial, c);
    }
    return await observeS3(trial, c);
  },
  close: () => {},
});

const slotsWith = (
  s: S1Snap,
  slotId: string,
  quantity: number,
): {
  id: string;
  options: S1SlotOption[];
  quantity: number;
}[] =>
  s.pack.slots.map((slot) => ({
    id: slot.id,
    options: slot.options,
    quantity: slot.id === slotId ? quantity : slot.quantity,
  }));

const choicesS1 = (s: S1Snap): Choice<S1Act>[] => {
  const acts: Choice<S1Act>[] = [];
  const slotA = s.pack.slots.find((slot) => slot.component === "a");
  if (slotA) {
    const quantity = slotA.quantity === 1 ? 2 : 1;
    acts.push(
      choice<S1Act>(
        {
          op: "setSlot",
          slot: "a",
          slotId: slotA.id,
          slots: slotsWith(s, slotA.id, quantity),
          quantity,
          version: s.pack.version,
        },
        3,
      ),
    );
  }
  const slotB = s.pack.slots.find((slot) => slot.component === "b");
  if (slotB) {
    const quantity = slotB.quantity === 1 ? 2 : 1;
    acts.push(
      choice<S1Act>(
        {
          op: "setSlot",
          slot: "b",
          slotId: slotB.id,
          slots: slotsWith(s, slotB.id, quantity),
          quantity,
          version: s.pack.version,
        },
        3,
      ),
    );
  }
  for (const key of ["a", "b", "box"] as const) {
    const stock = s.components[key];
    const onHand = stock.available + stock.reserved;
    if (onHand > 0) {
      acts.push(
        choice<S1Act>({ op: "adjust", component: key, delta: -1 }, 2),
      );
    }
    if (onHand < 8) {
      acts.push(choice<S1Act>({ op: "adjust", component: key, delta: 1 }, 2));
    }
  }
  if ((s.pack.available ?? 0) > 0) {
    acts.push(choice<S1Act>({ op: "sale", buyer: 0 }, 4));
    acts.push(choice<S1Act>({ op: "sale", buyer: 1 }, 4));
  }
  for (const { id, status } of s.orders) {
    if (status === "PENDING") {
      acts.push(choice<S1Act>({ op: "cancel", orderId: id }, 2));
    }
  }
  acts.push(choice<S1Act>({ op: "draftComponent", component: "a" }, 1));
  acts.push(choice<S1Act>({ op: "deleteComponent", component: "b" }, 1));
  return acts;
};

const choicesS2 = (s: S2Snap): Choice<S2Act>[] => {
  const acts: Choice<S2Act>[] = [];
  if (s.recipe.available > 0) {
    acts.push(choice<S2Act>({ op: "assemble", quantity: 1 }, 4));
    acts.push(choice<S2Act>({ op: "assemble", quantity: 2 }, 3));
  }
  if ((s.recipe.ready ?? 0) > 0) {
    acts.push(choice<S2Act>({ op: "disassemble", quantity: 1 }, 4));
    acts.push(choice<S2Act>({ op: "disassemble", quantity: 2 }, 3));
  }
  if ((s.pack.available ?? 0) > 0) {
    acts.push(choice<S2Act>({ op: "sale", buyer: 0 }, 4));
    acts.push(choice<S2Act>({ op: "sale", buyer: 1 }, 4));
  }
  for (const { id, status } of s.orders) {
    if (status === "PENDING") {
      acts.push(choice<S2Act>({ op: "cancel", orderId: id }, 2));
    }
  }
  return acts;
};

const choicesS3 = (s: S3Snap): Choice<S3Act>[] => {
  const acts: Choice<S3Act>[] = [];
  const duo = s.pack.variants.find((variant) => variant.role === "duo");
  const solo = s.pack.variants.find((variant) => variant.role === "solo");
  if (duo) {
    for (const amount of [1600, 1700].filter(
      (value) => value !== duo.price,
    )) {
      acts.push(
        choice<S3Act>(
          {
            op: "priceEdit",
            target: "duo",
            amount,
            version: s.pack.version,
          },
          3,
        ),
      );
    }
  }
  if (solo) {
    for (const amount of [1000, 1100].filter(
      (value) => value !== solo.price,
    )) {
      acts.push(
        choice<S3Act>(
          {
            op: "priceEdit",
            target: "solo",
            amount,
            version: s.pack.version,
          },
          3,
        ),
      );
    }
  }
  if (duo && (duo.available ?? 0) > 46) {
    acts.push(choice<S3Act>({ op: "sale", buyer: 0 }, 4));
    acts.push(choice<S3Act>({ op: "sale", buyer: 1 }, 4));
  }
  const line = duo
    ? s.cart.lines.find((candidate) => candidate.variantId === duo.id)
    : undefined;
  if (!line || line.quantity < 6) {
    acts.push(choice<S3Act>({ op: "cartAdd" }, 3));
  }
  if (line?.id) {
    acts.push(choice<S3Act>({ op: "cartRemove", lineId: line.id }, 2));
  }
  return acts;
};

const checkS1 = (s: S1Snap) => {
  for (const key of ["a", "b", "box"] as const) {
    const component = s.components[key];
    assert(
      component.available >= 0,
      `s1-${key}-available-non-negative`,
      `available ${component.available}`,
    );
    assert(
      component.reserved >= 0,
      `s1-${key}-reserved-non-negative`,
      `reserved ${component.reserved}`,
    );
  }
  const slotA = s.pack.slots.find((slot) => slot.component === "a");
  const slotB = s.pack.slots.find((slot) => slot.component === "b");
  const slotBox = s.pack.slots.find((slot) => slot.component === "box");
  assert(slotA !== undefined, "s1-slot-a-present", "no slot for component a");
  assert(slotB !== undefined, "s1-slot-b-present", "no slot for component b");
  assert(
    slotBox !== undefined,
    "s1-slot-box-present",
    "no slot for component box",
  );
  const needA = slotA?.quantity ?? 1;
  const needB = slotB?.quantity ?? 1;
  const needBox = slotBox?.quantity ?? 1;
  const availA = s.components.a.available;
  const availB = s.components.b.available;
  const availBox = s.components.box.available;
  const expectedAvailable = Math.min(
    Math.floor(availA / needA),
    Math.floor(availB / needB),
    Math.floor(availBox / needBox),
  );
  assert(
    s.pack.available === expectedAvailable,
    "s1-pack-available-exact",
    `pack ${s.pack.available}, components ${availA}/${availB}/${availBox}, needs ${needA}/${needB}/${needBox}`,
  );
  const low = availA <= 1 || availB <= 1 || availBox <= 1;
  const expectedState = expectedAvailable <= 0 ? "out" : low ? "low" : "in";
  assert(
    s.pack.stockState === expectedState,
    "s1-pack-stock-state",
    `state ${s.pack.stockState}, expected ${expectedState}`,
  );
  assert(
    s.pack.variantStockState === expectedState,
    "s1-pack-variant-stock-state",
    `state ${s.pack.variantStockState}, expected ${expectedState}`,
  );
  assert(
    s.orders.every(
      (order) => order.status === "PENDING" || order.status === "CANCELLED",
    ),
    "s1-order-status-known",
    JSON.stringify(s.orders),
  );
};

const checkS2 = (s: S2Snap) => {
  for (const key of ["a", "b", "box"] as const) {
    const component = s.components[key];
    assert(
      component.available >= 0,
      `s2-${key}-available-non-negative`,
      `available ${component.available}`,
    );
    assert(
      component.reserved >= 0,
      `s2-${key}-reserved-non-negative`,
      `reserved ${component.reserved}`,
    );
  }
  if (s.readyStock) {
    assert(
      s.readyStock.available >= 0,
      "s2-ready-available-non-negative",
      `available ${s.readyStock.available}`,
    );
    assert(
      s.readyStock.reserved >= 0,
      "s2-ready-reserved-non-negative",
      `reserved ${s.readyStock.reserved}`,
    );
  }
  const needs: Record<ComponentKey, number> = { a: 1, b: 1, box: 1 };
  for (const key of ["a", "b", "box"] as const) {
    const stock = s.recipe.stocks.find(
      (row) => row.inventoryId === s.componentInventories[key],
    );
    assert(
      stock !== undefined,
      `s2-recipe-stock-${key}-present`,
      `recipe stocks ${JSON.stringify(s.recipe.stocks)}`,
    );
    needs[key] = stock?.perPack ?? 1;
    assert(
      stock?.quantity === s.components[key].available,
      `s2-recipe-left-matches-stock-${key}`,
      `recipe ${stock?.quantity}, stock ${s.components[key].available}`,
    );
  }
  const unassembled = Math.min(
    Math.floor(s.components.a.available / needs.a),
    Math.floor(s.components.b.available / needs.b),
    Math.floor(s.components.box.available / needs.box),
  );
  assert(
    s.recipe.available === unassembled,
    "s2-recipe-available-exact",
    `recipe ${s.recipe.available}, unassembled ${unassembled}`,
  );
  const expectedReady = s.readyStock ? s.readyStock.available : null;
  assert(
    s.recipe.ready === expectedReady,
    "s2-recipe-ready-exact",
    `recipe ${s.recipe.ready}, stock ${expectedReady}`,
  );
  const readyLeft = s.readyStock ? s.readyStock.available : 0;
  const expectedAvailable = unassembled + readyLeft;
  assert(
    s.pack.available === expectedAvailable,
    "s2-pack-available-exact",
    `pack ${s.pack.available}, expected ${expectedAvailable} (ready ${readyLeft}, unassembled ${unassembled})`,
  );
  assert(
    s.pack.ready === expectedReady,
    "s2-pack-ready-exact",
    `pack ${s.pack.ready}, expected ${expectedReady}`,
  );
  const readyOnHand = s.readyStock
    ? s.readyStock.available + s.readyStock.reserved
    : 0;
  for (const key of ["a", "b", "box"] as const) {
    const component = s.components[key];
    const onHand = component.available + component.reserved;
    assert(
      onHand + needs[key] * readyOnHand === 8,
      `s2-conserve-${key}`,
      `onHand ${onHand}, ready ${readyOnHand}, need ${needs[key]}`,
    );
  }
  const componentsLow =
    s.components.a.available <= 1 ||
    s.components.b.available <= 1 ||
    s.components.box.available <= 1;
  const readyLow = s.recipe.readyStockId === null || readyLeft <= 1;
  const expectedState =
    expectedAvailable <= 0
      ? "out"
      : componentsLow && readyLow
        ? "low"
        : "in";
  assert(
    s.pack.stockState === expectedState,
    "s2-pack-stock-state",
    `state ${s.pack.stockState}, expected ${expectedState}`,
  );
  assert(
    s.pack.variantStockState === expectedState,
    "s2-pack-variant-stock-state",
    `state ${s.pack.variantStockState}, expected ${expectedState}`,
  );
  assert(
    s.orders.every(
      (order) => order.status === "PENDING" || order.status === "CANCELLED",
    ),
    "s2-order-status-known",
    JSON.stringify(s.orders),
  );
};

const checkS3 = async (s: S3Snap) => {
  for (const key of ["a", "b"] as const) {
    const component = s.components[key];
    assert(
      component.available >= 0,
      `s3-${key}-available-non-negative`,
      `available ${component.available}`,
    );
    assert(
      component.reserved >= 0,
      `s3-${key}-reserved-non-negative`,
      `reserved ${component.reserved}`,
    );
  }
  const duo = s.pack.variants.find((variant) => variant.role === "duo");
  const solo = s.pack.variants.find((variant) => variant.role === "solo");
  assert(duo !== undefined, "s3-duo-present", "duo variant missing");
  assert(solo !== undefined, "s3-solo-present", "solo variant missing");
  const duoAvailable = Math.min(
    s.components.a.available,
    s.components.b.available,
  );
  assert(
    duo?.available === duoAvailable,
    "s3-duo-available-exact",
    `duo ${duo?.available}, expected ${duoAvailable}`,
  );
  assert(
    solo?.available === s.components.a.available,
    "s3-solo-available-exact",
    `solo ${solo?.available}, expected ${s.components.a.available}`,
  );
  const duoLow =
    s.components.a.available <= 1 || s.components.b.available <= 1;
  const soloLow = s.components.a.available <= 1;
  const expectedDuoState =
    duoAvailable <= 0 ? "out" : duoLow ? "low" : "in";
  const soloAvailable = s.components.a.available;
  const expectedSoloState =
    soloAvailable <= 0 ? "out" : soloLow ? "low" : "in";
  assert(
    duo?.stockState === expectedDuoState,
    "s3-duo-stock-state",
    `duo ${duo?.stockState}, expected ${expectedDuoState}`,
  );
  assert(
    solo?.stockState === expectedSoloState,
    "s3-solo-stock-state",
    `solo ${solo?.stockState}, expected ${expectedSoloState}`,
  );
  const sellableDuo = duoAvailable > 0;
  const sellableSolo = soloAvailable > 0;
  const expectedTopState =
    (sellableDuo || sellableSolo)
      ? !(sellableDuo && sellableSolo ) || duoLow || soloLow
        ? "low"
        : "in"
      : "out";
  assert(
    s.pack.stockState === expectedTopState,
    "s3-pack-stock-state",
    `state ${s.pack.stockState}, expected ${expectedTopState}`,
  );
  const duoPrice = duo?.price ?? -1;
  const soloPrice = solo?.price ?? -1;
  assert(duoPrice >= 0, "s3-duo-price-present", `duo price ${duoPrice}`);
  assert(soloPrice >= 0, "s3-solo-price-present", `solo price ${soloPrice}`);
  const shelf = await testDb.db.query.priceListListing.findFirst({
    where: { productId: s.packId, priceListId: spiceWorldPriceListId },
    columns: { priceMin: true, priceMax: true, variantCount: true },
  });
  assert(shelf !== undefined, "s3-price-shelf-present", "no price list row");
  assert(
    shelf?.priceMin === Math.min(duoPrice, soloPrice),
    "s3-price-shelf-min-exact",
    `min ${shelf?.priceMin}, expected ${Math.min(duoPrice, soloPrice)}`,
  );
  assert(
    shelf?.priceMax === Math.max(duoPrice, soloPrice),
    "s3-price-shelf-max-exact",
    `max ${shelf?.priceMax}, expected ${Math.max(duoPrice, soloPrice)}`,
  );
  assert(
    shelf?.variantCount === 2,
    "s3-price-shelf-variant-count",
    `count ${shelf?.variantCount}`,
  );
  const cart = s.cart;
  assert(
    cart.subtotalAmount ===
      cart.lines.reduce((sum, line) => sum + line.totalPrice, 0),
    "s3-cart-subtotal-exact",
    `subtotal ${cart.subtotalAmount}, lines ${JSON.stringify(cart.lines)}`,
  );
  assert(
    cart.totalAmount ===
      cart.subtotalAmount - cart.discountAmount + cart.shippingAmount,
    "s3-cart-total-exact",
    `total ${cart.totalAmount}`,
  );
  for (const line of cart.lines) {
    assert(
      line.quantity > 0,
      "s3-cart-line-quantity-positive",
      `quantity ${line.quantity}`,
    );
    assert(
      line.totalPrice === line.unitPrice * line.quantity,
      "s3-cart-line-total-exact",
      `line ${JSON.stringify(line)}`,
    );
    assert(
      line.variantId === s.variantIds.duo,
      "s3-cart-line-variant-duo",
      `variant ${line.variantId}`,
    );
    assert(
      line.unitPrice === duoPrice,
      "s3-cart-line-price-matches-pack",
      `unit ${line.unitPrice}, pack ${duoPrice}`,
    );
  }
  for (const order of s.orders) {
    assert(
      order.status === "PENDING" || order.status === "CANCELLED",
      "s3-order-status-known",
      `status ${order.status}`,
    );
    assert(
      order.items.length === 1,
      "s3-order-single-line",
      `items ${JSON.stringify(order.items)}`,
    );
    for (const item of order.items) {
      assert(
        item.variantId === s.variantIds.duo,
        "s3-order-variant-duo",
        `variant ${item.variantId}`,
      );
      assert(
        item.quantity === 1,
        "s3-order-item-quantity",
        `quantity ${item.quantity}`,
      );
      assert(
        [1500, 1600, 1700].includes(item.unitPrice),
        "s3-order-unit-price-known",
        `unit price ${item.unitPrice}`,
      );
      assert(
        item.totalPrice === item.unitPrice * item.quantity,
        "s3-order-line-total-exact",
        `item ${JSON.stringify(item)}`,
      );
    }
  }
};

export default test<Act, State, { shop: typeof shop }>({
  id: "bundle-assembly-races",
  description:
    "Concurrent pack slot edits, component changes, assembly, sales and price edits stay serialized, conserve stock and leave every derived row exact.",
  maxSteps: 14,
  concurrency: 2,
  hosts: { shop },
  cover: { slots: 0, assembly: 0, pricing: 0 },
  state: () => ({ outcomes: [] }),
  choices(w): Choice<Act>[] {
    const scenario = scenarioOf(w.seed);
    const s = w.snapshots.shop;
    if (s.scenario !== scenario) {
      return [];
    }
    if (s.scenario === 0) {
      return choicesS1(s);
    }
    if (s.scenario === 1) {
      return choicesS2(s);
    }
    return choicesS3(s);
  },
  act(w, action) {
    w.hosts.shop.send(action);
  },
  reply(w, sent, raw) {
    const a = sent.action as Act;
    const r = raw as Reply;
    if (a.op === "setSlot") {
      if (r.status === 200) {
        assert(
          r.code === null,
          "set-slot-success-code-empty",
          `unexpected error ${r.code}`,
        );
        assert(
          r.version === (a.version as number) + 1,
          "set-slot-version-bumped-once",
          `sent ${a.version}, got ${r.version}`,
        );
      } else {
        assert(
          r.status === 409 && r.code === "VERSION_CONFLICT",
          "set-slot-conflict-status",
          `got ${r.status} ${r.code}`,
        );
      }
      w.state.outcomes.push({
        step: sent.step,
        op: a.op,
        status: r.status,
        code: r.code,
      });
      return;
    }
    if (a.op === "priceEdit") {
      if (r.status === 200) {
        assert(
          r.code === null,
          "price-edit-success-code-empty",
          `unexpected error ${r.code}`,
        );
        assert(
          r.version === (a.version as number) + 1,
          "price-edit-version-bumped-once",
          `sent ${a.version}, got ${r.version}`,
        );
      } else {
        assert(
          r.status === 409 && r.code === "VERSION_CONFLICT",
          "price-edit-conflict-status",
          `got ${r.status} ${r.code}`,
        );
      }
      w.state.outcomes.push({
        step: sent.step,
        op: a.op,
        status: r.status,
        code: r.code,
      });
      return;
    }
    if (a.op === "adjust") {
      assert(
        r.status === 200 ||
          (r.status === 409 && r.code === "INSUFFICIENT_STOCK"),
        "adjust-outcome-valid",
        `got ${r.status} ${r.code}`,
      );
      return;
    }
    if (a.op === "draftComponent") {
      assert(
        r.status === 409 && r.code === "PRODUCT_IN_BUNDLE",
        "draft-component-refused",
        `got ${r.status} ${r.code}`,
      );
      return;
    }
    if (a.op === "deleteComponent") {
      assert(
        r.status === 409 && r.code === "PRODUCT_IN_BUNDLE",
        "delete-component-refused",
        `got ${r.status} ${r.code}`,
      );
      return;
    }
    if (a.op === "assemble") {
      assert(
        r.status === 200 || (r.status === 409 && r.code === "ASSEMBLY_SHORT"),
        "assemble-outcome-valid",
        `got ${r.status} ${r.code}`,
      );
      return;
    }
    if (a.op === "disassemble") {
      assert(
        r.status === 200 || (r.status === 409 && r.code === "READY_SHORT"),
        "disassemble-outcome-valid",
        `got ${r.status} ${r.code}`,
      );
      return;
    }
    if (a.op === "sale") {
      if (r.status === 201) {
        assert(
          r.orderId !== null,
          "sale-order-present",
          "successful checkout returned no order",
        );
      } else {
        const priceChanged =
          w.snapshots.shop.scenario === 2 && r.code === "PRICE_CHANGED";
        assert(
          r.status === 409 &&
            (r.code === "INSUFFICIENT_STOCK" || priceChanged),
          "sale-refused-status",
          `got ${r.status} ${r.code}`,
        );
      }
      return;
    }
    if (a.op === "cancel") {
      assert(
        r.status === 200 || r.status === 409,
        "cancel-outcome-valid",
        `got ${r.status} ${r.code}`,
      );
      return;
    }
    if (a.op === "cartAdd") {
      assert(
        r.status === 200,
        "cart-add-outcome-valid",
        `got ${r.status} ${r.code}`,
      );
    }
    if (a.op === "cartRemove") {
      assert(
        r.status === 200 || (r.status === 422 && r.code === "PATCH_REJECTED"),
        "cart-remove-outcome-valid",
        `got ${r.status} ${r.code}`,
      );
    }
  },
  async check(w) {
    const [level, reserved, allocation, listing, bundleStock, priceList, cartKey] =
      await Promise.all([
        levelDrift(testDb),
        reservedDrift(testDb),
        allocationDrift(testDb),
        listingDrift(testDb),
        bundleStockDrift(testDb),
        priceListListingDrift(testDb),
        cartKeyDrift(testDb),
      ]);
    assert(level.length === 0, "drift-level-empty", JSON.stringify(level));
    assert(
      reserved.length === 0,
      "drift-reserved-empty",
      JSON.stringify(reserved),
    );
    assert(
      allocation.length === 0,
      "drift-allocation-empty",
      JSON.stringify(allocation),
    );
    assert(listing.length === 0, "drift-listing-empty", JSON.stringify(listing));
    assert(
      bundleStock.length === 0,
      "drift-bundle-stock-empty",
      JSON.stringify(bundleStock),
    );
    assert(
      priceList.length === 0,
      "drift-price-list-empty",
      JSON.stringify(priceList),
    );
    assert(cartKey.length === 0, "drift-cart-key-empty", JSON.stringify(cartKey));
    const edits = w.state.outcomes.filter(
      (outcome) => outcome.op === "setSlot" || outcome.op === "priceEdit",
    );
    const checked = new Set<string>();
    for (const outcome of edits) {
      const key = `${outcome.step}:${outcome.op}`;
      if (checked.has(key)) {
        continue;
      }
      checked.add(key);
      const peers = edits.filter(
        (other) => other.step === outcome.step && other.op === outcome.op,
      );
      if (peers.length >= 2) {
        const succeeded = peers.filter((peer) => peer.status === 200).length;
        const conflicts = peers.filter(
          (peer) => peer.status === 409 && peer.code === "VERSION_CONFLICT",
        ).length;
        assert(
          succeeded === 1 && conflicts === peers.length - 1,
          "edit-round-single-winner",
          `${key} ${JSON.stringify(peers)}`,
        );
      }
    }
    const s = w.snapshots.shop;
    if (s.scenario === 0) {
      w.collect("slots");
      checkS1(s);
    } else if (s.scenario === 1) {
      w.collect("assembly");
      checkS2(s);
    } else {
      w.collect("pricing");
      await checkS3(s);
    }
  },
});
