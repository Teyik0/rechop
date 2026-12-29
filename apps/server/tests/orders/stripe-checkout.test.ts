import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";

import { treaty } from "@elysia/eden";
import * as stripeCheckoutModule from "@rechop/server/modules/orders/stripe";
import { productsRouter } from "@rechop/server/modules/products";

import { priced, spiceWorldStoreId, testDb } from "../setup";
import {
  createSessionCookie,
  createSetupProduct,
  delivery,
  expectDefined,
  expectNoDrift,
  file,
  mockUtapi,
} from "../utils/helper";
import { signInShopper } from "../utils/shoppers";

const filePath1 = `${import.meta.dir}/../public/cumin.webp`;

await mockUtapi();
const productsApi = treaty(productsRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

describe("Stripe Checkout", () => {
  let shopper: Awaited<ReturnType<typeof signInShopper>>;
  let createStripeCheckoutMock: ReturnType<typeof spyOn>;

  beforeAll(async () => {
    // Mock Stripe Checkout function
    createStripeCheckoutMock = spyOn(
      stripeCheckoutModule,
      "createStripeCheckout",
    ).mockImplementation(() => {
      const mockSessionId = `mock_checkout_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      return Promise.resolve({
        id: mockSessionId,
        url: `https://mock-stripe.checkout.url/${mockSessionId}`,
        status: "open" as const,
        couponId: undefined,
      });
    });

    shopper = await signInShopper({ storeId: spiceWorldStoreId });
  });

  afterAll(() => {
    // Restore Stripe Checkout mock if it was created
    createStripeCheckoutMock?.mockRestore();
  });

  describe("POST /stores/:storeId/checkout", () => {
    it("should succeed checkout validation without polarProductId requirement", async () => {
      const setupProduct = createSetupProduct(testDb, productsApi);

      // With Stripe, no product sync is needed
      const { product } = await setupProduct({
        attributeCount: 1,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            sku: "NO-SYNC-NEEDED-001",
            inventory: { quantity: 5 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      const [variant] = product.variants;
      expectDefined(variant);
      const { status: published } = await productsApi
        .products({ id: product.id })
        .patch(
          { status: "PUBLISHED" },
          { headers: { "x-version": product.version } },
        );
      expect(published).toBe(200);

      // With Stripe, checkout should work without polarProductId
      // Validation should pass (checkout flow uses inline Stripe checkout)
      const { status } = await shopper.order({
        items: [{ variantId: variant.id, quantity: 1 }],
        delivery,
      });

      // Should pass validation with Stripe (no polarProductId requirement)
      expect(status).toBe(201);
    });

    it("should create checkout session with Stripe", async () => {
      const setupProduct = createSetupProduct(testDb, productsApi);

      // Create a product
      const { product } = await setupProduct({
        attributeCount: 1,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            sku: "STRIPE-TEST-001",
            inventory: { quantity: 5 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      const [variant] = product.variants;
      expectDefined(variant);
      const { status: published } = await productsApi
        .products({ id: product.id })
        .patch(
          { status: "PUBLISHED" },
          { headers: { "x-version": product.version } },
        );
      expect(published).toBe(200);

      // Checkout should create a Stripe session
      const { data, status } = await shopper.order({
        items: [{ variantId: variant.id, quantity: 1 }],
        delivery,
      });

      expect(status).toBe(201);
      expectDefined(data);
      expect(data).toHaveProperty("checkoutUrl");
      expect(data).toMatchObject({
        checkoutUrl: expect.stringContaining("mock-stripe.checkout.url"),
      });
      expect(data).toHaveProperty("order");
    });
  });
});

afterAll(() => expectNoDrift(testDb));
