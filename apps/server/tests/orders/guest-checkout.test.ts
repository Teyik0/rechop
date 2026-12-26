import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { deployment } from "@rechop/server/lib/env";
import { customerRouter } from "@rechop/server/modules/customers";
import { discountRouter } from "@rechop/server/modules/discounts";
import { ordersRouter } from "@rechop/server/modules/orders";
import { storeRouter } from "@rechop/server/modules/stores";
import { withdrawalRouter } from "@rechop/server/modules/withdrawals";
import { eq } from "drizzle-orm";

import {
  customerTable,
  orderTable,
  storeDomainTable,
  storeSiteTable,
  userTable,
} from "../../drizzle/schema";
import { spiceWorldStoreId, testDb } from "../setup";
import { sentEmails, unreachable } from "../utils/auth-services";
import { foreignProduct } from "../utils/foreign";
import {
  guestAt,
  guestEmail,
  guestSheets,
  inFrench,
  orderRow,
  proveSite,
} from "../utils/guests";
import {
  bothWaiting,
  createSession,
  createSessionCookie,
  createShopper,
  createTestOrder,
  createTestUser,
  createTestVariant,
  delivery,
  deliveryTo,
  expectDefined,
  expectNoDrift,
  expireOrder,
  mockStripe,
  named,
  openPayments,
  payOrder,
  randomLowerString,
  runBlocked,
  sessionEvent,
  sessionOf,
  shopPages,
  stockOf,
  verifyEmail,
} from "../utils/helper";
import { serveDomains } from "../utils/stores";

const member = { headers: { cookie: await createSessionCookie(testDb) } };
const { orders } = treaty(ordersRouter, member);
const { customers } = treaty(customerRouter, member);
const { discounts } = treaty(discountRouter, member);
const { stores } = treaty(storeRouter, member);

const PAGES = ["returnUrl", "cancelUrl", "withdrawalUrl"] as const;
const LINK = /\/URI \((?<href>[^)]*)\)/u;

const oneOf = ({ id }: { id: string }, quantity = 1) => [
  { quantity, variantId: id },
];

const confirmationOf = (orderId: string) =>
  sentEmails.findLast(
    ({ key }) => key === `${deployment}/order-confirmed/${orderId}`,
  );

const sellingMerchant = async () => {
  const merchant = await foreignProduct(`cumin ${randomLowerString(8)}`, 5);
  await openPayments(testDb, merchant);
  return merchant;
};

const unverified = async (email: string) => {
  const id = await createTestUser(testDb);
  await testDb.db.update(userTable).set({ email }).where(eq(userTable.id, id));
  return id;
};

const ordersOf = (email: string) =>
  testDb.db
    .select({ id: orderTable.id, status: orderTable.status })
    .from(orderTable)
    .where(eq(orderTable.buyerEmail, email));

const sheetsOf = (userId: string) =>
  testDb.db
    .select()
    .from(customerTable)
    .where(eq(customerTable.userId, userId));

