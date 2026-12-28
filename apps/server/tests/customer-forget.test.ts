import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { deployment } from "@rechop/server/lib/env";
import { customerRouter } from "@rechop/server/modules/customers";
import { ordersRouter } from "@rechop/server/modules/orders";
import { sweepAccounts } from "@rechop/server/modules/orders/sweep";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { eq, sql } from "drizzle-orm";
import { log } from "evlog";

import {
  customerCodeTable,
  customerSessionTable,
  customerTable,
  userTable,
} from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { sentEmails } from "./utils/auth-services";
import { customerEmail, heldOn, visitorOn } from "./utils/customers";
import { guestAt, inFrench, orderRow, proveSite } from "./utils/guests";
import {
  createMember,
  createSession,
  createTestVariant,
  delivery,
  enableTwoFactor,
  expectDefined,
  expectNoDrift,
  mockStripe,
  payOrder,
  termsIdOf,
} from "./utils/helper";

const logged = spyOn(log, "info");
afterAll(() => logged.mockRestore());

const site = await proveSite();
const { cookie: owner, userId: ownerId } = await createSession(testDb);
const merchant = treaty(customerRouter, { headers: { cookie: owner } });
const orders = treaty(ordersRouter, { headers: { cookie: owner } });

const deletionsOf = (customerId: string) =>
  logged.mock.calls.filter(
    ([entry]) =>
      typeof entry === "object" &&
      entry !== null &&
      "customerId" in entry &&
      entry.customerId === customerId,
  );

const oneOf = ({ id }: { id: string }) => [{ quantity: 1, variantId: id }];

const sheet = async (id: string) => {
  const [row] = await testDb.db
    .select()
    .from(customerTable)
    .where(eq(customerTable.id, id));
  expectDefined(row);
  return row;
};

const noticeTo = async (customerId: string) => {
  await Bun.sleep(50);
  return sentEmails.find(
    ({ key }) => key === `${deployment}/customer-forgotten/${customerId}`,
  );
};

const joinAsMember = async () => {
  const { userId, cookie } = await createSession(testDb, "customer");
  await auth.api.addMember({
    body: { userId, organizationId: testDb.shopOrganizationId, role: "member" },
  });
  await enableTwoFactor(testDb, userId);
  await auth.api.setActiveOrganization({
    body: { organizationId: testDb.shopOrganizationId },
    headers: new Headers({ cookie }),
  });
  return treaty(customerRouter, { headers: { cookie } });
};

