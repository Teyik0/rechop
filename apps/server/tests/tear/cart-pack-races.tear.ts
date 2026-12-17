import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { cartRouter } = await import("@rechop/server/modules/carts");
const { collectionRouter } = await import("@rechop/server/modules/collections");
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
  bundleStockDrift,
  cartKeyDrift,
  levelDrift,
  listingDrift,
  priceListListingDrift,
  reservedDrift,
} = await import("../utils/drift");
const {
  bundleSlotTable,
  discountTable,
  inventoryTable,
  orderItemTable,
  orderTable,
  priceTable,
  productTable,
} = await import("../../drizzle/schema");
const { and, eq, inArray } = await import("drizzle-orm");
const { spiceWorldPriceListId, spiceWorldStoreId } = await import(
  "../tear/harness"
);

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
const SURCHARGE_X = 200;
const SURCHARGE_Y = 50;

type CartTree = ReturnType<typeof treaty<typeof cartRouter>>;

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

const scenarioOf = (seed: bigint): 0 | 1 | 2 =>
  Number((((seed % 3n) + 3n) % 3n) as bigint) as 0 | 1 | 2;

const hashOf = (entries: string[]) =>
  new Bun.CryptoHasher("sha256").update(entries.toSorted().join(",")).digest("hex");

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
  discount: { problem: string | null; code: string } | null;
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

