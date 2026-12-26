import "./utils/storefront";
import "./utils/address-validation";
import "./utils/boxtal";
import "./utils/places";
import "./utils/auth-services";
import { afterAll, expect } from "bun:test";
import { relative } from "node:path";

import { setFileTypeDetector } from "elysia";
import { fileTypeFromBlob } from "file-type";

import { createTestDatabase } from "./utils/db-manager";
import {
  allocationDrift,
  bundleStockDrift,
  cartKeyDrift,
  discountAmountDrift,
  discountUsedDrift,
  fulfillmentDrift,
  guestSheetDrift,
  levelDrift,
  listingDrift,
  orderDiscountDrift,
  orderNumberDrift,
  priceListListingDrift,
  reservedDrift,
  storeStockDrift,
  surchargeDrift,
  taxDrift,
  usageDrift,
} from "./utils/drift";
import {
  acceptedTermsId,
  openTestPayments,
  serveShopHosts,
  setPlan,
  shopPriceListId,
} from "./utils/stores";

setFileTypeDetector(fileTypeFromBlob);

Bun.env.STRIPE_SECRET_KEY = "sk_test_dummy";
Bun.env.STRIPE_CONNECT_WEBHOOK_SECRET = "whsec_dummy";
Bun.env.STRIPE_BILLING_WEBHOOK_SECRET = "whsec_billing_dummy";

// --parallel implies --isolate: this preload runs once per test file, so each file has its own DB.
export const testDb = await createTestDatabase(
  relative(import.meta.dir, Bun.main), // "categories/get.test.ts"
);

export const spiceWorldStoreId = await serveShopHosts(testDb);
export const spiceWorldPaymentAccountId = await openTestPayments(
  testDb,
  testDb.shopOrganizationId,
);
await setPlan(testDb, testDb.shopOrganizationId, "MAX");
export const spiceWorldPriceListId = await shopPriceListId(
  testDb,
  spiceWorldStoreId,
);

export const termsId = await acceptedTermsId(testDb, spiceWorldStoreId);

export const priced = (amount: number) => [
  { storeId: spiceWorldStoreId, amount },
];

export const inList = (amount: number) => ({
  [spiceWorldStoreId]: amount,
});

export const priceOf = (variant: { prices: Record<string, number> }) => {
  const amount = variant.prices[spiceWorldStoreId];
  if (amount === undefined) {
    throw new Error("The variant has no price in the Spice World store");
  }
  return amount;
};

afterAll(async () => {
  const { db } = await import("@rechop/server/lib/db"); // Must stay dynamic: lib/db reads DATABASE_URL when it is loaded.
  try {
    expect({
      listing: await listingDrift(testDb),
      priceListListing: await priceListListingDrift(testDb),
      surcharge: await surchargeDrift(testDb),
      level: await levelDrift(testDb),
      usage: await usageDrift(testDb),
      reserved: await reservedDrift(testDb),
      fulfillment: await fulfillmentDrift(testDb),
      discountUsed: await discountUsedDrift(testDb),
      discountAmount: await discountAmountDrift(testDb),
      bundleStock: await bundleStockDrift(testDb),
      allocation: await allocationDrift(testDb),
      cartKey: await cartKeyDrift(testDb),
      orderDiscount: await orderDiscountDrift(testDb),
      orderNumber: await orderNumberDrift(testDb),
      guestSheet: await guestSheetDrift(testDb),
      storeStock: await storeStockDrift(testDb),
      tax: await taxDrift(testDb),
    }).toEqual({
      listing: [],
      priceListListing: [],
      surcharge: [],
      level: [],
      usage: [],
      reserved: [],
      fulfillment: [],
      discountUsed: [],
      discountAmount: [],
      bundleStock: [],
      allocation: [],
      cartKey: [],
      orderDiscount: [],
      orderNumber: [],
      guestSheet: [],
      storeStock: [],
      tax: [],
    });
  } finally {
    await db.$client.close();
    await testDb.destroy();
  }
});