describe.concurrent("Forgetting a customer", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test("erases an account at once, keeps its paid orders, and tells the customer", async () => {
    const variant = await createTestVariant(testDb);
    const visitor = visitorOn(site.origin);
    const { customer, email } = await visitor.signUp();
    const body = {
      ...site.pages,
      delivery,
      termsId: await termsIdOf(spiceWorldStoreId),
      items: oneOf(variant),
    };
    const abandoned = await visitor.checkout.post(body, inFrench);
    const paid = await visitor.checkout.post(body, inFrench);
    expectDefined(abandoned.data);
    expectDefined(paid.data);
    const unpaid = await merchant
      .customers({ id: customer.id })
      .delete({ email });
    expect(unpaid.status).toBe(409);
    expect(unpaid.error?.value).toMatchObject({
      code: "CUSTOMER_ORDER_AWAITING_PAYMENT",
      orders: [(await orderRow(paid.data.order.id)).number],
    });
    expect((await sheet(customer.id)).email).toBe(email);
    await payOrder(paid.data.order);
    await visitor.askCode(email, "deletion");

    const read = await merchant.customers({ id: customer.id }).get();
    expect(read.data).toMatchObject({
      email,
      name: "Camille Durand",
      ordersCount: 1,
      account: { password: true, google: false },
      forgettable: true,
    });
    expect(read.data?.account?.since).toBeInstanceOf(Date);

    const mistyped = await merchant
      .customers({ id: customer.id })
      .delete({ email: `other-${email}` });
    expect(mistyped.status).toBe(422);
    expect(mistyped.error?.value).toMatchObject({
      code: "CUSTOMER_EMAIL_MISMATCH",
    });
    expect((await sheet(customer.id)).email).toBe(email);

    const forgotten = await merchant
      .customers({ id: customer.id })
      .delete({ email: ` ${email.toUpperCase()} ` });
    expect(forgotten.error).toBeNull();
    expect(forgotten.data).toEqual({ id: customer.id, notified: true });
    expect(deletionsOf(customer.id)).toEqual([
      [{ action: "customer_deleted", customerId: customer.id, by: ownerId }],
    ]);
    expect(JSON.stringify(logged.mock.calls)).not.toContain(email);

    expect(await sheet(customer.id)).toMatchObject({
      email: null,
      emailVerifiedAt: null,
      name: null,
      userId: null,
    });
    expect(await heldOn(customer.id, email)).toEqual({
      logins: 0,
      sessions: 0,
      codes: 0,
    });
    expect((await visitor.account.get()).status).toBe(401);
    expect(await orderRow(paid.data.order.id)).toMatchObject({
      buyerEmail: email,
      buyerName: "Camille Durand",
      customerId: customer.id,
      status: "PAID",
    });
    expect(await orderRow(abandoned.data.order.id)).toMatchObject({
      buyerEmail: "",
      buyerName: "",
      shippingAddress: null,
      status: "CANCELLED",
    });
    expect(await noticeTo(customer.id)).toMatchObject({
      subject: "Spice World - Vos données ont été effacées",
      to: email,
    });

    const after = await merchant.customers({ id: customer.id }).get();
    expect(after.data).toMatchObject({
      email: null,
      name: null,
      ordersCount: 1,
      account: null,
      forgettable: false,
    });
    const searched = await merchant.customers.get({ query: { search: email } });
    expect(searched.data).toEqual([]);
    const again = await merchant
      .customers({ id: customer.id })
      .delete({ email });
    expect(again.status).toBe(409);
    expect(again.error?.value).toMatchObject({
      code: "CUSTOMER_ALREADY_FORGOTTEN",
    });

    const returning = visitorOn(site.origin);
    const back = await returning.enterByCode(email);
    expect(back.customer.id).not.toBe(customer.id);
    expect((await returning.orders.get({ query: {} })).data).toEqual([]);
    await expectNoDrift(testDb);
  });

  test("erases a guest who only paid, once the order its email still awaits is cancelled", async () => {
    const variant = await createTestVariant(testDb, { stock: 10 });
    const email = customerEmail();
    const bought = await guestAt().order({ email, items: oneOf(variant) });
    await payOrder(bought);
    const waiting = await guestAt().order({
      email: email.toUpperCase(),
      items: oneOf(variant),
    });
    const { customerId } = await orderRow(bought.id);
    expectDefined(customerId);
    const read = await merchant.customers({ id: customerId }).get();
    expect(read.data).toMatchObject({
      email,
      account: null,
      forgettable: true,
    });

    const refused = await merchant
      .customers({ id: customerId })
      .delete({ email });
    expect(refused.status).toBe(409);
    expect(refused.error?.value).toMatchObject({
      code: "CUSTOMER_ORDER_AWAITING_PAYMENT",
      orders: [(await orderRow(waiting.id)).number],
    });
    expect((await sheet(customerId)).email).toBe(email);

    const cancelled = await orders
      .orders({ id: waiting.id })
      .status.patch({ status: "CANCELLED" });
    expect(cancelled.data).toMatchObject({ status: "CANCELLED" });
    const forgotten = await merchant
      .customers({ id: customerId })
      .delete({ email });
    expect(forgotten.data).toEqual({ id: customerId, notified: true });
    expect((await sheet(customerId)).email).toBeNull();
    expect(await orderRow(bought.id)).toMatchObject({
      buyerEmail: email,
      customerId,
    });
    expect(await orderRow(waiting.id)).toMatchObject({
      buyerEmail: "",
      buyerName: "",
      shippingAddress: null,
    });
    expect(await noticeTo(customerId)).toMatchObject({ to: email });
    await expectNoDrift(testDb);
  });

  test("is refused to a member who is not an owner, to an API key and to another merchant", async () => {
    const visitor = visitorOn(site.origin);
    const { customer, email } = await visitor.signUp();
    const member = await joinAsMember();
    const { data: key } = await treaty(organizationRouter, {
      headers: { cookie: owner },
    }).organization["api-keys"].post({
      name: "agent",
      scopes: ["mcp:write"],
      expiresInDays: 30,
    });
    expectDefined(key);
    const agent = treaty(customerRouter, {
      headers: { "x-api-key": key.key },
    });
    const other = await createMember(testDb);
    const stranger = treaty(customerRouter, {
      headers: { cookie: other.cookie },
    });

    const byMember = await member.customers({ id: customer.id }).delete({
      email,
    });
    expect(byMember.status).toBe(403);
    expect(byMember.error?.value).toMatchObject({
      code: "CUSTOMER_OWNER_REQUIRED",
    });
    expect(
      (await member.customers({ id: customer.id }).get()).data?.email,
    ).toBe(email);
    const byKey = await agent.customers({ id: customer.id }).delete({ email });
    expect(byKey.status).toBe(401);
    expect((await agent.customers({ id: customer.id }).get()).status).toBe(200);
    const byStranger = await stranger
      .customers({ id: customer.id })
      .delete({ email });
    expect(byStranger.status).toBe(404);
    expect(byStranger.error?.value).toMatchObject({
      code: "CUSTOMER_NOT_FOUND",
    });

    expect(await sheet(customer.id)).toMatchObject({
      email,
      name: "Camille Durand",
    });
    expect((await visitor.account.get()).status).toBe(200);
    expect(await noticeTo(customer.id)).toBeUndefined();
  });

  test("never takes the sheet of a Rechop account, which its owner deletes", async () => {
    const [user] = await testDb.db
      .insert(userTable)
      .values({
        id: crypto.randomUUID(),
        name: "Compte Rechop",
        email: customerEmail(),
      })
      .returning();
    expectDefined(user);
    const [own] = await testDb.db
      .insert(customerTable)
      .values({
        id: Bun.randomUUIDv7(),
        userId: user.id,
        organizationId: testDb.shopOrganizationId,
      })
      .returning();
    expectDefined(own);
    const read = await merchant.customers({ id: own.id }).get();
    expect(read.data).toMatchObject({
      email: user.email,
      account: null,
      forgettable: false,
    });
    const refused = await merchant
      .customers({ id: own.id })
      .delete({ email: user.email });
    expect(refused.status).toBe(409);
    expect(refused.error?.value).toMatchObject({
      code: "CUSTOMER_HAS_OWN_ACCOUNT",
    });
    expect((await sheet(own.id)).userId).toBe(user.id);
  });
});

