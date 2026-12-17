import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { cartRouter } = await import("@rechop/server/modules/carts");
const { discountRouter } = await import("@rechop/server/modules/discounts");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { productsRouter } = await import("@rechop/server/modules/products");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSession,
  createSessionCookie,
  createTestVariant,
  LOCALE,
  mockStripe,
  named,
  randomLowerString,
  shippingAddress,
  shopOrigin,
} = await import("../utils/helper");
const {
  cartKeyDrift,
  discountUsedDrift,
  levelDrift,
  listingDrift,
  orderDiscountDrift,
  orderNumberDrift,
  priceListListingDrift,
  reservedDrift,
} = await import("../utils/drift");
const { discountTable, orderTable, priceTable, productTable } =
  await import("../../drizzle/schema");
const { and, eq } = await import("drizzle-orm");
const { spiceWorldPriceListId, spiceWorldStoreId } =
  await import("../tear/harness");

await mockStripe();
const adminCookie = await createSessionCookie(testDb);
const adminOrders = treaty(ordersRouter, {
  headers: { cookie: adminCookie },
});
const adminProducts = treaty(productsRouter, {
  headers: { cookie: adminCookie },
});
const adminDiscounts = treaty(discountRouter, {
  headers: { cookie: adminCookie },
});

const FREE_SHIPPING_THRESHOLD = 5000;
const SHIPPING_COST = 500;
const LANE_PRICE = 5001;
const LANE_PROMO_START = 33;
const LANE_PROMO_NEXT = 50;
const LANE_COMBO_AMOUNT = 4000;
const LANE_NON_COMBO_TOTAL =
  LANE_PRICE -
  Number((BigInt(LANE_PRICE) * BigInt(LANE_PROMO_START)) / 100n) +
  SHIPPING_COST;
const RACE_START_PRICE = 5001;
const RACE_NEW_PRICE = 2000;
const EXPECTED_PRICE = 5000;
const EXPECTED_TOTAL = 5500;
const STOCK = 100;

type Currency = "EUR" | "GBP" | "USD" | "CHF";

interface CartLineSnap {
  discountAmount: number;
  id: string | null;
  issue: string | null;
  quantity: number;
  totalPrice: number;
  unitPrice: number;
  variantId: string;
}

interface CartSnap {
  blockedBy: string | null;
  currency: string;
  discountAmount: number;
  discountCode: string | null;
  discountProblem: string | null;
  lines: CartLineSnap[];
  shippingAmount: number;
  subtotalAmount: number;
  totalAmount: number;
}

interface OrderLineSnap {
  discountAmount: number;
  quantity: number;
  totalPrice: number;
  unitPrice: number;
  variantId: string | null;
}

interface DiscountSnap {
  amount: number;
  discountId: string;
  shippingAmount: number;
}

interface OrderSnap {
  currency: string;
  discountAmount: number;
  discountCode: string | null;
  discountCodeId: string | null;
  discounts: DiscountSnap[];
  id: string;
  items: OrderLineSnap[];
  shippingAmount: number;
  status: string;
  subtotalAmount: number;
  totalAmount: number;
  userId: string;
}

interface Attempt {
  code: string | null;
  status: number;
}

interface ExpectedAttempt extends Attempt {
  kind: string;
}

interface StockSnap {
  available: number;
  onHand: number;
  reserved: number;
}

interface State {
  finalRacesSent: boolean;
  openingRacesSent: boolean;
}

type Act =
  | {
      op: "openingRaces";
      expectedCurrency: Currency;
      expectedTotal: number;
      priceAmount: number;
      priceVersion: number;
    }
  | {
      op: "finalRaces";
      promoValue: number;
      promoVersion: number;
    };

interface CheckoutAttemptReply {
  errorCode: string | null;
  expectedCurrency: string;
  expectedTotal: number;
  kind: string;
  order: OrderSnap | null;
  status: number;
}

interface CheckoutReply {
  errorCode: string | null;
  expectedCurrency: string;
  expectedTotal: number;
  order: OrderSnap | null;
  status: number;
}

interface PatchReply {
  cart: CartSnap | null;
  errorCode: string | null;
  op: string;
  status: number;
}

interface FinalRacesReply {
  attempts: CheckoutAttemptReply[];
  checkout: CheckoutReply;
  kind: "finalRaces";
  patch: PatchReply;
  promoEdit: { errorCode: string | null; status: number; value: number };
  quote: { cart: CartSnap | null; errorCode: string | null; status: number };
}

interface OpeningRacesReply {
  checkout: CheckoutReply;
  kind: "openingRaces";
  patches: PatchReply[];
  priceEdit: { amount: number; errorCode: string | null; status: number };
  quote: { cart: CartSnap | null; errorCode: string | null; status: number };
}

type Reply = { kind: "skipped" } | FinalRacesReply | OpeningRacesReply;

interface Trial {
  admin: {
    discounts: typeof adminDiscounts;
    orders: typeof adminOrders;
    products: typeof adminProducts;
  };
  expected: {
    api: ReturnType<typeof treaty<typeof ordersRouter>>;
    attempts: ExpectedAttempt[];
    variantId: string;
  };
  guestCart: ReturnType<typeof treaty<typeof cartRouter>>;
  lane: {
    api: ReturnType<typeof treaty<typeof cartRouter>>;
    checkoutAttempts: Attempt[];
    comboCode: string;
    lineId: string;
    nonComboCode: string;
    promoEditAttempts: Attempt[];
    promoId: string;
    promoStartsAt: Date;
    variantId: string;
  };
  race: {
    checkoutAttempts: Attempt[];
    editAttempts: Attempt[];
    productId: string;
    variantId: string;
  };
  seen: Record<string, boolean>;
  shopperId: string;
}

interface Snap {
  expected: {
    attempts: ExpectedAttempt[];
    orders: OrderSnap[];
    stock: StockSnap;
    userId: string;
    variantId: string;
  };
  lane: {
    cart: CartSnap | null;
    checkoutAttempts: Attempt[];
    comboCode: string;
    nonComboCode: string;
    orders: OrderSnap[];
    stock: StockSnap;
    userId: string;
    variantId: string;
  };
  promo: {
    editAttempts: Attempt[];
    id: string;
    value: number;
    version: number;
  };
  race: {
    cart: CartSnap | null;
    checkoutAttempts: Attempt[];
    editAttempts: Attempt[];
    orders: OrderSnap[];
    price: number;
    productId: string;
    stock: StockSnap;
    userId: string;
    variantId: string;
    version: number;
  };
}

const errorCodeOf = (error: unknown): string | null => {
  if (!error || typeof error !== "object") {
    return null;
  }
  const value = "value" in error ? error.value : undefined;
  if (
    value &&
    typeof value === "object" &&
    "code" in value &&
    typeof value.code === "string"
  ) {
    return value.code;
  }
  return null;
};

