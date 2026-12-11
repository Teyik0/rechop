import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { stripeClient } from "@spice-world/server/lib/stripe";
import { cartRouter } from "@spice-world/server/modules/carts";
import { categoryRouter } from "@spice-world/server/modules/categories";
import { discountRouter } from "@spice-world/server/modules/discounts";
import { productsRouter } from "@spice-world/server/modules/products";
import * as authPlugin from "@spice-world/server/plugins/auth.plugin";

import { spiceWorldStoreId, testDb } from "../setup";
import {
  createMember,
  createMerchantOrder,
  createSessionCookie,
  createTestUser,
  expectDefined,
  expectSingle,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  stockOf,
  translated,
} from "../utils/helper";
import { recordPurges } from "../utils/vercel";

await mockUtapi();
const image = `${import.meta.dir}/../public/cumin.webp`;
const query = { query: { locale: LOCALE } };

const foreignProduct = async (name = `cumin ${randomLowerString(8)}`) => {
  const { cookie, organizationId } = await createMember(testDb);
  const headers = { headers: { cookie } };
  const { data: category, error: refused } = await treaty(
    categoryRouter,
    headers,
  ).categories.post({
    translations: named(`épices ${randomLowerString(8)}`),
    file: file(image),
  });
  expect(refused).toBeNull();
  expectDefined(category);
  const { data, error } = await treaty(productsRouter, headers).products.post({
    translations: translated(name),
    status: "PUBLISHED",
    categoryId: category.id,
    ...ownStock([
      {
        price: 500,
        sku: crypto.randomUUID(),
        inventory: { quantity: 1 },
        attributeValueIds: [],
      },
    ]),
    images: [{ position: 0, file: file(image) }],
  });
  expect(error).toBeNull();
  expectSingle(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return { organizationId, product: data, variantId: variant.id };
};

const send = async (type: string, session: Record<string, unknown>) => {
  const payload = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    object: "event",
    type,
    data: { object: { mode: "payment", ...session } },
  });
  const response = await authPlugin.auth.handler(
    new Request("http://localhost:3000/api/auth/stripe/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "stripe-signature":
          await stripeClient.webhooks.generateTestHeaderStringAsync({
            payload,
            secret: Bun.env.STRIPE_WEBHOOK_SECRET as string,
          }),
      },
      body: payload,
    }),
  );
  return response.status;
};

describe.concurrent("Sales isolation", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test("refuses another merchant's variant in a Spice World cart like an unknown one", async () => {
    const [{ variantId }, cookie] = await Promise.all([
      foreignProduct(),
      createSessionCookie(testDb, "customer"),
    ]);
    const { cart } = treaty(cartRouter, { headers: { cookie } }).stores({
      storeId: spiceWorldStoreId,
    });
    const add = (id: string) =>
      cart.patch({ items: { add: [{ variantId: id, quantity: 1 }] } }, query);
    const quote = (id: string) =>
      cart.quote.post({ items: [{ variantId: id, quantity: 1 }] }, query);
    const ghost = Bun.randomUUIDv7();
    const [foreign, unknown, foreignQuote, unknownQuote] = await Promise.all([
      add(variantId),
      add(ghost),
      quote(variantId),
      quote(ghost),
    ]);
    const notFound = (id: string) => ({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "VARIANT_NOT_FOUND", field: "items.add", ids: [id] },
          ],
        },
      },
    });
    expect(foreign.error).toMatchObject(notFound(variantId));
    expect(unknown.error).toMatchObject(notFound(ghost));
    expect(foreignQuote.data?.lines).toEqual([]);
    expect(unknownQuote.data?.lines).toEqual([]);
  });

  test("settles another merchant's orders from Stripe in that merchant's catalog", async () => {
    const [{ organizationId, product, variantId }, userId] = await Promise.all([
      foreignProduct(),
      createTestUser(testDb),
    ]);
    const expiring = await createMerchantOrder(testDb, {
      organizationId,
      userId,
      variantId,
    });
    expect(await stockOf(testDb, variantId)).toBe(0);
    const { result, stale } = await recordPurges(() =>
      send("checkout.session.expired", {
        id: expiring.stripeSessionId,
        metadata: { orderId: expiring.id },
      }),
    );
    expect(result).toBe(200);
    expect(stale).toEqual([
      `org:${organizationId}:products`,
      `product:${product.id}`,
    ]);
    expect(await stockOf(testDb, variantId)).toBe(1);
    const paying = await createMerchantOrder(testDb, {
      organizationId,
      userId,
      variantId,
    });
    expect(
      await send("checkout.session.completed", {
        id: paying.stripeSessionId,
        metadata: { orderId: paying.id },
        payment_status: "paid",
        payment_intent: `pi_${paying.id}`,
        amount_total: paying.totalAmount,
      }),
    ).toBe(200);
    const orders = await testDb.db.query.order.findMany({
      where: { id: { in: [expiring.id, paying.id] } },
      columns: { id: true, status: true },
      orderBy: { id: "asc" },
    });
    expect(orders).toEqual([
      { id: expiring.id, status: "CANCELLED" },
      { id: paying.id, status: "PAID" },
    ]);
    expect(await stockOf(testDb, variantId)).toBe(0);
  });

  test("refuses a discount that targets another merchant's product, and never offers it", async () => {
    const name = `paprika ${randomLowerString(8)}`;
    const [{ product }, cookie] = await Promise.all([
      foreignProduct(name),
      createSessionCookie(testDb),
    ]);
    const { discounts } = treaty(discountRouter, { headers: { cookie } });
    const [created, targets] = await Promise.all([
      discounts.post({
        translations: named(`promo ${randomLowerString(8)}`),
        kind: "PERCENT",
        value: 10,
        appliesTo: "ITEMS",
        automatic: true,
        targets: [{ productId: product.id, role: "BUY" }],
      }),
      discounts.targets.get({ query: { q: name } }),
    ]);
    expect(created.error).toMatchObject({
      status: 400,
      value: { code: "DISCOUNT_TARGET_NOT_FOUND" },
    });
    expect(targets.data).toEqual([]);
  });
});