test("the sweep drops the codes and the sessions that expired, and only those", async () => {
  const visitor = visitorOn(site.origin);
  const { customer, email } = await visitor.signUp();
  const stale = visitorOn(site.origin);
  await stale.enterByCode(email);
  await visitor.askCode(email);
  await visitor.askCode(email);
  const [aged] = await testDb.db
    .update(customerSessionTable)
    .set({ lastSeenAt: sql`now() - interval '31 days'` })
    .where(
      sql`${customerSessionTable.id} = (select id from ${customerSessionTable} where ${customerSessionTable.customerId} = ${customer.id} order by ${customerSessionTable.createdAt} desc limit 1)`,
    )
    .returning({ id: customerSessionTable.id });
  expectDefined(aged);
  const expired = await testDb.db
    .update(customerCodeTable)
    .set({ expiresAt: sql`now() - interval '1 minute'` })
    .where(eq(customerCodeTable.email, email))
    .returning({ id: customerCodeTable.id });
  expect(expired.length).toBeGreaterThan(0);
  await visitor.askCode(email);
  const before = await heldOn(customer.id, email);

  await sweepAccounts();

  expect(await heldOn(customer.id, email)).toEqual({
    ...before,
    sessions: before.sessions - 1,
    codes: 1,
  });
  expect((await visitor.account.get()).status).toBe(200);
  expect((await stale.account.get()).status).toBe(401);
});