const summarizeCart = (
  cart: {
    blockedBy: string | null;
    currency: string;
    discount: { code: string; problem: string | null } | null;
    discountAmount: number;
    lines: {
      discountAmount: number;
      id: string | null;
      issue: string | null;
      quantity: number;
      totalPrice: number;
      unitPrice: number;
      variantId: string;
    }[];
    shippingAmount: number;
    subtotalAmount: number;
    totalAmount: number;
  } | null
    | undefined,
): CartSnap | null =>
  cart
    ? {
        lines: cart.lines.map((line) => ({
          id: line.id,
          variantId: line.variantId,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
          totalPrice: line.totalPrice,
          discountAmount: line.discountAmount,
          issue: line.issue,
        })),
        currency: cart.currency,
        subtotalAmount: cart.subtotalAmount,
        discountAmount: cart.discountAmount,
        shippingAmount: cart.shippingAmount,
        totalAmount: cart.totalAmount,
        blockedBy: cart.blockedBy,
        discountCode: cart.discount?.code ?? null,
        discountProblem: cart.discount?.problem ?? null,
      }
    : null;

const snapshotOrder = (order: OrderSnap): OrderSnap => ({
  id: order.id,
  userId: order.userId,
  status: order.status,
  currency: order.currency,
  subtotalAmount: order.subtotalAmount,
  discountAmount: order.discountAmount,
  shippingAmount: order.shippingAmount,
  totalAmount: order.totalAmount,
  discountCode: order.discountCode,
  discountCodeId: order.discountCodeId,
  discounts: order.discounts.map((discount) => ({
    discountId: discount.discountId,
    amount: discount.amount,
    shippingAmount: discount.shippingAmount,
  })),
  items: order.items.map((item) => ({
    variantId: item.variantId,
    unitPrice: item.unitPrice,
    quantity: item.quantity,
    totalPrice: item.totalPrice,
    discountAmount: item.discountAmount,
  })),
});

const checkTotalsLaw = (
  label: string,
  totals: {
    discountAmount: number;
    shippingAmount: number;
    subtotalAmount: number;
    totalAmount: number;
  },
  lines: {
    discountAmount: number;
    quantity: number;
    totalPrice: number;
    unitPrice: number;
  }[],
) => {
  assert(
    totals.totalAmount ===
      totals.subtotalAmount - totals.discountAmount + totals.shippingAmount,
    `${label}-total-law`,
    JSON.stringify(totals),
  );
  assert(
    totals.subtotalAmount ===
      lines.reduce((sum, line) => sum + line.totalPrice, 0),
    `${label}-subtotal-sum`,
    JSON.stringify(totals),
  );
  assert(
    totals.subtotalAmount >= 0 &&
      totals.discountAmount >= 0 &&
      totals.shippingAmount >= 0 &&
      totals.totalAmount >= 0,
    `${label}-non-negative`,
    JSON.stringify(totals),
  );
  assert(
    totals.discountAmount <= totals.subtotalAmount,
    `${label}-discount-capped`,
    JSON.stringify(totals),
  );
  const net = totals.subtotalAmount - totals.discountAmount;
  assert(
    totals.shippingAmount ===
      (net > FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_COST),
    `${label}-shipping-threshold`,
    `net ${net} shipping ${totals.shippingAmount}`,
  );
  assert(
    lines.reduce((sum, line) => sum + line.discountAmount, 0) ===
      totals.discountAmount,
    `${label}-discount-lines-sum`,
    JSON.stringify(lines),
  );
  for (const line of lines) {
    assert(
      line.quantity >= 1 &&
        line.unitPrice >= 0 &&
        line.totalPrice === line.unitPrice * line.quantity,
      `${label}-line-total`,
      JSON.stringify(line),
    );
    assert(
      line.discountAmount >= 0 && line.discountAmount <= line.totalPrice,
      `${label}-line-discount`,
      JSON.stringify(line),
    );
  }
};

const checkLaneCart = (
  cart: CartSnap,
  promoValue: number,
  lane: {
    comboCode: string;
    nonComboCode: string;
    variantId: string;
  },
  label: string,
) => {
  checkTotalsLaw(label, cart, cart.lines);
  assert(cart.blockedBy === null, `${label}-unblocked`, `${cart.blockedBy}`);
  assert(
    cart.lines.length === 1,
    `${label}-one-line`,
    `${cart.lines.length}`,
  );
  const line = cart.lines[0] as CartLineSnap;
  assert(line.issue === null, `${label}-line-issue`, `${line.issue}`);
  assert(
    line.variantId === lane.variantId &&
      line.unitPrice === LANE_PRICE &&
      line.quantity >= 1 &&
      line.quantity <= 2,
    `${label}-line`,
    JSON.stringify(line),
  );
  assert(
    cart.subtotalAmount === line.totalPrice &&
      cart.subtotalAmount === LANE_PRICE * line.quantity,
    `${label}-subtotal`,
    JSON.stringify(cart),
  );
  assert(
    cart.discountCode === null ||
      cart.discountCode === lane.comboCode ||
      cart.discountCode === lane.nonComboCode,
    `${label}-known-code`,
    `${cart.discountCode}`,
  );
  if (cart.discountCode === lane.comboCode) {
    assert(
      cart.discountProblem === null,
      `${label}-combo-applied`,
      `${cart.discountProblem}`,
    );
  } else if (cart.discountCode === lane.nonComboCode) {
    assert(
      cart.discountProblem !== null,
      `${label}-noncombo-outranked`,
      "beaten non-combinable code should show its problem",
    );
  } else {
    assert(
      cart.discountProblem === null,
      `${label}-no-code-problem`,
      `${cart.discountProblem}`,
    );
  }
  const autoDiscount = Number(
    (BigInt(cart.subtotalAmount) * BigInt(promoValue)) / 100n,
  );
  const remaining = cart.subtotalAmount - autoDiscount;
  const comboApplied =
    cart.discountCode === lane.comboCode && cart.discountProblem === null;
  const expectedDiscount = comboApplied
    ? autoDiscount + Math.min(LANE_COMBO_AMOUNT, remaining)
    : autoDiscount;
  assert(
    cart.discountAmount === expectedDiscount,
    `${label}-floor-or-stack`,
    `promo ${promoValue} subtotal ${cart.subtotalAmount} discount ${cart.discountAmount} expected ${expectedDiscount}`,
  );
};

const checkOrder = (label: string, order: OrderSnap) => {
  checkTotalsLaw(label, order, order.items);
  assert(
    order.discounts.reduce((sum, discount) => sum + discount.amount, 0) ===
      order.discountAmount,
    `${label}-discounts-sum`,
    JSON.stringify(order.discounts),
  );
  assert(order.status === "PENDING", `${label}-pending`, order.status);
  assert(order.currency === "EUR", `${label}-currency`, order.currency);
};

const reservedFor = (orders: OrderSnap[], variantId: string) =>
  orders
    .filter((order) => order.status === "PENDING" || order.status === "PAID")
    .flatMap((order) => order.items)
    .filter((item) => item.variantId === variantId)
    .reduce((sum, item) => sum + item.quantity, 0);