interface RawCart {
  blockedBy: string | null;
  currency: string;
  discount: { code: string; missing?: number | null; problem: string | null } | null;
  discountAmount: number;
  lines: RawLine[];
  promotions: {
    amount: number;
    code: string | null;
    discountId: string;
    missingAmount: number | null;
    missingQuantity: number | null;
    shippingAmount: number;
    status: string;
  }[];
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
        discount: cart.discount
          ? { code: cart.discount.code, problem: cart.discount.problem }
          : null,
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

interface RawOrder {
  discountAmount: number;
  discountCode: string | null;
  discountCodeId: string | null;
  id: string;
  items: {
    discountAmount: number;
    giftOf: string | null;
    quantity: number;
    totalPrice: number;
    unitPrice: number;
    variantId: string | null;
  }[];
  shippingAmount: number;
  status: string;
  subtotalAmount: number;
  totalAmount: number;
}

interface OrderReply {
  discountAmount: number;
  discountCode: string | null;
  discountCodeId: string | null;
  id: string;
  items: {
    discountAmount: number;
    giftOf: string | null;
    quantity: number;
    totalPrice: number;
    unitPrice: number;
    variantId: string | null;
  }[];
  shippingAmount: number;
  status: string;
  subtotalAmount: number;
  totalAmount: number;
}

const summarizeOrder = (order: RawOrder): OrderReply => ({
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
  discountAmount: number;
  discountCode: string | null;
  discountCodeId: string | null;
  id: string;
  items: OrderItemDbSnap[];
  shippingAmount: number;
  status: string;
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
        status: orderTable.status,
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
    data: RawCart | null;
    error: unknown;
    status?: number;
  },
  successStatus = 200,
): Reply => ({
  op,
  status: statusOf(result.error, result.status, result.data ? successStatus : 500),
  errorCode: errorCodeOf(result.error),
  cart: summarizeCart(result.data),
  order: null,
  skipped: null,
});

const mergeReply = (
  op: string,
  result: {
    data: { cart: RawCart; skipped: string[] } | null;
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
  status: statusOf(result.error, result.status, result.data ? successStatus : 500),
  errorCode: errorCodeOf(result.error),
  cart: null,
  order: null,
  skipped: null,
});

const checkoutReply = (
  op: string,
  result: {
    data: { order: RawOrder } | null;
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

const findLineId = (cart: CartSnap, signature: string) => {
  const line = findLineBySignature(cart, signature);
  if (!line?.id) {
    throw new Error(`missing cart line ${signature} in ${JSON.stringify(cart)}`);
  }
  return line.id;
};

interface ComponentInfo {
  inventoryId: string;
  productId: string;
  variantId: string;
}

interface PackFixture {
  a: ComponentInfo;
  b: ComponentInfo;
  basePrice: number;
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
  slots: PackSlotWrite[];
  variantId: string;
}

type SlotSurcharge = { amount: number; storeId: string };

type SlotOptionWrite =
  | { collectionId: string; surcharges?: SlotSurcharge[] }
  | { inventoryId: string; surcharges?: SlotSurcharge[] }
  | { surcharges?: SlotSurcharge[]; variantId: string };

interface PackSlotWrite {
  id: string;
  options: { id: string; write: SlotOptionWrite }[];
  quantity: number;
}

interface PackViewOption {
  collectionId?: string | null;
  id: string;
  inventoryId?: string | null;
  variantId?: string | null;
}

interface PackViewSlot {
  id: string;
  options: PackViewOption[];
  quantity: number;
}

interface PackView {
  id: string;
  variants: {
    id: string;
    prices: Record<string, number>;
    slots: PackViewSlot[];
  }[];
  version: number;
}

const createPackFixture = async (suffix: string): Promise<PackFixture> => {
  const [a, b, m1, m2] = await Promise.all([
    createTestVariant(testDb, { price: 400, stock: 200 }),
    createTestVariant(testDb, { price: 700, stock: 200 }),
    createTestVariant(testDb, { price: 300, stock: 200 }),
    createTestVariant(testDb, { price: 350, stock: 200 }),
  ]);
  const box = await createTestStock(testDb, { onHand: 200 });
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
        prices: [{ storeId: spiceWorldStoreId, amount: 1500 }],
        names: named("choice box"),
        slots: [
          {
            quantity: 2,
            options: [
              { variantId: a.id },
              {
                variantId: b.id,
                surcharges: [
                  { storeId: spiceWorldStoreId, amount: 150 },
                ],
              },
            ],
          },
          {
            quantity: 1,
            options: [
              {
                collectionId: collection.id,
                surcharges: [
                  { storeId: spiceWorldStoreId, amount: 50 },
                ],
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
  const { data: packRead, error: packReadError } = await adminProducts
    .products({ id: posted.id })
    .get({ query: { locale: LOCALE } });
  if (packReadError || !packRead || packRead.kind !== "BUNDLE") {
    throw new Error(`pack read failed: ${JSON.stringify(packReadError)}`);
  }
  const view = packRead as unknown as PackView;
  const variant = view.variants[0];
  const first = variant?.slots[0];
  const second = variant?.slots[1];
  const boxed = variant?.slots[2];
  if (!(variant && first && second && boxed)) {
    throw new Error("pack fixture has unexpected slots");
  }
  const optionA = first.options.find(
    (option) => option.variantId === a.id,
  )?.id;
  const optionB = first.options.find(
    (option) => option.variantId === b.id,
  )?.id;
  const secondOption = second.options[0];
  const optionPicks = secondOption?.id;
  if (!(optionA && optionB && optionPicks && secondOption)) {
    throw new Error("pack fixture has unexpected options");
  }
  if (secondOption.collectionId !== collection.id) {
    throw new Error("pack fixture collection option is missing");
  }
  const sigX = [
    `${first.id}:${optionA}:-:1`,
    `${first.id}:${optionB}:-:1`,
    `${second.id}:${optionPicks}:${m1.id}:1`,
  ]
    .toSorted()
    .join(",");
  const sigY = [
    `${first.id}:${optionA}:-:2`,
    `${second.id}:${optionPicks}:${m2.id}:1`,
  ]
    .toSorted()
    .join(",");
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
    basePrice: variant.prices[spiceWorldStoreId] ?? 1500,
    boxInventoryId: box.id,
    firstSlotId: first.id,
    keyX: hashOf(sigX.split(",")),
    keyY: hashOf(sigY.split(",")),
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
    sigX,
    sigY,
    slots: [
      {
        id: first.id,
        quantity: first.quantity,
        options: [
          { id: optionA, write: { variantId: a.id } },
          {
            id: optionB,
            write: {
              variantId: b.id,
              surcharges: [{ storeId: spiceWorldStoreId, amount: 150 }],
            },
          },
        ],
      },
      {
        id: second.id,
        quantity: second.quantity,
        options: [
          {
            id: optionPicks,
            write: {
              collectionId: collection.id,
              surcharges: [{ storeId: spiceWorldStoreId, amount: 50 }],
            },
          },
        ],
      },
      {
        id: boxed.id,
        quantity: boxed.quantity,
        options: [
          {
            id: boxed.options[0]?.id ?? "",
            write: { inventoryId: box.id },
          },
        ],
      },
    ],
    variantId: variant.id,
  };
};

const slotsBody = (
  pack: PackFixture,
  change: { dropOption?: string; quantity?: number; slotId?: string } = {},
) =>
  pack.slots.map((slot) => ({
    id: slot.id,
    quantity:
      slot.id === change.slotId ? (change.quantity ?? slot.quantity) : slot.quantity,
    options: slot.options
      .filter((option) => option.id !== change.dropOption)
      .map((option) => option.write),
  }));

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
  cart: CartTree;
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

interface S0Trial {
  guest: CartTree;
  orderIds: string[];
  pack: PackFixture;
  scenario: 0;
  shopper: Shopper;
  suffix: string;
}

interface S1Trial {
  bought: ComponentInfo;
  boughtProductId: string;
  gift: ComponentInfo;
  guest: CartTree;
  orderIds: string[];
  promoId: string;
  scenario: 1;
  shopper: Shopper;
  suffix: string;
}

interface S2Trial {
  guest: CartTree;
  orderIds: string[];
  other: Shopper;
  pack: PackFixture;
  scenario: 2;
  shopper: Shopper;
  store2Id: string;
  suffix: string;
}

type Trial = S0Trial | S1Trial | S2Trial;

type S0Act =
  | { op: "s0AddX" }
  | { op: "s0AddY" }
  | { currency: string; expectedTotal: number; op: "s0Checkout" }
  | { currency: string; expectedTotal: number; op: "s0CheckoutIncomplete" }
  | { op: "s0MergeX" }
  | { op: "s0PriceEdit"; price: number; version: number }
  | { op: "s0Quote" }
  | { op: "s0QuoteIncomplete" }
  | { lineId: string; op: "s0RemoveAgain" }
  | { lineId: string; op: "s0RemoveY" }
  | { op: "s0DeleteOption"; version: number }
  | { op: "s0RestoreSlot"; quantity: number; slotId: string; version: number }
  | { lineId: string; op: "s0SetY"; quantity: number }
  | { op: "s0SlotEdit"; quantity: number; slotId: string; version: number }
  | { currency: string; expectedTotal: number; op: "s0StaleCheckout" };

type S1Act =
  | { op: "s1Merge1" }
  | { op: "s1Merge2" }
  | { currency: string; expectedTotal: number; op: "s1Checkout" }
  | { op: "s1PriceHigh"; price: number; version: number }
  | { op: "s1PriceLow"; price: number; version: number }
  | { op: "s1PromoHigh"; minSubtotal: number; version: number }
  | { op: "s1PromoLow"; minSubtotal: number; version: number }
  | { op: "s1Quote" }
  | { op: "s1RaceAdd" }
  | { minSubtotal: number; op: "s1RacePromo"; version: number }
  | { op: "s1RacePrice"; price: number; version: number }
  | { op: "s1RaceQuote" }
  | { lineId: string; op: "s1RaceRemove" }
  | { lineId: string; op: "s1RaceSet"; quantity: number };

type S2Act =
  | { lineId: string; op: "s2CrossMutate"; quantity: number }
  | { config: "x" | "y"; op: "s2RaceAdd"; quantity: number }
  | { currency: string; expectedTotal: number; op: "s2RaceCheckout" }
  | { op: "s2RaceEditPrice"; price: number; version: number }
  | { op: "s2RacePickStatus"; status: "DRAFT" | "PUBLISHED"; version: number }
  | { op: "s2RaceQuote" }
  | { lineId: string; op: "s2RaceRemove" }
  | { lineId: string; op: "s2RaceSet"; quantity: number }
  | { op: "s2RaceSlotQty"; quantity: number; slotId: string; version: number }
  | { op: "s2AddX" }
  | { op: "s2GuestQuote" }
  | { op: "s2OtherAddX" }
  | { op: "s2Store2Add" };

type Act = S0Act | S1Act | S2Act;

interface Reply {
  cart: CartSnap | null;
  errorCode: string | null;
  op: string;
  order: OrderReply | null;
  skipped: string[] | null;
  status: number;
}

interface State {
  bLineId: string | null;
  removedLineId: string | null;
  store2LineId: string | null;
  xLineId: string | null;
  yLineId: string | null;
}

interface Drifts {
  bundleStock: string[];
  cartKey: string[];
  level: string[];
  listing: string[];
  priceListListing: { priceListId: string; productId: string }[];
  reserved: string[];
}

interface S0Snap {
  cart: CartSnap;
  drifts: Drifts;
  ids: {
    keyX: string;
    keyY: string;
    sigX: string;
    sigY: string;
    variantId: string;
  };
  orders: OrderDbSnap[];
  pack: {
    firstSlotId: string;
    price: number;
    secondSlotId: string;
    slotQuantity: number;
    version: number;
  };
  scenario: 0;
}

interface S1Snap {
  boughtPrice: number;
  cart: CartSnap;
  discount: {
    active: boolean;
    minSubtotal: number;
    version: number;
  };
  drifts: Drifts;
  giftPrice: number;
  ids: {
    boughtProductId: string;
    boughtVariantId: string;
    giftInventoryId: string;
    boughtInventoryId: string;
    giftVariantId: string;
    promoId: string;
  };
  inventories: {
    bought: { onHand: number; reserved: number };
    gift: { onHand: number; reserved: number };
  };
  orders: OrderDbSnap[];
  scenario: 1;
  versions: {
    bought: number;
  };
}

interface S2Snap {
  carts: {
    a: CartSnap;
    b: CartSnap;
    store2: CartSnap;
  };
  drifts: Drifts;
  ids: {
    keyX: string;
    keyY: string;
    m1VariantId: string;
    m1ProductId: string;
    firstSlotId: string;
    sigX: string;
    sigY: string;
    variantId: string;
  };
  inventories: {
    a: { onHand: number; reserved: number };
    b: { onHand: number; reserved: number };
    box: { onHand: number; reserved: number };
    m1: { onHand: number; reserved: number };
    m2: { onHand: number; reserved: number };
  };
  orders: OrderDbSnap[];
  pack: {
    firstSlotId: string;
    m1Status: string;
    m1Version: number;
    price: number;
    slotQuantity: number;
    version: number;
  };
  scenario: 2;
}

type Snap = S0Snap | S1Snap | S2Snap;

const readDrifts = async (): Promise<Drifts> => {
  const [cartKey, listing, priceListListing, bundleStock, level, reserved] =
    await Promise.all([
      cartKeyDrift(testDb),
      listingDrift(testDb),
      priceListListingDrift(testDb),
      bundleStockDrift(testDb),
      levelDrift(testDb),
      reservedDrift(testDb),
    ]);
  return { bundleStock, cartKey, level, listing, priceListListing, reserved };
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

const assertPackOrders = (
  orders: OrderDbSnap[],
  prefix: string,
  variantId: string,
  keyX: string,
  keyY: string,
) => {
  for (const order of orders) {
    assert(
      order.totalAmount ===
        order.subtotalAmount - order.discountAmount + order.shippingAmount,
      `${prefix}-order-total-formula`,
      JSON.stringify(order),
    );
    const parents = order.items.filter((item) => item.parentId === null);
    const children = order.items.filter((item) => item.parentId !== null);
    assert(
      parents.length > 0 && parents.length <= 2,
      `${prefix}-order-line-count`,
      JSON.stringify(parents),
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
    assert(
      new Set(parents.map((item) => item.configKey)).size === parents.length,
      `${prefix}-order-distinct-configs`,
      JSON.stringify(parents),
    );
    for (const parent of parents) {
      assert(
        parent.variantId === variantId,
        `${prefix}-order-variant`,
        JSON.stringify(parent),
      );
      assert(
        parent.giftOf === null,
        `${prefix}-order-not-gift`,
        JSON.stringify(parent),
      );
      assert(
        parent.configKey === keyX || parent.configKey === keyY,
        `${prefix}-order-config-key`,
        JSON.stringify(parent),
      );
      assert(
        parent.quantity >= 1 &&
          parent.unitPrice > 0 &&
          parent.totalPrice === parent.unitPrice * parent.quantity,
        `${prefix}-order-line`,
        JSON.stringify(parent),
      );
      const kids = children.filter((child) => child.parentId === parent.id);
      const expectedKids = parent.configKey === keyX ? 4 : 3;
      assert(
        kids.length === expectedKids,
        `${prefix}-order-child-count`,
        JSON.stringify({ parent, kids }),
      );
      assert(
        sumBy(kids, (kid) => kid.allocatedAmount ?? 0) === parent.totalPrice,
        `${prefix}-order-allocation`,
        JSON.stringify({ parent, kids }),
      );
      assert(
        sumBy(kids, (kid) => kid.discountAmount) === parent.discountAmount,
        `${prefix}-order-child-discount`,
        JSON.stringify({ parent, kids }),
      );
    }
    assert(
      children.length ===
        sumBy(parents, (parent) =>
          parent.configKey === keyX ? 4 : 3,
        ),
      `${prefix}-order-children`,
      JSON.stringify(children),
    );
  }
};

const openScenario0 = async (suffix: string): Promise<S0Trial> => {
  const [pack, shopper] = await Promise.all([
    createPackFixture(suffix),
    makeShopper(),
  ]);
  return {
    guest: guestClient(),
    orderIds: [],
    pack,
    scenario: 0,
    shopper,
    suffix,
  };
};

const createGiftPromo = async (
  suffix: string,
  boughtVariantId: string,
  giftVariantId: string,
) => {
  const { data, error } = await adminDiscounts.discounts.post({
    translations: named(`gift ${suffix}`),
    type: "BUY_GET",
    kind: "PERCENT",
    value: 100,
    appliesTo: "ITEMS",
    automatic: true,
    combinable: false,
    minSubtotal: 2400,
    minQuantity: 1,
    getQuantity: 1,
    gift: true,
    oncePerCustomer: false,
    targets: [
      { variantId: boughtVariantId, role: "BUY" },
      { variantId: giftVariantId, role: "GET" },
    ],
  });
  if (error || !data) {
    throw new Error(`gift promo setup failed: ${JSON.stringify(error)}`);
  }
  return data.id;
};

const openScenario1 = async (suffix: string): Promise<S1Trial> => {
  const [bought, gift, shopper] = await Promise.all([
    createTestVariant(testDb, { price: 1200, stock: 30 }),
    createTestVariant(testDb, { price: 1500, stock: 10 }),
    makeShopper(),
  ]);
  const promoId = await createGiftPromo(suffix, bought.id, gift.id);
  return {
    bought: {
      inventoryId: bought.inventoryId,
      productId: bought.productId,
      variantId: bought.id,
    },
    boughtProductId: bought.productId,
    gift: {
      inventoryId: gift.inventoryId,
      productId: gift.productId,
      variantId: gift.id,
    },
    guest: guestClient(),
    orderIds: [],
    promoId,
    scenario: 1,
    shopper,
    suffix,
  };
};

const openScenario2 = async (suffix: string): Promise<S2Trial> => {
  const [pack, shopper, other] = await Promise.all([
    createPackFixture(suffix),
    makeShopper(),
    makeShopper(),
  ]);
  const store2 = await createShop(adminCookie, {
    prices: { shareWith: spiceWorldStoreId },
  });
  return {
    guest: guestClient(),
    orderIds: [],
    other,
    pack,
    scenario: 2,
    shopper,
    store2Id: store2.id,
    suffix,
  };
};

const discountRuleBody = (
  trial: S1Trial,
  minSubtotal: number,
  version: number,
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
    { variantId: trial.bought.variantId, role: "BUY" as const },
    { variantId: trial.gift.variantId, role: "GET" as const },
  ],
  headers: { "x-version": version },
});

const runS0Action = async (trial: S0Trial, a: S0Act): Promise<Reply> => {
  const store = trial.shopper.cart.stores({ storeId: spiceWorldStoreId });
  const query = { query: { locale: LOCALE } };
  if (a.op === "s0AddX" || a.op === "s0AddY") {
    const config = a.op === "s0AddY" ? "y" : "x";
    const reverse = a.op === "s0AddX";
    const result = await store.cart.patch(
      { items: { add: [packItem(trial.pack, config, 1, reverse)] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s0Quote" || a.op === "s0QuoteIncomplete") {
    const items =
      a.op === "s0Quote"
        ? [packItem(trial.pack, "x", 2), packItem(trial.pack, "y", 2)]
        : [packItem(trial.pack, "x", 1), packItem(trial.pack, "y", 1)];
    const result = await trial.guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post({ items }, query);
    return cartReply(a.op, result);
  }
  if (a.op === "s0MergeX") {
    const result = await store.cart.merge.post(
      {
        items: [packItem(trial.pack, "x", 2), packItem(trial.pack, "y", 2)],
      },
      query,
    );
    return mergeReply(a.op, result);
  }
  if (a.op === "s0SetY") {
    const result = await store.cart.patch(
      { items: { set: [{ id: a.lineId, quantity: a.quantity }] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s0PriceEdit") {
    const result = await adminProducts
      .products({ id: trial.pack.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: trial.pack.variantId,
                prices: {
                  update: [{ storeId: spiceWorldStoreId, amount: a.price }],
                },
              },
            ],
          },
        },
        { headers: { "x-version": a.version } },
      );
    return mutationReply(a.op, result);
  }
  if (
    a.op === "s0StaleCheckout" ||
    a.op === "s0Checkout" ||
    a.op === "s0CheckoutIncomplete"
  ) {
    const result = await trial.shopper.cart.account.cart.checkout.post({
      shippingAddress,
      locale: LOCALE,
      expected: { total: a.expectedTotal, currency: a.currency as "EUR" },
    });
    return checkoutReply(a.op, result);
  }
  if (a.op === "s0DeleteOption") {
    const result = await adminProducts
      .products({ id: trial.pack.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: trial.pack.variantId,
                slots: slotsBody(trial.pack, {
                  dropOption: trial.pack.optionB,
                }),
              },
            ],
          },
        },
        { headers: { "x-version": a.version } },
      );
    return mutationReply(a.op, result);
  }
  if (a.op === "s0SlotEdit" || a.op === "s0RestoreSlot") {
    const result = await adminProducts
      .products({ id: trial.pack.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: trial.pack.variantId,
                slots: slotsBody(trial.pack, {
                  slotId: a.slotId,
                  quantity: a.quantity,
                }),
              },
            ],
          },
        },
        { headers: { "x-version": a.version } },
      );
    return mutationReply(a.op, result);
  }
  const result = await store.cart.patch(
    { items: { remove: [a.lineId] } },
    query,
  );
  return cartReply(a.op, result);
};

const runS1Action = async (trial: S1Trial, a: S1Act): Promise<Reply> => {
  const store = trial.shopper.cart.stores({ storeId: spiceWorldStoreId });
  const query = { query: { locale: LOCALE } };
  if (a.op === "s1Merge1" || a.op === "s1Merge2") {
    const quantity = a.op === "s1Merge1" ? 1 : 2;
    const result = await store.cart.merge.post(
      { items: [{ variantId: trial.bought.variantId, quantity }] },
      query,
    );
    return mergeReply(a.op, result);
  }
  if (a.op === "s1RaceAdd") {
    const result = await store.cart.patch(
      {
        items: {
          add: [{ variantId: trial.bought.variantId, quantity: 1 }],
        },
      },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s1Quote" || a.op === "s1RaceQuote") {
    const result = await trial.guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        { items: [{ variantId: trial.bought.variantId, quantity: 2 }] },
        query,
      );
    return cartReply(a.op, result);
  }
  if (a.op === "s1Checkout") {
    const result = await trial.shopper.cart.account.cart.checkout.post({
      shippingAddress,
      locale: LOCALE,
      expected: { total: a.expectedTotal, currency: a.currency as "EUR" },
    });
    return checkoutReply(a.op, result);
  }
  if (a.op === "s1PriceLow" || a.op === "s1PriceHigh" || a.op === "s1RacePrice") {
    const result = await adminProducts
      .products({ id: trial.boughtProductId })
      .patch(
        {
          variants: {
            update: [
              {
                id: trial.bought.variantId,
                prices: {
                  update: [{ storeId: spiceWorldStoreId, amount: a.price }],
                },
              },
            ],
          },
        },
        { headers: { "x-version": a.version } },
      );
    return mutationReply(a.op, result);
  }
  if (
    a.op === "s1PromoLow" ||
    a.op === "s1PromoHigh" ||
    a.op === "s1RacePromo"
  ) {
    const { headers, ...body } = discountRuleBody(
      trial,
      a.minSubtotal,
      a.version,
    );
    const result = await adminDiscounts
      .discounts({ id: trial.promoId })
      .patch(body, { headers });
    return mutationReply(a.op, result);
  }
  if (a.op === "s1RaceSet") {
    const result = await store.cart.patch(
      { items: { set: [{ id: a.lineId, quantity: a.quantity }] } },
      query,
    );
    return cartReply(a.op, result);
  }
  const result = await store.cart.patch(
    { items: { remove: [a.lineId] } },
    query,
  );
  return cartReply(a.op, result);
};

const runS2Action = async (trial: S2Trial, a: S2Act): Promise<Reply> => {
  const storeA = trial.shopper.cart.stores({ storeId: spiceWorldStoreId });
  const storeB = trial.other.cart.stores({ storeId: spiceWorldStoreId });
  const store2 = trial.shopper.cart.stores({ storeId: trial.store2Id });
  const query = { query: { locale: LOCALE } };
  if (a.op === "s2AddX") {
    const result = await storeA.cart.merge.post(
      { items: [packItem(trial.pack, "x", 2)] },
      query,
    );
    return mergeReply(a.op, result);
  }
  if (a.op === "s2OtherAddX") {
    const result = await storeB.cart.merge.post(
      { items: [packItem(trial.pack, "x", 2)] },
      query,
    );
    return mergeReply(a.op, result);
  }
  if (a.op === "s2CrossMutate") {
    const result = await storeB.cart.patch(
      { items: { set: [{ id: a.lineId, quantity: a.quantity }] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s2GuestQuote") {
    const result = await trial.guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post({ items: [packItem(trial.pack, "x", 2)] }, query);
    return cartReply(a.op, result);
  }
  if (a.op === "s2Store2Add") {
    const result = await store2.cart.merge.post(
      { items: [packItem(trial.pack, "x", 2)] },
      query,
    );
    return mergeReply(a.op, result);
  }
  if (a.op === "s2RaceAdd") {
    const result = await storeA.cart.patch(
      { items: { add: [packItem(trial.pack, a.config, a.quantity)] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s2RaceSet") {
    const result = await storeA.cart.patch(
      { items: { set: [{ id: a.lineId, quantity: a.quantity }] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s2RaceRemove") {
    const result = await storeA.cart.patch(
      { items: { remove: [a.lineId] } },
      query,
    );
    return cartReply(a.op, result);
  }
  if (a.op === "s2RaceQuote") {
    const result = await trial.guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        {
          items: [packItem(trial.pack, "x", 1), packItem(trial.pack, "y", 1)],
        },
        query,
      );
    return cartReply(a.op, result);
  }
  if (a.op === "s2RaceCheckout") {
    const result = await trial.shopper.cart.account.cart.checkout.post({
      shippingAddress,
      locale: LOCALE,
      expected: { total: a.expectedTotal, currency: a.currency as "EUR" },
    });
    return checkoutReply(a.op, result);
  }
  if (a.op === "s2RaceEditPrice") {
    const result = await adminProducts
      .products({ id: trial.pack.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: trial.pack.variantId,
                prices: {
                  update: [{ storeId: spiceWorldStoreId, amount: a.price }],
                },
              },
            ],
          },
        },
        { headers: { "x-version": a.version } },
      );
    return mutationReply(a.op, result);
  }
  if (a.op === "s2RaceSlotQty") {
    const result = await adminProducts
      .products({ id: trial.pack.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: trial.pack.variantId,
                slots: slotsBody(trial.pack, {
                  slotId: a.slotId,
                  quantity: a.quantity,
                }),
              },
            ],
          },
        },
        { headers: { "x-version": a.version } },
      );
    return mutationReply(a.op, result);
  }
  const result = await adminProducts
    .products({ id: trial.pack.m1.productId })
    .patch({ status: a.status }, { headers: { "x-version": a.version } });
  return mutationReply(a.op, result);
};

const observeScenario0 = async (trial: S0Trial): Promise<S0Snap> => {
  const [cartResult, packSlotRows, packPriceRows, packProductRows, orderRows, drifts] =
    await Promise.all([
      trial.shopper.cart
        .stores({ storeId: spiceWorldStoreId })
        .cart.get({ query: { locale: LOCALE } }),
      testDb.db
        .select({ quantity: bundleSlotTable.quantity })
        .from(bundleSlotTable)
        .where(eq(bundleSlotTable.id, trial.pack.firstSlotId)),
      testDb.db
        .select({ amount: priceTable.amount })
        .from(priceTable)
        .where(
          and(
            eq(priceTable.variantId, trial.pack.variantId),
            eq(priceTable.priceListId, spiceWorldPriceListId),
          ),
        ),
      testDb.db
        .select({ version: productTable.version })
        .from(productTable)
        .where(eq(productTable.id, trial.pack.packId)),
      readOrders(trial.orderIds),
      readDrifts(),
    ]);
  if (cartResult.error || !cartResult.data) {
    throw new Error(`cart read failed: ${JSON.stringify(cartResult.error)}`);
  }
  const packSlot = packSlotRows[0];
  const packPrice = packPriceRows[0];
  const packProduct = packProductRows[0];
  if (!(packSlot && packPrice && packProduct)) {
    throw new Error("pack fixture rows missing");
  }
  return {
    cart: summarizeCart(cartResult.data) as CartSnap,
    drifts,
    ids: {
      keyX: trial.pack.keyX,
      keyY: trial.pack.keyY,
      sigX: trial.pack.sigX,
      sigY: trial.pack.sigY,
      variantId: trial.pack.variantId,
    },
    orders: orderRows,
    pack: {
      firstSlotId: trial.pack.firstSlotId,
      price: packPrice.amount,
      secondSlotId: trial.pack.secondSlotId,
      slotQuantity: packSlot.quantity,
      version: packProduct.version,
    },
    scenario: 0,
  };
};

const observeScenario1 = async (trial: S1Trial): Promise<S1Snap> => {
  const [cartResult, priceRows, productRows, discountRows, inventoryRows, orderRows, drifts] =
    await Promise.all([
      trial.shopper.cart
        .stores({ storeId: spiceWorldStoreId })
        .cart.get({ query: { locale: LOCALE } }),
      testDb.db
        .select({ variantId: priceTable.variantId, amount: priceTable.amount })
        .from(priceTable)
        .where(
          and(
            inArray(priceTable.variantId, [
              trial.bought.variantId,
              trial.gift.variantId,
            ]),
            eq(priceTable.priceListId, spiceWorldPriceListId),
          ),
        ),
      testDb.db
        .select({ version: productTable.version })
        .from(productTable)
        .where(eq(productTable.id, trial.boughtProductId)),
      testDb.db
        .select({
          active: discountTable.active,
          minSubtotal: discountTable.minSubtotal,
          version: discountTable.version,
        })
        .from(discountTable)
        .where(eq(discountTable.id, trial.promoId)),
      testDb.db
        .select({
          id: inventoryTable.id,
          onHand: inventoryTable.onHand,
          reserved: inventoryTable.reserved,
        })
        .from(inventoryTable)
        .where(
          inArray(inventoryTable.id, [
            trial.bought.inventoryId,
            trial.gift.inventoryId,
          ]),
        ),
      readOrders(trial.orderIds),
      readDrifts(),
    ]);
  if (cartResult.error || !cartResult.data) {
    throw new Error(`cart read failed: ${JSON.stringify(cartResult.error)}`);
  }
  const prices = new Map(
    priceRows.map((row) => [row.variantId, row.amount] as const),
  );
  const boughtPrice = prices.get(trial.bought.variantId);
  const giftPrice = prices.get(trial.gift.variantId);
  const boughtVersion = productRows[0]?.version;
  const discount = discountRows[0];
  const inventories = new Map(
    inventoryRows.map((row) => [row.id, row] as const),
  );
  const boughtInventory = inventories.get(trial.bought.inventoryId);
  const giftInventory = inventories.get(trial.gift.inventoryId);
  if (
    boughtPrice === undefined ||
    giftPrice === undefined ||
    boughtVersion === undefined ||
    !discount ||
    !boughtInventory ||
    !giftInventory
  ) {
    throw new Error("promotion fixture rows missing");
  }
  return {
    boughtPrice,
    cart: summarizeCart(cartResult.data) as CartSnap,
    discount: {
      active: discount.active,
      minSubtotal: discount.minSubtotal,
      version: discount.version,
    },
    drifts,
    giftPrice,
    ids: {
      boughtInventoryId: trial.bought.inventoryId,
      boughtProductId: trial.boughtProductId,
      boughtVariantId: trial.bought.variantId,
      giftInventoryId: trial.gift.inventoryId,
      giftVariantId: trial.gift.variantId,
      promoId: trial.promoId,
    },
    inventories: {
      bought: {
        onHand: boughtInventory.onHand,
        reserved: boughtInventory.reserved,
      },
      gift: {
        onHand: giftInventory.onHand,
        reserved: giftInventory.reserved,
      },
    },
    orders: orderRows,
    scenario: 1,
    versions: { bought: boughtVersion },
  };
};

const observeScenario2 = async (trial: S2Trial): Promise<S2Snap> => {
  const [cartA, cartB, cartStore2, packSlotRows, packPriceRows, productRows, inventoryRows, orderRows, drifts] =
    await Promise.all([
      trial.shopper.cart
        .stores({ storeId: spiceWorldStoreId })
        .cart.get({ query: { locale: LOCALE } }),
      trial.other.cart
        .stores({ storeId: spiceWorldStoreId })
        .cart.get({ query: { locale: LOCALE } }),
      trial.shopper.cart
        .stores({ storeId: trial.store2Id })
        .cart.get({ query: { locale: LOCALE } }),
      testDb.db
        .select({ quantity: bundleSlotTable.quantity })
        .from(bundleSlotTable)
        .where(eq(bundleSlotTable.id, trial.pack.firstSlotId)),
      testDb.db
        .select({ amount: priceTable.amount })
        .from(priceTable)
        .where(
          and(
            eq(priceTable.variantId, trial.pack.variantId),
            eq(priceTable.priceListId, spiceWorldPriceListId),
          ),
        ),
      testDb.db
        .select({
          id: productTable.id,
          version: productTable.version,
          status: productTable.status,
        })
        .from(productTable)
        .where(inArray(productTable.id, [trial.pack.packId, trial.pack.m1.productId])),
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
  if (cartA.error || !cartA.data) {
    throw new Error(`cart A read failed: ${JSON.stringify(cartA.error)}`);
  }
  if (cartB.error || !cartB.data) {
    throw new Error(`cart B read failed: ${JSON.stringify(cartB.error)}`);
  }
  if (cartStore2.error || !cartStore2.data) {
    throw new Error(
      `cart store2 read failed: ${JSON.stringify(cartStore2.error)}`,
    );
  }
  const packSlot = packSlotRows[0];
  const packPrice = packPriceRows[0];
  const packProducts = new Map(
    productRows.map((row) => [row.id, row] as const),
  );
  const packProduct = packProducts.get(trial.pack.packId);
  const m1Product = packProducts.get(trial.pack.m1.productId);
  const inventories = new Map(
    inventoryRows.map((row) => [row.id, row] as const),
  );
  const aInventory = inventories.get(trial.pack.a.inventoryId);
  const bInventory = inventories.get(trial.pack.b.inventoryId);
  const m1Inventory = inventories.get(trial.pack.m1.inventoryId);
  const m2Inventory = inventories.get(trial.pack.m2.inventoryId);
  const boxInventory = inventories.get(trial.pack.boxInventoryId);
  if (
    !(packSlot &&
      packPrice &&
      packProduct &&
      m1Product &&
      aInventory &&
      bInventory &&
      m1Inventory &&
      m2Inventory &&
      boxInventory)
  ) {
    throw new Error("pack scenario rows missing");
  }
  return {
    carts: {
      a: summarizeCart(cartA.data) as CartSnap,
      b: summarizeCart(cartB.data) as CartSnap,
      store2: summarizeCart(cartStore2.data) as CartSnap,
    },
    drifts,
    ids: {
      firstSlotId: trial.pack.firstSlotId,
      keyX: trial.pack.keyX,
      keyY: trial.pack.keyY,
      m1ProductId: trial.pack.m1.productId,
      m1VariantId: trial.pack.m1.variantId,
      sigX: trial.pack.sigX,
      sigY: trial.pack.sigY,
      variantId: trial.pack.variantId,
    },
    inventories: {
      a: { onHand: aInventory.onHand, reserved: aInventory.reserved },
      b: { onHand: bInventory.onHand, reserved: bInventory.reserved },
      box: { onHand: boxInventory.onHand, reserved: boxInventory.reserved },
      m1: { onHand: m1Inventory.onHand, reserved: m1Inventory.reserved },
      m2: { onHand: m2Inventory.onHand, reserved: m2Inventory.reserved },
    },
    orders: orderRows,
    pack: {
      firstSlotId: trial.pack.firstSlotId,
      m1Status: m1Product.status,
      m1Version: m1Product.version,
      price: packPrice.amount,
      slotQuantity: packSlot.quantity,
      version: packProduct.version,
    },
    scenario: 2,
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
    if (scenario === 1) {
      return await openScenario1(suffix);
    }
    return await openScenario2(suffix);
  },
  act: async (trial, a) => {
    if (trial.scenario === 0) {
      const reply = await runS0Action(trial, a as S0Act);
      if (reply.order) {
        trial.orderIds.push(reply.order.id);
      }
      return reply;
    }
    if (trial.scenario === 1) {
      const reply = await runS1Action(trial, a as S1Act);
      if (reply.order) {
        trial.orderIds.push(reply.order.id);
      }
      return reply;
    }
    const reply = await runS2Action(trial, a as S2Act);
    if ((a as S2Act).op === "s2RaceCheckout" && reply.order) {
      trial.orderIds.push(reply.order.id);
    }
    return reply;
  },
  observe: async (trial) => {
    if (trial.scenario === 0) {
      return await observeScenario0(trial);
    }
    if (trial.scenario === 1) {
      return await observeScenario1(trial);
    }
    return await observeScenario2(trial);
  },
  close: () => {},
});

const choicesScenario0 = (s: S0Snap, step: number): Choice<Act>[] => {
  switch (step) {
    case 1:
      return [choice<Act>({ op: "s0AddX" })];
    case 2:
      return [choice<Act>({ op: "s0AddY" })];
    case 3:
      return [choice<Act>({ op: "s0MergeX" })];
    case 4:
      return [choice<Act>({ op: "s0Quote" })];
    case 5:
      return [
        choice<Act>({
          lineId: findLineId(s.cart, s.ids.sigY),
          op: "s0SetY",
          quantity: 3,
        }),
      ];
    case 6:
      return [
        choice<Act>({ op: "s0PriceEdit", price: 1800, version: s.pack.version }),
      ];
    case 7:
      return [
        choice<Act>({
          currency: s.cart.currency,
          expectedTotal: s.cart.totalAmount - 1,
          op: "s0StaleCheckout",
        }),
      ];
    case 8:
      return [
        choice<Act>({
          currency: s.cart.currency,
          expectedTotal: s.cart.totalAmount,
          op: "s0Checkout",
        }),
      ];
    case 9:
      return [
        choice<Act>({
          op: "s0SlotEdit",
          quantity: 1,
          slotId: s.pack.firstSlotId,
          version: s.pack.version,
        }),
      ];
    case 10:
      return [choice<Act>({ op: "s0QuoteIncomplete" })];
    case 11:
      return [
        choice<Act>({
          currency: s.cart.currency,
          expectedTotal: s.cart.totalAmount,
          op: "s0CheckoutIncomplete",
        }),
      ];
    case 12:
      return [
        choice<Act>({
          op: "s0RestoreSlot",
          quantity: 2,
          slotId: s.pack.firstSlotId,
          version: s.pack.version,
        }),
      ];
    case 13:
      return [
        choice<Act>({
          lineId: findLineId(s.cart, s.ids.sigY),
          op: "s0RemoveY",
        }),
      ];
    case 14:
      return [
        choice<Act>({ op: "s0DeleteOption", version: s.pack.version }),
      ];
    default:
      return [];
  }
};

const choicesScenario1 = (s: S1Snap, step: number): Choice<Act>[] => {
  if (step <= 7) {
    const deterministic: S1Act[] = [
      { op: "s1Merge1" },
      { op: "s1Merge2" },
      { op: "s1Quote" },
      {
        currency: s.cart.currency,
        expectedTotal: s.cart.totalAmount,
        op: "s1Checkout",
      },
      { op: "s1PriceLow", price: 500, version: s.versions.bought },
      { minSubtotal: 900, op: "s1PromoLow", version: s.discount.version },
      { minSubtotal: 5000, op: "s1PromoHigh", version: s.discount.version },
    ];
    const action = deterministic[step - 1];
    return action ? [choice<Act>(action)] : [];
  }
  if (step > 10) {
    return [];
  }
  const actions: S1Act[] = [
    { op: "s1RaceAdd" },
    { op: "s1RaceQuote" },
    {
      op: "s1RacePrice",
      price: s.boughtPrice === 1200 ? 500 : 1200,
      version: s.versions.bought,
    },
    {
      minSubtotal: s.discount.minSubtotal === 900 ? 5000 : 900,
      op: "s1RacePromo",
      version: s.discount.version,
    },
  ];
  const boughtLine = s.cart.lines.find((line) => line.giftOf === null);
  if (boughtLine?.id) {
    actions.push({
      lineId: boughtLine.id,
      op: "s1RaceSet",
      quantity: boughtLine.quantity >= 2 ? 1 : 2,
    });
    actions.push({ lineId: boughtLine.id, op: "s1RaceRemove" });
  }
  return actions.map((action) => choice<Act>(action));
};

const choicesScenario2 = (
  s: S2Snap,
  step: number,
): Choice<Act>[] => {
  if (step <= 4) {
    const aLineId = s.carts.a.lines[0]?.id;
    const deterministic: S2Act[] = [
      { op: "s2AddX" },
      { op: "s2OtherAddX" },
      { lineId: aLineId ?? "", op: "s2CrossMutate", quantity: 2 },
      { op: "s2Store2Add" },
    ];
    const action = deterministic[step - 1];
    return action ? [choice<Act>(action)] : [];
  }
  if (step > 10) {
    return [];
  }
  const actions: S2Act[] = [
    { config: "x", op: "s2RaceAdd", quantity: 1 },
    { config: "y", op: "s2RaceAdd", quantity: 1 },
    { op: "s2RaceQuote" },
    {
      op: "s2RaceEditPrice",
      price: s.pack.price === 1500 ? 1800 : 1500,
      version: s.pack.version,
    },
    {
      op: "s2RaceSlotQty",
      quantity: s.pack.slotQuantity === 2 ? 1 : 2,
      slotId: s.pack.firstSlotId,
      version: s.pack.version,
    },
    {
      op: "s2RacePickStatus",
      status: s.pack.m1Status === "PUBLISHED" ? "DRAFT" : "PUBLISHED",
      version: s.pack.m1Version,
    },
  ];
  const line = s.carts.a.lines[step % Math.max(s.carts.a.lines.length, 1)];
  if (line?.id) {
    actions.push({
      lineId: line.id,
      op: "s2RaceSet",
      quantity: line.quantity === 1 ? 2 : 1,
    });
    actions.push({ lineId: line.id, op: "s2RaceRemove" });
  }
  if (
    s.orders.length === 0 &&
    s.carts.a.lines.length > 0 &&
    s.carts.a.blockedBy === null
  ) {
    actions.push({
      currency: s.carts.a.currency,
      expectedTotal: s.carts.a.totalAmount,
      op: "s2RaceCheckout",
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

const successOrConflict = (r: Reply) =>
  (r.status === 200 && r.errorCode === null) ||
  (r.status === 409 && r.errorCode === "VERSION_CONFLICT");

const replyHook = (w: { snapshots: { world: Snap }; state: State }, sent: { action: unknown }, raw: unknown) => {
  const a = sent.action as Act;
  const r = raw as Reply;
  const s = w.snapshots.world;
  if (s.scenario === 0) {
    if (a.op === "s0AddX") {
      const cart = okCart(r, a.op);
      assert(cart.lines.length === 1, "s0-add-x-lines", JSON.stringify(cart.lines));
      const line = cart.lines[0] as LineSnap;
      assert(
        line.id !== null &&
          line.variantId === s.ids.variantId &&
          (line.quantity === 1 || line.quantity === 2) &&
          line.issue === null &&
          lineSignature(line) === s.ids.sigX &&
          line.unitPrice === s.pack.price + SURCHARGE_X &&
          line.totalPrice === line.unitPrice * line.quantity,
        "s0-add-x-line",
        JSON.stringify(line),
      );
      w.state.xLineId = line.id;
      return;
    }
    if (a.op === "s0AddY") {
      const cart = okCart(r, a.op);
      assert(cart.lines.length === 2, "s0-add-y-lines", JSON.stringify(cart.lines));
      const xLine = findLineBySignature(cart, s.ids.sigX);
      const yLine = findLineBySignature(cart, s.ids.sigY);
      assert(
        xLine?.id === w.state.xLineId &&
          (xLine.quantity === 1 || xLine.quantity === 2) &&
          xLine.issue === null &&
          xLine.unitPrice === s.pack.price + SURCHARGE_X,
        "s0-add-y-keeps-x",
        JSON.stringify(xLine),
      );
      assert(
        yLine !== undefined &&
          yLine.id !== null &&
          yLine.id !== w.state.xLineId &&
          yLine.variantId === s.ids.variantId &&
          (yLine.quantity === 1 || yLine.quantity === 2) &&
          yLine.issue === null &&
          yLine.unitPrice === s.pack.price + SURCHARGE_Y,
        "s0-add-y-line",
        JSON.stringify(yLine),
      );
      w.state.yLineId = yLine.id;
      return;
    }
    if (a.op === "s0MergeX") {
      const cart = okCart(r, a.op);
      assert(
        r.skipped !== null && r.skipped.length === 0,
        "s0-merge-x-skipped",
        JSON.stringify(r.skipped),
      );
      const xLine = findLineBySignature(cart, s.ids.sigX);
      const yLine = findLineBySignature(cart, s.ids.sigY);
      assert(
        cart.lines.length === 2 &&
          xLine?.id === w.state.xLineId &&
          xLine.quantity === 2 &&
          yLine?.id === w.state.yLineId &&
          yLine.quantity === 2,
        "s0-merge-x-cart",
        JSON.stringify(cart.lines),
      );
      return;
    }
    if (a.op === "s0Quote") {
      assert(
        r.status === 200 && r.errorCode === null,
        "s0-quote-ok",
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.cart !== null, "s0-quote-cart", "quote has no cart");
      const cart = r.cart as CartSnap;
      assertCartShape(cart, "reply-s0Quote");
      assert(
        cart.lines.length === 2 &&
          cart.lines.every((line) => line.id === null && line.issue === null),
        "s0-quote-lines",
        JSON.stringify(cart.lines),
      );
      const xLine = findLineBySignature(cart, s.ids.sigX) as LineSnap;
      const yLine = findLineBySignature(cart, s.ids.sigY) as LineSnap;
      assert(
        xLine.quantity === 2 &&
          xLine.unitPrice === s.pack.price + SURCHARGE_X &&
          yLine.quantity === 2 &&
          yLine.unitPrice === s.pack.price + SURCHARGE_Y,
        "s0-quote-prices",
        JSON.stringify({ xLine, yLine }),
      );
      assert(
        cart.subtotalAmount ===
            2 * (s.pack.price + SURCHARGE_X) +
              2 * (s.pack.price + SURCHARGE_Y) &&
          cart.discountAmount === 0 &&
          cart.shippingAmount === 0 &&
          cart.totalAmount === cart.subtotalAmount &&
          cart.blockedBy === null &&
          cart.discount === null &&
          cart.promotions.length === 0,
        "s0-quote-totals",
        JSON.stringify(cart),
      );
      return;
    }
    if (a.op === "s0SetY") {
      const cart = okCart(r, a.op);
      const xLine = findLineBySignature(cart, s.ids.sigX);
      const yLine = findLineBySignature(cart, s.ids.sigY);
      assert(
        cart.lines.length === 2 &&
          xLine?.id === w.state.xLineId &&
          xLine.quantity === 2 &&
          yLine?.id === w.state.yLineId &&
          yLine.quantity === 3 &&
          yLine.unitPrice === s.pack.price + SURCHARGE_Y &&
          yLine.totalPrice === 3 * yLine.unitPrice,
        "s0-set-y",
        JSON.stringify(cart.lines),
      );
      return;
    }
    if (
      a.op === "s0PriceEdit" ||
      a.op === "s0SlotEdit" ||
      a.op === "s0RestoreSlot" ||
      a.op === "s0DeleteOption"
    ) {
      assert(
        successOrConflict(r),
        `${a.op}-status`,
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
      assert(r.order !== null, "s0-checkout-order", "checkout has no order");
      const order = r.order as OrderReply;
      assert(
        order.totalAmount === a.expectedTotal &&
          order.totalAmount ===
            order.subtotalAmount -
              order.discountAmount +
              order.shippingAmount &&
          order.subtotalAmount === a.expectedTotal &&
          order.discountAmount === 0 &&
          order.shippingAmount === 0 &&
          order.items.length === 2 &&
          order.items.some(
            (item) =>
              item.quantity === 2 &&
              item.unitPrice === s.pack.price + SURCHARGE_X,
          ) &&
          order.items.some(
            (item) =>
              item.quantity === 3 &&
              item.unitPrice === s.pack.price + SURCHARGE_Y,
          ),
        "s0-checkout-order",
        JSON.stringify(order),
      );
      return;
    }
    if (a.op === "s0QuoteIncomplete") {
      assert(
        r.status === 200 && r.errorCode === null,
        "s0-quote-incomplete-ok",
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.cart !== null, "s0-quote-incomplete-cart", "no cart");
      const cart = r.cart as CartSnap;
      assertCartShape(cart, "reply-s0QuoteIncomplete");
      assert(
        cart.lines.length === 2 &&
          cart.lines.every(
            (line) =>
              line.id === null && line.issue === "CHOICE_INCOMPLETE",
          ) &&
          cart.subtotalAmount === 0 &&
          cart.discountAmount === 0 &&
          cart.shippingAmount === 500 &&
          cart.totalAmount === 500 &&
          cart.blockedBy !== null,
        "s0-quote-incomplete-lines",
        JSON.stringify(cart),
      );
      return;
    }
    if (a.op === "s0CheckoutIncomplete") {
      assert(
        r.status === 409 && r.errorCode === "CHOICE_INCOMPLETE",
        "s0-checkout-incomplete-refused",
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.order === null, "s0-checkout-incomplete-no-order");
      return;
    }
    if (a.op === "s0RemoveY") {
      w.state.removedLineId = a.lineId;
      if (isRefusedPatch(r)) {
        return;
      }
      const cart = okCart(r, a.op);
      const xLine = findLineBySignature(cart, s.ids.sigX);
      assert(
        cart.lines.length === 1 &&
          xLine?.id === w.state.xLineId &&
          xLine.quantity === 2 &&
          xLine.issue === null &&
          xLine.unitPrice === s.pack.price + SURCHARGE_X,
        "s0-remove-y",
        JSON.stringify(cart.lines),
      );
      return;
    }
    if (a.op === "s0RemoveAgain") {
      assert(
        isRefusedPatch(r),
        "s0-remove-again-refused",
        `status ${r.status} code ${r.errorCode}`,
      );
      return;
    }
    return;
  }
  if (s.scenario === 1) {
    if (a.op === "s1Merge1" || a.op === "s1Merge2") {
      const cart = okCart(r, a.op);
      assert(
        r.skipped !== null && r.skipped.length === 0,
        `${a.op}-skipped`,
        JSON.stringify(r.skipped),
      );
      const paidLine = cart.lines.find((line) => line.giftOf === null);
      const expectedQty = a.op === "s1Merge1" ? 1 : 2;
      assert(
        paidLine?.variantId === s.ids.boughtVariantId &&
          paidLine.quantity === expectedQty &&
          paidLine.unitPrice === s.boughtPrice &&
          paidLine.totalPrice === expectedQty * s.boughtPrice &&
          paidLine.issue === null,
        `${a.op}-paid-line`,
        JSON.stringify(cart.lines),
      );
      if (a.op === "s1Merge1") {
        const promo = cart.promotions[0];
        assert(
          cart.lines.length === 1 &&
            cart.promotions.length === 1 &&
            promo !== undefined &&
            promo.status === "almost" &&
            promo.missingAmount === 2400 - s.boughtPrice &&
            cart.subtotalAmount === s.boughtPrice &&
            cart.discountAmount === 0 &&
            cart.shippingAmount === 500 &&
            cart.totalAmount === s.boughtPrice + 500 &&
            cart.blockedBy === null,
          "s1-merge1-cart",
          JSON.stringify(cart),
        );
      } else {
        const giftLine = cart.lines.find((line) => line.giftOf !== null);
        const promo = cart.promotions[0];
        assert(
          cart.lines.length === 2 &&
            giftLine?.giftOf === s.ids.promoId &&
            giftLine.variantId === s.ids.giftVariantId &&
            giftLine.quantity === 1 &&
            giftLine.id === null &&
            giftLine.unitPrice === s.giftPrice &&
            giftLine.totalPrice === s.giftPrice &&
            giftLine.discountAmount === s.giftPrice &&
            cart.promotions.length === 1 &&
            promo !== undefined &&
            promo.status === "applied" &&
            promo.amount === s.giftPrice &&
            cart.subtotalAmount === 2 * s.boughtPrice + s.giftPrice &&
            cart.discountAmount === s.giftPrice &&
            cart.shippingAmount === 500 &&
            cart.totalAmount === 2 * s.boughtPrice + 500 &&
            cart.blockedBy === null,
          "s1-merge2-cart",
          JSON.stringify(cart),
        );
      }
      return;
    }
    if (a.op === "s1Quote") {
      assert(
        r.status === 200 && r.errorCode === null,
        "s1-quote-ok",
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.cart !== null, "s1-quote-cart", "no quote cart");
      const cart = r.cart as CartSnap;
      assertCartShape(cart, "reply-s1Quote");
      const paidLine = cart.lines.find((line) => line.giftOf === null);
      const giftLine = cart.lines.find((line) => line.giftOf !== null);
      assert(
        cart.lines.length === 2 &&
          cart.lines.every((line) => line.id === null && line.issue === null) &&
          paidLine?.quantity === 2 &&
          paidLine.unitPrice === s.boughtPrice &&
          giftLine?.giftOf === s.ids.promoId &&
          giftLine.quantity === 1 &&
          giftLine.discountAmount === s.giftPrice &&
          cart.subtotalAmount === 2 * s.boughtPrice + s.giftPrice &&
          cart.discountAmount === s.giftPrice &&
          cart.shippingAmount === 500 &&
          cart.totalAmount === 2 * s.boughtPrice + 500 &&
          cart.blockedBy === null,
        "s1-quote-cart",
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
      assert(r.order !== null, "s1-checkout-order", "no order");
      const order = r.order as OrderReply;
      assert(
        order.totalAmount === a.expectedTotal &&
          order.subtotalAmount === 2 * s.boughtPrice + s.giftPrice &&
          order.discountAmount === s.giftPrice &&
          order.shippingAmount === 500 &&
          order.totalAmount === 2 * s.boughtPrice + 500 &&
          order.items.length === 2 &&
          order.items.some(
            (item) =>
              item.variantId === s.ids.boughtVariantId &&
              item.giftOf === null &&
              item.quantity === 2 &&
              item.unitPrice === s.boughtPrice &&
              item.totalPrice === 2 * s.boughtPrice &&
              item.discountAmount === 0,
          ) &&
          order.items.some(
            (item) =>
              item.variantId === s.ids.giftVariantId &&
              item.giftOf === s.ids.promoId &&
              item.quantity === 1 &&
              item.unitPrice === s.giftPrice &&
              item.totalPrice === s.giftPrice &&
              item.discountAmount === s.giftPrice,
          ),
        "s1-checkout-order",
        JSON.stringify(order),
      );
      return;
    }
    if (
      a.op === "s1PriceLow" ||
      a.op === "s1PriceHigh" ||
      a.op === "s1RacePrice" ||
      a.op === "s1PromoLow" ||
      a.op === "s1PromoHigh" ||
      a.op === "s1RacePromo"
    ) {
      assert(
        successOrConflict(r),
        `${a.op}-status`,
        `status ${r.status} code ${r.errorCode}`,
      );
      return;
    }
    if (a.op === "s1RaceAdd") {
      const cart = okCart(r, a.op);
      assert(
        cart.lines.every((line) => line.issue === null),
        "s1-race-add-issue",
        JSON.stringify(cart.lines),
      );
      return;
    }
    if (a.op === "s1RaceQuote") {
      assert(
        r.status === 200 && r.errorCode === null,
        "s1-race-quote-ok",
        `status ${r.status} code ${r.errorCode}`,
      );
      assert(r.cart !== null, "s1-race-quote-cart", "no quote cart");
      const cart = r.cart as CartSnap;
      assertCartShape(cart, "reply-s1RaceQuote");
      assert(
        cart.lines.every((line) => line.id === null),
        "s1-race-quote-ids",
        JSON.stringify(cart.lines),
      );
      return;
    }
    if (a.op === "s1RaceSet" || a.op === "s1RaceRemove") {
      if (isRefusedPatch(r)) {
        return;
      }
      const cart = okCart(r, a.op);
      assert(
        cart.lines.every((line) => line.issue === null),
        `${a.op}-issue`,
        JSON.stringify(cart.lines),
      );
      return;
    }
    return;
  }
  if (a.op === "s2AddX") {
    const cart = okCart(r, a.op);
    assert(
      r.skipped !== null && r.skipped.length === 0,
      "s2-add-x-skipped",
      JSON.stringify(r.skipped),
    );
    assert(cart.lines.length === 1, "s2-add-x-lines", JSON.stringify(cart.lines));
    const line = cart.lines[0] as LineSnap;
    assert(
      line.id !== null &&
        line.variantId === s.ids.variantId &&
        line.quantity === 2 &&
        line.issue === null &&
        lineSignature(line) === s.ids.sigX &&
        line.unitPrice === s.pack.price + SURCHARGE_X &&
        line.totalPrice === line.unitPrice * line.quantity,
      "s2-add-x-line",
      JSON.stringify(line),
    );
    w.state.xLineId = line.id;
    return;
  }
  if (a.op === "s2OtherAddX") {
    const cart = okCart(r, a.op);
    assert(
      r.skipped !== null && r.skipped.length === 0,
      "s2-other-add-skipped",
      JSON.stringify(r.skipped),
    );
    assert(cart.lines.length === 1, "s2-other-add-lines", JSON.stringify(cart.lines));
    const line = cart.lines[0] as LineSnap;
    assert(
      line.id !== null &&
        line.id !== w.state.xLineId &&
        line.variantId === s.ids.variantId &&
        line.quantity === 2 &&
        line.issue === null &&
        lineSignature(line) === s.ids.sigX &&
        line.unitPrice === s.pack.price + SURCHARGE_X,
      "s2-other-add-line",
      JSON.stringify(line),
    );
    w.state.bLineId = line.id;
    return;
  }
  if (a.op === "s2CrossMutate") {
    assert(
      isRefusedPatch(r),
      "s2-cross-mutate-refused",
      `status ${r.status} code ${r.errorCode}`,
    );
    return;
  }
  if (a.op === "s2GuestQuote") {
    assert(
      r.status === 200 && r.errorCode === null,
      "s2-guest-quote-ok",
      `status ${r.status} code ${r.errorCode}`,
    );
    assert(r.cart !== null, "s2-guest-quote-cart", "no quote cart");
    const cart = r.cart as CartSnap;
    assertCartShape(cart, "reply-s2GuestQuote");
    const line = cart.lines[0];
    assert(
      cart.lines.length === 1 &&
        line !== undefined &&
        line.id === null &&
        line.quantity === 2 &&
        line.issue === null &&
        lineSignature(line) === s.ids.sigX &&
        line.unitPrice === s.pack.price + SURCHARGE_X &&
        line.totalPrice === 2 * (s.pack.price + SURCHARGE_X) &&
        cart.subtotalAmount === 2 * (s.pack.price + SURCHARGE_X) &&
        cart.discountAmount === 0 &&
        cart.shippingAmount === 500 &&
        cart.totalAmount === cart.subtotalAmount + 500 &&
        cart.blockedBy === null,
      "s2-guest-quote-cart",
      JSON.stringify(cart),
    );
    return;
  }
  if (a.op === "s2Store2Add") {
    const cart = okCart(r, a.op);
    assert(
      r.skipped !== null && r.skipped.length === 0,
      "s2-store2-add-skipped",
      JSON.stringify(r.skipped),
    );
    assert(cart.lines.length === 1, "s2-store2-add-lines", JSON.stringify(cart.lines));
    const line = cart.lines[0] as LineSnap;
    assert(
      line.id !== null &&
        line.id !== w.state.xLineId &&
        line.id !== w.state.bLineId &&
        line.variantId === s.ids.variantId &&
        line.quantity === 2 &&
        line.issue === null &&
        lineSignature(line) === s.ids.sigX &&
        line.unitPrice === s.pack.price + SURCHARGE_X,
      "s2-store2-add-line",
      JSON.stringify(line),
    );
    w.state.store2LineId = line.id;
    return;
  }
  if (a.op === "s2RaceAdd" || a.op === "s2RaceSet" || a.op === "s2RaceRemove") {
    if (
      isRefusedPatch(r) ||
      (r.status === 409 &&
        (r.errorCode === "CHOICE_INCOMPLETE" ||
          r.errorCode === "CHOICE_UNAVAILABLE"))
    ) {
      return;
    }
    okCart(r, a.op);
    return;
  }
  if (a.op === "s2RaceQuote") {
    assert(
      r.status === 200 && r.errorCode === null,
      "s2-race-quote-ok",
      `status ${r.status} code ${r.errorCode}`,
    );
    assert(r.cart !== null, "s2-race-quote-cart", "no quote cart");
    const cart = r.cart as CartSnap;
    assertCartShape(cart, "reply-s2RaceQuote");
    assert(
      cart.lines.every((line) => line.id === null),
      "s2-race-quote-ids",
      JSON.stringify(cart.lines),
    );
    return;
  }
  if (
    a.op === "s2RaceEditPrice" ||
    a.op === "s2RaceSlotQty" ||
    a.op === "s2RacePickStatus"
  ) {
    assert(
      successOrConflict(r),
      `${a.op}-status`,
      `status ${r.status} code ${r.errorCode}`,
    );
    return;
  }
  if (a.op === "s2RaceCheckout") {
    if (r.status === 201) {
      assert(r.errorCode === null, "s2-race-checkout-code");
      assert(r.order !== null, "s2-race-checkout-order", "no order");
      const order = r.order as OrderReply;
      assert(
        order.totalAmount === a.expectedTotal &&
          order.totalAmount ===
            order.subtotalAmount -
              order.discountAmount +
              order.shippingAmount,
        "s2-race-checkout-total",
        JSON.stringify(order),
      );
      return;
    }
    assert(
      r.status === 409 &&
        (r.errorCode === "PRICE_CHANGED" ||
          r.errorCode === "CART_EMPTY" ||
          r.errorCode === "CHOICE_INCOMPLETE" ||
          r.errorCode === "CHOICE_UNAVAILABLE" ||
          r.errorCode === "INSUFFICIENT_STOCK"),
      "s2-race-checkout-refused",
      `status ${r.status} code ${r.errorCode}`,
    );
    assert(r.order === null, "s2-race-checkout-refused-order");
  }
};

const assertCartBlockedMatches = (cart: CartSnap, prefix: string) => {
  if (cart.lines.length === 0) {
    assert(
      cart.blockedBy === "The cart is empty",
      `${prefix}-empty-blocked`,
      JSON.stringify(cart),
    );
  } else if (cart.lines.every((line) => line.issue === null)) {
    assert(
      cart.blockedBy === null,
      `${prefix}-ready`,
      JSON.stringify(cart),
    );
  } else {
    assert(
      cart.blockedBy !== null,
      `${prefix}-blocked`,
      JSON.stringify(cart),
    );
  }
};

const assertCartTotalsFromLines = (cart: CartSnap, prefix: string) => {
  assertCartShape(cart, prefix);
  const active = activeLines(cart);
  const net = sumBy(active, (line) => line.totalPrice - line.discountAmount);
  assert(
    cart.shippingAmount === shippingFor(net) &&
      cart.totalAmount === net + shippingFor(net),
    `${prefix}-expected-total`,
    JSON.stringify({ cart, net }),
  );
};

const checkScenario0 = (s: S0Snap, step: number, state: State) => {
  assertDrifts(s.drifts, "s0");
  assertCartTotalsFromLines(s.cart, "s0-cart");
  assertCartBlockedMatches(s.cart, "s0-cart");
  const checkLine = (
    line: LineSnap | undefined,
    signature: string,
    quantity: number,
    issue: string | null,
    surcharge: number,
  ) => {
    assert(
      line !== undefined &&
        line.variantId === s.ids.variantId &&
        lineSignature(line) === signature &&
        line.quantity === quantity &&
        line.issue === issue &&
        line.unitPrice === s.pack.price + surcharge &&
        line.totalPrice === line.unitPrice * quantity,
      "s0-cart-line",
      JSON.stringify({ line, signature, quantity, issue, price: s.pack.price }),
    );
  };
  const xLine = findLineBySignature(s.cart, s.ids.sigX);
  const yLine = findLineBySignature(s.cart, s.ids.sigY);
  const xUnit = s.pack.price + SURCHARGE_X;
  const yUnit = s.pack.price + SURCHARGE_Y;
  if (step === 0) {
    assert(s.cart.lines.length === 0, "s0-step0-empty", JSON.stringify(s.cart));
    assert(
      s.pack.price === 1500 &&
        s.pack.version === 1 &&
        s.pack.slotQuantity === 2,
      "s0-step0-pack",
      JSON.stringify(s.pack),
    );
  }
  if (step === 1) {
    assert(s.cart.lines.length === 1, "s0-step1-lines", JSON.stringify(s.cart.lines));
    assert(
      xLine !== undefined &&
        xLine.variantId === s.ids.variantId &&
        lineSignature(xLine) === s.ids.sigX &&
        xLine.quantity >= 1 &&
        xLine.quantity <= 2 &&
        xLine.issue === null &&
        xLine.unitPrice === xUnit &&
        xLine.totalPrice === xLine.unitPrice * xLine.quantity,
      "s0-step1-line",
      JSON.stringify(xLine),
    );
    assert(xLine?.id === state.xLineId, "s0-step1-line-id");
  }
  if (step === 2) {
    assert(
      s.cart.lines.length === 2 &&
        s.cart.discountAmount === 0 &&
        s.cart.blockedBy === null &&
        xLine !== undefined &&
        xLine.quantity >= 1 &&
        xLine.quantity <= 2 &&
        lineSignature(xLine) === s.ids.sigX &&
        yLine !== undefined &&
        yLine.quantity >= 1 &&
        yLine.quantity <= 2 &&
        lineSignature(yLine) === s.ids.sigY &&
        xLine.id === state.xLineId &&
        yLine.id === state.yLineId,
      "s0-step2-lines",
      JSON.stringify(s.cart),
    );
  }
  if (step >= 3 && step <= 4) {
    assert(
      s.cart.lines.length === 2 &&
        s.cart.subtotalAmount === 2 * xUnit + 2 * yUnit &&
        s.cart.discountAmount === 0 &&
        s.cart.blockedBy === null,
      "s0-steps3-4-cart",
      JSON.stringify(s.cart),
    );
    checkLine(xLine, s.ids.sigX, 2, null, SURCHARGE_X);
    checkLine(yLine, s.ids.sigY, 2, null, SURCHARGE_Y);
    assert(
      xLine?.id === state.xLineId && yLine?.id === state.yLineId,
      "s0-steps3-4-ids",
    );
  }
  if (step >= 5 && step <= 8) {
    assert(
      s.cart.lines.length === 2 &&
        s.cart.subtotalAmount === 2 * xUnit + 3 * yUnit &&
        s.cart.discountAmount === 0 &&
        s.cart.blockedBy === null,
      "s0-steps5-8-cart",
      JSON.stringify(s.cart),
    );
    checkLine(xLine, s.ids.sigX, 2, null, SURCHARGE_X);
    checkLine(yLine, s.ids.sigY, 3, null, SURCHARGE_Y);
    assert(
      xLine?.id === state.xLineId && yLine?.id === state.yLineId,
      "s0-steps5-8-ids",
    );
  }
  if (step >= 9 && step <= 11) {
    assert(
      s.cart.lines.length === 2 &&
        s.cart.subtotalAmount === 0 &&
        s.cart.discountAmount === 0 &&
        s.cart.shippingAmount === 500 &&
        s.cart.totalAmount === 500,
      "s0-steps9-11-cart",
      JSON.stringify(s.cart),
    );
    checkLine(xLine, s.ids.sigX, 2, "CHOICE_INCOMPLETE", SURCHARGE_X);
    checkLine(yLine, s.ids.sigY, 3, "CHOICE_INCOMPLETE", SURCHARGE_Y);
  }
  if (step === 12) {
    assert(
      s.cart.lines.length === 2 &&
        s.cart.subtotalAmount === 2 * xUnit + 3 * yUnit &&
        s.cart.blockedBy === null,
      "s0-step12-cart",
      JSON.stringify(s.cart),
    );
    checkLine(xLine, s.ids.sigX, 2, null, SURCHARGE_X);
    checkLine(yLine, s.ids.sigY, 3, null, SURCHARGE_Y);
  }
  if (step === 13) {
    assert(
      s.cart.lines.length === 1 &&
        s.cart.subtotalAmount === 2 * xUnit &&
        s.cart.blockedBy === null &&
        yLine === undefined,
      "s0-step13-cart",
      JSON.stringify(s.cart),
    );
    checkLine(xLine, s.ids.sigX, 2, null, SURCHARGE_X);
  }
  if (step >= 14) {
    const line = s.cart.lines[0];
    assert(
      s.cart.lines.length === 1 &&
        s.cart.subtotalAmount === 0 &&
        s.cart.discountAmount === 0 &&
        s.cart.shippingAmount === 500 &&
        s.cart.totalAmount === 500 &&
        yLine === undefined &&
        line !== undefined &&
        line.issue === "CHOICE_INCOMPLETE" &&
        line.quantity === 2 &&
        line.selections.length === 2 &&
        lineSignature(line) !== s.ids.sigX &&
        line.unitPrice ===
          s.pack.price +
            sumBy(line.selections, (selection) => selection.surcharge * selection.quantity) &&
        line.totalPrice === line.unitPrice * line.quantity,
      "s0-step14-cart",
      JSON.stringify(s.cart),
    );
  }
  assert(
    s.pack.price === (step >= 6 ? 1800 : 1500),
    "s0-pack-price",
    JSON.stringify(s.pack),
  );
  assert(
    s.pack.slotQuantity === (step >= 9 && step <= 11 ? 1 : 2),
    "s0-pack-slot-quantity",
    JSON.stringify(s.pack),
  );
  const expectedVersion =
    step >= 14 ? 5 : step >= 12 ? 4 : step >= 9 ? 3 : step >= 6 ? 2 : 1;
  assert(
    s.pack.version >= expectedVersion,
    "s0-pack-version",
    `version ${s.pack.version}, expected at least ${expectedVersion}`,
  );
  assert(
    step >= 8
      ? s.orders.length >= 1 && s.orders.length <= 2
      : s.orders.length === 0,
    "s0-orders-count",
    JSON.stringify(s.orders.map((order) => ({ id: order.id, status: order.status }))),
  );
  assertPackOrders(
    s.orders,
    "s0",
    s.ids.variantId,
    s.ids.keyX,
    s.ids.keyY,
  );
  for (const order of s.orders) {
    const orderSubtotal =
      2 * (1800 + SURCHARGE_X) + 3 * (1800 + SURCHARGE_Y);
    assert(
      order.status === "PENDING" &&
        order.subtotalAmount === orderSubtotal &&
        order.discountAmount === 0 &&
        order.shippingAmount === 0 &&
        order.totalAmount === orderSubtotal,
      "s0-order-amounts",
      JSON.stringify(order),
    );
  }
};

const checkScenario1 = (s: S1Snap, step: number) => {
  assertDrifts(s.drifts, "s1");
  assertCartTotalsFromLines(s.cart, "s1-cart");
  assertCartBlockedMatches(s.cart, "s1-cart");
  const paidLines = s.cart.lines.filter((line) => line.giftOf === null);
  const giftLines = s.cart.lines.filter((line) => line.giftOf !== null);
  assert(
    paidLines.every(
      (line) =>
        line.variantId === s.ids.boughtVariantId &&
        line.issue === null &&
        line.unitPrice === s.boughtPrice &&
        line.discountAmount === 0,
    ),
    "s1-paid-lines",
    JSON.stringify(paidLines),
  );
  assert(
    giftLines.every(
      (line) =>
        line.variantId === s.ids.giftVariantId &&
        line.giftOf === s.ids.promoId &&
        line.id === null &&
        line.issue === null &&
        line.quantity === 1 &&
        line.unitPrice === s.giftPrice &&
        line.totalPrice === s.giftPrice &&
        line.discountAmount === s.giftPrice,
    ),
    "s1-gift-lines",
    JSON.stringify(giftLines),
  );
  const paidUnits = sumBy(paidLines, (line) => line.quantity);
  const paidSubtotal = sumBy(paidLines, (line) => line.totalPrice);
  const eligible =
    s.discount.active &&
    paidLines.length > 0 &&
    paidUnits >= 1 &&
    paidSubtotal >= s.discount.minSubtotal;
  assert(
    giftLines.length === (eligible ? 1 : 0),
    "s1-gift-follows-rule",
    JSON.stringify({ paidLines, giftLines, discount: s.discount }),
  );
  if (s.discount.active) {
    if (eligible) {
      const promo = s.cart.promotions[0];
      assert(
        s.cart.promotions.length === 1 &&
          promo !== undefined &&
          promo.discountId === s.ids.promoId &&
          promo.status === "applied" &&
          promo.amount === s.giftPrice &&
          promo.shippingAmount === 0 &&
          promo.code === null,
        "s1-promotions-applied",
        JSON.stringify(s.cart.promotions),
      );
    } else if (paidLines.length > 0) {
      const promo = s.cart.promotions[0];
      assert(
        s.cart.promotions.length === 1 &&
          promo !== undefined &&
          promo.discountId === s.ids.promoId &&
          promo.status === "almost" &&
          promo.amount === 0 &&
          promo.missingAmount === s.discount.minSubtotal - paidSubtotal &&
          promo.missingQuantity === null,
        "s1-promotions-almost",
        JSON.stringify(s.cart.promotions),
      );
    } else {
      assert(
        s.cart.promotions.length === 0,
        "s1-promotions-empty",
        JSON.stringify(s.cart.promotions),
      );
    }
  }
  const expectedSubtotal = paidSubtotal + (eligible ? s.giftPrice : 0);
  assert(
    s.cart.subtotalAmount === expectedSubtotal &&
      s.cart.discountAmount === (eligible ? s.giftPrice : 0),
    "s1-cart-totals",
    JSON.stringify({ cart: s.cart, eligible }),
  );
  if (step >= 1 && step <= 7) {
    assert(
      paidUnits === (step === 1 ? 1 : 2),
      "s1-deterministic-units",
      JSON.stringify({ step, paidLines }),
    );
  }
  if (step <= 4) {
    assert(
      s.boughtPrice === 1200 && s.giftPrice === 1500,
      "s1-initial-prices",
      JSON.stringify(s),
    );
  }
  if (step === 5 || step === 6 || step === 7) {
    assert(s.boughtPrice === 500, "s1-price-low-applied");
  }
  if (step <= 4) {
    assert(
      s.discount.minSubtotal === 2400 && s.discount.version === 1,
      "s1-initial-discount",
      JSON.stringify(s.discount),
    );
  }
  if (step === 6) {
    assert(
      s.discount.minSubtotal === 900 && s.discount.version === 2,
      "s1-promo-low-applied",
      JSON.stringify(s.discount),
    );
  }
  if (step === 7) {
    assert(
      s.discount.minSubtotal === 5000 && s.discount.version === 3,
      "s1-promo-high-applied",
      JSON.stringify(s.discount),
    );
  }
  const expectedBoughtVersion = step >= 5 ? 2 : 1;
  assert(
    s.versions.bought >= expectedBoughtVersion,
    "s1-bought-version",
    `version ${s.versions.bought}, expected at least ${expectedBoughtVersion}`,
  );
  assert(
    step >= 4
      ? s.orders.length >= 1 && s.orders.length <= 2
      : s.orders.length === 0,
    "s1-orders-count",
    JSON.stringify(s.orders.map((order) => ({ id: order.id, status: order.status }))),
  );
  let expectedBoughtReserved = 0;
  let expectedGiftReserved = 0;
  for (const order of s.orders) {
    assert(
      order.status === "PENDING" &&
        order.subtotalAmount === 3900 &&
        order.discountAmount === 1500 &&
        order.shippingAmount === 500 &&
        order.totalAmount === 2900 &&
        order.totalAmount ===
          order.subtotalAmount - order.discountAmount + order.shippingAmount,
      "s1-order-totals",
      JSON.stringify(order),
    );
    const parents = order.items.filter((item) => item.parentId === null);
    assert(
      parents.length === 2 &&
        sumBy(parents, (item) => item.totalPrice) === order.subtotalAmount &&
        sumBy(parents, (item) => item.discountAmount) === order.discountAmount,
      "s1-order-items",
      JSON.stringify(parents),
    );
    const boughtItem = parents.find((item) => item.giftOf === null);
    const giftItem = parents.find((item) => item.giftOf !== null);
    assert(
      boughtItem !== undefined &&
        boughtItem.variantId === s.ids.boughtVariantId &&
        boughtItem.quantity === 2 &&
        boughtItem.unitPrice === 1200 &&
        boughtItem.totalPrice === 2400 &&
        boughtItem.discountAmount === 0 &&
        boughtItem.configKey === "" &&
        giftItem !== undefined &&
        giftItem.variantId === s.ids.giftVariantId &&
        giftItem.giftOf === s.ids.promoId &&
        giftItem.quantity === 1 &&
        giftItem.unitPrice === 1500 &&
        giftItem.totalPrice === 1500 &&
        giftItem.discountAmount === 1500 &&
        giftItem.configKey === "",
      "s1-order-gift-config",
      JSON.stringify({ boughtItem, giftItem }),
    );
    expectedBoughtReserved += boughtItem?.quantity ?? 0;
    expectedGiftReserved += giftItem?.quantity ?? 0;
  }
  assert(
    s.inventories.bought.onHand === 30 &&
      s.inventories.gift.onHand === 10 &&
      s.inventories.bought.reserved === expectedBoughtReserved &&
      s.inventories.gift.reserved === expectedGiftReserved,
    "s1-reservations-exact",
    JSON.stringify({ inventories: s.inventories, expectedBoughtReserved, expectedGiftReserved }),
  );
};

const expectedPackIssue = (
  config: "x" | "y",
  slotQuantity: number,
  m1Status: string,
) => {
  if (slotQuantity !== 2) {
    return "CHOICE_INCOMPLETE";
  }
  if (config === "x" && m1Status !== "PUBLISHED") {
    return "CHOICE_UNAVAILABLE";
  }
  return null;
};

const checkScenario2 = (s: S2Snap, step: number, state: State) => {
  assertDrifts(s.drifts, "s2");
  assertCartTotalsFromLines(s.carts.a, "s2-cart-a");
  assertCartBlockedMatches(s.carts.a, "s2-cart-a");
  assertCartTotalsFromLines(s.carts.b, "s2-cart-b");
  assertCartBlockedMatches(s.carts.b, "s2-cart-b");
  assertCartTotalsFromLines(s.carts.store2, "s2-cart-store2");
  assertCartBlockedMatches(s.carts.store2, "s2-cart-store2");
  const issueX = expectedPackIssue("x", s.pack.slotQuantity, s.pack.m1Status);
  const issueY = expectedPackIssue("y", s.pack.slotQuantity, s.pack.m1Status);
  const checks = [
    { cart: s.carts.a, prefix: "s2-a" },
    { cart: s.carts.b, prefix: "s2-b" },
    { cart: s.carts.store2, prefix: "s2-store2" },
  ];
  for (const entry of checks) {
    const seen: string[] = [];
    for (const line of entry.cart.lines) {
      const signature = lineSignature(line);
      const config = signature === s.ids.sigX ? "x" : signature === s.ids.sigY ? "y" : null;
      assert(
        config !== null &&
          line.variantId === s.ids.variantId &&
          line.giftOf === null &&
          line.discountAmount === 0,
        `${entry.prefix}-line-config`,
        JSON.stringify({ line, signature }),
      );
      const expectedIssue =
        config === "x" ? issueX : config === "y" ? issueY : "IMPOSSIBLE";
      assert(
        line.issue === expectedIssue,
        `${entry.prefix}-line-issue`,
        JSON.stringify({ line, config, expectedIssue, pack: s.pack }),
      );
      const surcharge = config === "x" ? SURCHARGE_X : SURCHARGE_Y;
      assert(
        line.unitPrice === s.pack.price + surcharge &&
          line.totalPrice === line.unitPrice * line.quantity,
        `${entry.prefix}-line-price`,
        JSON.stringify({ line, price: s.pack.price, surcharge }),
      );
      assert(
        !seen.includes(signature),
        `${entry.prefix}-duplicate-line`,
        JSON.stringify(entry.cart.lines),
      );
      seen.push(signature);
    }
  }
  assert(
    s.carts.b.lines.length === (step >= 2 ? 1 : 0),
    "s2-b-lines",
    JSON.stringify(s.carts.b.lines),
  );
  if (step >= 2) {
    const bLine = s.carts.b.lines[0];
    assert(
      bLine !== undefined &&
        bLine.quantity === 2 &&
        lineSignature(bLine) === s.ids.sigX &&
        bLine.id === state.bLineId,
      "s2-b-line",
      JSON.stringify(s.carts.b.lines),
    );
  }
  assert(
    s.carts.store2.lines.length === (step >= 4 ? 1 : 0),
    "s2-store2-lines",
    JSON.stringify(s.carts.store2.lines),
  );
  if (step >= 4) {
    const store2Line = s.carts.store2.lines[0];
    assert(
      store2Line !== undefined &&
        store2Line.quantity === 2 &&
        lineSignature(store2Line) === s.ids.sigX &&
        store2Line.id === state.store2LineId,
      "s2-store2-line",
      JSON.stringify(s.carts.store2.lines),
    );
  }
  const allLineIds = [
    ...s.carts.a.lines,
    ...s.carts.b.lines,
    ...s.carts.store2.lines,
  ].flatMap((line) => (line.id ? [line.id] : []));
  assert(
    new Set(allLineIds).size === allLineIds.length,
    "s2-cart-line-isolation",
    JSON.stringify(allLineIds),
  );
  if (step <= 4) {
    assert(
      s.pack.price === 1500 &&
        s.pack.slotQuantity === 2 &&
        s.pack.m1Status === "PUBLISHED" &&
        s.carts.a.lines.length === (step >= 1 ? 1 : 0),
      "s2-initial-state",
      JSON.stringify({ pack: s.pack, cart: s.carts.a }),
    );
    if (step >= 1) {
      const aLine = s.carts.a.lines[0];
      assert(
        aLine !== undefined &&
          aLine.quantity === 2 &&
          lineSignature(aLine) === s.ids.sigX &&
          aLine.id === state.xLineId &&
          aLine.issue === null &&
          aLine.unitPrice === s.pack.price + SURCHARGE_X,
        "s2-a-seeded-line",
        JSON.stringify(s.carts.a.lines),
      );
    }
  }
  assert(
    s.orders.length <= 2,
    "s2-at-most-two-orders",
    JSON.stringify(s.orders),
  );
  assertPackOrders(
    s.orders,
    "s2",
    s.ids.variantId,
    s.ids.keyX,
    s.ids.keyY,
  );
  const expectedReserved = { a: 0, b: 0, box: 0, m1: 0, m2: 0 };
  for (const order of s.orders) {
    assert(
      order.status === "PENDING",
      "s2-order-pending",
      JSON.stringify(order),
    );
    for (const item of order.items.filter(
      (one) => one.parentId === null && one.giftOf === null,
    )) {
      if (item.configKey === s.ids.keyX) {
        expectedReserved.a += item.quantity;
        expectedReserved.b += item.quantity;
        expectedReserved.m1 += item.quantity;
        expectedReserved.box += item.quantity;
      } else if (item.configKey === s.ids.keyY) {
        expectedReserved.a += 2 * item.quantity;
        expectedReserved.m2 += item.quantity;
        expectedReserved.box += item.quantity;
      }
    }
  }
  assert(
    s.inventories.a.onHand === 200 &&
      s.inventories.b.onHand === 200 &&
      s.inventories.box.onHand === 200 &&
      s.inventories.m1.onHand === 200 &&
      s.inventories.m2.onHand === 200 &&
      s.inventories.a.reserved === expectedReserved.a &&
      s.inventories.b.reserved === expectedReserved.b &&
      s.inventories.box.reserved === expectedReserved.box &&
      s.inventories.m1.reserved === expectedReserved.m1 &&
      s.inventories.m2.reserved === expectedReserved.m2,
    "s2-reservations-exact",
    JSON.stringify({ inventories: s.inventories, expectedReserved, orders: s.orders }),
  );
};

export default test<Act, State, { world: typeof world }>({
  id: "cart-pack-races",
  maxSteps: 16,
  concurrency: 2,
  hosts: { world },
  state: () => ({
    bLineId: null,
    removedLineId: null,
    store2LineId: null,
    xLineId: null,
    yLineId: null,
  }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.world;
    if (s.scenario === 0) {
      return choicesScenario0(s, w.step);
    }
    if (s.scenario === 1) {
      return choicesScenario1(s, w.step);
    }
    return choicesScenario2(s, w.step);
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
    } else if (s.scenario === 1) {
      checkScenario1(s, w.step);
    } else {
      checkScenario2(s, w.step, w.state as State);
    }
  },
});
