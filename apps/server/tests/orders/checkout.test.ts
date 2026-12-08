import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { orderService } from "@spice-world/server/modules/orders/service";
import {
  refreshListing,
  refreshPerUnit,
} from "@spice-world/server/modules/products/helpers/listing";
import { MAX_PRICE } from "@spice-world/server/modules/products/model";
import { productService } from "@spice-world/server/modules/products/service";
import { eq, sql } from "drizzle-orm";
import type Stripe from "stripe";

import {
  attributeValueToProductVariantTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../drizzle/schema";
import { testDb } from "../setup";
import { listingDrift, reservedDrift } from "../utils/drift";
import {
  createLinkedVariant,
  createSharedVariants,
  createShopper,
  createTestCategory,
  createTestProducts,
  createTestStock,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  insertProducts,
  insertVariant,
  LOCALE,
  mockStripe,
  runBlocked,
  shippingAddress,
  stockOf as helperStockOf,
} from "../utils/helper";
import { recordPurges } from "../utils/vercel";

const SHORT_OR_REPRICED = /^(?:INSUFFICIENT_STOCK|PRICE_CHANGED)$/u;

describe.concurrent("Order checkout amounts and stock", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;
  let shopper: Awaited<ReturnType<typeof createShopper>>;

  beforeAll(async () => {
    expect(Bun.env.NODE_ENV).not.toBe("production");
    stripe = await mockStripe();
    shopper = await createShopper(testDb);
  });

  afterAll(() => {
    stripe.restore();
  });

  const createVariant = (price: number, stock = 10) =>
    createTestVariant(testDb, { price, stock });

  const tryCheckout = (items: { variantId: string; quantity: number }[]) =>
    shopper.orders.checkout.post({ items, shippingAddress, locale: LOCALE });

  const checkout = async (...args: Parameters<typeof tryCheckout>) => {
    const { data } = await tryCheckout(...args);
    expectDefined(data);
    return data;
  };

  const stockOf = (variantId: string) => helperStockOf(testDb, variantId);

  test.each([
    { price: 1099, quantity: 2, shipping: 500 },
    { price: 2500, quantity: 2, shipping: 500 },
    { price: 5001, quantity: 1, shipping: 0 },
  ])(
    "stores cents and charges the same total on Stripe: %o",
    async ({ price, quantity, shipping }) => {
      const variant = await createVariant(price);
      const { order } = await checkout([{ variantId: variant.id, quantity }]);
      const totalAmount = price * quantity + shipping;
      expect(order).toMatchObject({
        subtotalAmount: price * quantity,
        shippingAmount: shipping,
        totalAmount,
        items: [{ unitPrice: price, totalPrice: price * quantity }],
      });
      const call = stripe.create.mock.calls.find(
        (args) =>
          (args[0] as Stripe.Checkout.SessionCreateParams).metadata?.orderId ===
          order.id,
      );
      expectDefined(call);
      const { line_items: lineItems } =
        call[0] as Stripe.Checkout.SessionCreateParams;
      expectDefined(lineItems);
      expect(lineItems).toHaveLength(shipping ? 2 : 1);
      expect(
        lineItems.reduce(
          (sum, item) =>
            sum + (item.price_data?.unit_amount ?? 0) * (item.quantity ?? 0),
          0,
        ),
      ).toBe(totalAmount);
    },
  );

  test("cancelPending restores stock exactly once, even concurrently", async () => {
    const [a, b] = await Promise.all([createVariant(1000), createVariant(500)]);
    const { order } = await checkout([
      { variantId: a.id, quantity: 3 },
      { variantId: b.id, quantity: 1 },
    ]);
    expect([await stockOf(a.id), await stockOf(b.id)]).toEqual([7, 9]);
    await Promise.all(
      Array.from({ length: 3 }, () =>
        orderService.cancelPending(order.stripeSessionId, order.id),
      ),
    );
    expect([await stockOf(a.id), await stockOf(b.id)]).toEqual([10, 10]);
  });

  test("cancelPending keeps the stock of a paid order reserved", async () => {
    const variant = await createVariant(1000);
    const { order } = await checkout([{ variantId: variant.id, quantity: 3 }]);
    await orderService.handleOrderPaid(
      order.stripeSessionId,
      order.id,
      `pi_${order.id}`,
      order.totalAmount,
    );
    await orderService.cancelPending(order.stripeSessionId, order.id);
    expect(await stockOf(variant.id)).toBe(7);
  });

  test("admin cancel expires the open session and restores stock once", async () => {
    const variant = await createVariant(1000);
    const { order } = await checkout([{ variantId: variant.id, quantity: 3 }]);
    expect(
      await orderService.updateStatus({ id: order.id, status: "CANCELLED" }),
    ).toMatchObject({ id: order.id, status: "CANCELLED" });
    expect(stripe.expire).toHaveBeenCalledWith(order.stripeSessionId);
    // The webhook triggered by the expiration must not restore stock again
    await orderService.cancelPending(order.stripeSessionId, order.id);
    expect(await stockOf(variant.id)).toBe(10);
  });

  test("admin cancel of the last unit refreshes the CDN copies showing the stock", async () => {
    const variant = await createVariant(1000, 1);
    const { order } = await checkout([{ variantId: variant.id, quantity: 1 }]);
    const { stale } = await recordPurges(() =>
      orderService.updateStatus({ id: order.id, status: "CANCELLED" }),
    );
    expect(stale).toEqual([`product:${variant.productId}`, "products"]);
  });

  test("admin cancel of an already expired session does not expire it again", async () => {
    const variant = await createVariant(1000);
    const { order } = await checkout([{ variantId: variant.id, quantity: 1 }]);
    stripe.statuses.set(order.stripeSessionId, "expired");
    expect(
      await orderService.updateStatus({ id: order.id, status: "CANCELLED" }),
    ).toMatchObject({ status: "CANCELLED" });
    expect(stripe.expire).not.toHaveBeenCalledWith(order.stripeSessionId);
    expect(await stockOf(variant.id)).toBe(10);
  });

  test("admin cancel is refused once the session is completed", async () => {
    const variant = await createVariant(1000);
    const { order } = await checkout([{ variantId: variant.id, quantity: 3 }]);
    stripe.statuses.set(order.stripeSessionId, "complete");
    expect(
      await orderService.updateStatus({ id: order.id, status: "CANCELLED" }),
    ).toMatchObject({ status: 409, code: "ORDER_ALREADY_PAID" });
    expect(
      await testDb.db.query.order.findFirst({ where: { id: order.id } }),
    ).toMatchObject({ status: "PENDING" });
    expect(await stockOf(variant.id)).toBe(7);
  });

  test("admin cancel is refused when the session completes before it expires", async () => {
    const variant = await createVariant(1000);
    const { order } = await checkout([{ variantId: variant.id, quantity: 3 }]);
    stripe.beforeExpire.set(order.stripeSessionId, async () =>
      stripe.statuses.set(order.stripeSessionId, "complete"),
    );
    expect(
      await orderService.updateStatus({ id: order.id, status: "CANCELLED" }),
    ).toMatchObject({ status: 409, code: "ORDER_ALREADY_PAID" });
    expect(await stockOf(variant.id)).toBe(7);
  });

  test("admin cancel succeeds when the session expires before it is expired", async () => {
    const variant = await createVariant(1000);
    const { order } = await checkout([{ variantId: variant.id, quantity: 3 }]);
    stripe.beforeExpire.set(order.stripeSessionId, async () =>
      stripe.statuses.set(order.stripeSessionId, "expired"),
    );
    expect(
      await orderService.updateStatus({ id: order.id, status: "CANCELLED" }),
    ).toMatchObject({ status: "CANCELLED" });
    expect(await stockOf(variant.id)).toBe(10);
  });

  test.each(["PAID", "FULFILLED"] as const)(
    "admin cancel of a %s order is refused and writes nothing",
    async (status) => {
      const variant = await createVariant(1000);
      const { order } = await checkout([
        { variantId: variant.id, quantity: 3 },
      ]);
      await orderService.handleOrderPaid(
        order.stripeSessionId,
        order.id,
        null,
        order.totalAmount,
      );
      if (status === "FULFILLED") {
        await orderService.updateStatus({ id: order.id, status });
      }
      expect(
        await orderService.updateStatus({ id: order.id, status: "CANCELLED" }),
      ).toMatchObject({
        status: 409,
        code: "ORDER_REQUIRES_REFUND",
      });
      expect(
        await testDb.db.query.order.findFirst({ where: { id: order.id } }),
      ).toMatchObject({ status });
      expect(stripe.expire).not.toHaveBeenCalledWith(order.stripeSessionId);
      expect(await stockOf(variant.id)).toBe(7);
    },
  );

  test("stores the items, the customer and the address with the order", async () => {
    const variant = await createVariant(1000);
    const { order } = await checkout([{ variantId: variant.id, quantity: 2 }]);
    expect(order).toMatchObject({
      status: "PENDING",
      shippingStatus: "PENDING",
      shippingAddress,
      user: { id: shopper.userId },
      items: [
        {
          variantId: variant.id,
          variantSku: variant.sku,
          productId: variant.productId,
          quantity: 2,
        },
      ],
    });
    expect(await orderService.getById({ id: order.id })).toEqual(order);
    // Stored as a JSON object, not as a JSON string
    const [row] = await testDb.db
      .select({ city: sql<string>`${orderTable.shippingAddress} ->> 'city'` })
      .from(orderTable)
      .where(eq(orderTable.id, order.id));
    expect(row?.city).toBe(shippingAddress.city);
  });

  test("keeps the variant label it was sold under when its attribute values change later", async () => {
    const [category, variant] = await Promise.all([
      createTestCategory({ testDb, attributeCount: 2, attributeValueCount: 2 }),
      createVariant(1000),
    ]);
    const values = category.attributes.flatMap(({ values: [first] }) =>
      first ? [first] : [],
    );
    await testDb.db
      .insert(attributeValueToProductVariantTable)
      .values(values.map(({ id }) => ({ a: id, b: variant.id })));
    const label = values
      .toSorted((a, b) => a.id.localeCompare(b.id))
      .map(({ value }) => value)
      .join(" · ");

    const { order } = await checkout([{ variantId: variant.id, quantity: 1 }]);
    expect(order.items).toMatchObject([{ variantName: label }]);

    await testDb.db
      .delete(attributeValueToProductVariantTable)
      .where(eq(attributeValueToProductVariantTable.b, variant.id));
    expect(await orderService.getById({ id: order.id })).toMatchObject({
      items: [{ variantName: label }],
    });
  });

  test("refuses insufficient stock and unavailable variants, and reserves nothing", async () => {
    const [enough, low, draft, archived] = await Promise.all([
      createVariant(1000, 5),
      createVariant(1500, 1),
      createTestVariant(testDb, { status: "DRAFT" }),
      createTestVariant(testDb, { status: "ARCHIVED" }),
    ]);
    const results = await Promise.all([
      tryCheckout([
        { variantId: enough.id, quantity: 3 },
        { variantId: low.id, quantity: 3 },
      ]),
      ...[crypto.randomUUID(), draft.id, archived.id].map((variantId) =>
        tryCheckout([
          { variantId: enough.id, quantity: 3 },
          { variantId, quantity: 1 },
        ]),
      ),
    ]);
    expect(results).toMatchObject(
      [
        "INSUFFICIENT_STOCK",
        "VARIANT_NOT_AVAILABLE",
        "VARIANT_NOT_AVAILABLE",
        "VARIANT_NOT_AVAILABLE",
      ].map((code) => ({ status: 409, error: { value: { code } } })),
    );
    expect([await stockOf(enough.id), await stockOf(low.id)]).toEqual([5, 1]);
  });

  test("never oversells a variant to concurrent checkouts", async () => {
    const variant = await createVariant(1000, 5);
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        tryCheckout([{ variantId: variant.id, quantity: 2 }]),
      ),
    );
    expect(results.map(({ status }) => Number(status)).sort()).toEqual([
      201, 201, 409, 409,
    ]);
    expect(await stockOf(variant.id)).toBe(1);
  });

  test("does not deadlock on carts listing the same variants in another order", async () => {
    const [a, b] = await Promise.all([createVariant(1000), createVariant(500)]);
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) => {
        const items = [a, b].map(({ id }) => ({ variantId: id, quantity: 1 }));
        return tryCheckout(i % 2 ? items : items.reverse());
      }),
    );
    expect(results.map(({ status }) => Number(status))).toEqual(
      Array.from({ length: 6 }, () => 201),
    );
    expect([await stockOf(a.id), await stockOf(b.id)]).toEqual([4, 4]);
  });

  test("reserves nothing when Stripe is unavailable", async () => {
    const variant = await createVariant(1234);
    const product = await testDb.db.query.productTranslation.findFirst({
      where: { productId: variant.productId, locale: LOCALE },
    });
    expectDefined(product);
    stripe.beforeCreate.set(product.name, () =>
      Promise.reject(new Error("boom")),
    );
    const result = await tryCheckout([{ variantId: variant.id, quantity: 1 }]);
    expect(result).toMatchObject({
      status: 502,
      error: { value: { code: "STRIPE_UNAVAILABLE" } },
    });
    expect(await stockOf(variant.id)).toBe(10);
  });

  test("handleOrderPaid keeps the reserved stock, and rejects another session", async () => {
    const variant = await createVariant(1000);
    const { order } = await checkout([{ variantId: variant.id, quantity: 2 }]);
    expect(
      await orderService.handleOrderPaid(
        "cs_other",
        order.id,
        null,
        order.totalAmount,
      ),
    ).toMatchObject({ status: 404, code: "ORDER_NOT_FOUND" });
    expect(
      await orderService.handleOrderPaid(
        order.stripeSessionId,
        order.id,
        "pi_paid",
        order.totalAmount,
      ),
    ).toMatchObject({ status: "PAID", stripePaymentIntentId: "pi_paid" });
    expect(await stockOf(variant.id)).toBe(8);
  });

  test("ships a paid order out of the shelf, and gives back an order refunded before shipping", async () => {
    const variant = await createVariant(1000);
    const shelfOf = async () => {
      const [stock] = await testDb.db
        .select({
          onHand: inventoryTable.onHand,
          reserved: inventoryTable.reserved,
        })
        .from(inventoryTable)
        .where(eq(inventoryTable.id, variant.inventoryId));
      return stock;
    };
    const paid = async (quantity: number) => {
      const { order } = await checkout([{ variantId: variant.id, quantity }]);
      await orderService.handleOrderPaid(
        order.stripeSessionId,
        order.id,
        `pi_${order.id}`,
        order.totalAmount,
      );
      return order;
    };
    const [shipped, refunded] = [await paid(3), await paid(2)];
    expect(await shelfOf()).toEqual({ onHand: 10, reserved: 5 });

    const { stale } = await recordPurges(() =>
      orderService.updateStatus({ id: shipped.id, status: "FULFILLED" }),
    );
    expect(stale).toEqual([]);
    expect(await shelfOf()).toEqual({ onHand: 7, reserved: 2 });
    expect(await stockOf(variant.id)).toBe(5);

    await orderService.updateShipping({
      id: shipped.id,
      shippingStatus: "SHIPPED",
      trackingNumber: "6A123",
    });
    await orderService.updateStatus({ id: refunded.id, status: "REFUNDED" });
    await orderService.updateStatus({ id: shipped.id, status: "REFUNDED" });
    expect(await shelfOf()).toEqual({ onHand: 7, reserved: 0 });
    expect(await stockOf(variant.id)).toBe(7);
    expect(await listingDrift(testDb)).not.toContain(variant.productId);
    expect(await reservedDrift(testDb)).not.toContain(variant.inventoryId);
  });

  test("holds the stock for a short Stripe session, in the currency of the variants", async () => {
    const variant = await createVariant(1000);
    const product = await testDb.db.query.productTranslation.findFirst({
      where: { productId: variant.productId, locale: LOCALE },
    });
    expectDefined(product);
    const before = Math.floor(Date.now() / 1000);
    await checkout([{ variantId: variant.id, quantity: 1 }]);
    const session = stripe.create.mock.calls
      .map(([params]) => params as Stripe.Checkout.SessionCreateParams)
      .find((params) => JSON.stringify(params).includes(product.name));
    expectDefined(session?.expires_at);
    expect(session.expires_at - before).toBeGreaterThanOrEqual(35 * 60);
    expect(session.expires_at - before).toBeLessThan(36 * 60);
    expect(
      session.line_items?.map((line) => line.price_data?.currency),
    ).toEqual(["eur", "eur"]);
  });

  test("refuses a cart above what one payment can hold", async () => {
    const variant = await createVariant(MAX_PRICE);
    const result = await tryCheckout([{ variantId: variant.id, quantity: 2 }]);
    expect(result).toMatchObject({
      error: { value: { code: "ORDER_AMOUNT_TOO_LARGE" } },
    });
    expect(await stockOf(variant.id)).toBe(10);
  });

  test.each([
    ["expired", "CANCELLED", 201],
    ["complete", "PAID", 409],
  ] as const)(
    "settles an order past its expiry whose %s webhook was lost when the stock runs short",
    async (session, settled, bought) => {
      const variant = await createVariant(1000, 1);
      const { order } = await checkout([
        { variantId: variant.id, quantity: 1 },
      ]);
      await testDb.db
        .update(orderTable)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(orderTable.id, order.id));
      stripe.statuses.set(order.stripeSessionId, session);
      const result = await tryCheckout([
        { variantId: variant.id, quantity: 1 },
      ]);
      expect(Number(result.status)).toBe(bought);
      expect(
        await testDb.db.query.order.findFirst({ where: { id: order.id } }),
      ).toMatchObject({ status: settled });
      await expectNoDrift(testDb);
    },
  );

  test("cancelPending restores a variant repeated in an old order", async () => {
    const variant = await createVariant(1000);
    const { order } = await checkout([{ variantId: variant.id, quantity: 2 }]);
    const [item] = order.items;
    expectDefined(item);
    const repeated = Bun.randomUUIDv7();
    await testDb.db.transaction(async (tx) => {
      await tx
        .insert(orderItemTable)
        .values({ ...item, id: repeated, quantity: 1 });
      await tx.insert(orderItemInventoryTable).values({
        id: Bun.randomUUIDv7(),
        orderItemId: repeated,
        inventoryId: variant.inventoryId,
        quantityPerUnit: 1,
      });
      await tx
        .update(inventoryTable)
        .set({ reserved: sql`${inventoryTable.reserved} + 1` })
        .where(eq(inventoryTable.id, variant.inventoryId));
      await refreshListing(tx, [variant.productId]);
    });
    expect(await stockOf(variant.id)).toBe(7);
    await orderService.cancelPending(order.stripeSessionId, order.id);
    expect(await stockOf(variant.id)).toBe(10);
  });

  test("never holds the stock lock during the Stripe call", async () => {
    const variant = await createVariant(1000);
    const product = await testDb.db.query.productTranslation.findFirst({
      where: { productId: variant.productId, locale: LOCALE },
    });
    expectDefined(product);
    let lockable: boolean | undefined;
    stripe.beforeCreate.set(product.name, async () => {
      try {
        await testDb.db.transaction((tx) =>
          tx
            .select({ id: inventoryTable.id })
            .from(inventoryTable)
            .where(eq(inventoryTable.id, variant.inventoryId))
            .for("update", { noWait: true }),
        );
        lockable = true;
      } catch {
        lockable = false;
      }
    });
    await checkout([{ variantId: variant.id, quantity: 1 }]);
    expect(lockable).toBe(true);
    expect(await stockOf(variant.id)).toBe(9);
  });

  describe("SHARED stock", () => {
    const g = 1000;
    const sachets = (quantity: number) =>
      createSharedVariants(testDb, { quantity, usages: [100 * g, 250 * g] });

    test("checks the whole cart against the shared inventory", async () => {
      const [small, large] = await sachets(700 * g);
      expectDefined(small);
      expectDefined(large);
      const tooMuch = await tryCheckout([
        { variantId: small.id, quantity: 3 },
        { variantId: large.id, quantity: 2 },
      ]);
      expect(tooMuch).toMatchObject({
        status: 409,
        error: { value: { code: "INSUFFICIENT_STOCK" } },
      });
      expect(await stockOf(small.id)).toBe(700 * g);

      const { order } = await checkout([
        { variantId: small.id, quantity: 2 },
        { variantId: large.id, quantity: 2 },
      ]);
      expect(await stockOf(large.id)).toBe(0);

      const product = () =>
        testDb.db.query.productListing.findFirst({
          where: { productId: small.productId },
          columns: { stockState: true, totalStock: true },
        });
      expect(await product()).toEqual({ stockState: "out", totalStock: 0 });
      await orderService.cancelPending(order.stripeSessionId, order.id);
      expect(await product()).toEqual({
        stockState: "in",
        totalStock: 700 * g,
      });
    });

    test("restores the reserved amount saved on the order, not the current quantity per unit", async () => {
      const [small] = await sachets(1000 * g);
      expectDefined(small);
      const { order } = await checkout([{ variantId: small.id, quantity: 3 }]);
      expect(await stockOf(small.id)).toBe(700 * g);
      await testDb.db.transaction(async (tx) => {
        await tx
          .update(variantInventoryTable)
          .set({ quantityPerUnit: 125 * g })
          .where(eq(variantInventoryTable.variantId, small.id));
        await refreshPerUnit(tx, [small.inventoryId]);
        await refreshListing(tx, [small.productId]);
      });
      await orderService.cancelPending(order.stripeSessionId, order.id);
      expect(await stockOf(small.id)).toBe(1000 * g);
    });

    test("never oversells the shared inventory to concurrent checkouts", async () => {
      const [small, large] = await sachets(500 * g);
      expectDefined(small);
      expectDefined(large);
      const results = await Promise.all(
        Array.from({ length: 4 }, (_, i) => {
          const items = [small, large].map(({ id }) => ({
            variantId: id,
            quantity: 1,
          }));
          return tryCheckout(i % 2 ? items : items.reverse());
        }),
      );
      expect(results.map(({ status }) => Number(status)).sort()).toEqual([
        201, 409, 409, 409,
      ]);
      expect(await stockOf(small.id)).toBe(150 * g);
    });
  });

  describe("variants drawing from several stocks", () => {
    const g = 1000;
    const quantityOf = async (inventoryId: string) => {
      const [stock] = await testDb.db
        .select({
          onHand: inventoryTable.onHand,
          reserved: inventoryTable.reserved,
        })
        .from(inventoryTable)
        .where(eq(inventoryTable.id, inventoryId));
      return stock && stock.onHand - stock.reserved;
    };
    const kit = async (sachets: number) => {
      const [powder, sachet] = await Promise.all([
        createTestStock(testDb, { dimension: "MASS", onHand: 1000 * g }),
        createTestStock(testDb, { onHand: sachets }),
      ]);
      const variant = await createLinkedVariant(testDb, [
        { inventoryId: powder.id, quantityPerUnit: 50 * g },
        { inventoryId: sachet.id, quantityPerUnit: 1 },
      ]);
      return { variant, powder, sachet };
    };

    test("reserves every stock of a kit, and restores each on cancel", async () => {
      const { variant, powder, sachet } = await kit(3);
      const tooMany = await tryCheckout([
        { variantId: variant.id, quantity: 4 },
      ]);
      expect(tooMany).toMatchObject({
        status: 409,
        error: { value: { code: "INSUFFICIENT_STOCK" } },
      });
      expect(await quantityOf(powder.id)).toBe(1000 * g);

      const { order } = await checkout([
        { variantId: variant.id, quantity: 3 },
      ]);
      expect([
        await quantityOf(powder.id),
        await quantityOf(sachet.id),
      ]).toEqual([850 * g, 0]);
      await orderService.cancelPending(order.stripeSessionId, order.id);
      expect([
        await quantityOf(powder.id),
        await quantityOf(sachet.id),
      ]).toEqual([1000 * g, 3]);
    });

    test("never oversells the scarcest stock of a kit to concurrent checkouts", async () => {
      const { variant, powder, sachet } = await kit(2);
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          tryCheckout([{ variantId: variant.id, quantity: 1 }]),
        ),
      );
      expect(results.map(({ status }) => Number(status)).sort()).toEqual([
        201, 201, 409, 409, 409,
      ]);
      expect([
        await quantityOf(powder.id),
        await quantityOf(sachet.id),
      ]).toEqual([900 * g, 0]);
    });

    test("sells a variant without stock, without moving any", async () => {
      const variant = await createLinkedVariant(testDb, []);
      const { order } = await checkout([
        { variantId: variant.id, quantity: 50 },
      ]);
      expect(order.items).toHaveLength(1);
      await orderService.cancelPending(order.stripeSessionId, order.id);
      expect(
        await testDb.db.query.productListing.findFirst({
          where: { productId: variant.productId },
          columns: { stockState: true, totalStock: true },
        }),
      ).toEqual({ stockState: "in", totalStock: null });
    });

    test("keeps a component exact while its bundle and itself sell concurrently", async () => {
      const component = await createVariant(1000, 9);
      const bundle = await createLinkedVariant(testDb, [
        { inventoryId: component.inventoryId, quantityPerUnit: 2 },
      ]);
      const purges = await recordPurges(() =>
        Promise.all(
          Array.from({ length: 6 }, (_, i) =>
            checkout([
              { variantId: i % 2 ? bundle.id : component.id, quantity: 1 },
            ]),
          ),
        ),
      );
      expect(await stockOf(component.id)).toBe(0);
      const products = await testDb.db.query.productListing.findMany({
        where: { productId: { in: [component.productId, bundle.productId] } },
        columns: { productId: true, stockState: true, totalStock: true },
      });
      expect(products).toContainEqual({
        productId: component.productId,
        stockState: "out",
        totalStock: 0,
      });
      expect(products).toContainEqual({
        productId: bundle.productId,
        stockState: "out",
        totalStock: null,
      });
      expect(
        await productService.getById({ id: bundle.productId }),
      ).toMatchObject({ stockState: "out", totalStock: null, priceMin: 1000 });
      expect(purges.stale).toContain(`product:${bundle.productId}`);
      expect(purges.stale).toContain(`product:${component.productId}`);
      await expectNoDrift(testDb);
    });

    test("keeps an item exact while bundles holding it twice and itself sell concurrently", async () => {
      const item = await createVariant(1000, 9);
      const bundle = await createLinkedVariant(testDb, [], 1500, [
        { variantId: item.id, quantity: 2 },
      ]);
      await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          checkout([{ variantId: i % 2 ? bundle.id : item.id, quantity: 1 }]),
        ),
      );
      expect(await stockOf(item.id)).toBe(0);
      const refused = await tryCheckout([
        { variantId: bundle.id, quantity: 1 },
      ]);
      expect(refused.status).toBe(409);
      expect(refused.error?.value).toMatchObject({
        code: "INSUFFICIENT_STOCK",
      });
      expect(
        await productService.getById({ id: bundle.productId }),
      ).toMatchObject({ stockState: "out", variants: [{ available: 0 }] });
      await expectNoDrift(testDb);
    });

    test("draws a bundle's own link and its item's from one stock as one allocation", async () => {
      const bundleOn = async (stock: number) => {
        const { id, inventoryId } = await createVariant(1000, stock);
        const bundle = await createLinkedVariant(
          testDb,
          [{ inventoryId, quantityPerUnit: 1 }],
          1500,
          [{ variantId: id, quantity: 2 }],
        );
        return { id: bundle.id, inventoryId };
      };
      const [short, enough] = await Promise.all([bundleOn(2), bundleOn(3)]);
      const refused = await tryCheckout([{ variantId: short.id, quantity: 1 }]);
      expect(refused.status).toBe(409);
      expect(refused.error?.value).toMatchObject({
        code: "INSUFFICIENT_STOCK",
      });
      const { order } = await checkout([{ variantId: enough.id, quantity: 1 }]);
      expect(
        await testDb.db
          .select({
            inventoryId: orderItemInventoryTable.inventoryId,
            quantityPerUnit: orderItemInventoryTable.quantityPerUnit,
          })
          .from(orderItemInventoryTable)
          .where(
            eq(orderItemInventoryTable.orderItemId, order.items[0]?.id ?? ""),
          ),
      ).toEqual([{ inventoryId: enough.inventoryId, quantityPerUnit: 3 }]);
      await orderService.cancelPending(order.stripeSessionId, order.id);
      await expectNoDrift(testDb);
    });

    test("sells a bundle of a variant counting no stock, and keeps what it held on the order", async () => {
      const [untracked, counted] = await Promise.all([
        createLinkedVariant(testDb, []),
        createVariant(1000, 10),
      ]);
      const bundle = await createLinkedVariant(testDb, [], 1500, [
        { variantId: counted.id, quantity: 1 },
        { variantId: untracked.id, quantity: 3 },
      ]);
      const names = await testDb.db.query.productTranslation.findMany({
        where: {
          productId: { in: [counted.productId, untracked.productId] },
          locale: LOCALE,
        },
        columns: { productId: true, name: true },
      });
      const nameOf = (id: string) =>
        names.find(({ productId }) => productId === id)?.name;
      const { order } = await checkout([{ variantId: bundle.id, quantity: 5 }]);
      expect(order.items).toMatchObject([
        {
          variantId: bundle.id,
          quantity: 5,
          contents: [
            {
              productId: counted.productId,
              variantId: counted.id,
              productName: nameOf(counted.productId),
              quantity: 1,
            },
            {
              productId: untracked.productId,
              variantId: untracked.id,
              productName: nameOf(untracked.productId),
              quantity: 3,
            },
          ],
        },
      ]);
      expect(await stockOf(counted.id)).toBe(5);
      expect(
        await testDb.db
          .select({ inventoryId: orderItemInventoryTable.inventoryId })
          .from(orderItemInventoryTable)
          .where(
            eq(orderItemInventoryTable.orderItemId, order.items[0]?.id ?? ""),
          ),
      ).toEqual([{ inventoryId: counted.inventoryId }]);
      await orderService.cancelPending(order.stripeSessionId, order.id);
    });
  });

  test("keeps the product's stock state exact under concurrent checkouts of its variants", async () => {
    const [product] = await createTestProducts(testDb, 1);
    expectDefined(product);
    const variants = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        insertVariant(testDb.db, {
          productId: product.id,
          price: 1000 + i,
          stock: 10,
          sku: crypto.randomUUID(),
        }),
      ),
    );
    await Promise.all(
      Array.from({ length: 24 }, (_, i) =>
        checkout([
          { variantId: variants[i % variants.length]?.id ?? "", quantity: 1 },
        ]),
      ),
    );
    const stored = await testDb.db.query.productListing.findFirst({
      where: { productId: product.id },
      columns: { totalStock: true },
    });
    expect(stored?.totalStock).toBe(6 * 10 - 24);
  });

  describe("listing columns under concurrency", () => {
    const listing = async (productId: string) =>
      await testDb.db.query.productListing.findFirst({
        where: { productId },
        columns: {
          stockState: true,
          totalStock: true,
          priceMin: true,
          priceMax: true,
        },
      });
    const variantsOf = async (prices: number[], stocks: number[]) => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 5,
      });
      const values = category.attributes[0]?.values ?? [];
      const id = Bun.randomUUIDv7();
      const product = await testDb.db.transaction(async (tx) => {
        const [inserted] = await insertProducts(tx, [
          {
            id,
            name: `listing product ${id}`,
            description: "listing under concurrency",
            status: "PUBLISHED",
            categoryId: category.id,
          },
        ]);
        await refreshListing(tx, [id]);
        return inserted;
      });
      expectDefined(product);
      const variants = await Promise.all(
        prices.map((price, i) =>
          insertVariant(testDb.db, {
            productId: product.id,
            price,
            stock: stocks[i] ?? 0,
            sku: crypto.randomUUID(),
          }),
        ),
      );
      await testDb.db
        .insert(attributeValueToProductVariantTable)
        .values(
          variants.map(({ id: b }, i) => ({ a: values[i]?.id ?? "", b })),
        );
      return { product, variants };
    };

    test("follows the variants that sell out, whatever the order of the sales", async () => {
      const { product, variants } = await variantsOf(
        [100, 200, 300, 400, 500],
        [1, 2, 3, 4, 5],
      );
      const results = await Promise.all(
        variants.flatMap(({ id }) =>
          Array.from({ length: 3 }, () =>
            tryCheckout([{ variantId: id, quantity: 1 }]),
          ),
        ),
      );
      expect(results.filter(({ status }) => status === 201)).toHaveLength(12);
      expect(await listing(product.id)).toEqual({
        stockState: "low",
        totalStock: 3,
        priceMin: 100,
        priceMax: 500,
      });
      await expectNoDrift(testDb);
    });

    test("keeps every product drawing from a shared stock exact as concurrent sales cross its thresholds", async () => {
      const jar = await createTestStock(testDb, { onHand: 6, lowStockAt: 2 });
      const [one, two, four] = await Promise.all(
        [1, 2, 4].map((quantityPerUnit) =>
          createLinkedVariant(testDb, [
            { inventoryId: jar.id, quantityPerUnit },
          ]),
        ),
      );
      expectDefined(one);
      expectDefined(two);
      expectDefined(four);
      const [, , { order }] = await Promise.all([
        checkout([{ variantId: one.id, quantity: 1 }]),
        checkout([{ variantId: one.id, quantity: 1 }]),
        checkout([{ variantId: two.id, quantity: 1 }]),
      ]);
      const states = async () =>
        await Promise.all(
          [one, two, four].map(({ productId }) => listing(productId)),
        );
      expect(await states()).toEqual([
        { stockState: "in", totalStock: null, priceMin: 1000, priceMax: 1000 },
        { stockState: "in", totalStock: null, priceMin: 1000, priceMax: 1000 },
        { stockState: "out", totalStock: null, priceMin: 1000, priceMax: 1000 },
      ]);
      await orderService.cancelPending(order.stripeSessionId, order.id);
      expect(await states()).toMatchObject([
        { stockState: "in" },
        { stockState: "in" },
        { stockState: "in" },
      ]);
      await expectNoDrift(testDb);
    });

    test("ends exact when an admin changes the prices while customers buy", async () => {
      const { product, variants } = await variantsOf(
        [100, 200, 300],
        [5, 5, 1],
      );
      const current = await productService.getById({
        id: product.id,
      });
      if (!("version" in current)) {
        throw new Error("product not found");
      }
      const attempts = variants.flatMap((variant) =>
        Array.from({ length: 2 }, () => variant),
      );
      const [patched, ...results] = await Promise.all([
        productService.patch({
          id: product.id,
          expectedVersion: current.version,
          variants: {
            update: variants.map(({ id, price }) => ({
              id,
              price: price * 10,
            })),
          },
        }),
        ...attempts.map(({ id }) =>
          tryCheckout([{ variantId: id, quantity: 1 }]),
        ),
      ]);
      expect(patched).toMatchObject({ id: product.id });
      const sold = new Map<string, number>();
      for (const [i, result] of results.entries()) {
        const { id } = attempts[i] ?? {};
        if (result.status === 201 && id) {
          sold.set(id, (sold.get(id) ?? 0) + 1);
          continue;
        }
        expect(result).toMatchObject({
          status: 409,
          error: {
            value: {
              code: expect.stringMatching(SHORT_OR_REPRICED),
            },
          },
        });
      }
      const left = variants.map(
        ({ id }, i) => ([5, 5, 1][i] ?? 0) - (sold.get(id) ?? 0),
      );
      const prices = variants.map(({ price }) => price * 10);
      expect(await listing(product.id)).toMatchObject({
        totalStock: left.reduce((sum, n) => sum + n, 0),
        priceMin: Math.min(...prices),
        priceMax: Math.max(...prices),
      });
      await expectNoDrift(testDb);
    });

    test("ends exact when cancels give stock back during new sales", async () => {
      const { product, variants } = await variantsOf([100, 900], [2, 2]);
      const [cheap, dear] = variants;
      expectDefined(cheap);
      expectDefined(dear);
      const { order: first } = await checkout([
        { variantId: cheap.id, quantity: 1 },
      ]);
      await checkout([{ variantId: cheap.id, quantity: 1 }]);
      expect(await listing(product.id)).toMatchObject({
        stockState: "low",
        priceMin: 100,
        priceMax: 900,
      });
      await Promise.all([
        orderService.cancelPending(first.stripeSessionId, first.id),
        orderService.cancelPending(first.stripeSessionId, first.id),
        tryCheckout([{ variantId: dear.id, quantity: 1 }]),
        tryCheckout([{ variantId: dear.id, quantity: 1 }]),
      ]);
      expect(await listing(product.id)).toEqual({
        stockState: "low",
        totalStock: 1,
        priceMin: 100,
        priceMax: 900,
      });
      await expectNoDrift(testDb);
    });

    test("refreshes every product of carts locked in opposite orders, without deadlock", async () => {
      const [a, b] = await Promise.all([
        variantsOf([100, 150], [20, 20]),
        variantsOf([200, 250], [20, 20]),
      ]);
      expectDefined(a);
      expectDefined(b);
      const items = [...a.variants, ...b.variants].map(({ id }) => ({
        variantId: id,
        quantity: 1,
      }));
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          tryCheckout(i % 2 ? items : items.toReversed()),
        ),
      );
      expect(results.map(({ status }) => Number(status))).toEqual(
        Array.from({ length: 10 }, () => 201),
      );
      expect(await listing(a.product.id)).toMatchObject({ totalStock: 20 });
      expect(await listing(b.product.id)).toMatchObject({ totalStock: 20 });
      await expectNoDrift(testDb);
    });

    test("marks the product low once its SHARED stock no longer covers a sachet, keeping the price range", async () => {
      const g = 1000;
      const [small, large] = await createSharedVariants(testDb, {
        quantity: 600 * g,
        usages: [100 * g, 250 * g],
      });
      expectDefined(small);
      expectDefined(large);
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          tryCheckout([{ variantId: small.id, quantity: 1 }]),
        ),
      );
      expect(results.filter(({ status }) => status === 201)).toHaveLength(4);
      expect(await listing(small.productId)).toEqual({
        stockState: "low",
        totalStock: 200 * g,
        priceMin: 1000,
        priceMax: 2500,
      });
      await expectNoDrift(testDb);
    });
  });

  describe("races between checkouts and catalog writes", () => {
    const RACES = 6;
    const labelled = async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 3,
      });
      const values = category.attributes[0]?.values ?? [];
      const productId = Bun.randomUUIDv7();
      const variantId = Bun.randomUUIDv7();
      await testDb.db.transaction(async (tx) => {
        await insertProducts(tx, [
          {
            id: productId,
            name: `race ${productId}`,
            description: "races a checkout",
            status: "PUBLISHED",
            categoryId: category.id,
          },
        ]);
        await tx
          .insert(productVariantTable)
          .values({ id: variantId, productId, price: 1000 });
        await tx
          .insert(attributeValueToProductVariantTable)
          .values({ a: values[0]?.id ?? "", b: variantId });
        await refreshListing(tx, [productId]);
      });
      return { productId, variantId, values };
    };
    const versionOf = async (id: string) => {
      const product = await productService.getById({ id });
      if (!("version" in product)) {
        throw product;
      }
      return product.version;
    };

    test("never leaves a pending order on a product deleted during its checkout", async () => {
      const races = await Promise.all(
        Array.from({ length: RACES }, async () => {
          const { productId, variantId } = await labelled();
          const [bought] = await Promise.all([
            tryCheckout([{ variantId, quantity: 1 }]),
            productService.delete({ id: productId }),
          ]);
          const kept = await testDb.db.query.product.findFirst({
            where: { id: productId },
          });
          return bought.error !== null || kept !== undefined;
        }),
      );
      expect(races).toEqual(Array.from({ length: RACES }, () => true));
    });

    test("never sells a variant under a label changed during its checkout", async () => {
      const races = await Promise.all(
        Array.from({ length: RACES }, async () => {
          const { productId, variantId, values } = await labelled();
          const [bought, relabeled] = await Promise.all([
            tryCheckout([{ variantId, quantity: 1 }]),
            productService.patch({
              id: productId,
              expectedVersion: await versionOf(productId),
              variants: {
                update: [
                  { id: variantId, attributeValueIds: [values[1]?.id ?? ""] },
                ],
              },
            }),
          ]);
          return (
            bought.error !== null ||
            relabeled instanceof Error ||
            bought.data?.order.items[0]?.variantName === values[1]?.value
          );
        }),
      );
      expect(races).toEqual(Array.from({ length: RACES }, () => true));
    });

    test("moves a product to another category while its variant is relabelled, without deadlock", async () => {
      await Promise.all(
        Array.from({ length: RACES }, async () => {
          const { productId, variantId, values } = await labelled();
          const other = await createTestCategory({ testDb });
          const expectedVersion = await versionOf(productId);
          await Promise.all([
            productService.patch({
              id: productId,
              expectedVersion,
              categoryId: other.id,
            }),
            productService.patch({
              id: productId,
              expectedVersion,
              variants: {
                update: [
                  { id: variantId, attributeValueIds: [values[1]?.id ?? ""] },
                ],
              },
            }),
          ]);
        }),
      );
      await expectNoDrift(testDb);
    });

    test("adjusts a component stock while its bundles sell, without deadlock or drift", async () => {
      const component = await createVariant(1000, 20);
      const bundles = await Promise.all(
        Array.from({ length: 3 }, () =>
          createLinkedVariant(testDb, [
            { inventoryId: component.inventoryId, quantityPerUnit: 2 },
          ]),
        ),
      );
      const [bought, patched] = await Promise.all([
        Promise.all(
          bundles.map((bundle) =>
            tryCheckout([{ variantId: bundle.id, quantity: 1 }]),
          ),
        ),
        productService.patch({
          id: component.productId,
          expectedVersion: await versionOf(component.productId),
          inventories: {
            update: [{ id: component.inventoryId, adjust: -13 }],
          },
        }),
      ]);
      expect(bought.map(({ status }) => status)).toEqual([201, 201, 201]);
      expect(patched).not.toBeInstanceOf(Error);
      expect(await stockOf(component.id)).toBe(1);
      await expectNoDrift(testDb);
    });
  });

  describe("a checkout waiting on the stock lock", () => {
    const lockInventory =
      (inventoryId: string) => (tx: { select: typeof testDb.db.select }) =>
        tx
          .select({ id: inventoryTable.id })
          .from(inventoryTable)
          .where(eq(inventoryTable.id, inventoryId))
          .for("update");
    const linesOf = (productId: string) =>
      testDb.db.query.orderItem.findMany({ where: { productId } });

    const sessionsOf = async (productName: string) =>
      await Promise.all(
        stripe.create.mock.calls.flatMap((call, i) =>
          JSON.stringify(call).includes(productName)
            ? [
                (async () => {
                  const session = (await stripe.create.mock.results[i]
                    ?.value) as { id: string } | undefined;
                  return session && stripe.statuses.get(session.id);
                })(),
              ]
            : [],
        ),
      );

    test("refuses a SHARED variant deleted meanwhile, and expires its Stripe session", async () => {
      const [small, large] = await createSharedVariants(testDb, {
        quantity: 1000 * 1000,
        usages: [100 * 1000, 250 * 1000],
      });
      expectDefined(small);
      expectDefined(large);
      const result = await runBlocked(
        testDb,
        lockInventory(small.inventoryId),
        () => tryCheckout([{ variantId: small.id, quantity: 1 }]),
        async (tx) => {
          await tx
            .delete(productVariantTable)
            .where(eq(productVariantTable.id, small.id));
          await refreshPerUnit(tx, [small.inventoryId]);
          await refreshListing(tx, [small.productId]);
        },
      );
      expect(result).toMatchObject({
        status: 409,
        error: { value: { code: "VARIANT_NOT_AVAILABLE" } },
      });
      const product = await testDb.db.query.productTranslation.findFirst({
        where: { productId: small.productId, locale: LOCALE },
      });
      expectDefined(product);
      expect(await sessionsOf(product.name)).toEqual(["expired"]);
      expect(await linesOf(small.productId)).toEqual([]);
      expect(await stockOf(large.id)).toBe(1000 * 1000);
    });

    test("sells a bundle while an edit holds its item and then waits on the bundle", async () => {
      const item = await createLinkedVariant(testDb, []);
      const bundle = await createLinkedVariant(testDb, [], 1500, [
        { variantId: item.id, quantity: 1 },
      ]);
      expect(item.id < bundle.id).toBe(true);
      const lockVariant =
        (variantId: string) => (tx: { select: typeof testDb.db.select }) =>
          tx
            .select({ id: productVariantTable.id })
            .from(productVariantTable)
            .where(eq(productVariantTable.id, variantId))
            .for("update");
      const result = await runBlocked(
        testDb,
        lockVariant(item.id),
        () => tryCheckout([{ variantId: bundle.id, quantity: 1 }]),
        lockVariant(bundle.id),
      );
      expect(result.status).toBe(201);
      expectDefined(result.data);
      const { order } = result.data;
      expect(order.items[0]?.contents).toMatchObject([
        { variantId: item.id, quantity: 1 },
      ]);
      await orderService.cancelPending(order.stripeSessionId, order.id);
    });

    test("refuses a product unpublished meanwhile", async () => {
      const variant = await createVariant(1000);
      const result = await runBlocked(
        testDb,
        lockInventory(variant.inventoryId),
        () => tryCheckout([{ variantId: variant.id, quantity: 1 }]),
        async (tx) => {
          await tx
            .update(productTable)
            .set({ status: "DRAFT" })
            .where(eq(productTable.id, variant.productId));
          await refreshPerUnit(tx, [variant.inventoryId]);
        },
      );
      expect(result).toMatchObject({
        status: 409,
        error: { value: { code: "VARIANT_NOT_AVAILABLE" } },
      });
      expect(await stockOf(variant.id)).toBe(10);
    });

    test("refuses a price changed meanwhile, and expires the session quoted at the old one", async () => {
      const variant = await createVariant(1000);
      const result = await runBlocked(
        testDb,
        lockInventory(variant.inventoryId),
        () => tryCheckout([{ variantId: variant.id, quantity: 1 }]),
        async (tx) => {
          await tx
            .update(productVariantTable)
            .set({ price: 2000 })
            .where(eq(productVariantTable.id, variant.id));
          await refreshListing(tx, [variant.productId]);
        },
      );
      expect(result).toMatchObject({
        status: 409,
        error: { value: { code: "PRICE_CHANGED" } },
      });
      const product = await testDb.db.query.productTranslation.findFirst({
        where: { productId: variant.productId, locale: LOCALE },
      });
      expectDefined(product);
      expect(await sessionsOf(product.name)).toEqual(["expired"]);
      expect(await stockOf(variant.id)).toBe(10);
    });

    test("refuses a variant moved to another stock meanwhile", async () => {
      const variant = await createVariant(1000);
      const moved = Bun.randomUUIDv7();
      const result = await runBlocked(
        testDb,
        lockInventory(variant.inventoryId),
        () => tryCheckout([{ variantId: variant.id, quantity: 1 }]),
        async (tx) => {
          await tx.insert(inventoryTable).values({
            id: moved,
            productId: variant.productId,
            name: "moved",
            onHand: 5,
          });
          await tx
            .update(variantInventoryTable)
            .set({ inventoryId: moved })
            .where(eq(variantInventoryTable.variantId, variant.id));
          await tx
            .delete(inventoryTable)
            .where(eq(inventoryTable.id, variant.inventoryId));
          await refreshPerUnit(tx, [moved]);
          await refreshListing(tx, [variant.productId]);
        },
      );
      expect(result).toMatchObject({
        status: 409,
        error: { value: { code: "VARIANT_NOT_AVAILABLE" } },
      });
      expect(await stockOf(variant.id)).toBe(5);
    });

    const writes: [string, (productId: string) => Promise<unknown>][] = [
      [
        "a product edit",
        async (productId: string) => {
          const current = await productService.getById({
            id: productId,
          });
          if (!("version" in current)) {
            throw new Error("product not found");
          }
          return await productService.patch({
            id: productId,
            expectedVersion: current.version,
            translations: {
              update: [
                {
                  locale: LOCALE,
                  description: "edited while a checkout holds the stock",
                },
              ],
            },
          });
        },
      ],
    ];
    test("makes a bulk unpublish wait for a checkout holding the stock, then stops selling it", async () => {
      const variant = await createVariant(1000);
      const current = await productService.getById({
        id: variant.productId,
      });
      if (!("version" in current)) {
        throw new Error("product not found");
      }
      const result = await runBlocked(
        testDb,
        lockInventory(variant.inventoryId),
        () =>
          productService.bulkPatch({
            products: [
              {
                id: variant.productId,
                version: current.version,
                status: "DRAFT",
              },
            ],
          }),
        () => Promise.resolve(),
      );
      expect(result).not.toBeInstanceOf(Error);
      const [stock] = await testDb.db
        .select({ selling: inventoryTable.selling })
        .from(inventoryTable)
        .where(eq(inventoryTable.id, variant.inventoryId));
      expect(stock).toEqual({ selling: false });
    });

    test.each(writes)(
      "lets %s that leaves the stock alone run while a checkout holds it",
      async (_, write) => {
        const variant = await createVariant(1000);
        const result = await testDb.db.transaction(async (tx) => {
          await lockInventory(variant.inventoryId)(tx);
          return await write(variant.productId);
        });
        expect(result).not.toBeInstanceOf(Error);
        expect(await listingDrift(testDb)).not.toContain(variant.productId);
      },
    );
  });
});

afterAll(() => expectNoDrift(testDb));
