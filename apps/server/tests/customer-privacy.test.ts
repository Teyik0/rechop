import { afterAll, describe, expect, test } from "bun:test";

import { originOf } from "@rechop/server/lib/hosts/origins";
import { eq } from "drizzle-orm";

import { customerTable, orderTable } from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { foreignProduct } from "./utils/foreign";
import {
  BUYER_NAME,
  createMerchantOrder,
  createTestOrder,
  createTestStock,
  createTestVariant,
  expectDefined,
  expireOrder,
  LOCALE,
  mockStripe,
  mockUtapi,
  newBuyer,
  payOrder,
  runBlocked,
} from "./utils/helper";
import { postPack } from "./utils/parcels";
import { createShopper } from "./utils/shoppers";
import { serveDomains } from "./utils/stores";

await mockUtapi();
const stripe = await mockStripe();
afterAll(() => stripe.restore());

const query = { query: { locale: LOCALE } };

const orderRow = async (id: string) => {
  const [order] = await testDb.db
    .select({
      buyerEmail: orderTable.buyerEmail,
      buyerName: orderTable.buyerName,
      shippingAddress: orderTable.shippingAddress,
    })
    .from(orderTable)
    .where(eq(orderTable.id, id));
  expectDefined(order);
  return order;
};

const emptySheetAsDeletionDoes = (customerId: string) =>
  testDb.db.transaction((tx) =>
    tx
      .update(customerTable)
      .set({ email: null, name: null, emailVerifiedAt: null })
      .where(eq(customerTable.id, customerId)),
  );

const FORGOTTEN = { buyerEmail: "", buyerName: "", shippingAddress: null };

describe("What a merchant keeps on a customer", () => {
  test("exports all that this merchant holds on them, and nothing of another merchant nor of another customer", async () => {
    const [customer, other, foreign, variant] = await Promise.all([
      createShopper(),
      createShopper(),
      foreignProduct(undefined, 5),
      createTestVariant(testDb, { stock: 10 }),
    ]);
    const add = { items: { add: [{ variantId: variant.id, quantity: 2 }] } };
    const filled = await Promise.all([
      customer.cart.patch(add, query),
      other.cart.patch(add, query),
    ]);
    expect(filled.map(({ status }) => status)).toEqual([200, 200]);
    const own = [
      await createTestOrder(testDb, customer.buyer, "PAID"),
      await createTestOrder(testDb, customer.buyer, "CANCELLED"),
    ];
    const elsewhere = await createMerchantOrder(testDb, {
      organizationId: foreign.organizationId,
      buyer: customer.buyer,
      variantId: foreign.variantId,
    });
    const strangers = await createTestOrder(testDb, other.buyer, "PAID");

    const { data, error, response } = await customer.account.export.get();

    expect(error).toBeNull();
    expectDefined(data);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(data.account).toMatchObject({
      id: customer.customerId,
      email: customer.email,
      name: BUYER_NAME,
    });
    expect(data.sessions).toHaveLength(1);
    expect(data.orders.map(({ id }) => id).sort()).toEqual(
      own.map(({ id }) => id).sort(),
    );
    expect(data.orders).toEqual(
      own.map(() =>
        expect.objectContaining({
          buyer: { name: BUYER_NAME, email: customer.email },
        }),
      ),
    );
    expect(data.carts).toMatchObject([
      {
        storeId: spiceWorldStoreId,
        items: [
          { variantId: variant.id, quantity: 2, addedBy: null, choices: [] },
        ],
      },
    ]);

    const text = JSON.stringify(data);
    for (const secret of [
      other.email,
      other.customerId,
      strangers.id,
      elsewhere.id,
      elsewhere.customerId,
    ]) {
      expect(text).not.toContain(String(secret));
    }
    expect(text).not.toContain("password");
    expect(text).not.toContain("cs_test_");
    expect(text).not.toContain("rcs_");
  });

  test("exports the same email at another merchant apart, from that merchant's own site", async () => {
    const [customer, foreign] = await Promise.all([
      createShopper(),
      foreignProduct(undefined, 5),
    ]);
    const theirs = await createMerchantOrder(testDb, {
      organizationId: foreign.organizationId,
      buyer: customer.buyer,
      variantId: foreign.variantId,
    });
    const host = `${newBuyer().slice(0, 12)}.example.com`;
    await serveDomains(testDb, theirs.storeId, { add: [host] });
    const there = await customer.shopAt(originOf(host), theirs.storeId);
    await payOrder(theirs);

    const [here, away] = await Promise.all([
      customer.account.export.get(),
      there.account.export.get(),
    ]);
    expect(here.data?.orders).toEqual([]);
    expect(away.data?.orders.map(({ id }) => id)).toEqual([theirs.id]);
    expect(away.data?.account.id).toBe(there.customerId);
    expect(there.customerId).not.toBe(customer.customerId);
  });

  test("names what a customer chose in a pack, a variant or a stock", async () => {
    const [customer, first, second, box, bag] = await Promise.all([
      createShopper(),
      createTestVariant(testDb, { stock: 20 }),
      createTestVariant(testDb, { stock: 20 }),
      createTestStock(testDb, { onHand: 20 }),
      createTestStock(testDb, { onHand: 20 }),
    ]);
    const pack = await postPack([
      {
        quantity: 1,
        options: [{ variantId: first.id }, { variantId: second.id }],
      },
      {
        quantity: 1,
        options: [{ inventoryId: box.id }, { inventoryId: bag.id }],
      },
    ]);
    if (!("slots" in pack)) {
      throw new Error("Expected a pack");
    }
    const options = pack.slots.flatMap((slot) => slot.options);
    const chosen = options.filter(
      (option) =>
        ("variantId" in option && option.variantId === second.id) ||
        ("inventoryId" in option && option.inventoryId === bag.id),
    );
    expect(chosen).toHaveLength(2);
    const added = await customer.cart.patch(
      {
        items: {
          add: [
            {
              variantId: pack.id,
              quantity: 1,
              selections: chosen.map(({ id }) => ({
                optionId: id,
                quantity: 1,
              })),
            },
          ],
        },
      },
      query,
    );
    expect(added.error).toBeNull();

    const { data } = await customer.account.export.get();

    const [item] = data?.carts[0]?.items ?? [];
    expect(item?.choices).toHaveLength(2);
    expect(item?.choices).toEqual(
      expect.arrayContaining([
        {
          variantId: second.id,
          productName: expect.any(String),
          quantity: 1,
        },
        { variantId: null, productName: bag.name, quantity: 1 },
      ]),
    );
  });
});

