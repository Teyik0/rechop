import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { cartRouter } = await import("@rechop/server/modules/carts");
const { collectionRouter } = await import(
  "@rechop/server/modules/collections"
);
const { discountRouter } = await import("@rechop/server/modules/discounts");
const { productsRouter } = await import("@rechop/server/modules/products");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSession,
  createSessionCookie,
  createShop,
  createTestStock,
  createTestVariant,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  shippingAddress,
  shopOrigin,
  translated,
} = await import("../utils/helper");
const {
  allocationDrift,
  bundleStockDrift,
  cartKeyDrift,
  discountUsedDrift,
  levelDrift,
  listingDrift,
  orderDiscountDrift,
  orderNumberDrift,
  priceListListingDrift,
  reservedDrift,
  surchargeDrift,
} = await import("../utils/drift");
const {
  discountTable,
  inventoryTable,
  orderItemTable,
  orderTable,
  productTable,
} = await import("../../drizzle/schema");
const { eq, inArray } = await import("drizzle-orm");
const { spiceWorldStoreId } = await import("../tear/harness");

await mockStripe();
await mockUtapi();
const adminCookie = await createSessionCookie(testDb);
const adminProducts = treaty(productsRouter, {
  headers: { cookie: adminCookie },
});
const adminCollections = treaty(collectionRouter, {
  headers: { cookie: adminCookie },
});
const adminDiscounts = treaty(discountRouter, {
  headers: { cookie: adminCookie },
});

const cumin = `${import.meta.dir}/../public/cumin.webp`;
const SHIPPING = 500;
const STOCK = 1000;
const BASE_1 = 1500;
const BASE_2 = 1700;
const SURCHARGE_B1 = 150;
const SURCHARGE_B2 = 80;
const SURCHARGE_P1 = 50;
const SURCHARGE_P2 = 30;
const SURCHARGE_B1_EDIT = 250;
const RACE_B1 = 350;
const RACE_PRICE1 = 1800;
const GIFT_PRICE = 800;
const GIFT_MIN = 3000;
const GIFT_MIN_ALT = 6000;

const shippingFor = (net: number) => (net > 5000 ? 0 : SHIPPING);

let trialSequence = 0;

const suffixOf = (seed: bigint) => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  let rest = seed;
  let suffix = "";
  for (let index = 0; index < 12; index += 1) {
    suffix += alphabet[Number(((rest % 26n) + 26n) % 26n)];
    rest /= 26n;
  }
  return suffix;
};