describe.concurrent("Guest checkout", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  const sessionFor = (email: string) =>
    stripe.create.mock.calls.findLast(
      ([params]) => params?.customer_email === email,
    )?.[0];

  test("sells from a merchant's own site and opens the sheet once paid", async () => {
    const [variant, site] = await Promise.all([
      createTestVariant(testDb),
      proveSite(),
    ]);
    const email = guestEmail();
    const guest = guestAt(spiceWorldStoreId, { origin: site.origin });
    const order = await guest.order({
      ...site.pages,
      email: email.toUpperCase(),
      items: oneOf(variant),
    });
    expect(sessionFor(email)).toMatchObject({
      success_url: `${site.pages.returnUrl}?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: site.pages.cancelUrl,
    });
    expect(await orderRow(order.id)).toMatchObject({
      buyerEmail: email,
      buyerName: "Camille Durand",
      customerId: null,
      placedBy: null,
      status: "PENDING",
    });
    expect(await guestSheets(email)).toEqual([]);
    const waiting = await orders({ id: order.id }).get();
    expect(waiting.data?.customer).toEqual({
      id: null,
      name: "Camille Durand",
      email,
    });

    await payOrder(order);
    const [sheet, ...others] = await guestSheets(email);
    expectDefined(sheet);
    expect(others).toEqual([]);
    expect(sheet.userId).toBeNull();
    expect(await orderRow(order.id)).toMatchObject({
      customerId: sheet.id,
      status: "PAID",
    });

    const again = await guest.order({
      ...site.pages,
      email,
      items: oneOf(variant),
    });
    await payOrder(again);
    const [listed, byEmail, found] = await Promise.all([
      customers.get({ query: { search: email } }),
      customers({ id: sheet.id }).get(),
      orders.get({ query: { customerId: sheet.id } }),
    ]);
    expect(listed.data).toMatchObject([
      { id: sheet.id, email, name: null, ordersCount: 2 },
    ]);
    expect(byEmail.data).toMatchObject({ id: sheet.id, email });
    expect(found.data).toHaveLength(2);
    await expectNoDrift(testDb);
  });

  test("tells the return page the order number and nothing about the buyer", async () => {
    const variant = await createTestVariant(testDb);
    const guest = guestAt();
    const order = await guest.order({ items: oneOf(variant) });
    const sessionId = await sessionOf(testDb, order.id);
    await payOrder(order);
    const { data } = await guest.checkout.return.post({ sessionId });
    expect(data).toEqual({
      orderId: order.id,
      orderNumber: order.number,
      status: "PAID",
      deliveryMethod: "HOME",
      pickupAt: null,
      timeZone: null,
    });
  });

  test("asks who buys when there is neither an account nor a guest", async () => {
    const { error } = await guestAt().checkout.post(
      { ...shopPages, delivery, termsId: Bun.randomUUIDv7() },
      inFrench,
    );
    expect(error).toMatchObject({
      status: 401,
      value: { code: "BUYER_REQUIRED" },
    });
  });

  test("answers the same for a known and an unknown email, and leaves the customer's own order alone", async () => {
    const [variant, shopper] = await Promise.all([
      createTestVariant(testDb),
      createShopper(testDb),
    ]);
    const own = await shopper.order({ items: oneOf(variant), delivery });
    expectDefined(own.data);
    const [user] = await testDb.db
      .select({ email: userTable.email })
      .from(userTable)
      .where(eq(userTable.id, shopper.userId));
    expectDefined(user);
    const stranger = guestEmail();
    const [known, unknown] = await Promise.all([
      guestAt().ask({ email: user.email, items: oneOf(variant) }),
      guestAt().ask({ email: stranger, items: oneOf(variant) }),
    ]);
    expect([known.status, unknown.status]).toEqual([201, 201]);
    expectDefined(known.data);
    expectDefined(unknown.data);
    expect(Object.keys(known.data.order)).toEqual(
      Object.keys(unknown.data.order),
    );
    expect(await guestSheets(user.email)).toEqual([]);
    expect(await guestSheets(stranger)).toEqual([]);
    expect(await orderRow(own.data.order.id)).toMatchObject({
      status: "PENDING",
    });
    expect((await orderRow(known.data.order.id)).customerId).toBeNull();

    await payOrder(own.data.order);
    await payOrder(known.data.order);
    const [sheet] = await sheetsOf(shopper.userId);
    expectDefined(sheet);
    expect((await orderRow(known.data.order.id)).customerId).toBe(sheet.id);
    expect(await guestSheets(user.email)).toEqual([]);
  });

  test("forgets who abandoned an order and frees its stock", async () => {
    const variant = await createTestVariant(testDb, { stock: 1 });
    const email = guestEmail();
    const order = await guestAt().order({ email, items: oneOf(variant) });
    expect(await stockOf(testDb, variant.id)).toBe(0);
    await expireOrder(order);
    expect(await orderRow(order.id)).toMatchObject({
      buyerEmail: "",
      buyerName: "",
      customerId: null,
      shippingAddress: null,
      status: "CANCELLED",
    });
    expect(await guestSheets(email)).toEqual([]);
    expect(await stockOf(testDb, variant.id)).toBe(1);
    await expectNoDrift(testDb);
  });

  test("refuses another merchant's variant like an unknown one", async () => {
    const { variantId } = await foreignProduct();
    const answers = await Promise.all(
      [variantId, Bun.randomUUIDv7()].map((id) =>
        guestAt().ask({ items: oneOf({ id }) }),
      ),
    );
    expect(answers.map(({ error }) => error)).toMatchObject([
      { status: 409, value: { code: "VARIANT_NOT_AVAILABLE" } },
      { status: 409, value: { code: "VARIANT_NOT_AVAILABLE" } },
    ]);
  });

  describe.concurrent("The three pages", () => {
    const refusals: {
      address: (home: { host: string }) => Promise<string> | string;
      name: string;
    }[] = [
      { name: "a stranger", address: () => "https://pirate.example" },
      {
        name: "a user name that looks like the site",
        address: ({ host }) => `https://${host}@pirate.example`,
      },
      {
        name: "a login on the site itself",
        address: ({ host }) => `https://user:pass@${host}/thanks`,
      },
      { name: "no scheme", address: () => "//pirate.example" },
      { name: "a script", address: () => "javascript:alert(1)" },
      {
        name: "a subdomain not proven",
        address: ({ host }) => `https://www.${host}/thanks`,
      },
      {
        name: "http on a proven site",
        address: ({ host }) => `http://${host}/thanks`,
      },
      {
        name: "another port of a proven site",
        address: ({ host }) => `https://${host}:8443/thanks`,
      },
      {
        name: "a page held in memory by the store's own shop",
        address: () => `blob:${new URL(shopPages.returnUrl).origin}/thanks`,
      },
      {
        name: "a host that starts like localhost",
        address: () => "http://localhost.pirate.example",
      },
      {
        name: "a site proven for another store",
        address: async () => {
          const { organizationId, storeId } = await foreignProduct();
          const { origin } = await proveSite({ organizationId, storeId });
          return `${origin}/thanks`;
        },
      },
      {
        name: "a site claimed but not proven",
        address: async () => {
          const { host, origin } = await proveSite();
          await testDb.db
            .update(storeSiteTable)
            .set({ verifiedAt: null })
            .where(eq(storeSiteTable.host, host));
          return `${origin}/thanks`;
        },
      },
      {
        name: "a site just removed",
        address: async () => {
          const shop = await stores.post({
            name: "Removed",
            handle: `shop-${randomLowerString(10)}`,
            locales: ["fr"],
            defaultLocale: "fr",
            currency: "EUR",
            shipping: [],
            prices: { shareWith: spiceWorldStoreId },
          });
          expectDefined(shop.data);
          const { host, origin } = await proveSite({ storeId: shop.data.id });
          const { error } = await stores({ storeId: shop.data.id }).patch(
            { sites: { remove: [host] } },
            { headers: { "x-version": shop.data.version } },
          );
          expect(error).toBeNull();
          return `${origin}/thanks`;
        },
      },
    ];

    test.each(
      PAGES.flatMap((field) => refusals.map((one) => ({ field, ...one }))),
    )("$field refuses $name", async ({ address, field }) => {
      const [home, variant] = await Promise.all([
        proveSite(),
        createTestVariant(testDb),
      ]);
      const email = guestEmail();
      const { error } = await guestAt().ask({
        ...home.pages,
        email,
        items: oneOf(variant),
        [field]: await address(home),
      });
      expect(error).toMatchObject({
        status: 422,
        value: { code: "RETURN_URL_NOT_ALLOWED", field },
      });
      expect(sessionFor(email)).toBeUndefined();
    });

    test("refuses pages of another site than the one that asks", async () => {
      const [home, other, variant] = await Promise.all([
        proveSite(),
        proveSite(),
        createTestVariant(testDb),
      ]);
      const guest = guestAt(spiceWorldStoreId, { origin: home.origin });
      const answers = await Promise.all(
        PAGES.map((field) =>
          guest.ask({
            ...home.pages,
            items: oneOf(variant),
            [field]: other.pages[field],
          }),
        ),
      );
      expect(answers.map(({ error }) => error?.value)).toMatchObject(
        PAGES.map((field) => ({ code: "RETURN_URL_NOT_ALLOWED", field })),
      );
    });

    test("accepts localhost while the site is being built", async () => {
      const variant = await createTestVariant(testDb);
      const email = guestEmail();
      const site = "http://localhost:5173/fr?from=stripe";
      await guestAt(spiceWorldStoreId, {
        origin: "http://localhost:5173",
      }).order({
        returnUrl: `${site}&session_id=cs_test_earlier`,
        cancelUrl: site,
        withdrawalUrl: site,
        email,
        items: oneOf(variant),
      });
      expect(sessionFor(email)?.success_url).toBe(
        `${site}&session_id={CHECKOUT_SESSION_ID}`,
      );
    });
  });

  describe.concurrent("An order replaced", () => {
    test("gives its last unit back to the same guest, in the quote and the order", async () => {
      const variant = await createTestVariant(testDb, { stock: 1 });
      const items = oneOf(variant);
      const guest = guestAt();
      const first = await guest.order({ items });
      const [blocked, free] = await Promise.all([
        guest.cart.quote.post({ items }, inFrench),
        guest.cart.quote.post({ items, replaces: first.id }, inFrench),
      ]);
      expect(blocked.data?.lines).toMatchObject([
        { issue: "INSUFFICIENT_STOCK" },
      ]);
      expect(free.data).toMatchObject({
        blockedBy: null,
        lines: [{ issue: null }],
      });
      const refused = await guest.ask({ items });
      expect(refused.error?.value).toMatchObject({
        code: "INSUFFICIENT_STOCK",
      });
      const second = await guest.order({ items, replaces: first.id });
      expect(await orderRow(first.id)).toMatchObject({
        status: "CANCELLED",
        buyerEmail: "",
      });
      expect(await orderRow(second.id)).toMatchObject({ status: "PENDING" });
      const third = await guest.order({ items, replaces: first.id });
      expect(await orderRow(second.id)).toMatchObject({ status: "CANCELLED" });
      expect(await orderRow(third.id)).toMatchObject({ status: "PENDING" });

      await payOrder(third);
      const late = await guest.ask({ items, replaces: first.id });
      expect(late.error).toMatchObject({
        status: 409,
        value: { code: "ORDER_NOT_REPLACEABLE" },
      });
      await expectNoDrift(testDb);
    });

    test("is never one paid, nor one of an account", async () => {
      const variant = await createTestVariant(testDb);
      const items = oneOf(variant);
      const guest = guestAt();
      const shopper = await createShopper(testDb);
      const [paid, own] = await Promise.all([
        guest.order({ items }),
        shopper.order({ items, delivery }),
      ]);
      expectDefined(own.data);
      await payOrder(paid);
      const answers = await Promise.all(
        [paid.id, own.data.order.id].map((replaces) =>
          guest.ask({ items, replaces }),
        ),
      );
      expect(answers.map(({ error }) => error)).toMatchObject([
        { status: 409, value: { code: "ORDER_NOT_REPLACEABLE" } },
        { status: 409, value: { code: "ORDER_NOT_REPLACEABLE" } },
      ]);
      expect((await orderRow(paid.id)).status).toBe("PAID");
      expect((await orderRow(own.data.order.id)).status).toBe("PENDING");
    });

    test("is never another merchant's", async () => {
      const merchant = await sellingMerchant();
      const theirs = await guestAt(merchant.storeId).order({
        items: oneOf({ id: merchant.variantId }),
      });
      const variant = await createTestVariant(testDb);
      const placed = await guestAt().ask({
        items: oneOf(variant),
        replaces: theirs.id,
      });
      expect(placed.error).toBeNull();
      expect(await orderRow(theirs.id)).toMatchObject({
        status: "PENDING",
        buyerName: "Camille Durand",
      });
    });
  });

  describe.concurrent("An order Stripe did not let go of", () => {
    test("keeps its place: a new one never stands beside it", async () => {
      const variant = await createTestVariant(testDb, { stock: 1 });
      const items = oneOf(variant);
      const guest = guestAt();
      const first = await guest.order({ items });
      const session = await sessionOf(testDb, first.id);
      stripe.beforeExpire.set(session, () =>
        Promise.reject(new Error("Stripe is down")),
      );
      const email = guestEmail();
      const refused = await guest.ask({ email, items, replaces: first.id });
      expect(refused.error).toMatchObject({
        status: 409,
        value: { code: "CHECKOUT_IN_PROGRESS" },
      });
      expect((await orderRow(first.id)).status).toBe("PENDING");
      expect(await ordersOf(email)).toEqual([]);

      stripe.beforeExpire.delete(session);
      const second = await guest.order({ email, items, replaces: first.id });
      expect((await orderRow(first.id)).status).toBe("CANCELLED");
      expect((await orderRow(second.id)).status).toBe("PENDING");
      await expectNoDrift(testDb);
    });

    test("is replaced once by two checkouts sent together", async () => {
      const variant = await createTestVariant(testDb);
      const items = oneOf(variant);
      const guest = guestAt();
      const first = await guest.order({ items });
      const both = Promise.withResolvers<void>();
      let arrived = 0;
      stripe.beforeExpire.set(await sessionOf(testDb, first.id), async () => {
        arrived += 1;
        if (arrived === 2) {
          both.resolve();
        }
        await both.promise;
      });
      const email = guestEmail();
      const answers = await Promise.all(
        [1, 2].map(() => guest.ask({ email, items, replaces: first.id })),
      );
      expect(answers.map(({ status }) => status).toSorted()).toEqual([
        201, 409,
      ]);
      expect(answers.find(({ error }) => error)?.error?.value).toMatchObject({
        code: "CHECKOUT_IN_PROGRESS",
      });
      expect(await ordersOf(email)).toMatchObject([{ status: "PENDING" }]);
      expect((await orderRow(first.id)).status).toBe("CANCELLED");

      const again = await guest.order({ email, items, replaces: first.id });
      const placed = await ordersOf(email);
      expect(placed.map(({ status }) => status)).toEqual(["PENDING"]);
      expect(placed).toMatchObject([{ id: again.id }]);
      await expectNoDrift(testDb);
    });

    test("does not hold back the next one once its event cancelled it", async () => {
      const variant = await createTestVariant(testDb);
      const items = oneOf(variant);
      const guest = guestAt();
      const first = await guest.order({ items });
      stripe.beforeExpire.set(await sessionOf(testDb, first.id), () =>
        expireOrder(first),
      );
      const second = await guest.order({ items, replaces: first.id });
      expect((await orderRow(first.id)).status).toBe("CANCELLED");
      expect((await orderRow(second.id)).status).toBe("PENDING");
      await expectNoDrift(testDb);
    });
  });

  test("an order placed with someone's email never changes where theirs ship", async () => {
    const variant = await createTestVariant(testDb);
    const items = [{ quantity: 1, variantId: variant.id }];
    const shopper = await createShopper(testDb);
    const [account] = await testDb.db
      .select({ email: userTable.email })
      .from(userTable)
      .where(eq(userTable.id, shopper.userId));
    expectDefined(account);
    const theirs = await guestAt().order({
      email: account.email,
      items,
      delivery: deliveryTo({ line1: "1 rue de l'Inconnu" }),
    });
    await payOrder(theirs);
    const [all, own] = await Promise.all([
      shopper.orders.get({ query: { delivery: ["HOME"] } }),
      shopper.orders.get({ query: { delivery: ["HOME"], guest: false } }),
    ]);
    expect(all.data).toMatchObject([{ id: theirs.id }]);
    expect(own.data).toEqual([]);
    const unaddressed = await shopper.order({ items });
    expect(unaddressed.error?.value).toMatchObject({
      code: "SHIPPING_ADDRESS_REQUIRED",
    });
  });

  test.each(["thibault@gmail", "thibault@gmail.c", "thibault"])(
    "refuses %s before Stripe does",
    async (email) => {
      const variant = await createTestVariant(testDb);
      const { status } = await guestAt().ask({ email, items: oneOf(variant) });
      expect(status).toBe(422);
      expect(sessionFor(email)).toBeUndefined();
    },
  );

  describe.concurrent("The account opened with the same email", () => {
    test("finds the orders of every merchant once its email is proven, never before", async () => {
      const merchant = await sellingMerchant();
      const variant = await createTestVariant(testDb);
      const email = guestEmail();
      const [here, there] = await Promise.all([
        guestAt().order({ email, items: oneOf(variant) }),
        guestAt(merchant.storeId).order({
          email,
          items: oneOf({ id: merchant.variantId }),
        }),
      ]);
      await payOrder(here);
      await payOrder(there);
      const userId = await unverified(email);
      expect(await guestSheets(email)).toHaveLength(2);
      expect(await sheetsOf(userId)).toEqual([]);

      await verifyEmail(testDb, userId);
      expect(await guestSheets(email)).toEqual([]);
      const sheets = await sheetsOf(userId);
      expect(
        sheets.map(({ organizationId }) => organizationId).toSorted(),
      ).toEqual(
        [testDb.shopOrganizationId, merchant.organizationId].toSorted(),
      );
      expect(sheets.map(({ id }) => id)).toContain(
        (await orderRow(here.id)).customerId as string,
      );
      const { data } = await customers.get({ query: { search: email } });
      expect(data).toMatchObject([
        { email, name: "Test User", ordersCount: 1 },
      ]);
    });

    test("keeps one sheet when it already had its own", async () => {
      const variant = await createTestVariant(testDb);
      const email = guestEmail();
      const order = await guestAt().order({ email, items: oneOf(variant) });
      await payOrder(order);
      const [guest] = await guestSheets(email);
      expectDefined(guest);
      const { userId } = await createSession(testDb, "customer");
      const own = await createTestOrder(testDb, userId, "PAID");
      await testDb.db
        .update(userTable)
        .set({ email })
        .where(eq(userTable.id, userId));
      expect(await guestSheets(email)).toEqual([]);
      expect(await sheetsOf(userId)).toMatchObject([
        { id: own.customerId, createdAt: guest.createdAt },
      ]);
      expect((await orderRow(order.id)).customerId).toBe(own.customerId);
    });

    test("an email proven during a payment waits for it, then takes its sheet", async () => {
      const variant = await createTestVariant(testDb);
      const email = guestEmail();
      const order = await guestAt().order({ email, items: oneOf(variant) });
      const userId = await unverified(email);
      const { organizationId } = await orderRow(order.id);
      const proven = Promise.withResolvers<void>();
      await runBlocked(
        testDb,
        (tx) =>
          tx
            .insert(customerTable)
            .values({ id: Bun.randomUUIDv7(), email, organizationId }),
        () => payOrder(order),
        async (tx) => {
          proven.resolve(verifyEmail(testDb, userId));
          await bothWaiting(testDb)(tx);
          await tx.delete(customerTable).where(eq(customerTable.email, email));
        },
      );
      await proven.promise;
      expect(await guestSheets(email)).toEqual([]);
      expect(await sheetsOf(userId)).toMatchObject([
        { id: (await orderRow(order.id)).customerId },
      ]);
    });

    test("an account that fills its first cart while its email changes keeps one sheet", async () => {
      const variant = await createTestVariant(testDb);
      const email = guestEmail();
      const order = await guestAt().order({ email, items: oneOf(variant) });
      await payOrder(order);
      const shopper = await createShopper(testDb);
      const filled =
        Promise.withResolvers<Awaited<ReturnType<typeof shopper.cart.patch>>>();
      await runBlocked(
        testDb,
        (tx) =>
          tx
            .select({ id: customerTable.id })
            .from(customerTable)
            .where(eq(customerTable.email, email))
            .for("update"),
        () =>
          testDb.db.transaction((tx) =>
            tx
              .update(userTable)
              .set({ email })
              .where(eq(userTable.id, shopper.userId)),
          ),
        async (tx) => {
          filled.resolve(
            shopper.cart.patch(
              { items: { add: [{ quantity: 1, variantId: variant.id }] } },
              inFrench,
            ),
          );
          await bothWaiting(testDb)(tx);
        },
      );
      expect((await filled.promise).error).toBeNull();
      expect(await guestSheets(email)).toEqual([]);
      expect(await sheetsOf(shopper.userId)).toMatchObject([
        { id: (await orderRow(order.id)).customerId },
      ]);
    });

    test("an order paid while the email is being proven ends on the account's sheet", async () => {
      const variant = await createTestVariant(testDb, { stock: 50 });
      for (let round = 0; round < 8; round += 1) {
        const email = guestEmail();
        // biome-ignore lint/performance/noAwaitInLoops: one race at a time
        const [first, second] = await Promise.all([
          guestAt().order({ email, items: oneOf(variant) }),
          guestAt().order({ email, items: oneOf(variant) }),
        ]);
        const userId = await unverified(email);
        const [paid, paidToo] = await Promise.all([
          sessionEvent("checkout.session.completed", first),
          sessionEvent("checkout.session.completed", second),
          verifyEmail(testDb, userId),
        ]);
        expect([paid.status, paidToo.status]).toEqual([200, 200]);
        const [sheet, ...others] = await sheetsOf(userId);
        expectDefined(sheet);
        expect(others).toEqual([]);
        expect(await guestSheets(email)).toEqual([]);
        expect((await orderRow(first.id)).customerId).toBe(sheet.id);
        expect((await orderRow(second.id)).customerId).toBe(sheet.id);
      }
    });

    test("an email not proven gives no order to its account", async () => {
      const variant = await createTestVariant(testDb);
      const email = guestEmail();
      const userId = await unverified(email);
      const order = await guestAt().order({ email, items: oneOf(variant) });
      await payOrder(order);
      expect(await sheetsOf(userId)).toEqual([]);
      expect(await guestSheets(email)).toHaveLength(1);
    });
  });

  test("a code for one use per customer follows the email", async () => {
    const variant = await createTestVariant(testDb);
    const code = `G${randomLowerString(12).toUpperCase()}`;
    const { error } = await discounts.post({
      translations: named("bienvenue"),
      codes: { code },
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ORDER",
      oncePerCustomer: true,
    });
    expect(error).toBeNull();
    const email = guestEmail();
    const items = oneOf(variant);
    const quoted = await guestAt().cart.quote.post(
      { items, discountCode: code },
      inFrench,
    );
    expect(quoted.data?.discount).toMatchObject({ code, problem: null });
    const order = await guestAt().order({ email, items, discountCode: code });
    expect(order.discountAmount).toBeGreaterThan(0);
    await payOrder(order);
    const [again, other] = await Promise.all([
      guestAt().ask({ email, items, discountCode: code }),
      guestAt().ask({ items, discountCode: code }),
    ]);
    expect(again.error?.value).toMatchObject({ code: "DISCOUNT_ALREADY_USED" });
    expect(other.error).toBeNull();
    await expectNoDrift(testDb);
  });

  describe.concurrent("The withdrawal link", () => {
    test("opens the merchant's page, from the email and from its PDF, and the form takes the order", async () => {
      const [variant, site] = await Promise.all([
        createTestVariant(testDb),
        proveSite(),
      ]);
      const email = guestEmail();
      const order = await guestAt().order({
        ...site.pages,
        email,
        items: oneOf(variant),
      });
      await payOrder(order);
      const href = `${site.pages.withdrawalUrl}?order=${order.number}`;
      const sent = confirmationOf(order.id);
      expect(sent?.html).toContain(`href="${href}"`);
      expect(sent?.html).not.toContain("connect");
      const links = (sent?.attachments ?? []).map(
        ({ content }) =>
          LINK.exec(Buffer.from(content, "base64").toString("latin1"))?.groups
            ?.href,
      );
      expect(links).toContain(href);

      const declared = await treaty(withdrawalRouter)
        .stores({ storeId: spiceWorldStoreId })
        .withdrawals.post(
          { email, name: "Camille Durand", orderNumber: order.number },
          inFrench,
        );
      expect(declared.error).toBeNull();
    });

    test("is the same when the email is sent again, and goes with the site", async () => {
      const [variant, kept, removed] = await Promise.all([
        createTestVariant(testDb),
        proveSite(),
        proveSite(),
      ]);
      const place = async (site: typeof kept) => {
        const email = guestEmail();
        const order = await guestAt().order({
          ...site.pages,
          email,
          items: oneOf(variant),
        });
        unreachable.add(email);
        expect(
          (await sessionEvent("checkout.session.completed", order)).status,
        ).toBe(500);
        unreachable.delete(email);
        return order;
      };
      const [first, second] = await Promise.all([place(kept), place(removed)]);
      await testDb.db
        .delete(storeSiteTable)
        .where(eq(storeSiteTable.host, removed.host));
      for (const { id } of [first, second]) {
        // biome-ignore lint/performance/noAwaitInLoops: the emails of a merchant leave one at a time
        const { error } = await orders({ id }).emails.post();
        expect(error).toBeNull();
      }
      expect(confirmationOf(first.id)?.html).toContain(
        `${kept.pages.withdrawalUrl}?order=${first.number}`,
      );
      const without = confirmationOf(second.id);
      expect(without?.html).toContain(String(second.number));
      expect(without?.html).not.toContain(removed.host);
      for (const { content } of without?.attachments ?? []) {
        expect(Buffer.from(content, "base64").toString("latin1")).not.toContain(
          removed.host,
        );
      }
    });

    test("a storefront of Rechop shows the terms on the payment page, a merchant's site keeps its own", async () => {
      const host = `shop-${randomLowerString(10)}.example.com`;
      await serveDomains(testDb, spiceWorldStoreId, { add: [host] });
      const [variant, site] = await Promise.all([
        createTestVariant(testDb),
        proveSite(),
      ]);
      const [served, own] = [guestEmail(), guestEmail()];
      await guestAt().order({
        returnUrl: `https://${host}/fr/checkout/success`,
        cancelUrl: `https://${host}/fr/cart`,
        withdrawalUrl: `https://${host}/fr/withdrawal`,
        email: served,
        items: oneOf(variant),
      });
      await guestAt().order({
        ...site.pages,
        email: own,
        items: oneOf(variant),
      });
      expect(JSON.stringify(sessionFor(served)?.custom_text)).toContain(host);
      expect(JSON.stringify(sessionFor(own)?.custom_text)).not.toContain(
        "https://",
      );
      await testDb.db
        .delete(storeDomainTable)
        .where(eq(storeDomainTable.host, host));
    });
  });
});