describe("An order of an account that went", () => {
  test("left unpaid, it loses its buyer when it expires", async () => {
    const order = await createTestOrder(testDb, newBuyer());
    expectDefined(order.customerId);
    await emptySheetAsDeletionDoes(order.customerId);
    expect((await orderRow(order.id)).buyerName).toBe(BUYER_NAME);

    await expireOrder(order);

    expect(await orderRow(order.id)).toMatchObject(FORGOTTEN);
  });

  test("cancelled while the account is deleted, it loses its buyer, whichever commits first", async () => {
    const [cancelledFirst, deletedFirst] = await Promise.all([
      createTestOrder(testDb, newBuyer(), "PENDING", { shipping: "CANCELLED" }),
      createTestOrder(testDb, newBuyer()),
    ]);
    expectDefined(cancelledFirst.customerId);
    expectDefined(deletedFirst.customerId);
    const [early, late] = [cancelledFirst.customerId, deletedFirst.customerId];

    await runBlocked(
      testDb,
      (tx) =>
        tx
          .update(orderTable)
          .set({ status: "CANCELLED" })
          .where(eq(orderTable.id, cancelledFirst.id)),
      () => emptySheetAsDeletionDoes(early),
      () => Promise.resolve(),
    );
    await runBlocked(
      testDb,
      (tx) =>
        tx
          .update(customerTable)
          .set({ email: null, name: null, emailVerifiedAt: null })
          .where(eq(customerTable.id, late)),
      () => expireOrder(deletedFirst),
      () => Promise.resolve(),
    );

    expect(await orderRow(cancelledFirst.id)).toMatchObject(FORGOTTEN);
    expect(await orderRow(deletedFirst.id)).toMatchObject(FORGOTTEN);
  });
});