const checkStock = (
  label: string,
  stock: StockSnap,
  orders: OrderSnap[],
  variantId: string,
) => {
  assert(stock.onHand === STOCK, `${label}-on-hand`, `${stock.onHand}`);
  assert(
    stock.reserved >= 0,
    `${label}-reserved-non-negative`,
    `${stock.reserved}`,
  );
  assert(
    stock.available === stock.onHand - stock.reserved &&
      stock.available >= 0,
    `${label}-available-split`,
    JSON.stringify(stock),
  );
  assert(
    stock.reserved === reservedFor(orders, variantId),
    `${label}-reserved-matches-orders`,
    `reserved ${stock.reserved} orders ${JSON.stringify(orders)}`,
  );
};

const world = host<Trial, Act, Reply, Snap>({
  open: async () => {
    installStubs();
    const tag = randomLowerString(10);
    const [laneVariant, raceVariant, expectedVariant] = await Promise.all([
      createTestVariant(testDb, { price: LANE_PRICE, stock: STOCK }),
      createTestVariant(testDb, { price: RACE_START_PRICE, stock: STOCK }),
      createTestVariant(testDb, { price: EXPECTED_PRICE, stock: STOCK }),
    ]);
    const comboCode = `C${randomLowerString(12).toUpperCase()}`;
    const nonComboCode = `N${randomLowerString(12).toUpperCase()}`;

    const [promoResponse, comboResponse, nonComboResponse] = await Promise.all([
      adminDiscounts.discounts.post({
        translations: named(`pricing auto ${tag}`),
        automatic: true,
        kind: "PERCENT",
        value: LANE_PROMO_START,
        appliesTo: "ITEMS",
        combinable: true,
        targets: [{ variantId: laneVariant.id }],
      }),
      adminDiscounts.discounts.post({
        translations: named(`pricing combo ${tag}`),
        kind: "AMOUNT",
        value: LANE_COMBO_AMOUNT,
        appliesTo: "ORDER",
        combinable: true,
        codes: { code: comboCode },
      }),
      adminDiscounts.discounts.post({
        translations: named(`pricing solo ${tag}`),
        kind: "PERCENT",
        value: 20,
        appliesTo: "ORDER",
        combinable: false,
        codes: { code: nonComboCode },
      }),
    ]);
    if (promoResponse.error || !promoResponse.data) {
      throw new Error(
        `lane promo setup failed: ${JSON.stringify(promoResponse.error)}`,
      );
    }
    if (comboResponse.error || !comboResponse.data) {
      throw new Error(
        `combo setup failed: ${JSON.stringify(comboResponse.error)}`,
      );
    }
    if (nonComboResponse.error || !nonComboResponse.data) {
      throw new Error(
        `non-combo setup failed: ${JSON.stringify(nonComboResponse.error)}`,
      );
    }
    const promo = promoResponse.data;

    const shopperSession = await createSession(testDb, "customer");
    const laneApi = treaty(cartRouter, {
      headers: {
        cookie: shopperSession.cookie,
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
      },
    });
    const ordersApi = treaty(ordersRouter, {
      headers: {
        cookie: shopperSession.cookie,
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
      },
    });
    const guestCart = treaty(cartRouter);

    const { data: laneCart, error: laneCartError } = await laneApi
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        {
          items: { add: [{ variantId: laneVariant.id, quantity: 2 }] },
        },
        { query: { locale: LOCALE } },
      );
    if (laneCartError || !laneCart) {
      throw new Error(
        `lane cart setup failed: ${JSON.stringify(laneCartError)}`,
      );
    }
    const laneLineId = laneCart.lines[0]?.id;
    if (!laneLineId) {
      throw new Error("lane cart line missing");
    }
    if (
      laneCart.subtotalAmount !== LANE_PRICE * 2 ||
      laneCart.discountAmount !== 3300 ||
      laneCart.shippingAmount !== 0 ||
      laneCart.totalAmount !== 6702
    ) {
      throw new Error(`lane cart setup unexpected: ${JSON.stringify(laneCart)}`);
    }

    return {
      admin: {
        discounts: adminDiscounts,
        orders: adminOrders,
        products: adminProducts,
      },
      expected: {
        api: ordersApi,
        attempts: [],
        variantId: expectedVariant.id,
      },
      guestCart,
      lane: {
        api: laneApi,
        checkoutAttempts: [],
        comboCode,
        lineId: laneLineId,
        nonComboCode,
        promoEditAttempts: [],
        promoId: promo.id,
        promoStartsAt: promo.startsAt,
        variantId: laneVariant.id,
      },
      race: {
        checkoutAttempts: [],
        editAttempts: [],
        productId: raceVariant.productId,
        variantId: raceVariant.id,
      },
      seen: {},
      shopperId: shopperSession.userId,
    };
  },

  act: async (trial, a): Promise<Reply> => {
    if (trial.seen[a.op]) {
      return { kind: "skipped" };
    }
    trial.seen[a.op] = true;
    switch (a.op) {
      case "openingRaces": {
        const qtyPromise = trial.lane.api
          .stores({ storeId: spiceWorldStoreId })
          .cart.patch(
            { items: { set: [{ id: trial.lane.lineId, quantity: 1 }] } },
            { query: { locale: LOCALE } },
          );
        const comboPromise = trial.lane.api
          .stores({ storeId: spiceWorldStoreId })
          .cart.patch(
            { discountCode: trial.lane.comboCode },
            { query: { locale: LOCALE } },
          );
        const raceCheckoutPromise = trial.expected.api.orders.checkout.post({
          items: [{ variantId: trial.race.variantId, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
          expected: {
            total: a.expectedTotal,
            currency: a.expectedCurrency,
          },
        });
        const raceQuotePromise = trial.guestCart
          .stores({ storeId: spiceWorldStoreId })
          .cart.quote.post(
            { items: [{ variantId: trial.race.variantId, quantity: 1 }] },
            { query: { locale: LOCALE } },
          );
        const priceEditPromise = trial.admin.products
          .products({ id: trial.race.productId })
          .patch(
            {
              variants: {
                update: [
                  {
                    id: trial.race.variantId,
                    prices: {
                      update: [
                        { storeId: spiceWorldStoreId, amount: a.priceAmount },
                      ],
                    },
                  },
                ],
              },
            },
            { headers: { "x-version": a.priceVersion } },
          );
        const [
          qtyResult,
          comboResult,
          raceCheckoutResult,
          raceQuoteResult,
          priceEditResult,
        ] = await Promise.all([
          qtyPromise,
          comboPromise,
          raceCheckoutPromise,
          raceQuotePromise,
          priceEditPromise,
        ]);
        const errorCheckout = errorCodeOf(raceCheckoutResult.error);
        const errorPriceEdit = errorCodeOf(priceEditResult.error);
        trial.race.checkoutAttempts.push({
          status: raceCheckoutResult.status,
          code: errorCheckout,
        });
        trial.race.editAttempts.push({
          status: priceEditResult.status,
          code: errorPriceEdit,
        });
        return {
          kind: "openingRaces",
          patches: [
            {
              op: "laneQty1",
              status: qtyResult.status,
              errorCode: errorCodeOf(qtyResult.error),
              cart: summarizeCart(qtyResult.data),
            },
            {
              op: "laneApplyCombo",
              status: comboResult.status,
              errorCode: errorCodeOf(comboResult.error),
              cart: summarizeCart(comboResult.data),
            },
          ],
          checkout: {
            status: raceCheckoutResult.status,
            errorCode: errorCheckout,
            order: raceCheckoutResult.data?.order
              ? snapshotOrder(raceCheckoutResult.data.order)
              : null,
            expectedTotal: a.expectedTotal,
            expectedCurrency: a.expectedCurrency,
          },
          priceEdit: {
            status: priceEditResult.status,
            errorCode: errorPriceEdit,
            amount: a.priceAmount,
          },
          quote: {
            status: raceQuoteResult.status,
            errorCode: errorCodeOf(raceQuoteResult.error),
            cart: summarizeCart(raceQuoteResult.data),
          },
        };
      }
      case "finalRaces": {
        const patchResult = await trial.lane.api
          .stores({ storeId: spiceWorldStoreId })
          .cart.patch(
            { discountCode: trial.lane.nonComboCode },
            { query: { locale: LOCALE } },
          );
        const patch: PatchReply = {
          op: "laneNonCombo",
          status: patchResult.status,
          errorCode: errorCodeOf(patchResult.error),
          cart: summarizeCart(patchResult.data),
        };
        const laneCheckoutResult =
          await trial.lane.api.account.cart.checkout.post({
            shippingAddress,
            locale: LOCALE,
            expected: { total: LANE_NON_COMBO_TOTAL, currency: "EUR" },
          });
        const errorLaneCheckout = errorCodeOf(laneCheckoutResult.error);
        trial.lane.checkoutAttempts.push({
          status: laneCheckoutResult.status,
          code: errorLaneCheckout,
        });
        const checkout: CheckoutReply = {
          status: laneCheckoutResult.status,
          errorCode: errorLaneCheckout,
          order: laneCheckoutResult.data?.order
            ? snapshotOrder(laneCheckoutResult.data.order)
            : null,
          expectedTotal: LANE_NON_COMBO_TOTAL,
          expectedCurrency: "EUR",
        };

        const quotePromise = trial.guestCart
          .stores({ storeId: spiceWorldStoreId })
          .cart.quote.post(
            { items: [{ variantId: trial.lane.variantId, quantity: 1 }] },
            { query: { locale: LOCALE } },
          );
        const promoEditPromise = trial.admin.discounts
          .discounts({ id: trial.lane.promoId })
          .patch(
            {
              type: "STANDARD",
              kind: "PERCENT",
              value: a.promoValue,
              appliesTo: "ITEMS",
              combinable: true,
              targets: [{ variantId: trial.lane.variantId }],
              minSubtotal: 0,
              minQuantity: 1,
              oncePerCustomer: false,
              active: true,
              startsAt: trial.lane.promoStartsAt,
              endsAt: null,
            },
            { headers: { "x-version": a.promoVersion } },
          );
        const expectedItems = [
          { variantId: trial.expected.variantId, quantity: 1 },
        ];
        const wrongTotalPromise = trial.expected.api.orders.checkout.post({
          items: expectedItems,
          shippingAddress,
          locale: LOCALE,
          expected: { total: EXPECTED_TOTAL + 100, currency: "EUR" },
        });
        const wrongCurrencyPromise = trial.expected.api.orders.checkout.post({
          items: expectedItems,
          shippingAddress,
          locale: LOCALE,
          expected: { total: EXPECTED_TOTAL, currency: "USD" },
        });
        const firstValidPromise = trial.expected.api.orders.checkout.post({
          items: expectedItems,
          shippingAddress,
          locale: LOCALE,
          expected: { total: EXPECTED_TOTAL, currency: "EUR" },
        });
        const secondValidPromise = trial.expected.api.orders.checkout.post({
          items: expectedItems,
          shippingAddress,
          locale: LOCALE,
          expected: { total: EXPECTED_TOTAL, currency: "EUR" },
        });
        const [
          quoteResult,
          promoEditResult,
          wrongTotalResult,
          wrongCurrencyResult,
          firstValidResult,
          secondValidResult,
        ] = await Promise.all([
          quotePromise,
          promoEditPromise,
          wrongTotalPromise,
          wrongCurrencyPromise,
          firstValidPromise,
          secondValidPromise,
        ]);
        const errorQuote = errorCodeOf(quoteResult.error);
        const errorPromoEdit = errorCodeOf(promoEditResult.error);
        trial.lane.promoEditAttempts.push({
          status: promoEditResult.status,
          code: errorPromoEdit,
        });
        const attempts: CheckoutAttemptReply[] = [
          {
            kind: "checkoutWrongTotal",
            status: wrongTotalResult.status,
            errorCode: errorCodeOf(wrongTotalResult.error),
            order: wrongTotalResult.data?.order
              ? snapshotOrder(wrongTotalResult.data.order)
              : null,
            expectedTotal: EXPECTED_TOTAL + 100,
            expectedCurrency: "EUR",
          },
          {
            kind: "checkoutWrongCurrency",
            status: wrongCurrencyResult.status,
            errorCode: errorCodeOf(wrongCurrencyResult.error),
            order: wrongCurrencyResult.data?.order
              ? snapshotOrder(wrongCurrencyResult.data.order)
              : null,
            expectedTotal: EXPECTED_TOTAL,
            expectedCurrency: "USD",
          },
          {
            kind: "checkoutValid",
            status: firstValidResult.status,
            errorCode: errorCodeOf(firstValidResult.error),
            order: firstValidResult.data?.order
              ? snapshotOrder(firstValidResult.data.order)
              : null,
            expectedTotal: EXPECTED_TOTAL,
            expectedCurrency: "EUR",
          },
          {
            kind: "checkoutValid",
            status: secondValidResult.status,
            errorCode: errorCodeOf(secondValidResult.error),
            order: secondValidResult.data?.order
              ? snapshotOrder(secondValidResult.data.order)
              : null,
            expectedTotal: EXPECTED_TOTAL,
            expectedCurrency: "EUR",
          },
        ];
        for (const attempt of attempts) {
          trial.expected.attempts.push({
            kind: attempt.kind,
            status: attempt.status,
            code: attempt.errorCode,
          });
        }
        return {
          kind: "finalRaces",
          patch,
          checkout,
          quote: {
            status: quoteResult.status,
            errorCode: errorQuote,
            cart: summarizeCart(quoteResult.data),
          },
          promoEdit: {
            status: promoEditResult.status,
            errorCode: errorPromoEdit,
            value: a.promoValue,
          },
          attempts,
        };
      }
      default:
        throw new Error("unknown action");
    }
  },

  observe: async (trial): Promise<Snap> => {
    const stockOf = async (variantId: string): Promise<StockSnap> => {
      const [link, ...more] = await testDb.db.query.variantInventory.findMany({
        where: { variantId },
        with: {
          inventory: { columns: { onHand: true, reserved: true } },
        },
      });
      if (!link || more.length > 0) {
        throw new Error(`variant ${variantId} without single inventory`);
      }
      const { onHand, reserved } = link.inventory;
      return { onHand, reserved, available: onHand - reserved };
    };

    const [
      laneCartResponse,
      raceQuoteResponse,
      orderRows,
      productRows,
      priceRows,
      promoRows,
      laneStock,
      raceStock,
      expectedStock,
    ] = await Promise.all([
      trial.lane.api
        .stores({ storeId: spiceWorldStoreId })
        .cart.get({ query: { locale: LOCALE } }),
      trial.guestCart
        .stores({ storeId: spiceWorldStoreId })
        .cart.quote.post(
          { items: [{ variantId: trial.race.variantId, quantity: 1 }] },
          { query: { locale: LOCALE } },
        ),
      testDb.db
        .select({ id: orderTable.id, userId: orderTable.userId })
        .from(orderTable)
        .where(eq(orderTable.userId, trial.shopperId)),
      testDb.db
        .select({ version: productTable.version })
        .from(productTable)
        .where(eq(productTable.id, trial.race.productId)),
      testDb.db
        .select({ amount: priceTable.amount })
        .from(priceTable)
        .where(
          and(
            eq(priceTable.variantId, trial.race.variantId),
            eq(priceTable.priceListId, spiceWorldPriceListId),
          ),
        ),
      testDb.db
        .select({ value: discountTable.value, version: discountTable.version })
        .from(discountTable)
        .where(eq(discountTable.id, trial.lane.promoId)),
      stockOf(trial.lane.variantId),
      stockOf(trial.race.variantId),
      stockOf(trial.expected.variantId),
    ]);
    if (laneCartResponse.error || !laneCartResponse.data) {
      throw new Error(
        `lane cart get failed: ${JSON.stringify(laneCartResponse.error)}`,
      );
    }
    if (raceQuoteResponse.error || !raceQuoteResponse.data) {
      throw new Error(
        `race quote failed: ${JSON.stringify(raceQuoteResponse.error)}`,
      );
    }
    const [productRow] = productRows;
    if (!productRow) {
      throw new Error("race product row missing");
    }
    const [priceRow] = priceRows;
    if (!priceRow) {
      throw new Error("race price row missing");
    }
    const [promoRow] = promoRows;
    if (!promoRow) {
      throw new Error("lane promo row missing");
    }
    const orders = await Promise.all(
      orderRows.map(async ({ id }) => {
        const { data, error, status } = await trial.admin.orders
          .orders({ id })
          .get();
        if (error || !data) {
          throw new Error(
            `order get failed (${id}): ${status} ${JSON.stringify(error)}`,
          );
        }
        return snapshotOrder(data);
      }),
    );
    const ordersForVariant = (variantId: string) =>
      orders.filter((order) =>
        order.items.some((item) => item.variantId === variantId),
      );

    return {
      lane: {
        variantId: trial.lane.variantId,
        userId: trial.shopperId,
        comboCode: trial.lane.comboCode,
        nonComboCode: trial.lane.nonComboCode,
        cart: summarizeCart(laneCartResponse.data),
        orders: ordersForVariant(trial.lane.variantId),
        checkoutAttempts: trial.lane.checkoutAttempts.map((attempt) => ({
          ...attempt,
        })),
        stock: laneStock,
      },
      race: {
        variantId: trial.race.variantId,
        userId: trial.shopperId,
        productId: trial.race.productId,
        price: priceRow.amount,
        version: productRow.version,
        cart: summarizeCart(raceQuoteResponse.data),
        orders: ordersForVariant(trial.race.variantId),
        editAttempts: trial.race.editAttempts.map((attempt) => ({
          ...attempt,
        })),
        checkoutAttempts: trial.race.checkoutAttempts.map((attempt) => ({
          ...attempt,
        })),
        stock: raceStock,
      },
      expected: {
        variantId: trial.expected.variantId,
        userId: trial.shopperId,
        orders: ordersForVariant(trial.expected.variantId),
        attempts: trial.expected.attempts.map((attempt) => ({ ...attempt })),
        stock: expectedStock,
      },
      promo: {
        id: trial.lane.promoId,
        value: promoRow.value ?? 0,
        version: promoRow.version,
        editAttempts: trial.lane.promoEditAttempts.map((attempt) => ({
          ...attempt,
        })),
      },
    };
  },
});

export default test<Act, State, { world: typeof world }>({
  id: "pricing-totals-races",
  maxSteps: 18,
  concurrency: 2,
  hosts: { world },
  state: () => ({
    openingRacesSent: false,
    finalRacesSent: false,
  }),
  choices(w): Choice<Act>[] {
    const st = w.state;
    const s = w.snapshots.world;
    if (!st.openingRacesSent) {
      const cart = s.race.cart;
      if (!cart) {
        return [];
      }
      return [
        choice<Act>(
          {
            op: "openingRaces",
            expectedTotal: cart.totalAmount,
            expectedCurrency: cart.currency as Currency,
            priceAmount: RACE_NEW_PRICE,
            priceVersion: s.race.version,
          },
          10,
        ),
      ];
    }
    if (!st.finalRacesSent) {
      return [
        choice<Act>(
          {
            op: "finalRaces",
            promoValue: LANE_PROMO_NEXT,
            promoVersion: s.promo.version,
          },
          10,
        ),
      ];
    }
    return [];
  },
  act(w, a) {
    switch (a.op) {
      case "openingRaces":
        w.state.openingRacesSent = true;
        break;
      case "finalRaces":
        w.state.finalRacesSent = true;
        break;
      default:
        break;
    }
    w.hosts.world.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    if (r.kind === "skipped") {
      return;
    }
    if (r.kind === "openingRaces") {
      assert(
        r.patches.length === 2 &&
          r.patches[0]?.op === "laneQty1" &&
          r.patches[1]?.op === "laneApplyCombo",
        "lane-combo-patch-ops",
        JSON.stringify(r.patches.map((patch) => patch.op)),
      );
      for (const patch of r.patches) {
        assert(
          patch.status === 200 && patch.errorCode === null,
          "lane-patch-succeeded",
          `${patch.op} ${patch.status} ${patch.errorCode}`,
        );
        assert(patch.cart !== null, "lane-patch-returned-cart", patch.op);
        checkLaneCart(
          patch.cart as CartSnap,
          LANE_PROMO_START,
          w.snapshots.world.lane,
          `${patch.op}-reply`,
        );
      }
      assert(
        r.priceEdit.status === 200 && r.priceEdit.errorCode === null,
        "price-edit-succeeded",
        `${r.priceEdit.status} ${r.priceEdit.errorCode}`,
      );
      assert(
        r.quote.status === 200 && r.quote.errorCode === null,
        "race-quote-succeeded",
        `${r.quote.status} ${r.quote.errorCode}`,
      );
      assert(r.quote.cart !== null, "race-quote-returned-cart");
      const raceQuote = r.quote.cart as CartSnap;
      checkTotalsLaw("race-quote-reply", raceQuote, raceQuote.lines);
      assert(
        raceQuote.blockedBy === null,
        "race-quote-unblocked",
        `${raceQuote.blockedBy}`,
      );
      assert(
        raceQuote.lines.length === 1,
        "race-quote-one-line",
        `${raceQuote.lines.length}`,
      );
      const raceQuoteLine = raceQuote.lines[0] as CartLineSnap;
      assert(
        raceQuoteLine.variantId === w.snapshots.world.race.variantId &&
          raceQuoteLine.quantity === 1 &&
          (raceQuoteLine.unitPrice === RACE_START_PRICE ||
            raceQuoteLine.unitPrice === RACE_NEW_PRICE) &&
          raceQuoteLine.issue === null &&
          raceQuoteLine.discountAmount === 0,
        "race-quote-line",
        JSON.stringify(raceQuoteLine),
      );
      assert(
        raceQuote.subtotalAmount === raceQuoteLine.unitPrice &&
          raceQuote.discountAmount === 0 &&
          raceQuote.discountCode === null &&
          raceQuote.discountProblem === null &&
          raceQuote.shippingAmount ===
            (raceQuoteLine.unitPrice > FREE_SHIPPING_THRESHOLD
              ? 0
              : SHIPPING_COST) &&
          raceQuote.totalAmount ===
            raceQuoteLine.unitPrice + raceQuote.shippingAmount,
        "race-quote-amounts",
        JSON.stringify(raceQuote),
      );
      if (r.checkout.status === 201) {
        assert(
          r.checkout.errorCode === null && r.checkout.order !== null,
          "race-checkout-created",
          `${r.checkout.status} ${r.checkout.errorCode}`,
        );
        const order = r.checkout.order as OrderSnap;
        checkOrder("race-checkout-reply", order);
        assert(
          order.totalAmount === r.checkout.expectedTotal &&
            order.currency === r.checkout.expectedCurrency,
          "race-checkout-expected",
          `${order.totalAmount} ${order.currency} vs ${r.checkout.expectedTotal} ${r.checkout.expectedCurrency}`,
        );
        assert(
          order.subtotalAmount === RACE_START_PRICE &&
            order.discountAmount === 0 &&
            order.shippingAmount === 0 &&
            order.totalAmount === RACE_START_PRICE,
          "race-checkout-amounts",
          JSON.stringify(order),
        );
        const [raceLine] = order.items;
        assert(
          raceLine !== undefined &&
            order.items.length === 1 &&
            raceLine.variantId === w.snapshots.world.race.variantId &&
            raceLine.unitPrice === RACE_START_PRICE &&
            raceLine.quantity === 1 &&
            raceLine.totalPrice === RACE_START_PRICE &&
            raceLine.discountAmount === 0,
          "race-checkout-line",
          JSON.stringify(order.items),
        );
        assert(
          order.discountCode === null &&
            order.discountCodeId === null &&
            order.discounts.length === 0,
          "race-checkout-no-code",
          JSON.stringify(order),
        );
      } else {
        assert(
          r.checkout.status === 409 &&
            r.checkout.errorCode === "PRICE_CHANGED" &&
            r.checkout.order === null,
          "race-checkout-refused",
          `${r.checkout.status} ${r.checkout.errorCode}`,
        );
      }
    } else if (r.kind === "finalRaces") {
      assert(
        r.patch.status === 200 && r.patch.errorCode === null,
        "lane-noncombo-succeeded",
        `${r.patch.op} ${r.patch.status} ${r.patch.errorCode}`,
      );
      assert(r.patch.cart !== null, "lane-noncombo-returned-cart");
      checkLaneCart(
        r.patch.cart as CartSnap,
        LANE_PROMO_START,
        w.snapshots.world.lane,
        "laneNonCombo-reply",
      );
      assert(
        r.checkout.status === 201 &&
          r.checkout.errorCode === null &&
          r.checkout.order !== null,
        "lane-checkout-created",
        `${r.checkout.status} ${r.checkout.errorCode}`,
      );
      const order = r.checkout.order as OrderSnap;
      checkOrder("lane-checkout-reply", order);
      assert(
        order.totalAmount === r.checkout.expectedTotal &&
          order.currency === r.checkout.expectedCurrency,
        "lane-checkout-expected",
        `${order.totalAmount} ${order.currency} vs ${r.checkout.expectedTotal} ${r.checkout.expectedCurrency}`,
      );
      assert(
        order.subtotalAmount === LANE_PRICE &&
          order.discountAmount === 1650 &&
          order.shippingAmount === SHIPPING_COST &&
          order.totalAmount === LANE_NON_COMBO_TOTAL,
        "lane-checkout-amounts",
        JSON.stringify(order),
      );
      const [laneLine] = order.items;
      assert(
        laneLine !== undefined &&
          order.items.length === 1 &&
          laneLine.variantId === w.snapshots.world.lane.variantId &&
          laneLine.unitPrice === LANE_PRICE &&
          laneLine.quantity === 1 &&
          laneLine.totalPrice === LANE_PRICE &&
          laneLine.discountAmount === 1650,
        "lane-checkout-line",
        JSON.stringify(order.items),
      );
      assert(
        order.discountCode === null && order.discountCodeId === null,
        "lane-checkout-no-code",
        `${order.discountCode}`,
      );
      const [discount] = order.discounts;
      assert(
        discount !== undefined &&
          order.discounts.length === 1 &&
          discount.discountId === w.snapshots.world.promo.id &&
          discount.amount === 1650 &&
          discount.shippingAmount === 0,
        "lane-checkout-discounts",
        JSON.stringify(order.discounts),
      );
      assert(
        r.quote.status === 200 && r.quote.errorCode === null,
        "quote-succeeded",
        `${r.quote.status} ${r.quote.errorCode}`,
      );
      assert(
        r.promoEdit.status === 200 && r.promoEdit.errorCode === null,
        "promo-edit-succeeded",
        `${r.promoEdit.status} ${r.promoEdit.errorCode}`,
      );
      assert(r.quote.cart !== null, "quote-returned-cart");
      const quoteCart = r.quote.cart as CartSnap;
      checkTotalsLaw("quote-reply", quoteCart, quoteCart.lines);
      assert(
        quoteCart.blockedBy === null,
        "quote-unblocked",
        `${quoteCart.blockedBy}`,
      );
      assert(
        quoteCart.lines.length === 1,
        "quote-one-line",
        `${quoteCart.lines.length}`,
      );
      const quoteLine = quoteCart.lines[0] as CartLineSnap;
      assert(
        quoteLine.variantId === w.snapshots.world.lane.variantId &&
          quoteLine.quantity === 1 &&
          quoteLine.unitPrice === LANE_PRICE,
        "quote-line",
        JSON.stringify(quoteLine),
      );
      assert(
        quoteCart.subtotalAmount === LANE_PRICE &&
          quoteCart.discountCode === null &&
          quoteCart.discountProblem === null &&
          quoteCart.shippingAmount === SHIPPING_COST,
        "quote-amounts",
        JSON.stringify(quoteCart),
      );
      const floor33 = Number(
        (BigInt(LANE_PRICE) * BigInt(LANE_PROMO_START)) / 100n,
      );
      const floor50 = Number(
        (BigInt(LANE_PRICE) * BigInt(LANE_PROMO_NEXT)) / 100n,
      );
      assert(
        quoteCart.discountAmount === floor33 ||
          quoteCart.discountAmount === floor50,
        "quote-floor-discount",
        `discount ${quoteCart.discountAmount} expected ${floor33} or ${floor50}`,
      );
      assert(
        quoteLine.discountAmount === quoteCart.discountAmount,
        "quote-line-discount",
        `line ${quoteLine.discountAmount} cart ${quoteCart.discountAmount}`,
      );
      assert(
        r.attempts.length === 4 &&
          r.attempts[0]?.kind === "checkoutWrongTotal" &&
          r.attempts[1]?.kind === "checkoutWrongCurrency" &&
          r.attempts[2]?.kind === "checkoutValid" &&
          r.attempts[3]?.kind === "checkoutValid",
        "expected-batch-kinds",
        JSON.stringify(r.attempts.map((attempt) => attempt.kind)),
      );
      for (const attempt of r.attempts) {
        if (attempt.kind === "checkoutValid") {
          assert(
            attempt.status === 201 &&
              attempt.errorCode === null &&
              attempt.order !== null,
            "expected-valid-created",
            `${attempt.status} ${attempt.errorCode}`,
          );
          const expectedOrder = attempt.order as OrderSnap;
          checkOrder("expected-valid-reply", expectedOrder);
          assert(
            expectedOrder.totalAmount === attempt.expectedTotal &&
              expectedOrder.currency === attempt.expectedCurrency,
            "expected-valid-expected",
            `${expectedOrder.totalAmount} ${expectedOrder.currency} vs ${attempt.expectedTotal} ${attempt.expectedCurrency}`,
          );
          assert(
            expectedOrder.subtotalAmount === EXPECTED_PRICE &&
              expectedOrder.discountAmount === 0 &&
              expectedOrder.shippingAmount === SHIPPING_COST &&
              expectedOrder.totalAmount === EXPECTED_TOTAL,
            "expected-valid-amounts",
            JSON.stringify(expectedOrder),
          );
          const [expectedLine] = expectedOrder.items;
          assert(
            expectedLine !== undefined &&
              expectedOrder.items.length === 1 &&
              expectedLine.variantId ===
                w.snapshots.world.expected.variantId &&
              expectedLine.unitPrice === EXPECTED_PRICE &&
              expectedLine.quantity === 1 &&
              expectedLine.totalPrice === EXPECTED_PRICE &&
              expectedLine.discountAmount === 0,
            "expected-valid-line",
            JSON.stringify(expectedOrder.items),
          );
          assert(
            expectedOrder.discountCode === null &&
              expectedOrder.discountCodeId === null &&
              expectedOrder.discounts.length === 0,
            "expected-valid-no-code",
            JSON.stringify(expectedOrder),
          );
        } else {
          assert(
            attempt.status === 409 &&
              attempt.errorCode === "PRICE_CHANGED" &&
              attempt.order === null,
            `${attempt.kind}-refused`,
            `${attempt.status} ${attempt.errorCode}`,
          );
        }
      }
    }
  },
  async check(w) {
    const [
      cartKey,
      listing,
      priceListListing,
      orderDiscount,
      discountUsed,
      orderNumber,
      level,
      reserved,
    ] = await Promise.all([
      cartKeyDrift(testDb),
      listingDrift(testDb),
      priceListListingDrift(testDb),
      orderDiscountDrift(testDb),
      discountUsedDrift(testDb),
      orderNumberDrift(testDb),
      levelDrift(testDb),
      reservedDrift(testDb),
    ]);
    assert(cartKey.length === 0, "drift-cart-key", JSON.stringify(cartKey));
    assert(listing.length === 0, "drift-listing", JSON.stringify(listing));
    assert(
      priceListListing.length === 0,
      "drift-price-list-listing",
      JSON.stringify(priceListListing),
    );
    assert(
      orderDiscount.length === 0,
      "drift-order-discount",
      JSON.stringify(orderDiscount),
    );
    assert(
      discountUsed.length === 0,
      "drift-discount-used",
      JSON.stringify(discountUsed),
    );
    assert(
      orderNumber.length === 0,
      "drift-order-number",
      JSON.stringify(orderNumber),
    );
    assert(level.length === 0, "drift-level", JSON.stringify(level));
    assert(reserved.length === 0, "drift-reserved", JSON.stringify(reserved));

    const s = w.snapshots.world;

    assert(s.promo.editAttempts.length <= 1, "promo-edit-bounded");
    if (s.promo.editAttempts.length === 0) {
      assert(
        s.promo.value === LANE_PROMO_START && s.promo.version === 1,
        "promo-initial-state",
        `${s.promo.value} v${s.promo.version}`,
      );
    } else {
      const [attempt] = s.promo.editAttempts;
      assert(
        attempt?.status === 200 && attempt?.code === null,
        "promo-edit-outcome",
        JSON.stringify(attempt),
      );
      assert(
        s.promo.value === LANE_PROMO_NEXT && s.promo.version === 2,
        "promo-edited-state",
        `${s.promo.value} v${s.promo.version}`,
      );
    }

    assert(s.race.editAttempts.length <= 1, "price-edit-bounded");
    if (s.race.editAttempts.length === 0) {
      assert(
        s.race.price === RACE_START_PRICE && s.race.version === 1,
        "price-initial-state",
        `${s.race.price} v${s.race.version}`,
      );
    } else {
      const [attempt] = s.race.editAttempts;
      assert(
        attempt?.status === 200 && attempt?.code === null,
        "price-edit-outcome",
        JSON.stringify(attempt),
      );
      assert(
        s.race.price === RACE_NEW_PRICE && s.race.version === 2,
        "price-edited-state",
        `${s.race.price} v${s.race.version}`,
      );
    }

    assert(s.lane.cart !== null, "lane-cart-readable");
    checkLaneCart(
      s.lane.cart as CartSnap,
      s.promo.value,
      s.lane,
      "lane-cart",
    );
    assert(
      s.lane.checkoutAttempts.length <= 1,
      "lane-checkout-attempts-bounded",
      `${s.lane.checkoutAttempts.length}`,
    );
    for (const attempt of s.lane.checkoutAttempts) {
      assert(
        attempt.status === 201 && attempt.code === null,
        "lane-checkout-attempt-outcome",
        JSON.stringify(attempt),
      );
    }
    const laneSuccesses = s.lane.checkoutAttempts.filter(
      (attempt) => attempt.status === 201,
    ).length;
    assert(
      s.lane.orders.length === laneSuccesses,
      "lane-orders-match-successes",
      `${s.lane.orders.length} orders for ${laneSuccesses} successes`,
    );
    for (const order of s.lane.orders) {
      checkOrder("lane-order", order);
      assert(
        order.userId === s.lane.userId,
        "lane-order-user",
        `${order.userId}`,
      );
      assert(
        order.subtotalAmount === LANE_PRICE &&
          order.discountAmount === 1650 &&
          order.shippingAmount === SHIPPING_COST &&
          order.totalAmount === 3851,
        "lane-order-amounts",
        JSON.stringify(order),
      );
      const [laneLine] = order.items;
      assert(
        laneLine !== undefined &&
          order.items.length === 1 &&
          laneLine.variantId === s.lane.variantId &&
          laneLine.unitPrice === LANE_PRICE &&
          laneLine.quantity === 1 &&
          laneLine.totalPrice === LANE_PRICE &&
          laneLine.discountAmount === 1650,
        "lane-order-line",
        JSON.stringify(order.items),
      );
      const [laneDiscount] = order.discounts;
      assert(
        laneDiscount !== undefined &&
          order.discountCode === null &&
          order.discountCodeId === null &&
          order.discounts.length === 1 &&
          laneDiscount.discountId === s.promo.id &&
          laneDiscount.amount === 1650 &&
          laneDiscount.shippingAmount === 0,
        "lane-order-discounts",
        JSON.stringify(order),
      );
    }

    assert(s.race.cart !== null, "race-cart-readable");
    const raceCart = s.race.cart as CartSnap;
    checkTotalsLaw("race-cart", raceCart, raceCart.lines);
    assert(
      raceCart.blockedBy === null,
      "race-cart-unblocked",
      `${raceCart.blockedBy}`,
    );
    assert(
      raceCart.lines.length === 1,
      "race-cart-one-line",
      `${raceCart.lines.length}`,
    );
    const raceLine = raceCart.lines[0] as CartLineSnap;
    assert(
      raceLine.variantId === s.race.variantId &&
        raceLine.unitPrice === s.race.price &&
        raceLine.quantity === 1 &&
        raceLine.issue === null,
      "race-cart-line-follows-price",
      JSON.stringify(raceLine),
    );
    assert(
      raceCart.subtotalAmount === s.race.price &&
        raceCart.discountAmount === 0 &&
        raceCart.discountCode === null &&
        raceCart.discountProblem === null &&
        raceLine.discountAmount === 0,
      "race-cart-amounts",
      JSON.stringify(raceCart),
    );
    assert(
      raceCart.shippingAmount ===
        (s.race.price > FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_COST),
      "race-cart-shipping",
      `price ${s.race.price} shipping ${raceCart.shippingAmount}`,
    );
    assert(
      s.race.checkoutAttempts.length <= 1,
      "race-checkout-attempts-bounded",
      `${s.race.checkoutAttempts.length}`,
    );
    for (const attempt of s.race.checkoutAttempts) {
      assert(
        (attempt.status === 201 && attempt.code === null) ||
          (attempt.status === 409 && attempt.code === "PRICE_CHANGED"),
        "race-checkout-attempt-outcome",
        JSON.stringify(attempt),
      );
    }
    const raceSuccesses = s.race.checkoutAttempts.filter(
      (attempt) => attempt.status === 201,
    ).length;
    assert(
      s.race.orders.length === raceSuccesses,
      "race-orders-match-successes",
      `${s.race.orders.length} orders for ${raceSuccesses} successes`,
    );
    for (const order of s.race.orders) {
      checkOrder("race-order", order);
      assert(
        order.userId === s.race.userId,
        "race-order-user",
        `${order.userId}`,
      );
      assert(
        order.subtotalAmount === RACE_START_PRICE &&
          order.discountAmount === 0 &&
          order.shippingAmount === 0 &&
          order.totalAmount === RACE_START_PRICE,
        "race-order-amounts",
        JSON.stringify(order),
      );
      const [raceOrderLine] = order.items;
      assert(
        raceOrderLine !== undefined &&
          order.items.length === 1 &&
          raceOrderLine.variantId === s.race.variantId &&
          raceOrderLine.unitPrice === RACE_START_PRICE &&
          raceOrderLine.quantity === 1 &&
          raceOrderLine.totalPrice === RACE_START_PRICE &&
          raceOrderLine.discountAmount === 0,
        "race-order-line",
        JSON.stringify(order.items),
      );
      assert(
        order.discountCode === null &&
          order.discountCodeId === null &&
          order.discounts.length === 0,
        "race-order-no-code",
        JSON.stringify(order),
      );
    }

    assert(
      s.expected.attempts.length <= 4,
      "expected-attempts-bounded",
      `${s.expected.attempts.length}`,
    );
    for (const attempt of s.expected.attempts) {
      if (attempt.kind === "checkoutValid") {
        assert(
          attempt.status === 201 && attempt.code === null,
          "expected-valid-attempt-outcome",
          JSON.stringify(attempt),
        );
      } else {
        assert(
          attempt.status === 409 && attempt.code === "PRICE_CHANGED",
          `${attempt.kind}-attempt-outcome`,
          JSON.stringify(attempt),
        );
      }
    }
    const expectedSuccesses = s.expected.attempts.filter(
      (attempt) => attempt.status === 201,
    ).length;
    assert(
      s.expected.orders.length === expectedSuccesses,
      "expected-orders-match-successes",
      `${s.expected.orders.length} orders for ${expectedSuccesses} successes`,
    );
    for (const order of s.expected.orders) {
      checkOrder("expected-order", order);
      assert(
        order.userId === s.expected.userId,
        "expected-order-user",
        `${order.userId}`,
      );
      assert(
        order.subtotalAmount === EXPECTED_PRICE &&
          order.discountAmount === 0 &&
          order.shippingAmount === SHIPPING_COST &&
          order.totalAmount === EXPECTED_TOTAL,
        "expected-order-amounts",
        JSON.stringify(order),
      );
      const [expectedLine] = order.items;
      assert(
        expectedLine !== undefined &&
          order.items.length === 1 &&
          expectedLine.variantId === s.expected.variantId &&
          expectedLine.unitPrice === EXPECTED_PRICE &&
          expectedLine.quantity === 1 &&
          expectedLine.totalPrice === EXPECTED_PRICE &&
          expectedLine.discountAmount === 0,
        "expected-order-line",
        JSON.stringify(order.items),
      );
      assert(
        order.discountCode === null &&
          order.discountCodeId === null &&
          order.discounts.length === 0,
        "expected-order-no-code",
        JSON.stringify(order),
      );
    }

    checkStock("lane-stock", s.lane.stock, s.lane.orders, s.lane.variantId);
    checkStock("race-stock", s.race.stock, s.race.orders, s.race.variantId);
    checkStock(
      "expected-stock",
      s.expected.stock,
      s.expected.orders,
      s.expected.variantId,
    );
  },
});