const lettersOf = (value: number) => {
  let n = value;
  let letters = "";
  do {
    letters = String.fromCharCode(97 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
};

const scenarioOf = (seed: bigint): 0 | 1 =>
  Number((((seed % 2n) + 2n) % 2n) as bigint) as 0 | 1;

const hashOf = (entries: string[]) =>
  new Bun.CryptoHasher("sha256")
    .update(entries.toSorted().join(","))
    .digest("hex");

interface SelectionSnap {
  optionId: string;
  quantity: number;
  slotId: string;
  surcharge: number;
  variantId: string | null;
}

interface LineSnap {
  available: number | null;
  discountAmount: number;
  giftOf: string | null;
  id: string | null;
  issue: string | null;
  quantity: number;
  selections: SelectionSnap[];
  totalPrice: number;
  unitPrice: number;
  variantId: string;
}

interface PromoSnap {
  amount: number;
  code: string | null;
  discountId: string;
  missingAmount: number | null;
  missingQuantity: number | null;
  shippingAmount: number;
  status: string;
}

interface CartSnap {
  blockedBy: string | null;
  currency: string;
  discountAmount: number;
  lines: LineSnap[];
  promotions: PromoSnap[];
  shippingAmount: number;
  subtotalAmount: number;
  totalAmount: number;
}

interface RawSelection {
  optionId: string;
  quantity: number;
  slotId: string;
  surcharge: number;
  variantId: string | null;
}

interface RawLine {
  available: number | null;
  discountAmount: number;
  giftOf: string | null;
  id: string | null;
  issue: string | null;
  quantity: number;
  selections: RawSelection[];
  totalPrice: number;
  unitPrice: number;
  variantId: string;
}

interface RawPromo {
  amount: number;
  code: string | null;
  discountId: string;
  missingAmount: number | null;
  missingQuantity: number | null;
  shippingAmount: number;
  status: string;
}

interface RawCart {
  blockedBy: string | null;
  currency: string;
  discountAmount: number;
  lines: RawLine[];
  promotions: RawPromo[];
  shippingAmount: number;
  subtotalAmount: number;
  totalAmount: number;
}

const summarizeCart = (
  cart: RawCart | null | undefined,
): CartSnap | null =>
  cart
    ? {
        blockedBy: cart.blockedBy,
        currency: cart.currency,
        discountAmount: cart.discountAmount,
        lines: cart.lines.map((line) => ({
          available: line.available,
          discountAmount: line.discountAmount,
          giftOf: line.giftOf,
          id: line.id,
          issue: line.issue,
          quantity: line.quantity,
          selections: line.selections.map((selection) => ({
            optionId: selection.optionId,
            quantity: selection.quantity,
            slotId: selection.slotId,
            surcharge: selection.surcharge,
            variantId: selection.variantId ?? null,
          })),
          totalPrice: line.totalPrice,
          unitPrice: line.unitPrice,
          variantId: line.variantId,
        })),
        promotions: cart.promotions.map((promotion) => ({
          amount: promotion.amount,
          code: promotion.code,
          discountId: promotion.discountId,
          missingAmount: promotion.missingAmount,
          missingQuantity: promotion.missingQuantity,
          shippingAmount: promotion.shippingAmount,
          status: promotion.status,
        })),
        shippingAmount: cart.shippingAmount,
        subtotalAmount: cart.subtotalAmount,
        totalAmount: cart.totalAmount,
      }
    : null;

interface RawOrderItem {
  discountAmount: number;
  giftOf: string | null;
  quantity: number;
  totalPrice: number;
  unitPrice: number;
  variantId: string | null;
}

interface RawOrder {
  currency: string;
  discountAmount: number;
  discountCode: string | null;
  discountCodeId: string | null;
  id: string;
  items: RawOrderItem[];
  shippingAmount: number;
  status: string;
  subtotalAmount: number;
  totalAmount: number;
}

interface OrderReplyItem {
  discountAmount: number;
  giftOf: string | null;
  quantity: number;
  totalPrice: number;
  unitPrice: number;
  variantId: string | null;
}

interface OrderReply {
  currency: string;
  discountAmount: number;
  discountCode: string | null;
  discountCodeId: string | null;
  id: string;
  items: OrderReplyItem[];
  shippingAmount: number;
  status: string;
  subtotalAmount: number;
  totalAmount: number;
}

const summarizeOrder = (order: RawOrder): OrderReply => ({
  currency: order.currency,
  discountAmount: order.discountAmount,
  discountCode: order.discountCode,
  discountCodeId: order.discountCodeId,
  id: order.id,
  items: order.items.map((item) => ({
    discountAmount: item.discountAmount,
    giftOf: item.giftOf,
    quantity: item.quantity,
    totalPrice: item.totalPrice,
    unitPrice: item.unitPrice,
    variantId: item.variantId,
  })),
  shippingAmount: order.shippingAmount,
  status: order.status,
  subtotalAmount: order.subtotalAmount,
  totalAmount: order.totalAmount,
});

interface OrderItemDbSnap {
  allocatedAmount: number | null;
  configKey: string;
  discountAmount: number;
  giftOf: string | null;
  id: string;
  orderId: string;
  parentId: string | null;
  quantity: number;
  totalPrice: number;
  unitPrice: number;
  variantId: string | null;
}

interface OrderDbSnap {
  currency: string;
  discountAmount: number;
  discountCode: string | null;
  discountCodeId: string | null;
  id: string;
  items: OrderItemDbSnap[];
  shippingAmount: number;
  status: string;
  storeId: string;
  subtotalAmount: number;
  totalAmount: number;
}

const readOrders = async (orderIds: string[]): Promise<OrderDbSnap[]> => {
  if (!orderIds.length) {
    return [];
  }
  const [orders, items] = await Promise.all([
    testDb.db
      .select({
        id: orderTable.id,
        storeId: orderTable.storeId,
        status: orderTable.status,
        currency: orderTable.currency,
        subtotalAmount: orderTable.subtotalAmount,
        discountAmount: orderTable.discountAmount,
        shippingAmount: orderTable.shippingAmount,
        totalAmount: orderTable.totalAmount,
        discountCode: orderTable.discountCode,
        discountCodeId: orderTable.discountCodeId,
      })
      .from(orderTable)
      .where(inArray(orderTable.id, orderIds))
      .orderBy(orderTable.id),
    testDb.db
      .select({
        id: orderItemTable.id,
        orderId: orderItemTable.orderId,
        parentId: orderItemTable.parentId,
        variantId: orderItemTable.variantId,
        quantity: orderItemTable.quantity,
        unitPrice: orderItemTable.unitPrice,
        totalPrice: orderItemTable.totalPrice,
        discountAmount: orderItemTable.discountAmount,
        allocatedAmount: orderItemTable.allocatedAmount,
        configKey: orderItemTable.configKey,
        giftOf: orderItemTable.giftOf,
      })
      .from(orderItemTable)
      .where(inArray(orderItemTable.orderId, orderIds)),
  ]);
  const byOrder = Map.groupBy(items, (item) => item.orderId);
  return orders.map((order) => ({
    ...order,
    items: byOrder.get(order.id) ?? [],
  }));
};

const errorCodeOf = (error: unknown): string | null => {
  if (!error || typeof error !== "object") {
    return null;
  }
  if ("code" in error) {
    return String(error.code);
  }
  const value = "value" in error ? error.value : undefined;
  if (value && typeof value === "object" && "code" in value) {
    return String(value.code);
  }
  return null;
};

const statusOf = (error: unknown, status: unknown, fallback: number) => {
  if (typeof status === "number") {
    return status;
  }
  if (
    error &&
    typeof error === "object" &&
    "status" in error &&
    typeof error.status === "number"
  ) {
    return error.status;
  }
  return fallback;
};

const cartReply = (
  op: string,
  result: {
    data: RawCart | null | undefined;
    error: unknown;
    status?: number;
  },
  successStatus = 200,
): Reply => ({
  op,
  status: statusOf(
    result.error,
    result.status,
    result.data ? successStatus : 500,
  ),
  errorCode: errorCodeOf(result.error),
  cart: summarizeCart(result.data),
  order: null,
  skipped: null,
});

const mutationReply = (
  op: string,
  result: {
    data: unknown;
    error: unknown;
    status?: number;
  },
  successStatus = 200,
): Reply => ({
  op,
  status: statusOf(
    result.error,
    result.status,
    result.data ? successStatus : 500,
  ),
  errorCode: errorCodeOf(result.error),
  cart: null,
  order: null,
  skipped: null,
});

const mergeReply = (
  op: string,
  result: {
    data: { cart: RawCart; skipped: string[] } | null | undefined;
    error: unknown;
    status?: number;
  },
): Reply => ({
  op,
  status: statusOf(result.error, result.status, result.data ? 200 : 500),
  errorCode: errorCodeOf(result.error),
  cart: summarizeCart(result.data?.cart),
  order: null,
  skipped: result.data?.skipped ?? null,
});

const checkoutReply = (
  op: string,
  result: {
    data: { order: RawOrder } | null | undefined;
    error: unknown;
    status?: number;
  },
): Reply => ({
  op,
  status: statusOf(result.error, result.status, result.data ? 201 : 500),
  errorCode: errorCodeOf(result.error),
  cart: null,
  order: result.data?.order ? summarizeOrder(result.data.order) : null,
  skipped: null,
});

const activeLines = (cart: CartSnap) =>
  cart.lines.filter((line) => line.issue === null);

const sumBy = <T>(items: T[], pick: (item: T) => number) =>
  items.reduce((sum, item) => sum + pick(item), 0);

const assertCartShape = (cart: CartSnap, prefix: string) => {
  assert(
    cart.subtotalAmount >= 0 &&
      cart.discountAmount >= 0 &&
      cart.shippingAmount >= 0 &&
      cart.totalAmount >= 0,
    `${prefix}-non-negative`,
    JSON.stringify(cart),
  );
  assert(
    cart.totalAmount ===
      cart.subtotalAmount - cart.discountAmount + cart.shippingAmount,
    `${prefix}-total-formula`,
    JSON.stringify(cart),
  );
  assert(
    cart.shippingAmount === shippingFor(cart.subtotalAmount - cart.discountAmount),
    `${prefix}-shipping`,
    JSON.stringify(cart),
  );
  for (const line of cart.lines) {
    assert(
      line.quantity >= 1 &&
        line.unitPrice >= 0 &&
        line.totalPrice === line.unitPrice * line.quantity,
      `${prefix}-line-formula`,
      JSON.stringify(line),
    );
    assert(
      line.discountAmount >= 0 && line.discountAmount <= line.totalPrice,
      `${prefix}-line-discount`,
      JSON.stringify(line),
    );
    if (line.giftOf !== null) {
      assert(
        line.id === null,
        `${prefix}-gift-id-null`,
        JSON.stringify(line),
      );
      assert(
        line.discountAmount === line.totalPrice,
        `${prefix}-gift-free`,
        JSON.stringify(line),
      );
      assert(
        line.selections.length === 0,
        `${prefix}-gift-simple`,
        JSON.stringify(line),
      );
    }
  }
  const active = activeLines(cart);
  assert(
    cart.subtotalAmount === sumBy(active, (line) => line.totalPrice),
    `${prefix}-subtotal-lines`,
    JSON.stringify({ cart, active }),
  );
  assert(
    cart.discountAmount === sumBy(active, (line) => line.discountAmount),
    `${prefix}-discount-lines`,
    JSON.stringify({ cart, active }),
  );
  if (cart.lines.length === 0) {
    assert(
      cart.blockedBy === "The cart is empty",
      `${prefix}-empty-blocked`,
      JSON.stringify(cart),
    );
  }
  if (cart.blockedBy === null) {
    assert(
      cart.lines.length > 0 &&
        cart.lines.every((line) => line.issue === null),
      `${prefix}-ready-lines`,
      JSON.stringify(cart.lines),
    );
  }
  if (cart.lines.length > 0 && cart.lines.some((line) => line.issue !== null)) {
    assert(
      cart.blockedBy !== null,
      `${prefix}-blocked-lines`,
      JSON.stringify(cart),
    );
  }
};

const selectionSignatureOf = (selections: SelectionSnap[]) =>
  selections
    .map(
      ({ slotId, optionId, variantId, quantity }) =>
        `${slotId}:${optionId}:${variantId ?? "-"}:${quantity}`,
    )
    .toSorted()
    .join(",");

const lineSignature = (line: LineSnap) =>
  selectionSignatureOf(line.selections);

const findLineBySignature = (cart: CartSnap, signature: string) =>
  cart.lines.find(
    (line) => line.giftOf === null && lineSignature(line) === signature,
  );

interface ComponentInfo {
  inventoryId: string;
  productId: string;
  variantId: string;
}

interface PackFixture {
  a: ComponentInfo;
  b: ComponentInfo;
  boxInventoryId: string;
  firstSlotId: string;
  keyX: string;
  keyY: string;
  m1: ComponentInfo;
  m2: ComponentInfo;
  optionA: string;
  optionB: string;
  optionPicks: string;
  packId: string;
  secondSlotId: string;
  sigX: string;
  sigY: string;
  thirdSlotId: string;
  variantId: string;
}

interface PackViewOption {
  collectionId?: string | null;
  id: string;
  inventoryId?: string | null;
  surcharges?: Record<string, number>;
  variantId?: string | null;
}

interface PackViewSlot {
  id: string;
  options: PackViewOption[];
  quantity: number;
}

interface PackViewVariant {
  id: string;
  prices: Record<string, number>;
  slots: PackViewSlot[];
}

interface PackView {
  id: string;
  variants: PackViewVariant[];
  version: number;
}

type SlotWriteOption =
  | {
      collectionId: string;
      surcharges: { amount: number; storeId: string }[];
    }
  | {
      inventoryId: string;
      surcharges: { amount: number; storeId: string }[];
    }
  | {
      surcharges: { amount: number; storeId: string }[];
      variantId: string;
    };

interface SlotWriteSnap {
  id: string;
  options: SlotWriteOption[];
  quantity: number;
}

const targetOfViewOption = (option: PackViewOption): SlotWriteOption => {
  const surcharges = Object.entries(option.surcharges ?? {}).map(
    ([storeId, amount]) => ({ amount, storeId }),
  );
  if (typeof option.variantId === "string") {
    return { surcharges, variantId: option.variantId };
  }
  if (typeof option.inventoryId === "string") {
    return { inventoryId: option.inventoryId, surcharges };
  }
  return { collectionId: option.collectionId as string, surcharges };
};

const slotWritesOf = (view: PackView): SlotWriteSnap[] =>
  view.variants[0]?.slots.map((slot) => ({
    id: slot.id,
    options: slot.options.map(targetOfViewOption),
    quantity: slot.quantity,
  })) ?? [];

const readPackView = async (packId: string): Promise<PackView> => {
  const { data, error } = await adminProducts
    .products({ id: packId })
    .get({ query: { locale: LOCALE } });
  if (error || !data || data.kind !== "BUNDLE") {
    throw new Error(`pack read failed: ${JSON.stringify({ error, data })}`);
  }
  return data as unknown as PackView;
};

const buildPack = async (
  suffix: string,
  storePricing: {
    base: number;
    id: string;
    surchargeB: number;
    surchargeP: number;
  }[],
): Promise<PackFixture> => {
  const [a, b, m1, m2] = await Promise.all([
    createTestVariant(testDb, { price: 400, stock: STOCK }),
    createTestVariant(testDb, { price: 700, stock: STOCK }),
    createTestVariant(testDb, { price: 300, stock: STOCK }),
    createTestVariant(testDb, { price: 350, stock: STOCK }),
  ]);
  const box = await createTestStock(testDb, { onHand: STOCK });
  const { data: collection, error: collectionError } =
    await adminCollections.collections.post({
      handle: `picks-${suffix}`,
      translations: named(`picks ${suffix}`),
      productIds: [m1.productId, m2.productId],
    });
  if (collectionError || !collection) {
    throw new Error(
      `collection setup failed: ${JSON.stringify(collectionError)}`,
    );
  }
  const { data: posted, error: postError } = await adminProducts.products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${suffix}`),
    status: "PUBLISHED",
    images: [{ position: 0, file: file(cumin) }],
    variants: [
      {
        prices: storePricing.map((store) => ({
          amount: store.base,
          storeId: store.id,
        })),
        names: named("choice box"),
        slots: [
          {
            quantity: 2,
            options: [
              { variantId: a.id },
              {
                variantId: b.id,
                surcharges: storePricing.map((store) => ({
                  amount: store.surchargeB,
                  storeId: store.id,
                })),
              },
            ],
          },
          {
            quantity: 1,
            options: [
              {
                collectionId: collection.id,
                surcharges: storePricing.map((store) => ({
                  amount: store.surchargeP,
                  storeId: store.id,
                })),
              },
            ],
          },
          { quantity: 1, options: [{ inventoryId: box.id }] },
        ],
      },
    ],
  });
  if (postError || !posted) {
    throw new Error(`pack setup failed: ${JSON.stringify(postError)}`);
  }
  const view = await readPackView(posted.id);
  const variant = view.variants[0];
  if (!variant) {
    throw new Error("pack fixture has no variant");
  }
  const first = variant.slots.find((slot) =>
    slot.options.some((option) => option.variantId === a.id),
  );
  const second = variant.slots.find((slot) =>
    slot.options.some((option) => option.collectionId === collection.id),
  );
  const third = variant.slots.find((slot) =>
    slot.options.some((option) => option.inventoryId === box.id),
  );
  if (!(first && second && third)) {
    throw new Error("pack fixture has unexpected slots");
  }
  const optionA = first.options.find(
    (option) => option.variantId === a.id,
  )?.id;
  const optionB = first.options.find(
    (option) => option.variantId === b.id,
  )?.id;
  const optionPicks = second.options.find(
    (option) => option.collectionId === collection.id,
  )?.id;
  if (!(optionA && optionB && optionPicks)) {
    throw new Error("pack fixture has unexpected options");
  }
  const xEntries = [
    `${first.id}:${optionA}:-:1`,
    `${first.id}:${optionB}:-:1`,
    `${second.id}:${optionPicks}:${m1.id}:1`,
  ];
  const yEntries = [
    `${first.id}:${optionA}:-:2`,
    `${second.id}:${optionPicks}:${m2.id}:1`,
  ];
  return {
    a: {
      inventoryId: a.inventoryId,
      productId: a.productId,
      variantId: a.id,
    },
    b: {
      inventoryId: b.inventoryId,
      productId: b.productId,
      variantId: b.id,
    },
    boxInventoryId: box.id,
    firstSlotId: first.id,
    keyX: hashOf(xEntries),
    keyY: hashOf(yEntries),
    m1: {
      inventoryId: m1.inventoryId,
      productId: m1.productId,
      variantId: m1.id,
    },
    m2: {
      inventoryId: m2.inventoryId,
      productId: m2.productId,
      variantId: m2.id,
    },
    optionA,
    optionB,
    optionPicks,
    packId: view.id,
    secondSlotId: second.id,
    sigX: xEntries.toSorted().join(","),
    sigY: yEntries.toSorted().join(","),
    thirdSlotId: third.id,
    variantId: variant.id,
  };
};

const packSelections = (
  pack: PackFixture,
  config: "x" | "y",
  reverse = false,
) => {
  const selections =
    config === "x"
      ? [
          { optionId: pack.optionA, quantity: 1 },
          { optionId: pack.optionB, quantity: 1 },
          {
            optionId: pack.optionPicks,
            quantity: 1,
            variantId: pack.m1.variantId,
          },
        ]
      : [
          { optionId: pack.optionA, quantity: 2 },
          {
            optionId: pack.optionPicks,
            quantity: 1,
            variantId: pack.m2.variantId,
          },
        ];
  return reverse ? selections.toReversed() : selections;
};

const packItem = (
  pack: PackFixture,
  config: "x" | "y",
  quantity: number,
  reverse = false,
) => ({
  quantity,
  selections: packSelections(pack, config, reverse),
  variantId: pack.variantId,
});

const cartClient = (cookie: string) =>
  treaty(cartRouter, {
    headers: { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
  });

const guestClient = () =>
  treaty(cartRouter, {
    headers: { [PUBLIC_ORIGIN_HEADER]: shopOrigin },
  });

interface Shopper {
  cart: ReturnType<typeof cartClient>;
  cookie: string;
  userId: string;
}

const makeShopper = async (): Promise<Shopper> => {
  const session = await createSession(testDb, "customer");
  return {
    cart: cartClient(session.cookie),
    cookie: session.cookie,
    userId: session.userId,
  };
};

interface Trial0 {
  guest: ReturnType<typeof guestClient>;
  orderIds: string[];
  pack: PackFixture;
  scenario: 0;
  shopper1: Shopper;
  shopper2: Shopper;
  store1Id: string;
  store2Id: string;
  suffix: string;
}

interface Trial1 {
  choosePromoId: string;
  gift: ComponentInfo;
  giftCreate: Promise<{ data: { id: string } | null; error: unknown; status?: number }> | null;
  giftPromoId: string | null;
  guest: ReturnType<typeof guestClient>;
  orderIds: string[];
  pack: PackFixture;
  scenario: 1;
  shopper: Shopper;
  store1Id: string;
  suffix: string;
}

type Trial = Trial0 | Trial1;

type S0Act =
  | { op: "s0AddXAndYStore1" }
  | { op: "s0AddXStore1" }
  | { op: "s0AddXStore2" }
  | { currency: "EUR"; expectedTotal: number; op: "s0Checkout" }
  | { op: "s0EditSurcharge"; surcharge1: number; version: number }
  | { op: "s0QuoteStore1" }
  | { op: "s0QuoteStore2" }
  | { currency: "EUR"; expectedTotal: number; op: "s0RaceCheckoutStore1" }
  | { currency: "EUR"; expectedTotal: number; op: "s0RaceCheckoutStore2" }
  | { op: "s0RaceAddXStore1" }
  | { op: "s0RaceAddYStore1" }
  | { op: "s0RaceComponentStatus"; status: "DRAFT" | "PUBLISHED"; version: number }
  | { op: "s0RaceEditSurcharge"; surcharge1: number; version: number }
  | { op: "s0RacePackPrice"; price: number; version: number }
  | { op: "s0RaceQuoteStore1" }
  | { op: "s0RaceQuoteStore2" }
  | { lineId: string; op: "s0RaceRemoveStore1" }
  | { lineId: string; op: "s0RaceSetStore1"; quantity: number }
  | { op: "s0RaceSlotQty"; quantity: number; version: number }
  | {
      items: { id: string; quantity: number }[];
      op: "s0SetLines";
    }
  | { currency: "EUR"; expectedTotal: number; op: "s0StaleCheckout" };

type S1Act =
  | { op: "s1AddX" }
  | { op: "s1AddY" }
  | { currency: "EUR"; expectedTotal: number; op: "s1Checkout" }
  | { op: "s1CreateGift" }
  | { op: "s1DisableChoose"; version: number }
  | { op: "s1Quote" }
  | { op: "s1RaceAddX" }
  | { op: "s1RaceAddY" }
  | { currency: "EUR"; expectedTotal: number; op: "s1RaceCheckout" }
  | { op: "s1RaceEditMinSubtotal"; minSubtotal: number; version: number }
  | { op: "s1RaceEditPrice"; price: number; version: number }
  | { op: "s1RaceQuote" }
  | { lineId: string; op: "s1RaceRemove" }
  | { lineId: string; op: "s1RaceSet"; quantity: number }
  | { currency: "EUR"; expectedTotal: number; op: "s1StaleCheckout" };

type Act = S0Act | S1Act;

interface Reply {
  cart: CartSnap | null;
  errorCode: string | null;
  op: string;
  order: OrderReply | null;
  skipped: string[] | null;
  status: number;
}

interface State {
  store2LineId: string | null;
  xLineId: string | null;
  yLineId: string | null;
}

interface Drifts {
  allocation: string[];
  bundleStock: string[];
  cartKey: string[];
  discountUsed: string[];
  level: string[];
  listing: string[];
  orderDiscount: string[];
  orderNumber: string[];
  priceListListing: { priceListId: string; productId: string }[];
  reserved: string[];
  surcharge: string[];
}

interface PackSnap0 {
  m1Status: string;
  m1Version: number;
  price1: number;
  price2: number;
  slotQuantities: Record<string, number>;
  surcharge1: Record<string, number>;
  surcharge2: Record<string, number>;
  version: number;
}

interface PackSnap1 {
  price1: number;
  slotQuantities: Record<string, number>;
  surcharge1: Record<string, number>;
  version: number;
}

interface DiscountSnap {
  active: boolean;
  id: string;
  minSubtotal: number;
  version: number;
}

interface InventorySnap {
  onHand: number;
  reserved: number;
}

interface S0Snap {
  carts: { store1: CartSnap; store2: CartSnap };
  drifts: Drifts;
  ids: {
    aVariantId: string;
    bVariantId: string;
    firstSlotId: string;
    keyX: string;
    keyY: string;
    m1VariantId: string;
    m2VariantId: string;
    optionA: string;
    optionB: string;
    optionPicks: string;
    secondSlotId: string;
    sigX: string;
    sigY: string;
    variantId: string;
  };
  inventories: {
    a: InventorySnap;
    b: InventorySnap;
    box: InventorySnap;
    m1: InventorySnap;
    m2: InventorySnap;
  };
  orders: OrderDbSnap[];
  pack: PackSnap0;
  scenario: 0;
}

interface S1Snap {
  cart: CartSnap;
  choosePromo: DiscountSnap;
  drifts: Drifts;
  giftPromo: DiscountSnap | null;
  ids: {
    aVariantId: string;
    bVariantId: string;
    firstSlotId: string;
    giftVariantId: string;
    keyX: string;
    keyY: string;
    m1VariantId: string;
    m2VariantId: string;
    optionA: string;
    optionB: string;
    optionPicks: string;
    secondSlotId: string;
    sigX: string;
    sigY: string;
    variantId: string;
  };
  inventories: {
    a: InventorySnap;
    b: InventorySnap;
    box: InventorySnap;
    gift: InventorySnap;
    m1: InventorySnap;
    m2: InventorySnap;
  };
  orders: OrderDbSnap[];
  pack: PackSnap1;
  scenario: 1;
}

type Snap = S0Snap | S1Snap;

const readDrifts = async (): Promise<Drifts> => {
  const [
    allocation,
    bundleStock,
    cartKey,
    discountUsed,
    level,
    listing,
    orderDiscount,
    orderNumber,
    priceListListing,
    reserved,
    surcharge,
  ] = await Promise.all([
    allocationDrift(testDb),
    bundleStockDrift(testDb),
    cartKeyDrift(testDb),
    discountUsedDrift(testDb),
    levelDrift(testDb),
    listingDrift(testDb),
    orderDiscountDrift(testDb),
    orderNumberDrift(testDb),
    priceListListingDrift(testDb),
    reservedDrift(testDb),
    surchargeDrift(testDb),
  ]);
  return {
    allocation,
    bundleStock,
    cartKey,
    discountUsed,
    level,
    listing,
    orderDiscount,
    orderNumber,
    priceListListing,
    reserved,
    surcharge,
  };
};

const assertDrifts = (drifts: Drifts, prefix: string) => {
  for (const [key, value] of Object.entries(drifts)) {
    assert(
      value.length === 0,
      `${prefix}-${key}-drift`,
      JSON.stringify(value),
    );
  }
};

const openScenario0 = async (suffix: string): Promise<Trial0> => {
  const store2 = await createShop(adminCookie);
  const [pack, shopper1, shopper2] = await Promise.all([
    buildPack(suffix, [
      {
        base: BASE_1,
        id: spiceWorldStoreId,
        surchargeB: SURCHARGE_B1,
        surchargeP: SURCHARGE_P1,
      },
      {
        base: BASE_2,
        id: store2.id,
        surchargeB: SURCHARGE_B2,
        surchargeP: SURCHARGE_P2,
      },
    ]),
    makeShopper(),
    makeShopper(),
  ]);
  return {
    guest: guestClient(),
    orderIds: [],
    pack,
    scenario: 0,
    shopper1,
    shopper2,
    store1Id: spiceWorldStoreId,
    store2Id: store2.id,
    suffix,
  };
};

const chooseBody = (pack: PackFixture, suffix: string) => ({
  translations: named(`choose ${suffix}`),
  type: "BUY_GET" as const,
  kind: "PERCENT" as const,
  value: 100,
  appliesTo: "ITEMS" as const,
  automatic: true,
  combinable: false,
  minSubtotal: 0,
  minQuantity: 2,
  getQuantity: 1,
  gift: false,
  oncePerCustomer: false,
  targets: [
    { role: "BUY" as const, variantId: pack.variantId },
    { role: "GET" as const, variantId: pack.variantId },
  ],
});

const choosePatchBody = (pack: PackFixture, active: boolean) => ({
  type: "BUY_GET" as const,
  kind: "PERCENT" as const,
  value: 100,
  appliesTo: "ITEMS" as const,
  combinable: false,
  minSubtotal: 0,
  minQuantity: 2,
  getQuantity: 1,
  gift: false,
  oncePerCustomer: false,
  active,
  startsAt: new Date("2020-01-01T00:00:00.000Z"),
  endsAt: null,
  targets: [
    { role: "BUY" as const, variantId: pack.variantId },
    { role: "GET" as const, variantId: pack.variantId },
  ],
});

const giftBody = (
  pack: PackFixture,
  gift: ComponentInfo,
  suffix: string,
) => ({
  translations: named(`gift ${suffix}`),
  type: "BUY_GET" as const,
  kind: "PERCENT" as const,
  value: 100,
  appliesTo: "ITEMS" as const,
  automatic: true,
  combinable: false,
  minSubtotal: GIFT_MIN,
  minQuantity: 1,
  getQuantity: 1,
  gift: true,
  oncePerCustomer: false,
  targets: [
    { role: "BUY" as const, variantId: pack.variantId },
    { role: "GET" as const, variantId: gift.variantId },
  ],
});

const giftPatchBody = (
  pack: PackFixture,
  gift: ComponentInfo,
  minSubtotal: number,
) => ({
  type: "BUY_GET" as const,
  kind: "PERCENT" as const,
  value: 100,
  appliesTo: "ITEMS" as const,
  combinable: false,
  minSubtotal,
  minQuantity: 1,
  getQuantity: 1,
  gift: true,
  oncePerCustomer: false,
  active: true,
  startsAt: new Date("2020-01-01T00:00:00.000Z"),
  endsAt: null,
  targets: [
    { role: "BUY" as const, variantId: pack.variantId },
    { role: "GET" as const, variantId: gift.variantId },
  ],
});

const openScenario1 = async (suffix: string): Promise<Trial1> => {
  const pack = await buildPack(suffix, [
    {
      base: BASE_1,
      id: spiceWorldStoreId,
      surchargeB: SURCHARGE_B1,
      surchargeP: SURCHARGE_P1,
    },
  ]);
  const [gift, shopper] = await Promise.all([
    createTestVariant(testDb, { price: GIFT_PRICE, stock: STOCK }),
    makeShopper(),
  ]);
  const { data: choose, error: chooseError } = await adminDiscounts.discounts.post(
    chooseBody(pack, suffix),
  );
  if (chooseError || !choose) {
    throw new Error(`choose promo setup failed: ${JSON.stringify(chooseError)}`);
  }
  return {
    choosePromoId: choose.id,
    gift: {
      inventoryId: gift.inventoryId,
      productId: gift.productId,
      variantId: gift.id,
    },
    giftCreate: null,
    giftPromoId: null,
    guest: guestClient(),
    orderIds: [],
    pack,
    scenario: 1,
    shopper,
    store1Id: spiceWorldStoreId,
    suffix,
  };
};

const editSurchargeSlots = (
  view: PackView,
  pack: PackFixture,
  storeId: string,
  surcharge: number,
): SlotWriteSnap[] =>
  slotWritesOf(view).map((slot) => ({
    ...slot,
    options: slot.options.map((option) =>
      "variantId" in option && option.variantId === pack.b.variantId
        ? {
            ...option,
            surcharges: [
              ...option.surcharges.filter((entry) => entry.storeId !== storeId),
              { amount: surcharge, storeId },
            ],
          }
        : option,
    ),
  }));

const runS0Action = async (trial: Trial0, a: S0Act): Promise<Reply> => {
  const store1 = trial.shopper1.cart.stores({ storeId: trial.store1Id });
  const store2 = trial.shopper2.cart.stores({ storeId: trial.store2Id });
  const query = { query: { locale: LOCALE } };
  if (a.op === "s0AddXStore1") {
    const result = await store1.cart.patch(
      { items: { add: [packItem(trial.pack, "x", 1, true)] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s0AddXAndYStore1") {
    const result = await store1.cart.patch(
      {
        items: {
          add: [
            packItem(trial.pack, "x", 1),
            packItem(trial.pack, "y", 1),
          ],
        },
      },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s0SetLines") {
    const result = await store1.cart.patch(
      { items: { set: a.items } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s0AddXStore2") {
    const result = await store2.cart.merge.post(
      { items: [packItem(trial.pack, "x", 1)] },
      query,
    );
    return mergeReply(a.op, result);
  }
  if (a.op === "s0QuoteStore1" || a.op === "s0RaceQuoteStore1") {
    const result = await trial.guest
      .stores({ storeId: trial.store1Id })
      .cart.quote.post(
        {
          items: [packItem(trial.pack, "x", 2), packItem(trial.pack, "y", 2)],
        },
        query,
      );
    return cartReply(a.op, result);
  }
  if (a.op === "s0QuoteStore2" || a.op === "s0RaceQuoteStore2") {
    const result = await trial.guest
      .stores({ storeId: trial.store2Id })
      .cart.quote.post(
        {
          items: [packItem(trial.pack, "x", 2), packItem(trial.pack, "y", 2)],
        },
        query,
      );
    return cartReply(a.op, result);
  }
  if (a.op === "s0RaceAddXStore1") {
    const result = await store1.cart.patch(
      { items: { add: [packItem(trial.pack, "x", 1, true)] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s0RaceAddYStore1") {
    const result = await store1.cart.patch(
      { items: { add: [packItem(trial.pack, "y", 1)] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s0RaceSetStore1") {
    const result = await store1.cart.patch(
      { items: { set: [{ id: a.lineId, quantity: a.quantity }] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s0RaceRemoveStore1") {
    const result = await store1.cart.patch(
      { items: { remove: [a.lineId] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s0EditSurcharge" || a.op === "s0RaceEditSurcharge") {
    const view = await readPackView(trial.pack.packId);
    const result = await adminProducts
      .products({ id: trial.pack.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: trial.pack.variantId,
                slots: editSurchargeSlots(
                  view,
                  trial.pack,
                  trial.store1Id,
                  a.surcharge1,
                ),
              },
            ],
          },
        },
        { headers: { "x-version": a.version } },
      );
    return mutationReply(a.op, result);
  }
  if (a.op === "s0RaceSlotQty") {
    const view = await readPackView(trial.pack.packId);
    const slots = slotWritesOf(view).map((slot) =>
      slot.id === trial.pack.firstSlotId
        ? { ...slot, quantity: a.quantity }
        : slot,
    );
    const result = await adminProducts
      .products({ id: trial.pack.packId })
      .patch(
        {
          variants: {
            update: [{ id: trial.pack.variantId, slots }],
          },
        },
        { headers: { "x-version": a.version } },
      );
    return mutationReply(a.op, result);
  }
  if (a.op === "s0RacePackPrice") {
    const result = await adminProducts
      .products({ id: trial.pack.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: trial.pack.variantId,
                prices: {
                  update: [{ amount: a.price, storeId: trial.store1Id }],
                },
              },
            ],
          },
        },
        { headers: { "x-version": a.version } },
      );
    return mutationReply(a.op, result);
  }
  if (a.op === "s0RaceComponentStatus") {
    const result = await adminProducts
      .products({ id: trial.pack.m1.productId })
      .patch({ status: a.status }, { headers: { "x-version": a.version } });
    return mutationReply(a.op, result);
  }
  const client =
    a.op === "s0RaceCheckoutStore2" ? trial.shopper2.cart : trial.shopper1.cart;
  const result = await client.account.cart.checkout.post({
    shippingAddress,
    locale: LOCALE,
    expected: { currency: a.currency, total: a.expectedTotal },
  });
  return checkoutReply(a.op, result);
};

const runS1Action = async (trial: Trial1, a: S1Act): Promise<Reply> => {
  const store = trial.shopper.cart.stores({ storeId: trial.store1Id });
  const query = { query: { locale: LOCALE } };
  if (a.op === "s1AddX") {
    const result = await store.cart.merge.post(
      { items: [packItem(trial.pack, "x", 1)] },
      query,
    );
    return mergeReply(a.op, result);
  }
  if (a.op === "s1AddY") {
    const result = await store.cart.merge.post(
      { items: [packItem(trial.pack, "y", 2)] },
      query,
    );
    return mergeReply(a.op, result);
  }
  if (a.op === "s1RaceAddX") {
    const result = await store.cart.patch(
      { items: { add: [packItem(trial.pack, "x", 1)] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s1RaceAddY") {
    const result = await store.cart.patch(
      { items: { add: [packItem(trial.pack, "y", 1)] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s1Quote" || a.op === "s1RaceQuote") {
    const result = await trial.guest
      .stores({ storeId: trial.store1Id })
      .cart.quote.post(
        {
          items: [packItem(trial.pack, "x", 1), packItem(trial.pack, "y", 2)],
        },
        query,
      );
    return cartReply(a.op, result);
  }
  if (a.op === "s1RaceSet") {
    const result = await store.cart.patch(
      { items: { set: [{ id: a.lineId, quantity: a.quantity }] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s1RaceRemove") {
    const result = await store.cart.patch(
      { items: { remove: [a.lineId] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s1DisableChoose") {
    const result = await adminDiscounts
      .discounts({ id: trial.choosePromoId })
      .patch(choosePatchBody(trial.pack, false), {
        headers: { "x-version": a.version },
      });
    return mutationReply(a.op, result);
  }
  if (a.op === "s1CreateGift") {
    trial.giftCreate ??= adminDiscounts.discounts.post(
      giftBody(trial.pack, trial.gift, trial.suffix),
    );
    const result = await trial.giftCreate;
    trial.giftPromoId = result.data?.id ?? trial.giftPromoId;
    return mutationReply(a.op, result, 201);
  }
  if (a.op === "s1RaceEditPrice") {
    const result = await adminProducts
      .products({ id: trial.pack.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: trial.pack.variantId,
                prices: {
                  update: [{ amount: a.price, storeId: trial.store1Id }],
                },
              },
            ],
          },
        },
        { headers: { "x-version": a.version } },
      );
    return mutationReply(a.op, result);
  }
  if (a.op === "s1RaceEditMinSubtotal") {
    const result = await adminDiscounts
      .discounts({ id: trial.giftPromoId ?? "" })
      .patch(giftPatchBody(trial.pack, trial.gift, a.minSubtotal), {
        headers: { "x-version": a.version },
      });
    return mutationReply(a.op, result);
  }
  const result = await trial.shopper.cart.account.cart.checkout.post({
    shippingAddress,
    locale: LOCALE,
    expected: { currency: a.currency, total: a.expectedTotal },
  });
  return checkoutReply(a.op, result);
};

const observeScenario0 = async (trial: Trial0): Promise<S0Snap> => {
  const [cart1, cart2, view, productRows, inventoryRows, orders, drifts] =
    await Promise.all([
      trial.shopper1.cart
        .stores({ storeId: trial.store1Id })
        .cart.get({ query: { locale: LOCALE } }),
      trial.shopper2.cart
        .stores({ storeId: trial.store2Id })
        .cart.get({ query: { locale: LOCALE } }),
      adminProducts
        .products({ id: trial.pack.packId })
        .get({ query: { locale: LOCALE } }),
      testDb.db
        .select({
          id: productTable.id,
          status: productTable.status,
          version: productTable.version,
        })
        .from(productTable)
        .where(
          inArray(productTable.id, [
            trial.pack.packId,
            trial.pack.m1.productId,
          ]),
        ),
      testDb.db
        .select({
          id: inventoryTable.id,
          onHand: inventoryTable.onHand,
          reserved: inventoryTable.reserved,
        })
        .from(inventoryTable)
        .where(
          inArray(inventoryTable.id, [
            trial.pack.a.inventoryId,
            trial.pack.b.inventoryId,
            trial.pack.m1.inventoryId,
            trial.pack.m2.inventoryId,
            trial.pack.boxInventoryId,
          ]),
        ),
      readOrders(trial.orderIds),
      readDrifts(),
    ]);
  if (cart1.error || !cart1.data) {
    throw new Error(`cart 1 read failed: ${JSON.stringify(cart1.error)}`);
  }
  if (cart2.error || !cart2.data) {
    throw new Error(`cart 2 read failed: ${JSON.stringify(cart2.error)}`);
  }
  if (view.error || !view.data || view.data.kind !== "BUNDLE") {
    throw new Error(`pack read failed: ${JSON.stringify(view.error)}`);
  }
  const packView = view.data as unknown as PackView;
  const variant = packView.variants[0];
  if (!variant) {
    throw new Error("pack view has no variant");
  }
  const products = new Map(productRows.map((row) => [row.id, row] as const));
  const packProduct = products.get(trial.pack.packId);
  const m1Product = products.get(trial.pack.m1.productId);
  const inventories = new Map(
    inventoryRows.map((row) => [row.id, row] as const),
  );
  const a = inventories.get(trial.pack.a.inventoryId);
  const b = inventories.get(trial.pack.b.inventoryId);
  const m1 = inventories.get(trial.pack.m1.inventoryId);
  const m2 = inventories.get(trial.pack.m2.inventoryId);
  const box = inventories.get(trial.pack.boxInventoryId);
  if (!(packProduct && m1Product && a && b && m1 && m2 && box)) {
    throw new Error("pack scenario rows missing");
  }
  const surcharge1: Record<string, number> = {};
  const surcharge2: Record<string, number> = {};
  const slotQuantities: Record<string, number> = {};
  for (const slot of variant.slots) {
    slotQuantities[slot.id] = slot.quantity;
    for (const option of slot.options) {
      const charges = option.surcharges ?? {};
      surcharge1[option.id] = charges[trial.store1Id] ?? 0;
      surcharge2[option.id] = charges[trial.store2Id] ?? 0;
    }
  }
  return {
    carts: {
      store1: summarizeCart(cart1.data) as CartSnap,
      store2: summarizeCart(cart2.data) as CartSnap,
    },
    drifts,
    ids: {
      aVariantId: trial.pack.a.variantId,
      bVariantId: trial.pack.b.variantId,
      firstSlotId: trial.pack.firstSlotId,
      keyX: trial.pack.keyX,
      keyY: trial.pack.keyY,
      m1VariantId: trial.pack.m1.variantId,
      m2VariantId: trial.pack.m2.variantId,
      optionA: trial.pack.optionA,
      optionB: trial.pack.optionB,
      optionPicks: trial.pack.optionPicks,
      secondSlotId: trial.pack.secondSlotId,
      sigX: trial.pack.sigX,
      sigY: trial.pack.sigY,
      variantId: trial.pack.variantId,
    },
    inventories: {
      a: { onHand: a.onHand, reserved: a.reserved },
      b: { onHand: b.onHand, reserved: b.reserved },
      box: { onHand: box.onHand, reserved: box.reserved },
      m1: { onHand: m1.onHand, reserved: m1.reserved },
      m2: { onHand: m2.onHand, reserved: m2.reserved },
    },
    orders,
    pack: {
      m1Status: m1Product.status,
      m1Version: m1Product.version,
      price1: variant.prices[trial.store1Id] ?? 0,
      price2: variant.prices[trial.store2Id] ?? 0,
      slotQuantities,
      surcharge1,
      surcharge2,
      version: packProduct.version,
    },
    scenario: 0,
  };
};

const observeScenario1 = async (trial: Trial1): Promise<S1Snap> => {
  const discountIds = [
    trial.choosePromoId,
    ...(trial.giftPromoId ? [trial.giftPromoId] : []),
  ];
  const [cart, view, productRows, discountRows, inventoryRows, orders, drifts] =
    await Promise.all([
      trial.shopper.cart
        .stores({ storeId: trial.store1Id })
        .cart.get({ query: { locale: LOCALE } }),
      adminProducts
        .products({ id: trial.pack.packId })
        .get({ query: { locale: LOCALE } }),
      testDb.db
        .select({
          id: productTable.id,
          version: productTable.version,
        })
        .from(productTable)
        .where(eq(productTable.id, trial.pack.packId)),
      testDb.db
        .select({
          id: discountTable.id,
          active: discountTable.active,
          minSubtotal: discountTable.minSubtotal,
          version: discountTable.version,
        })
        .from(discountTable)
        .where(inArray(discountTable.id, discountIds)),
      testDb.db
        .select({
          id: inventoryTable.id,
          onHand: inventoryTable.onHand,
          reserved: inventoryTable.reserved,
        })
        .from(inventoryTable)
        .where(
          inArray(inventoryTable.id, [
            trial.pack.a.inventoryId,
            trial.pack.b.inventoryId,
            trial.pack.m1.inventoryId,
            trial.pack.m2.inventoryId,
            trial.pack.boxInventoryId,
            trial.gift.inventoryId,
          ]),
        ),
      readOrders(trial.orderIds),
      readDrifts(),
    ]);
  if (cart.error || !cart.data) {
    throw new Error(`cart read failed: ${JSON.stringify(cart.error)}`);
  }
  if (view.error || !view.data || view.data.kind !== "BUNDLE") {
    throw new Error(`pack read failed: ${JSON.stringify(view.error)}`);
  }
  const packView = view.data as unknown as PackView;
  const variant = packView.variants[0];
  const packProduct = productRows[0];
  if (!(variant && packProduct)) {
    throw new Error("pack fixture rows missing");
  }
  const discounts = new Map(
    discountRows.map((row) => [
      row.id,
      {
        active: row.active,
        id: row.id,
        minSubtotal: row.minSubtotal,
        version: row.version,
      },
    ]),
  );
  const choosePromo = discounts.get(trial.choosePromoId);
  if (!choosePromo) {
    throw new Error("choose promo row missing");
  }
  const giftPromo = trial.giftPromoId
    ? (discounts.get(trial.giftPromoId) ?? null)
    : null;
  const inventories = new Map(
    inventoryRows.map((row) => [row.id, row] as const),
  );
  const a = inventories.get(trial.pack.a.inventoryId);
  const b = inventories.get(trial.pack.b.inventoryId);
  const m1 = inventories.get(trial.pack.m1.inventoryId);
  const m2 = inventories.get(trial.pack.m2.inventoryId);
  const box = inventories.get(trial.pack.boxInventoryId);
  const gift = inventories.get(trial.gift.inventoryId);
  if (!(a && b && m1 && m2 && box && gift)) {
    throw new Error("pack scenario inventories missing");
  }
  const surcharge1: Record<string, number> = {};
  const slotQuantities: Record<string, number> = {};
  for (const slot of variant.slots) {
    slotQuantities[slot.id] = slot.quantity;
    for (const option of slot.options) {
      surcharge1[option.id] = option.surcharges?.[trial.store1Id] ?? 0;
    }
  }
  return {
    cart: summarizeCart(cart.data) as CartSnap,
    choosePromo,
    drifts,
    giftPromo,
    ids: {
      aVariantId: trial.pack.a.variantId,
      bVariantId: trial.pack.b.variantId,
      firstSlotId: trial.pack.firstSlotId,
      giftVariantId: trial.gift.variantId,
      keyX: trial.pack.keyX,
      keyY: trial.pack.keyY,
      m1VariantId: trial.pack.m1.variantId,
      m2VariantId: trial.pack.m2.variantId,
      optionA: trial.pack.optionA,
      optionB: trial.pack.optionB,
      optionPicks: trial.pack.optionPicks,
      secondSlotId: trial.pack.secondSlotId,
      sigX: trial.pack.sigX,
      sigY: trial.pack.sigY,
      variantId: trial.pack.variantId,
    },
    inventories: {
      a: { onHand: a.onHand, reserved: a.reserved },
      b: { onHand: b.onHand, reserved: b.reserved },
      box: { onHand: box.onHand, reserved: box.reserved },
      gift: { onHand: gift.onHand, reserved: gift.reserved },
      m1: { onHand: m1.onHand, reserved: m1.reserved },
      m2: { onHand: m2.onHand, reserved: m2.reserved },
    },
    orders,
    pack: {
      price1: variant.prices[trial.store1Id] ?? 0,
      slotQuantities,
      surcharge1,
      version: packProduct.version,
    },
    scenario: 1,
  };
};

const world = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;
    const scenario = scenarioOf(ctx.seed);
    if (scenario === 0) {
      return await openScenario0(suffix);
    }
    return await openScenario1(suffix);
  },
  act: async (trial, a) => {
    const reply =
      trial.scenario === 0
        ? await runS0Action(trial, a as S0Act)
        : await runS1Action(trial, a as S1Act);
    if (reply.order) {
      trial.orderIds.push(reply.order.id);
    }
    return reply;
  },
  observe: async (trial) => {
    if (trial.scenario === 0) {
      return await observeScenario0(trial);
    }
    return await observeScenario1(trial);
  },
  close: () => {},
});

const choicesScenario0 = (s: S0Snap, step: number): Choice<Act>[] => {
  if (step === 1) {
    return [choice<Act>({ op: "s0AddXStore1" })];
  }
  if (step === 2) {
    return [choice<Act>({ op: "s0AddXAndYStore1" })];
  }
  if (step === 3) {
    const xLine = findLineBySignature(s.carts.store1, s.ids.sigX);
    const yLine = findLineBySignature(s.carts.store1, s.ids.sigY);
    if (!(xLine?.id && yLine?.id)) {
      return [];
    }
    return [
      choice<Act>({
        items: [
          { id: xLine.id, quantity: 2 },
          { id: yLine.id, quantity: 1 },
        ],
        op: "s0SetLines",
      }),
    ];
  }
  if (step === 4) {
    return [choice<Act>({ op: "s0QuoteStore1" })];
  }
  if (step === 5) {
    return [choice<Act>({ op: "s0QuoteStore2" })];
  }
  if (step === 6) {
    return [choice<Act>({ op: "s0AddXStore2" })];
  }
  if (step === 7) {
    return [
      choice<Act>({
        op: "s0EditSurcharge",
        surcharge1: SURCHARGE_B1_EDIT,
        version: s.pack.version,
      }),
    ];
  }
  if (step === 8) {
    return [
      choice<Act>({
        currency: "EUR",
        expectedTotal: s.carts.store1.totalAmount - 1,
        op: "s0StaleCheckout",
      }),
    ];
  }
  if (step === 9) {
    return [
      choice<Act>({
        currency: "EUR",
        expectedTotal: s.carts.store1.totalAmount,
        op: "s0Checkout",
      }),
    ];
  }
  if (step > 13) {
    return [];
  }
  const currentSurcharge = s.pack.surcharge1[s.ids.optionB] ?? 0;
  const slotQuantity = s.pack.slotQuantities[s.ids.firstSlotId] ?? 0;
  const actions: S0Act[] = [
    { op: "s0RaceAddXStore1" },
    { op: "s0RaceAddYStore1" },
    { op: "s0RaceQuoteStore1" },
    { op: "s0RaceQuoteStore2" },
    {
      op: "s0RaceEditSurcharge",
      surcharge1:
        currentSurcharge === SURCHARGE_B1_EDIT ? RACE_B1 : SURCHARGE_B1_EDIT,
      version: s.pack.version,
    },
    {
      op: "s0RaceSlotQty",
      quantity: slotQuantity === 2 ? 1 : 2,
      version: s.pack.version,
    },
    {
      op: "s0RacePackPrice",
      price: s.pack.price1 === BASE_1 ? RACE_PRICE1 : BASE_1,
      version: s.pack.version,
    },
    {
      op: "s0RaceComponentStatus",
      status: s.pack.m1Status === "PUBLISHED" ? "DRAFT" : "PUBLISHED",
      version: s.pack.m1Version,
    },
  ];
  const line = s.carts.store1.lines.find((one) => one.id !== null);
  if (line?.id) {
    actions.push({
      lineId: line.id,
      op: "s0RaceSetStore1",
      quantity: line.quantity === 1 ? 2 : 1,
    });
    actions.push({ lineId: line.id, op: "s0RaceRemoveStore1" });
  }
  if (
    s.carts.store1.lines.length > 0 &&
    s.carts.store1.blockedBy === null
  ) {
    actions.push({
      currency: "EUR",
      expectedTotal: s.carts.store1.totalAmount,
      op: "s0RaceCheckoutStore1",
    });
  }
  if (
    s.carts.store2.lines.length > 0 &&
    s.carts.store2.blockedBy === null
  ) {
    actions.push({
      currency: "EUR",
      expectedTotal: s.carts.store2.totalAmount,
      op: "s0RaceCheckoutStore2",
    });
  }
  return actions.map((action) => choice<Act>(action));
};

const choicesScenario1 = (s: S1Snap, step: number): Choice<Act>[] => {
  if (step === 1) {
    return [choice<Act>({ op: "s1AddX" })];
  }
  if (step === 2) {
    return [choice<Act>({ op: "s1AddY" })];
  }
  if (step === 3) {
    return [choice<Act>({ op: "s1Quote" })];
  }
  if (step === 4) {
    return [
      choice<Act>({
        currency: "EUR",
        expectedTotal: s.cart.totalAmount,
        op: "s1Checkout",
      }),
    ];
  }
  if (step === 5) {
    return [
      choice<Act>({
        op: "s1DisableChoose",
        version: s.choosePromo.version,
      }),
    ];
  }
  if (step === 6) {
    return [choice<Act>({ op: "s1CreateGift" })];
  }
  if (step === 7) {
    return [
      choice<Act>({
        currency: "EUR",
        expectedTotal: s.cart.totalAmount - 1,
        op: "s1StaleCheckout",
      }),
    ];
  }
  if (step === 8) {
    return [
      choice<Act>({
        currency: "EUR",
        expectedTotal: s.cart.totalAmount,
        op: "s1Checkout",
      }),
    ];
  }
  if (step > 12) {
    return [];
  }
  const gift = s.giftPromo;
  if (!gift) {
    return [];
  }
  const actions: S1Act[] = [
    { op: "s1RaceAddX" },
    { op: "s1RaceAddY" },
    { op: "s1RaceQuote" },
    {
      op: "s1RaceEditPrice",
      price: s.pack.price1 === BASE_1 ? RACE_PRICE1 : BASE_1,
      version: s.pack.version,
    },
    {
      minSubtotal: gift.minSubtotal === GIFT_MIN ? GIFT_MIN_ALT : GIFT_MIN,
      op: "s1RaceEditMinSubtotal",
      version: gift.version,
    },
  ];
  const line = s.cart.lines.find(
    (one) => one.id !== null && one.giftOf === null,
  );
  if (line?.id) {
    actions.push({
      lineId: line.id,
      op: "s1RaceSet",
      quantity: line.quantity === 1 ? 2 : 1,
    });
    actions.push({ lineId: line.id, op: "s1RaceRemove" });
  }
  if (s.cart.lines.length > 0 && s.cart.blockedBy === null) {
    actions.push({
      currency: "EUR",
      expectedTotal: s.cart.totalAmount,
      op: "s1RaceCheckout",
    });
  }
  return actions.map((action) => choice<Act>(action));
};

const okCart = (r: Reply, op: string): CartSnap => {
  assert(
    r.status === 200 && r.errorCode === null,
    `${op}-ok`,
    `status ${r.status} code ${r.errorCode}`,
  );
  assert(r.cart !== null, `${op}-cart`, "reply has no cart");
  const cart = r.cart as CartSnap;
  assertCartShape(cart, `reply-${op}`);
  return cart;
};

const isRefusedPatch = (r: Reply) =>
  r.status === 422 && r.errorCode === "PATCH_REJECTED";

const isChoiceRefusal = (r: Reply) =>
  r.status === 409 &&
  (r.errorCode === "CHOICE_INCOMPLETE" ||
    r.errorCode === "CHOICE_UNAVAILABLE" ||
    r.errorCode === "INSUFFICIENT_STOCK" ||
    r.errorCode === "VARIANT_NOT_AVAILABLE");

const successOrConflict = (r: Reply) =>
  (r.status === 200 && r.errorCode === null) ||
  (r.status === 409 && r.errorCode === "VERSION_CONFLICT");

const checkoutRefusal = (r: Reply) =>
  r.status === 409 &&
  (r.errorCode === "PRICE_CHANGED" ||
    r.errorCode === "CART_EMPTY" ||
    r.errorCode === "CHOICE_INCOMPLETE" ||
    r.errorCode === "CHOICE_UNAVAILABLE" ||
    r.errorCode === "INSUFFICIENT_STOCK" ||
    r.errorCode === "VARIANT_NOT_AVAILABLE");

const assertLinePrice = (
  line: LineSnap,
  expected: {
    issue: string | null;
    price: number;
    quantity: number;
    signature: string;
    surcharge: Record<string, number>;
    variantId: string;
  },
  prefix: string,
) => {
  assert(
    line.variantId === expected.variantId &&
      lineSignature(line) === expected.signature &&
      line.quantity === expected.quantity &&
      line.issue === expected.issue,
    `${prefix}-line-shape`,
    JSON.stringify({ line, expected }),
  );
  assert(
    line.selections.every(
      (selection) =>
        selection.surcharge === (expected.surcharge[selection.optionId] ?? 0),
    ),
    `${prefix}-selection-surcharge`,
    JSON.stringify(line.selections),
  );
  assert(
    line.unitPrice ===
        expected.price +
          sumBy(
            line.selections,
            (selection) => selection.surcharge * selection.quantity,
          ) &&
      line.totalPrice === line.unitPrice * line.quantity,
    `${prefix}-line-price`,
    JSON.stringify({ line, expected }),
  );
};

const assertPackCart = (
  cart: CartSnap,
  options: {
    allowGift?: {
      giftPrice: number;
      promoId: string | null;
      variantId: string;
    };
    expectedIssue: (config: "x" | "y") => string | null;
    price: number;
    sigX: string;
    sigY: string;
    surcharge: Record<string, number>;
    variantId: string;
  },
  prefix: string,
) => {
  const seen: string[] = [];
  for (const line of cart.lines) {
    if (line.giftOf !== null) {
      const gift = options.allowGift;
      assert(
        gift !== undefined &&
          line.variantId === gift.variantId &&
          line.giftOf === gift.promoId &&
          line.id === null &&
          line.quantity === 1 &&
          line.issue === null &&
          line.unitPrice === gift.giftPrice &&
          line.totalPrice === gift.giftPrice &&
          line.discountAmount === gift.giftPrice &&
          line.selections.length === 0,
        `${prefix}-gift-line`,
        JSON.stringify({ line, gift }),
      );
      continue;
    }
    const signature = lineSignature(line);
    const config =
      signature === options.sigX ? "x" : signature === options.sigY ? "y" : null;
    assert(
      config !== null && line.variantId === options.variantId,
      `${prefix}-line-config`,
      JSON.stringify({ line, signature }),
    );
    assert(
      !seen.includes(signature),
      `${prefix}-duplicate-line`,
      JSON.stringify(cart.lines),
    );
    seen.push(signature);
    assert(
      line.selections.every(
        (selection) =>
          selection.surcharge ===
          (options.surcharge[selection.optionId] ?? 0),
      ),
      `${prefix}-selection-surcharge`,
      JSON.stringify({ line, surcharge: options.surcharge }),
    );
    assert(
      line.unitPrice ===
          options.price +
            sumBy(
              line.selections,
              (selection) => selection.surcharge * selection.quantity,
            ) &&
        line.totalPrice === line.unitPrice * line.quantity &&
        line.quantity >= 1,
      `${prefix}-line-price`,
      JSON.stringify({ line, price: options.price }),
    );
    const expectedIssue = config ? options.expectedIssue(config) : "IMPOSSIBLE";
    assert(
      line.issue === expectedIssue,
      `${prefix}-line-issue`,
      JSON.stringify({ line, expectedIssue }),
    );
    assert(
      line.discountAmount >= 0 && line.discountAmount <= line.totalPrice,
      `${prefix}-line-discount`,
      JSON.stringify(line),
    );
  }
  assertCartShape(cart, prefix);
};

const assertOrderSet = (
  orders: OrderDbSnap[],
  options: {
    components: { a: string; b: string; m1: string; m2: string };
    componentPrices: { a: number; b: number; m1: number; m2: number };
    gift?: { promoId: string | null; variantId: string };
    keyX: string;
    keyY: string;
    store1Id: string;
    variantId: string;
  },
  prefix: string,
) => {
  for (const order of orders) {
    assert(
      order.status === "PENDING" &&
        order.currency === "EUR" &&
        order.totalAmount ===
          order.subtotalAmount - order.discountAmount + order.shippingAmount,
      `${prefix}-order-shape`,
      JSON.stringify(order),
    );
    const parents = order.items.filter((item) => item.parentId === null);
    const children = order.items.filter((item) => item.parentId !== null);
    assert(
      parents.length > 0,
      `${prefix}-order-parents`,
      JSON.stringify(order),
    );
    assert(
      order.subtotalAmount === sumBy(parents, (item) => item.totalPrice),
      `${prefix}-order-subtotal`,
      JSON.stringify(parents),
    );
    assert(
      order.discountAmount === sumBy(parents, (item) => item.discountAmount),
      `${prefix}-order-discount`,
      JSON.stringify(parents),
    );
    const packParents = parents.filter((item) => item.giftOf === null);
    const giftParents = parents.filter((item) => item.giftOf !== null);
    assert(
      packParents.length > 0,
      `${prefix}-order-pack-parents`,
      JSON.stringify(parents),
    );
    assert(
      new Set(packParents.map((item) => item.configKey)).size ===
        packParents.length,
      `${prefix}-order-distinct-configs`,
      JSON.stringify(packParents),
    );
    assert(
      options.gift === undefined
        ? giftParents.length === 0
        : giftParents.length <= 1,
      `${prefix}-order-gift-count`,
      JSON.stringify(giftParents),
    );
    for (const giftParent of giftParents) {
      assert(
        options.gift !== undefined &&
          giftParent.variantId === options.gift.variantId &&
          giftParent.giftOf === options.gift.promoId &&
          giftParent.configKey === "" &&
          giftParent.quantity === 1 &&
          giftParent.unitPrice === GIFT_PRICE &&
          giftParent.totalPrice === GIFT_PRICE &&
          giftParent.discountAmount === GIFT_PRICE &&
          children.every((child) => child.parentId !== giftParent.id),
        `${prefix}-order-gift`,
        JSON.stringify(giftParent),
      );
    }
    let expectedKids = 0;
    for (const parent of packParents) {
      assert(
        parent.variantId === options.variantId &&
          (parent.configKey === options.keyX ||
            parent.configKey === options.keyY) &&
          parent.quantity >= 1 &&
          parent.unitPrice > 0 &&
          parent.totalPrice === parent.unitPrice * parent.quantity &&
          parent.discountAmount >= 0 &&
          parent.discountAmount <= parent.totalPrice,
        `${prefix}-order-parent`,
        JSON.stringify(parent),
      );
      const kids = children.filter((child) => child.parentId === parent.id);
      const config = parent.configKey === options.keyX ? "x" : "y";
      expectedKids += config === "x" ? 4 : 3;
      assert(
        kids.length === (config === "x" ? 4 : 3),
        `${prefix}-order-child-count`,
        JSON.stringify({ config, kids, parent }),
      );
      assert(
        sumBy(kids, (kid) => kid.allocatedAmount ?? 0) === parent.totalPrice,
        `${prefix}-order-allocation`,
        JSON.stringify({ kids, parent }),
      );
      assert(
        sumBy(kids, (kid) => kid.discountAmount) === parent.discountAmount,
        `${prefix}-order-child-discount`,
        JSON.stringify({ kids, parent }),
      );
      for (const kid of kids) {
        assert(
          kid.totalPrice === kid.unitPrice * kid.quantity &&
            kid.discountAmount >= 0 &&
            kid.discountAmount <= kid.totalPrice &&
            kid.allocatedAmount !== null &&
            kid.allocatedAmount >= 0,
          `${prefix}-order-child`,
          JSON.stringify(kid),
        );
      }
      const priced = order.storeId === options.store1Id;
      const expected = (
        variantId: string | null,
        quantity: number,
        unitPrice: number,
      ) => {
        const matching = kids.filter((kid) => kid.variantId === variantId);
        assert(
          matching.length === 1 &&
            matching[0]?.quantity === quantity &&
            matching[0]?.unitPrice === unitPrice,
          `${prefix}-order-child-match`,
          JSON.stringify({ kids, variantId, quantity, unitPrice }),
        );
      };
      if (config === "x") {
        expected(
          options.components.a,
          parent.quantity,
          priced ? options.componentPrices.a : 0,
        );
        expected(
          options.components.b,
          parent.quantity,
          priced ? options.componentPrices.b : 0,
        );
        expected(
          options.components.m1,
          parent.quantity,
          priced ? options.componentPrices.m1 : 0,
        );
        expected(null, parent.quantity, 0);
      } else {
        expected(
          options.components.a,
          parent.quantity * 2,
          priced ? options.componentPrices.a : 0,
        );
        expected(
          options.components.m2,
          parent.quantity,
          priced ? options.componentPrices.m2 : 0,
        );
        expected(null, parent.quantity, 0);
      }
    }
    assert(
      children.length === expectedKids,
      `${prefix}-order-children-total`,
      JSON.stringify(children),
    );
    assert(
      children.every((child) =>
        packParents.some((parent) => parent.id === child.parentId),
      ),
      `${prefix}-order-child-parent`,
      JSON.stringify(children),
    );
  }
};

const UNIT_X_1 = BASE_1 + SURCHARGE_B1 + SURCHARGE_P1;
const UNIT_Y_1 = BASE_1 + SURCHARGE_P1;
const UNIT_X_1_EDIT = BASE_1 + SURCHARGE_B1_EDIT + SURCHARGE_P1;
const UNIT_X_2 = BASE_2 + SURCHARGE_B2 + SURCHARGE_P2;
const UNIT_Y_2 = BASE_2 + SURCHARGE_P2;

const reservationsOf = (
  orders: OrderDbSnap[],
  keyX: string,
  keyY: string,
  prefix: string,
) => {
  const counts = { a: 0, b: 0, box: 0, gift: 0, m1: 0, m2: 0 };
  for (const order of orders) {
    for (const parent of order.items.filter(
      (item) => item.parentId === null,
    )) {
      if (parent.giftOf !== null) {
        counts.gift += parent.quantity;
        continue;
      }
      if (parent.configKey === keyX) {
        counts.a += parent.quantity;
        counts.b += parent.quantity;
        counts.m1 += parent.quantity;
        counts.box += parent.quantity;
      } else if (parent.configKey === keyY) {
        counts.a += 2 * parent.quantity;
        counts.m2 += parent.quantity;
        counts.box += parent.quantity;
      } else {
        assert(false, `${prefix}-reservation-config`, JSON.stringify(parent));
      }
    }
  }
  return counts;
};

const assertInventories = (
  inventories: Record<string, InventorySnap>,
  expected: Record<string, number>,
  names: string[],
  prefix: string,
) => {
  for (const name of names) {
    const held = inventories[name];
    assert(
      held !== undefined &&
        held.onHand === STOCK &&
        held.reserved === (expected[name] ?? 0),
      `${prefix}-inventory-${name}`,
      JSON.stringify({ expected: expected[name], held }),
    );
  }
};

const assertLooseS0Cart = (
  cart: CartSnap,
  ids: { sigX: string; sigY: string; variantId: string },
  prefix: string,
) => {
  const seen: string[] = [];
  for (const line of cart.lines) {
    assert(
      line.giftOf === null,
      `${prefix}-no-gift`,
      JSON.stringify(line),
    );
    const signature = lineSignature(line);
    assert(
      (signature === ids.sigX || signature === ids.sigY) &&
        line.variantId === ids.variantId,
      `${prefix}-line-signature`,
      JSON.stringify(line),
    );
    assert(
      !seen.includes(signature),
      `${prefix}-duplicate-line`,
      JSON.stringify(cart.lines),
    );
    seen.push(signature);
  }
};

const assertLooseS1Cart = (
  cart: CartSnap,
  ids: { giftVariantId: string; sigX: string; sigY: string; variantId: string },
  promoId: string | null,
  prefix: string,
) => {
  const seen: string[] = [];
  for (const line of cart.lines) {
    if (line.giftOf !== null) {
      assert(
        line.variantId === ids.giftVariantId &&
          line.giftOf === promoId &&
          line.id === null &&
          line.quantity === 1 &&
          line.issue === null &&
          line.unitPrice === GIFT_PRICE &&
          line.totalPrice === GIFT_PRICE &&
          line.discountAmount === GIFT_PRICE &&
          line.selections.length === 0,
        `${prefix}-gift-line`,
        JSON.stringify(line),
      );
      continue;
    }
    const signature = lineSignature(line);
    assert(
      (signature === ids.sigX || signature === ids.sigY) &&
        line.variantId === ids.variantId &&
        line.issue === null,
      `${prefix}-line-signature`,
      JSON.stringify(line),
    );
    assert(
      !seen.includes(signature),
      `${prefix}-duplicate-line`,
      JSON.stringify(cart.lines),
    );
    seen.push(signature);
  }
};

const replyHook = (
  w: { snapshots: { world: Snap }; state: State },
  sent: { action: unknown },
  raw: unknown,
) => {
  const s = w.snapshots.world;
  const r = raw as Reply;
  if (s.scenario === 0) {
    const a = sent.action as S0Act;
    if (a.op === "s0AddXStore1") {
      const cart = okCart(r, a.op);
      assert(
        cart.lines.length === 1,
        "s0-add-x-lines",
        JSON.stringify(cart.lines),
      );
      const line = cart.lines[0] as LineSnap;
      assert(
        line.variantId === s.ids.variantId &&
          lineSignature(line) === s.ids.sigX &&
          (line.quantity === 1 || line.quantity === 2) &&
          line.issue === null &&
          line.selections.every(
            (selection) =>
              selection.surcharge ===
              (s.pack.surcharge1[selection.optionId] ?? 0),
          ) &&
          line.unitPrice === UNIT_X_1 &&
          line.totalPrice === UNIT_X_1 * line.quantity,
        "s0-add-x-line-shape",
        JSON.stringify(line),
      );
      assert(
        line.id !== null &&
          line.discountAmount === 0 &&
          cart.subtotalAmount === line.totalPrice &&
          cart.discountAmount === 0 &&
          cart.shippingAmount === shippingFor(cart.subtotalAmount) &&
          cart.totalAmount === cart.subtotalAmount + cart.shippingAmount &&
          cart.blockedBy === null,
        "s0-add-x-cart",
        JSON.stringify(cart),
      );
      w.state.xLineId = line.id;
      return;
    }
    if (a.op === "s0AddXAndYStore1") {
      const cart = okCart(r, a.op);
      const xLine = findLineBySignature(cart, s.ids.sigX) as
        | LineSnap
        | undefined;
      const yLine = findLineBySignature(cart, s.ids.sigY) as
        | LineSnap
        | undefined;
      assert(
        cart.lines.length === 2 && xLine !== undefined && yLine !== undefined,
        "s0-add-xy-lines",
        JSON.stringify(cart.lines),
      );
      const x = xLine as LineSnap;
      const y = yLine as LineSnap;
      assert(
        x.variantId === s.ids.variantId &&
          lineSignature(x) === s.ids.sigX &&
          x.issue === null &&
          x.selections.every(
            (selection) =>
              selection.surcharge ===
              (s.pack.surcharge1[selection.optionId] ?? 0),
          ) &&
          x.unitPrice === UNIT_X_1 &&
          x.quantity >= 2 &&
          x.quantity <= 4 &&
          x.totalPrice === UNIT_X_1 * x.quantity &&
          y.variantId === s.ids.variantId &&
          lineSignature(y) === s.ids.sigY &&
          y.issue === null &&
          y.selections.every(
            (selection) =>
              selection.surcharge ===
              (s.pack.surcharge1[selection.optionId] ?? 0),
          ) &&
          y.unitPrice === UNIT_Y_1 &&
          y.quantity >= 1 &&
          y.quantity <= 2 &&
          y.totalPrice === UNIT_Y_1 * y.quantity,
        "s0-add-xy-lines",
        JSON.stringify({ x, y }),
      );
      assert(
        x.id !== null &&
          x.id === w.state.xLineId &&
          y.id !== null &&
          y.id !== x.id &&
          cart.subtotalAmount === x.totalPrice + y.totalPrice &&
          cart.discountAmount === 0 &&
          cart.shippingAmount === shippingFor(cart.subtotalAmount) &&
          cart.totalAmount === cart.subtotalAmount + cart.shippingAmount &&
          cart.blockedBy === null,
        "s0-add-xy-cart",
        JSON.stringify(cart),
      );
      w.state.yLineId = y.id;
      return;
    }
    if (a.op === "s0SetLines") {
      const cart = okCart(r, a.op);
      const xLine = findLineBySignature(cart, s.ids.sigX) as
        | LineSnap
        | undefined;
      const yLine = findLineBySignature(cart, s.ids.sigY) as
        | LineSnap
        | undefined;
      assert(
        cart.lines.length === 2 && xLine !== undefined && yLine !== undefined,
        "s0-set-lines-count",
        JSON.stringify(cart.lines),
      );
      assertLinePrice(
        xLine as LineSnap,
        {
          issue: null,
          price: s.pack.price1,
          quantity: 2,
          signature: s.ids.sigX,
          surcharge: s.pack.surcharge1,
          variantId: s.ids.variantId,
        },
        "s0-set-lines-x",
      );
      assertLinePrice(
        yLine as LineSnap,
        {
          issue: null,
          price: s.pack.price1,
          quantity: 1,
          signature: s.ids.sigY,
          surcharge: s.pack.surcharge1,
          variantId: s.ids.variantId,
        },
        "s0-set-lines-y",
      );
      assert(
        (xLine as LineSnap).id === w.state.xLineId &&
          (yLine as LineSnap).id === w.state.yLineId &&
          (xLine as LineSnap).unitPrice === UNIT_X_1 &&
          (yLine as LineSnap).unitPrice === UNIT_Y_1 &&
          cart.subtotalAmount === 2 * UNIT_X_1 + UNIT_Y_1 &&
          cart.discountAmount === 0 &&
          cart.shippingAmount === SHIPPING &&
          cart.totalAmount === 2 * UNIT_X_1 + UNIT_Y_1 + SHIPPING &&
          cart.blockedBy === null,
        "s0-set-lines-cart",
        JSON.stringify(cart),
      );
      return;
    }
    if (a.op === "s0QuoteStore1") {
      assert(
        r.status === 200 && r.errorCode === null,
        "s0-quote-store1-ok",
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.cart !== null, "s0-quote-store1-cart");
      const cart = r.cart as CartSnap;
      assertCartShape(cart, "reply-s0QuoteStore1");
      const xLine = findLineBySignature(cart, s.ids.sigX) as
        | LineSnap
        | undefined;
      const yLine = findLineBySignature(cart, s.ids.sigY) as
        | LineSnap
        | undefined;
      assert(
        cart.lines.length === 2 &&
          cart.lines.every((line) => line.id === null) &&
          xLine !== undefined &&
          yLine !== undefined,
        "s0-quote-store1-lines",
        JSON.stringify(cart.lines),
      );
      assertLinePrice(
        xLine as LineSnap,
        {
          issue: null,
          price: s.pack.price1,
          quantity: 2,
          signature: s.ids.sigX,
          surcharge: s.pack.surcharge1,
          variantId: s.ids.variantId,
        },
        "s0-quote-store1-x",
      );
      assertLinePrice(
        yLine as LineSnap,
        {
          issue: null,
          price: s.pack.price1,
          quantity: 2,
          signature: s.ids.sigY,
          surcharge: s.pack.surcharge1,
          variantId: s.ids.variantId,
        },
        "s0-quote-store1-y",
      );
      assert(
        (xLine as LineSnap).unitPrice === UNIT_X_1 &&
          (yLine as LineSnap).unitPrice === UNIT_Y_1 &&
          cart.subtotalAmount === 2 * UNIT_X_1 + 2 * UNIT_Y_1 &&
          cart.subtotalAmount === 6500 &&
          cart.discountAmount === 0 &&
          cart.shippingAmount === 0 &&
          cart.totalAmount === 6500 &&
          cart.blockedBy === null,
        "s0-quote-store1-totals",
        JSON.stringify(cart),
      );
      return;
    }
    if (a.op === "s0QuoteStore2") {
      assert(
        r.status === 200 && r.errorCode === null,
        "s0-quote-store2-ok",
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.cart !== null, "s0-quote-store2-cart");
      const cart = r.cart as CartSnap;
      assertCartShape(cart, "reply-s0QuoteStore2");
      const xLine = findLineBySignature(cart, s.ids.sigX) as
        | LineSnap
        | undefined;
      const yLine = findLineBySignature(cart, s.ids.sigY) as
        | LineSnap
        | undefined;
      assert(
        cart.lines.length === 2 &&
          cart.lines.every((line) => line.id === null) &&
          xLine !== undefined &&
          yLine !== undefined,
        "s0-quote-store2-lines",
        JSON.stringify(cart.lines),
      );
      assertLinePrice(
        xLine as LineSnap,
        {
          issue: null,
          price: s.pack.price2,
          quantity: 2,
          signature: s.ids.sigX,
          surcharge: s.pack.surcharge2,
          variantId: s.ids.variantId,
        },
        "s0-quote-store2-x",
      );
      assertLinePrice(
        yLine as LineSnap,
        {
          issue: null,
          price: s.pack.price2,
          quantity: 2,
          signature: s.ids.sigY,
          surcharge: s.pack.surcharge2,
          variantId: s.ids.variantId,
        },
        "s0-quote-store2-y",
      );
      assert(
        (xLine as LineSnap).unitPrice === UNIT_X_2 &&
          (yLine as LineSnap).unitPrice === UNIT_Y_2 &&
          cart.subtotalAmount === 2 * UNIT_X_2 + 2 * UNIT_Y_2 &&
          cart.subtotalAmount === 7080 &&
          cart.discountAmount === 0 &&
          cart.shippingAmount === 0 &&
          cart.totalAmount === 7080 &&
          cart.blockedBy === null,
        "s0-quote-store2-totals",
        JSON.stringify(cart),
      );
      return;
    }
    if (a.op === "s0AddXStore2") {
      const cart = okCart(r, a.op);
      assert(
        cart.lines.length === 1,
        "s0-add-store2-lines",
        JSON.stringify(cart.lines),
      );
      const line = cart.lines[0] as LineSnap;
      assertLinePrice(
        line,
        {
          issue: null,
          price: s.pack.price2,
          quantity: 1,
          signature: s.ids.sigX,
          surcharge: s.pack.surcharge2,
          variantId: s.ids.variantId,
        },
        "s0-add-store2",
      );
      assert(
        r.skipped !== null &&
          r.skipped.length === 0 &&
          line.id !== null &&
          line.quantity === 1 &&
          line.unitPrice === UNIT_X_2 &&
          line.totalPrice === UNIT_X_2 &&
          line.discountAmount === 0 &&
          cart.subtotalAmount === UNIT_X_2 &&
          cart.discountAmount === 0 &&
          cart.shippingAmount === SHIPPING &&
          cart.totalAmount === UNIT_X_2 + SHIPPING &&
          cart.blockedBy === null,
        "s0-add-store2-cart",
        JSON.stringify(cart),
      );
      w.state.store2LineId = line.id;
      return;
    }
    if (a.op === "s0EditSurcharge") {
      assert(
        successOrConflict(r),
        "s0-edit-surcharge-ok",
        `status ${r.status} code ${r.errorCode}`,
      );
      return;
    }
    if (a.op === "s0StaleCheckout") {
      assert(
        r.status === 409 && r.errorCode === "PRICE_CHANGED",
        "s0-stale-checkout-refused",
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.order === null, "s0-stale-checkout-no-order");
      return;
    }
    if (a.op === "s0Checkout") {
      assert(
        r.status === 201 && r.errorCode === null,
        "s0-checkout-ok",
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.order !== null, "s0-checkout-order");
      const order = r.order as OrderReply;
      assert(
        order.totalAmount === a.expectedTotal &&
          order.totalAmount === 2 * UNIT_X_1_EDIT + UNIT_Y_1 &&
          order.totalAmount === 5150 &&
          order.subtotalAmount === order.totalAmount &&
          order.discountAmount === 0 &&
          order.shippingAmount === 0 &&
          order.currency === "EUR" &&
          order.status === "PENDING" &&
          order.items.length === 2 &&
          order.items.some(
            (item) =>
              item.variantId === s.ids.variantId &&
              item.giftOf === null &&
              item.quantity === 2 &&
              item.unitPrice === UNIT_X_1_EDIT &&
              item.totalPrice === 2 * UNIT_X_1_EDIT &&
              item.discountAmount === 0,
          ) &&
          order.items.some(
            (item) =>
              item.variantId === s.ids.variantId &&
              item.giftOf === null &&
              item.quantity === 1 &&
              item.unitPrice === UNIT_Y_1 &&
              item.totalPrice === UNIT_Y_1 &&
              item.discountAmount === 0,
          ),
        "s0-checkout-order-shape",
        JSON.stringify(order),
      );
      return;
    }
    if (
      a.op === "s0RaceAddXStore1" ||
      a.op === "s0RaceAddYStore1" ||
      a.op === "s0RaceSetStore1" ||
      a.op === "s0RaceRemoveStore1"
    ) {
      if (isRefusedPatch(r) || isChoiceRefusal(r)) {
        return;
      }
      const cart = okCart(r, a.op);
      assertCartShape(cart, `reply-${a.op}`);
      assertLooseS0Cart(cart, s.ids, `reply-${a.op}`);
      return;
    }
    if (a.op === "s0RaceQuoteStore1" || a.op === "s0RaceQuoteStore2") {
      assert(
        r.status === 200 && r.errorCode === null,
        `${a.op}-ok`,
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.cart !== null, `${a.op}-cart`);
      const cart = r.cart as CartSnap;
      assertCartShape(cart, `reply-${a.op}`);
      assertLooseS0Cart(cart, s.ids, `reply-${a.op}`);
      assert(
        cart.lines.every((line) => line.id === null),
        `${a.op}-ids-null`,
        JSON.stringify(cart.lines),
      );
      return;
    }
    if (
      a.op === "s0RaceEditSurcharge" ||
      a.op === "s0RaceSlotQty" ||
      a.op === "s0RacePackPrice" ||
      a.op === "s0RaceComponentStatus"
    ) {
      assert(
        successOrConflict(r),
        `${a.op}-status`,
        `status ${r.status} code ${r.errorCode}`,
      );
      return;
    }
    if (a.op === "s0RaceCheckoutStore1" || a.op === "s0RaceCheckoutStore2") {
      if (r.status === 201) {
        assert(r.errorCode === null, `${a.op}-code`);
        assert(r.order !== null, `${a.op}-order`);
        const order = r.order as OrderReply;
        assert(
          order.totalAmount === a.expectedTotal &&
            order.currency === a.currency &&
            order.totalAmount ===
              order.subtotalAmount - order.discountAmount + order.shippingAmount &&
            order.items.length >= 1,
          `${a.op}-shape`,
          JSON.stringify(order),
        );
        return;
      }
      assert(
        checkoutRefusal(r),
        `${a.op}-refused`,
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.order === null, `${a.op}-no-order`);
    }
    return;
  }
  const a = sent.action as S1Act;
  if (a.op === "s1AddX") {
    const cart = okCart(r, a.op);
    assert(
      cart.lines.length === 1,
      "s1-add-x-lines",
      JSON.stringify(cart.lines),
    );
    const line = cart.lines[0] as LineSnap;
    assertLinePrice(
      line,
      {
        issue: null,
        price: s.pack.price1,
        quantity: 1,
        signature: s.ids.sigX,
        surcharge: s.pack.surcharge1,
        variantId: s.ids.variantId,
      },
      "s1-add-x",
    );
    const promo = cart.promotions[0];
    assert(
      r.skipped !== null &&
        r.skipped.length === 0 &&
        line.id !== null &&
        line.unitPrice === UNIT_X_1 &&
        line.totalPrice === UNIT_X_1 &&
        line.discountAmount === 0 &&
        cart.subtotalAmount === UNIT_X_1 &&
        cart.discountAmount === 0 &&
        cart.shippingAmount === SHIPPING &&
        cart.totalAmount === UNIT_X_1 + SHIPPING &&
        cart.blockedBy === null &&
        cart.promotions.length === 1 &&
        promo !== undefined &&
        promo.discountId === s.choosePromo.id &&
        promo.status === "almost" &&
        promo.amount === 0 &&
        promo.missingQuantity !== null &&
        promo.missingQuantity > 0,
      "s1-add-x-cart",
      JSON.stringify(cart),
    );
    w.state.xLineId = line.id;
    return;
  }
  if (a.op === "s1AddY") {
    const cart = okCart(r, a.op);
    const xLine = findLineBySignature(cart, s.ids.sigX) as
      | LineSnap
      | undefined;
    const yLine = findLineBySignature(cart, s.ids.sigY) as
      | LineSnap
      | undefined;
    assert(
      cart.lines.length === 2 && xLine !== undefined && yLine !== undefined,
      "s1-add-y-lines",
      JSON.stringify(cart.lines),
    );
    assertLinePrice(
      xLine as LineSnap,
      {
        issue: null,
        price: s.pack.price1,
        quantity: 1,
        signature: s.ids.sigX,
        surcharge: s.pack.surcharge1,
        variantId: s.ids.variantId,
      },
      "s1-add-y-x",
    );
    assertLinePrice(
      yLine as LineSnap,
      {
        issue: null,
        price: s.pack.price1,
        quantity: 2,
        signature: s.ids.sigY,
        surcharge: s.pack.surcharge1,
        variantId: s.ids.variantId,
      },
      "s1-add-y-y",
    );
    const x = xLine as LineSnap;
    const y = yLine as LineSnap;
    const promo = cart.promotions[0];
    assert(
      r.skipped !== null &&
        r.skipped.length === 0 &&
        x.id === w.state.xLineId &&
        x.unitPrice === UNIT_X_1 &&
        x.discountAmount === 0 &&
        y.id !== null &&
        y.id !== x.id &&
        y.unitPrice === UNIT_Y_1 &&
        y.totalPrice === 2 * UNIT_Y_1 &&
        y.discountAmount === UNIT_Y_1 &&
        cart.subtotalAmount === UNIT_X_1 + 2 * UNIT_Y_1 &&
        cart.discountAmount === UNIT_Y_1 &&
        cart.shippingAmount === SHIPPING &&
        cart.totalAmount ===
          cart.subtotalAmount - cart.discountAmount + SHIPPING &&
        cart.blockedBy === null &&
        cart.promotions.length === 1 &&
        promo !== undefined &&
        promo.discountId === s.choosePromo.id &&
        promo.status === "applied" &&
        promo.amount === UNIT_Y_1 &&
        promo.shippingAmount === 0,
      "s1-add-y-cart",
      JSON.stringify(cart),
    );
    w.state.yLineId = y.id;
    return;
  }
  if (a.op === "s1Quote") {
    assert(
      r.status === 200 && r.errorCode === null,
      "s1-quote-ok",
      `status ${r.status} code ${r.errorCode}`,
    );
    assert(r.cart !== null, "s1-quote-cart");
    const cart = r.cart as CartSnap;
    assertCartShape(cart, "reply-s1Quote");
    const xLine = findLineBySignature(cart, s.ids.sigX) as
      | LineSnap
      | undefined;
    const yLine = findLineBySignature(cart, s.ids.sigY) as
      | LineSnap
      | undefined;
    assert(
      cart.lines.length === 2 &&
        cart.lines.every((line) => line.id === null) &&
        xLine !== undefined &&
        yLine !== undefined,
      "s1-quote-lines",
      JSON.stringify(cart.lines),
    );
    assertLinePrice(
      xLine as LineSnap,
      {
        issue: null,
        price: s.pack.price1,
        quantity: 1,
        signature: s.ids.sigX,
        surcharge: s.pack.surcharge1,
        variantId: s.ids.variantId,
      },
      "s1-quote-x",
    );
    assertLinePrice(
      yLine as LineSnap,
      {
        issue: null,
        price: s.pack.price1,
        quantity: 2,
        signature: s.ids.sigY,
        surcharge: s.pack.surcharge1,
        variantId: s.ids.variantId,
      },
      "s1-quote-y",
    );
    const promo = cart.promotions[0];
    assert(
      (xLine as LineSnap).unitPrice === UNIT_X_1 &&
        (xLine as LineSnap).discountAmount === 0 &&
        (yLine as LineSnap).unitPrice === UNIT_Y_1 &&
        (yLine as LineSnap).discountAmount === UNIT_Y_1 &&
        cart.subtotalAmount === UNIT_X_1 + 2 * UNIT_Y_1 &&
        cart.discountAmount === UNIT_Y_1 &&
        cart.shippingAmount === SHIPPING &&
        cart.totalAmount ===
          cart.subtotalAmount - cart.discountAmount + SHIPPING &&
        cart.blockedBy === null &&
        cart.promotions.length === 1 &&
        promo !== undefined &&
        promo.discountId === s.choosePromo.id &&
        promo.status === "applied" &&
        promo.amount === UNIT_Y_1,
      "s1-quote-totals",
      JSON.stringify(cart),
    );
    return;
  }
  if (a.op === "s1Checkout") {
    assert(
      r.status === 201 && r.errorCode === null,
      "s1-checkout-ok",
      `status ${r.status} code ${r.errorCode}`,
    );
    assert(r.order !== null, "s1-checkout-order");
    const order = r.order as OrderReply;
    if (s.giftPromo === null) {
      assert(
        order.totalAmount === a.expectedTotal &&
          order.totalAmount === 3750 &&
          order.subtotalAmount === UNIT_X_1 + 2 * UNIT_Y_1 &&
          order.discountAmount === UNIT_Y_1 &&
          order.shippingAmount === SHIPPING &&
          order.currency === "EUR" &&
          order.status === "PENDING" &&
          order.items.length === 2 &&
          order.items.some(
            (item) =>
              item.quantity === 1 &&
              item.unitPrice === UNIT_X_1 &&
              item.discountAmount === 0 &&
              item.giftOf === null,
          ) &&
          order.items.some(
            (item) =>
              item.quantity === 2 &&
              item.unitPrice === UNIT_Y_1 &&
              item.totalPrice === 2 * UNIT_Y_1 &&
              item.discountAmount === UNIT_Y_1 &&
              item.giftOf === null,
          ),
        "s1-checkout-choose-order",
        JSON.stringify(order),
      );
      return;
    }
    assert(
      order.totalAmount === a.expectedTotal &&
        order.totalAmount === 5300 &&
        order.subtotalAmount === UNIT_X_1 + 2 * UNIT_Y_1 + GIFT_PRICE &&
        order.discountAmount === GIFT_PRICE &&
        order.shippingAmount === SHIPPING &&
        order.currency === "EUR" &&
        order.status === "PENDING" &&
        order.items.length === 3 &&
        order.items.some(
          (item) =>
            item.quantity === 1 &&
            item.unitPrice === UNIT_X_1 &&
            item.discountAmount === 0 &&
            item.giftOf === null,
        ) &&
        order.items.some(
          (item) =>
            item.quantity === 2 &&
            item.unitPrice === UNIT_Y_1 &&
            item.totalPrice === 2 * UNIT_Y_1 &&
            item.discountAmount === 0 &&
            item.giftOf === null,
        ) &&
        order.items.some(
          (item) =>
            item.variantId === s.ids.giftVariantId &&
            item.quantity === 1 &&
            item.unitPrice === GIFT_PRICE &&
            item.totalPrice === GIFT_PRICE &&
            item.discountAmount === GIFT_PRICE &&
            item.giftOf === s.giftPromo?.id,
        ),
      "s1-checkout-gift-order",
      JSON.stringify(order),
    );
    return;
  }
  if (a.op === "s1DisableChoose") {
    assert(
      successOrConflict(r),
      "s1-disable-choose-ok",
      `status ${r.status} code ${r.errorCode}`,
    );
    return;
  }
  if (a.op === "s1CreateGift") {
    assert(
      r.status === 201 && r.errorCode === null,
      "s1-create-gift-ok",
      `status ${r.status} code ${r.errorCode}`,
    );
    return;
  }
  if (a.op === "s1StaleCheckout") {
    assert(
      r.status === 409 && r.errorCode === "PRICE_CHANGED",
      "s1-stale-checkout-refused",
      `status ${r.status} code ${r.errorCode}`,
    );
    assert(r.order === null, "s1-stale-checkout-no-order");
    return;
  }
  if (
    a.op === "s1RaceAddX" ||
    a.op === "s1RaceAddY" ||
    a.op === "s1RaceSet" ||
    a.op === "s1RaceRemove"
  ) {
    if (
      (a.op === "s1RaceSet" || a.op === "s1RaceRemove") &&
      (isRefusedPatch(r) || isChoiceRefusal(r))
    ) {
      return;
    }
    const cart = okCart(r, a.op);
    assertCartShape(cart, `reply-${a.op}`);
    assertLooseS1Cart(
      cart,
      s.ids,
      s.giftPromo?.id ?? null,
      `reply-${a.op}`,
    );
    return;
  }
  if (a.op === "s1RaceQuote") {
    assert(
      r.status === 200 && r.errorCode === null,
      "s1-race-quote-ok",
      `status ${r.status} code ${r.errorCode}`,
    );
    assert(r.cart !== null, "s1-race-quote-cart");
    const cart = r.cart as CartSnap;
    assertCartShape(cart, "reply-s1RaceQuote");
    assertLooseS1Cart(
      cart,
      s.ids,
      s.giftPromo?.id ?? null,
      "reply-s1RaceQuote",
    );
    assert(
      cart.lines.every((line) => line.id === null),
      "s1-race-quote-ids",
      JSON.stringify(cart.lines),
    );
    return;
  }
  if (a.op === "s1RaceEditPrice" || a.op === "s1RaceEditMinSubtotal") {
    assert(
      successOrConflict(r),
      `${a.op}-status`,
      `status ${r.status} code ${r.errorCode}`,
    );
    return;
  }
  if (a.op === "s1RaceCheckout") {
    if (r.status === 201) {
      assert(r.errorCode === null, "s1-race-checkout-code");
      assert(r.order !== null, "s1-race-checkout-order");
      const order = r.order as OrderReply;
      assert(
        order.totalAmount === a.expectedTotal &&
          order.currency === a.currency &&
          order.totalAmount ===
            order.subtotalAmount - order.discountAmount + order.shippingAmount &&
          order.items.length >= 1,
        "s1-race-checkout-shape",
        JSON.stringify(order),
      );
      return;
    }
    assert(
      checkoutRefusal(r),
      "s1-race-checkout-refused",
      `status ${r.status} code ${r.errorCode}`,
    );
    assert(r.order === null, "s1-race-checkout-no-order");
  }
};

const checkScenario0 = (s: S0Snap, step: number, state: State) => {
  assertDrifts(s.drifts, "s0");
  if (step <= 9) {
    assert(
      s.pack.price1 === BASE_1 && s.pack.price2 === BASE_2,
      "s0-det-pack-prices",
      JSON.stringify(s.pack),
    );
    if (step <= 6) {
      assert(
        s.pack.surcharge1[s.ids.optionB] === SURCHARGE_B1 &&
          s.pack.surcharge2[s.ids.optionB] === SURCHARGE_B2 &&
          s.pack.surcharge1[s.ids.optionPicks] === SURCHARGE_P1 &&
          s.pack.surcharge2[s.ids.optionPicks] === SURCHARGE_P2,
        "s0-det-initial-surcharges",
        JSON.stringify(s.pack),
      );
    } else {
      assert(
        s.pack.surcharge1[s.ids.optionB] === SURCHARGE_B1_EDIT &&
          s.pack.surcharge2[s.ids.optionB] === SURCHARGE_B2 &&
          s.pack.surcharge1[s.ids.optionPicks] === SURCHARGE_P1 &&
          s.pack.surcharge2[s.ids.optionPicks] === SURCHARGE_P2,
        "s0-det-edited-surcharges",
        JSON.stringify(s.pack),
      );
    }
    assert(
      s.pack.slotQuantities[s.ids.firstSlotId] === 2 &&
        s.pack.slotQuantities[s.ids.secondSlotId] === 1,
      "s0-det-slot-quantities",
      JSON.stringify(s.pack.slotQuantities),
    );
    if (step === 0) {
      assert(
        s.pack.version === 1 &&
          s.pack.m1Status === "PUBLISHED" &&
          s.pack.m1Version === 1,
        "s0-step0-pack",
        JSON.stringify(s.pack),
      );
    } else if (step >= 7) {
      assert(
        s.pack.m1Status === "PUBLISHED" &&
          s.pack.m1Version === 1 &&
          s.pack.version >= 2,
        "s0-edited-pack",
        JSON.stringify(s.pack),
      );
    } else {
      assert(
        s.pack.m1Status === "PUBLISHED" &&
          s.pack.m1Version === 1 &&
          s.pack.version >= 1,
        "s0-initial-pack",
        JSON.stringify(s.pack),
      );
    }
  } else {
    assert(
      s.pack.price2 === BASE_2 &&
        s.pack.surcharge2[s.ids.optionB] === SURCHARGE_B2 &&
        s.pack.surcharge2[s.ids.optionPicks] === SURCHARGE_P2 &&
        s.pack.surcharge1[s.ids.optionPicks] === SURCHARGE_P1 &&
        s.pack.slotQuantities[s.ids.secondSlotId] === 1,
      "s0-race-store2-unchanged",
      JSON.stringify(s.pack),
    );
    assert(
      (s.pack.price1 === BASE_1 || s.pack.price1 === RACE_PRICE1) &&
        (s.pack.surcharge1[s.ids.optionB] === SURCHARGE_B1_EDIT ||
          s.pack.surcharge1[s.ids.optionB] === RACE_B1) &&
        (s.pack.slotQuantities[s.ids.firstSlotId] === 1 ||
          s.pack.slotQuantities[s.ids.firstSlotId] === 2),
      "s0-race-store1-envelope",
      JSON.stringify(s.pack),
    );
  }
  const expectedIssue = (config: "x" | "y") => {
    if (step <= 9) {
      return null;
    }
    if (
      s.pack.slotQuantities[s.ids.firstSlotId] !== 2 ||
      s.pack.slotQuantities[s.ids.secondSlotId] !== 1
    ) {
      return "CHOICE_INCOMPLETE";
    }
    if (config === "x" && s.pack.m1Status !== "PUBLISHED") {
      return "CHOICE_UNAVAILABLE";
    }
    return null;
  };
  assertPackCart(
    s.carts.store1,
    {
      expectedIssue,
      price: s.pack.price1,
      sigX: s.ids.sigX,
      sigY: s.ids.sigY,
      surcharge: s.pack.surcharge1,
      variantId: s.ids.variantId,
    },
    "s0-cart1",
  );
  assertPackCart(
    s.carts.store2,
    {
      expectedIssue,
      price: s.pack.price2,
      sigX: s.ids.sigX,
      sigY: s.ids.sigY,
      surcharge: s.pack.surcharge2,
      variantId: s.ids.variantId,
    },
    "s0-cart2",
  );
  if (step <= 9) {
    const xLine = findLineBySignature(s.carts.store1, s.ids.sigX);
    const yLine = findLineBySignature(s.carts.store1, s.ids.sigY);
    if (step === 0) {
      assert(
        s.carts.store1.lines.length === 0 &&
          s.carts.store2.lines.length === 0 &&
          s.carts.store1.blockedBy === "The cart is empty" &&
          s.carts.store2.blockedBy === "The cart is empty" &&
          s.orders.length === 0,
        "s0-step0-empty",
        JSON.stringify(s.carts),
      );
    }
    if (step === 1) {
      assert(
        s.carts.store1.lines.length === 1 &&
          xLine !== undefined &&
          xLine.id === state.xLineId &&
          xLine.quantity >= 1 &&
          xLine.quantity <= 2 &&
          xLine.unitPrice === UNIT_X_1 &&
          xLine.totalPrice === UNIT_X_1 * xLine.quantity &&
          xLine.discountAmount === 0 &&
          s.carts.store1.subtotalAmount === xLine.totalPrice &&
          s.carts.store1.discountAmount === 0 &&
          s.carts.store1.shippingAmount ===
            shippingFor(s.carts.store1.subtotalAmount) &&
          s.carts.store1.totalAmount ===
            s.carts.store1.subtotalAmount + s.carts.store1.shippingAmount &&
          s.carts.store1.blockedBy === null &&
          s.carts.store2.lines.length === 0 &&
          s.orders.length === 0,
        "s0-step1-cart",
        JSON.stringify(s.carts),
      );
    }
    if (step === 2) {
      assert(
        s.carts.store1.lines.length === 2 &&
          xLine !== undefined &&
          yLine !== undefined &&
          xLine.id === state.xLineId &&
          xLine.quantity >= 2 &&
          xLine.quantity <= 4 &&
          xLine.unitPrice === UNIT_X_1 &&
          xLine.totalPrice === UNIT_X_1 * xLine.quantity &&
          xLine.discountAmount === 0 &&
          yLine.id === state.yLineId &&
          yLine.quantity >= 1 &&
          yLine.quantity <= 2 &&
          yLine.unitPrice === UNIT_Y_1 &&
          yLine.totalPrice === UNIT_Y_1 * yLine.quantity &&
          yLine.discountAmount === 0 &&
          s.carts.store1.subtotalAmount ===
            xLine.totalPrice + yLine.totalPrice &&
          s.carts.store1.discountAmount === 0 &&
          s.carts.store1.shippingAmount ===
            shippingFor(s.carts.store1.subtotalAmount) &&
          s.carts.store1.totalAmount ===
            s.carts.store1.subtotalAmount + s.carts.store1.shippingAmount &&
          s.carts.store1.blockedBy === null &&
          s.carts.store2.lines.length === 0 &&
          s.orders.length === 0,
        "s0-step2-cart",
        JSON.stringify(s.carts),
      );
    }
    if (step >= 3 && step <= 9) {
      assert(
        s.carts.store1.lines.length === 2 &&
          xLine !== undefined &&
          yLine !== undefined &&
          xLine.id === state.xLineId &&
          xLine.quantity === 2 &&
          xLine.unitPrice === (step >= 7 ? UNIT_X_1_EDIT : UNIT_X_1) &&
          xLine.totalPrice === 2 * xLine.unitPrice &&
          xLine.discountAmount === 0 &&
          yLine.id === state.yLineId &&
          yLine.quantity === 1 &&
          yLine.unitPrice === UNIT_Y_1 &&
          yLine.totalPrice === UNIT_Y_1 &&
          yLine.discountAmount === 0 &&
          s.carts.store1.subtotalAmount ===
            2 * (step >= 7 ? UNIT_X_1_EDIT : UNIT_X_1) + UNIT_Y_1 &&
          s.carts.store1.discountAmount === 0 &&
          s.carts.store1.shippingAmount ===
            shippingFor(s.carts.store1.subtotalAmount) &&
          s.carts.store1.totalAmount ===
            s.carts.store1.subtotalAmount + s.carts.store1.shippingAmount &&
          s.carts.store1.blockedBy === null,
        "s0-steps3-9-store1",
        JSON.stringify(s.carts.store1),
      );
      if (step <= 5) {
        assert(
          s.carts.store2.lines.length === 0,
          "s0-steps3-5-store2-empty",
          JSON.stringify(s.carts.store2),
        );
      } else {
        const store2Line = s.carts.store2.lines[0];
        assert(
          s.carts.store2.lines.length === 1 &&
            store2Line !== undefined &&
            store2Line.id === state.store2LineId &&
            lineSignature(store2Line) === s.ids.sigX &&
            store2Line.quantity === 1 &&
            store2Line.unitPrice === UNIT_X_2 &&
            store2Line.totalPrice === UNIT_X_2 &&
            store2Line.discountAmount === 0 &&
            s.carts.store2.subtotalAmount === UNIT_X_2 &&
            s.carts.store2.discountAmount === 0 &&
            s.carts.store2.shippingAmount === SHIPPING &&
            s.carts.store2.totalAmount === UNIT_X_2 + SHIPPING &&
            s.carts.store2.blockedBy === null,
          "s0-steps6-9-store2",
          JSON.stringify(s.carts.store2),
        );
      }
    }
    if (step <= 8) {
      assert(
        s.orders.length === 0,
        "s0-before-checkout-orders",
        JSON.stringify(s.orders),
      );
    }
    if (step === 9) {
      assert(
        s.orders.length >= 1 &&
          s.orders.length <= 2 &&
          s.orders.every(
            (order) =>
              order.storeId === spiceWorldStoreId &&
              order.currency === "EUR" &&
              order.subtotalAmount === 5150 &&
              order.discountAmount === 0 &&
              order.shippingAmount === 0 &&
              order.totalAmount === 5150,
          ),
        "s0-step9-order",
        JSON.stringify(s.orders),
      );
    }
  } else {
    assert(
      s.orders.length >= 1 && s.orders.length <= 30,
      "s0-race-orders-count",
      JSON.stringify(s.orders.map((order) => order.id)),
    );
    const ids = [...s.carts.store1.lines, ...s.carts.store2.lines].flatMap(
      (line) => (line.id ? [line.id] : []),
    );
    assert(
      new Set(ids).size === ids.length,
      "s0-race-line-id-isolation",
      JSON.stringify(ids),
    );
    assert(
      s.carts.store1.lines.every((line) => line.id !== null) &&
        s.carts.store2.lines.every((line) => line.id !== null),
      "s0-race-lines-stored",
      JSON.stringify({ one: s.carts.store1.lines, two: s.carts.store2.lines }),
    );
  }
  assertOrderSet(
    s.orders,
    {
      componentPrices: { a: 400, b: 700, m1: 300, m2: 350 },
      components: {
        a: s.ids.aVariantId,
        b: s.ids.bVariantId,
        m1: s.ids.m1VariantId,
        m2: s.ids.m2VariantId,
      },
      keyX: s.ids.keyX,
      keyY: s.ids.keyY,
      store1Id: spiceWorldStoreId,
      variantId: s.ids.variantId,
    },
    "s0",
  );
  const counts = reservationsOf(s.orders, s.ids.keyX, s.ids.keyY, "s0");
  assertInventories(
    s.inventories as unknown as Record<string, InventorySnap>,
    counts,
    ["a", "b", "m1", "m2", "box"],
    "s0",
  );
};

const checkScenario1 = (s: S1Snap, step: number) => {
  assertDrifts(s.drifts, "s1");
  assert(
    s.choosePromo.minSubtotal === 0 &&
      s.choosePromo.id.length > 0 &&
      s.choosePromo.version >= 1,
    "s1-choose-rule-fixed",
    JSON.stringify(s.choosePromo),
  );
  if (step <= 4) {
    assert(
      s.choosePromo.active,
      "s1-choose-active",
      JSON.stringify(s.choosePromo),
    );
  } else {
    assert(
      !s.choosePromo.active && s.choosePromo.version >= 2,
      "s1-choose-disabled",
      JSON.stringify(s.choosePromo),
    );
  }
  if (step <= 5) {
    assert(
      s.giftPromo === null,
      "s1-gift-absent",
      JSON.stringify(s.giftPromo),
    );
  } else {
    assert(
      s.giftPromo?.active === true &&
        s.giftPromo.version >= 1 &&
        (s.giftPromo.minSubtotal === GIFT_MIN ||
          s.giftPromo.minSubtotal === GIFT_MIN_ALT),
      "s1-gift-present",
      JSON.stringify(s.giftPromo),
    );
  }
  if (step <= 8) {
    assert(
      s.pack.price1 === BASE_1 &&
        s.pack.surcharge1[s.ids.optionB] === SURCHARGE_B1 &&
        s.pack.surcharge1[s.ids.optionPicks] === SURCHARGE_P1 &&
        s.pack.slotQuantities[s.ids.firstSlotId] === 2 &&
        s.pack.slotQuantities[s.ids.secondSlotId] === 1 &&
        s.pack.version === 1,
      "s1-det-pack",
      JSON.stringify(s.pack),
    );
  } else {
    assert(
      (s.pack.price1 === BASE_1 || s.pack.price1 === RACE_PRICE1) &&
        s.pack.surcharge1[s.ids.optionB] === SURCHARGE_B1 &&
        s.pack.surcharge1[s.ids.optionPicks] === SURCHARGE_P1 &&
        s.pack.slotQuantities[s.ids.firstSlotId] === 2 &&
        s.pack.slotQuantities[s.ids.secondSlotId] === 1,
      "s1-race-pack-envelope",
      JSON.stringify(s.pack),
    );
  }
  assertPackCart(
    s.cart,
    {
      allowGift: {
        giftPrice: GIFT_PRICE,
        promoId: s.giftPromo?.id ?? null,
        variantId: s.ids.giftVariantId,
      },
      expectedIssue: () => null,
      price: s.pack.price1,
      sigX: s.ids.sigX,
      sigY: s.ids.sigY,
      surcharge: s.pack.surcharge1,
      variantId: s.ids.variantId,
    },
    "s1-cart",
  );
  if (step <= 8) {
    const xLine = findLineBySignature(s.cart, s.ids.sigX);
    const yLine = findLineBySignature(s.cart, s.ids.sigY);
    const giftLine = s.cart.lines.find((line) => line.giftOf !== null);
    if (step === 0) {
      assert(
        s.cart.lines.length === 0 &&
          s.cart.promotions.length === 0 &&
          s.orders.length === 0 &&
          s.pack.price1 === BASE_1 &&
          s.choosePromo.version === 1 &&
          s.giftPromo === null,
        "s1-step0",
        JSON.stringify(s),
      );
    }
    if (step === 1) {
      const promo = s.cart.promotions[0];
      assert(
        s.cart.lines.length === 1 &&
          xLine !== undefined &&
          xLine.quantity === 1 &&
          xLine.unitPrice === UNIT_X_1 &&
          xLine.totalPrice === UNIT_X_1 &&
          xLine.discountAmount === 0 &&
          s.cart.subtotalAmount === UNIT_X_1 &&
          s.cart.discountAmount === 0 &&
          s.cart.shippingAmount === SHIPPING &&
          s.cart.totalAmount === UNIT_X_1 + SHIPPING &&
          s.cart.blockedBy === null &&
          s.cart.promotions.length === 1 &&
          promo !== undefined &&
          promo.discountId === s.choosePromo.id &&
          promo.status === "almost" &&
          promo.amount === 0 &&
          promo.missingQuantity !== null &&
          promo.missingQuantity > 0 &&
          s.orders.length === 0,
        "s1-step1",
        JSON.stringify(s.cart),
      );
    }
    if (step >= 2 && step <= 4) {
      const promo = s.cart.promotions[0];
      assert(
        s.cart.lines.length === 2 &&
          xLine !== undefined &&
          yLine !== undefined &&
          xLine.quantity === 1 &&
          xLine.unitPrice === UNIT_X_1 &&
          xLine.totalPrice === UNIT_X_1 &&
          xLine.discountAmount === 0 &&
          yLine.quantity === 2 &&
          yLine.unitPrice === UNIT_Y_1 &&
          yLine.totalPrice === 2 * UNIT_Y_1 &&
          yLine.discountAmount === UNIT_Y_1 &&
          s.cart.subtotalAmount === UNIT_X_1 + 2 * UNIT_Y_1 &&
          s.cart.subtotalAmount === 4800 &&
          s.cart.discountAmount === UNIT_Y_1 &&
          s.cart.discountAmount === 1550 &&
          s.cart.shippingAmount === SHIPPING &&
          s.cart.totalAmount === 3750 &&
          s.cart.blockedBy === null &&
          s.cart.promotions.length === 1 &&
          promo !== undefined &&
          promo.discountId === s.choosePromo.id &&
          promo.status === "applied" &&
          promo.amount === UNIT_Y_1 &&
          promo.shippingAmount === 0 &&
          s.giftPromo === null,
        "s1-steps2-4-cart",
        JSON.stringify(s.cart),
      );
      if (step <= 3) {
        assert(
          s.orders.length === 0,
          "s1-before-checkout-orders",
          JSON.stringify(s.orders),
        );
      } else {
        const chooseOrderOf = (order: OrderDbSnap) => {
          const parents = order.items.filter((item) => item.parentId === null);
          return (
            order.storeId === spiceWorldStoreId &&
            order.currency === "EUR" &&
            order.subtotalAmount === 4800 &&
            order.discountAmount === 1550 &&
            order.shippingAmount === SHIPPING &&
            order.totalAmount === 3750 &&
            parents.length === 2 &&
            parents.some(
              (item) =>
                item.configKey === s.ids.keyX &&
                item.quantity === 1 &&
                item.unitPrice === UNIT_X_1 &&
                item.discountAmount === 0,
            ) &&
            parents.some(
              (item) =>
                item.configKey === s.ids.keyY &&
                item.quantity === 2 &&
                item.unitPrice === UNIT_Y_1 &&
                item.totalPrice === 2 * UNIT_Y_1 &&
                item.discountAmount === UNIT_Y_1,
            )
          );
        };
        assert(
          s.orders.length >= 1 &&
            s.orders.length <= 2 &&
            s.orders.every(chooseOrderOf),
          "s1-step4-order",
          JSON.stringify(s.orders),
        );
      }
    }
    if (step === 5) {
      assert(
        s.cart.lines.length === 2 &&
          xLine !== undefined &&
          yLine !== undefined &&
          xLine.discountAmount === 0 &&
          yLine.discountAmount === 0 &&
          xLine.unitPrice === UNIT_X_1 &&
          yLine.unitPrice === UNIT_Y_1 &&
          s.cart.subtotalAmount === 4800 &&
          s.cart.discountAmount === 0 &&
          s.cart.shippingAmount === SHIPPING &&
          s.cart.totalAmount === 5300 &&
          s.cart.blockedBy === null &&
          s.cart.promotions.length === 0 &&
          s.orders.length >= 1 &&
          s.orders.length <= 2 &&
          s.giftPromo === null,
        "s1-step5-cart",
        JSON.stringify(s.cart),
      );
    }
    if (step >= 6 && step <= 8) {
      const promo = s.cart.promotions[0];
      assert(
        s.giftPromo !== null &&
          s.giftPromo.minSubtotal === GIFT_MIN &&
          s.giftPromo.version === 1 &&
          s.cart.lines.length === 3 &&
          xLine !== undefined &&
          yLine !== undefined &&
          xLine.quantity === 1 &&
          xLine.unitPrice === UNIT_X_1 &&
          xLine.discountAmount === 0 &&
          yLine.quantity === 2 &&
          yLine.unitPrice === UNIT_Y_1 &&
          yLine.discountAmount === 0 &&
          giftLine !== undefined &&
          giftLine.giftOf === s.giftPromo.id &&
          giftLine.variantId === s.ids.giftVariantId &&
          giftLine.id === null &&
          giftLine.quantity === 1 &&
          giftLine.unitPrice === GIFT_PRICE &&
          giftLine.totalPrice === GIFT_PRICE &&
          giftLine.discountAmount === GIFT_PRICE &&
          s.cart.subtotalAmount === 5600 &&
          s.cart.discountAmount === GIFT_PRICE &&
          s.cart.shippingAmount === SHIPPING &&
          s.cart.totalAmount === 5300 &&
          s.cart.blockedBy === null &&
          s.cart.promotions.length === 1 &&
          promo !== undefined &&
          promo.discountId === s.giftPromo.id &&
          promo.status === "applied" &&
          promo.amount === GIFT_PRICE &&
          promo.shippingAmount === 0,
        "s1-steps6-8-cart",
        JSON.stringify(s.cart),
      );
      if (step <= 7) {
        assert(
          s.orders.length >= 1 && s.orders.length <= 2,
          "s1-step6-7-orders",
          JSON.stringify(s.orders.map((order) => order.id)),
        );
      } else {
        const packOf = (order: OrderDbSnap) =>
          order.items
            .filter((item) => item.parentId === null && item.giftOf === null)
            .map((item) => ({
              configKey: item.configKey,
              discountAmount: item.discountAmount,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
            }));
        const giftOrders = s.orders.filter((order) =>
          order.items.some(
            (item) => item.parentId === null && item.giftOf !== null,
          ),
        );
        const chooseOrders = s.orders.filter(
          (order) => !giftOrders.includes(order),
        );
        assert(
          s.orders.length >= 2 &&
            s.orders.length <= 4 &&
            giftOrders.length >= 1 &&
            giftOrders.length <= 2 &&
            chooseOrders.length >= 1 &&
            chooseOrders.length <= 2 &&
            giftOrders.every(
              (order) =>
                order.subtotalAmount === 5600 &&
                order.discountAmount === GIFT_PRICE &&
                order.shippingAmount === SHIPPING &&
                order.totalAmount === 5300 &&
                packOf(order).length === 2 &&
                packOf(order).every((item) => item.discountAmount === 0),
            ) &&
            chooseOrders.every(
              (order) =>
                order.subtotalAmount === 4800 &&
                order.discountAmount === 1550 &&
                order.shippingAmount === SHIPPING &&
                order.totalAmount === 3750 &&
                packOf(order).length === 2 &&
                packOf(order).some(
                  (item) =>
                    item.configKey === s.ids.keyY &&
                    item.quantity === 2 &&
                    item.discountAmount === UNIT_Y_1,
                ),
            ),
          "s1-step8-orders",
          JSON.stringify(s.orders),
        );
      }
    }
  } else {
    const gift = s.giftPromo;
    assert(
      gift !== null && s.orders.length >= 2 && s.orders.length <= 30,
      "s1-race-gift-orders",
      JSON.stringify({ gift, orderCount: s.orders.length }),
    );
    if (gift !== null) {
      const paidLines = s.cart.lines.filter((line) => line.giftOf === null);
      const giftLines = s.cart.lines.filter((line) => line.giftOf !== null);
      assert(
        giftLines.length <= 1 &&
          paidLines.every((line) => line.id !== null) &&
          new Set(
            s.cart.lines
              .flatMap((line) => (line.id ? [line.id] : []))
              .concat(),
          ).size === paidLines.length,
        "s1-race-lines-stored",
        JSON.stringify(s.cart.lines),
      );
      const paidUnits = sumBy(paidLines, (line) => line.quantity);
      const paidBase = sumBy(paidLines, (line) => line.totalPrice);
      const eligible =
        gift.active &&
        paidLines.length > 0 &&
        paidUnits >= 1 &&
        paidBase >= gift.minSubtotal;
      assert(
        giftLines.length === (eligible ? 1 : 0) &&
          s.cart.subtotalAmount === paidBase + (eligible ? GIFT_PRICE : 0) &&
          s.cart.discountAmount === (eligible ? GIFT_PRICE : 0),
        "s1-race-gift-follows-rule",
        JSON.stringify({
          cart: s.cart,
          eligible,
          gift,
          paidBase,
          paidUnits,
        }),
      );
      if (paidLines.length === 0) {
        assert(
          s.cart.lines.length === 0 && s.cart.promotions.length === 0,
          "s1-race-empty-promotions",
          JSON.stringify(s.cart),
        );
      } else if (eligible) {
        const promo = s.cart.promotions[0];
        assert(
          s.cart.promotions.length === 1 &&
            promo !== undefined &&
            promo.discountId === gift.id &&
            promo.status === "applied" &&
            promo.amount === GIFT_PRICE &&
            promo.shippingAmount === 0 &&
            promo.code === null &&
            promo.missingAmount === null &&
            promo.missingQuantity === null,
          "s1-race-promotions-applied",
          JSON.stringify(s.cart.promotions),
        );
      } else {
        const missing = Math.max(gift.minSubtotal - paidBase, 0);
        const promo = s.cart.promotions[0];
        assert(
          s.cart.promotions.length === 1 &&
            promo !== undefined &&
            promo.discountId === gift.id &&
            promo.status === "almost" &&
            promo.amount === 0 &&
            promo.shippingAmount === 0 &&
            promo.code === null &&
            promo.missingQuantity === null &&
            promo.missingAmount === missing,
          "s1-race-promotions-almost",
          JSON.stringify(s.cart.promotions),
        );
      }
    }
  }
  assertOrderSet(
    s.orders,
    {
      componentPrices: { a: 400, b: 700, m1: 300, m2: 350 },
      components: {
        a: s.ids.aVariantId,
        b: s.ids.bVariantId,
        m1: s.ids.m1VariantId,
        m2: s.ids.m2VariantId,
      },
      gift: {
        promoId: s.giftPromo?.id ?? null,
        variantId: s.ids.giftVariantId,
      },
      keyX: s.ids.keyX,
      keyY: s.ids.keyY,
      store1Id: spiceWorldStoreId,
      variantId: s.ids.variantId,
    },
    "s1",
  );
  const counts = reservationsOf(s.orders, s.ids.keyX, s.ids.keyY, "s1");
  assertInventories(
    s.inventories as unknown as Record<string, InventorySnap>,
    counts,
    ["a", "b", "m1", "m2", "box", "gift"],
    "s1",
  );
};

export default test<Act, State, { world: typeof world }>({
  id: "pack-choice-cart-races",
  maxSteps: 15,
  concurrency: 2,
  hosts: { world },
  state: () => ({
    store2LineId: null,
    xLineId: null,
    yLineId: null,
  }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.world;
    if (s.scenario === 0) {
      return choicesScenario0(s, w.step);
    }
    return choicesScenario1(s, w.step);
  },
  act(w, a) {
    w.hosts.world.send(a);
  },
  reply(w, sent, raw) {
    replyHook(
      {
        snapshots: { world: w.snapshots.world },
        state: w.state as State,
      },
      { action: sent.action },
      raw,
    );
  },
  check(w) {
    const s = w.snapshots.world;
    if (s.scenario === 0) {
      checkScenario0(s, w.step, w.state as State);
    } else {
      checkScenario1(s, w.step);
    }
  },
});
