import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";
import { legalRouter } from "@rechop/server/modules/legal";
import { rereadSubscriptions } from "@rechop/server/modules/orders/sweep";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { subscriptionRouter } from "@rechop/server/modules/subscriptions";
import type { PAID_PLANS } from "@rechop/server/modules/subscriptions/constants";
import type Stripe from "stripe";

import { testDb } from "./setup";
import {
  business,
  createMember,
  createSession,
  enableTwoFactor,
  expectDefined,
  mockStripe,
  sendBillingEvent,
} from "./utils/helper";
import { inDays } from "./utils/stripe-billing";

type PaidPlan = (typeof PAID_PLANS)[number];

const FREE = {
  plan: "FREE",
  status: "INACTIVE",
  periodEnd: null,
  cancelsAt: null,
  nextPlan: null,
  billed: false,
  usage: {
    stores: { used: 0, max: 1 },
    products: { used: 0, max: 100 },
    messages: { used: 0, max: 20 },
  },
} as const;

const apiOf = (cookie: string) =>
  treaty(subscriptionRouter, { headers: { cookie } }).subscription;

const merchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  return { cookie, organizationId, subscription: apiOf(cookie) };
};

const identify = async (cookie: string, version = 0, legalName?: string) => {
  const { error } = await treaty(legalRouter, {
    headers: { cookie },
  }).seller.put(
    { ...business, ...(legalName && { legalName }) },
    { headers: { "x-version": version } },
  );
  expect(error).toBeNull();
};

const joinTeam = async (organizationId: string, role: "owner" | "member") => {
  const { auth } = await import("@rechop/server/plugins/auth.plugin");
  const { userId, cookie } = await createSession(testDb, "customer");
  await auth.api.addMember({ body: { userId, organizationId, role } });
  await enableTwoFactor(testDb, userId);
  await auth.api.setActiveOrganization({
    body: { organizationId },
    headers: new Headers({ cookie }),
  });
  return { subscription: apiOf(cookie) };
};

const rowOf = async (organizationId: string) =>
  await testDb.db.query.subscription.findFirst({ where: { organizationId } });

const updated = (customer: string) =>
  sendBillingEvent("customer.subscription.updated", {
    object: "subscription",
    customer,
  });

const PAY_PAGE = /^https:\/\/checkout\.stripe\.com\//u;

describe.concurrent("Subscription", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  const customer = async () => {
    const owner = await merchant();
    await identify(owner.cookie);
    const { data, error } = await owner.subscription.link.post({ plan: "PRO" });
    expect(error).toBeNull();
    expect(data?.url).toMatch(PAY_PAGE);
    const row = await rowOf(owner.organizationId);
    expectDefined(row);
    return { ...owner, customerId: row.stripeCustomerId };
  };

  const subscriber = async (plan: PaidPlan) => {
    const owner = await customer();
    stripe.billing.subscribe(owner.customerId, plan);
    expect((await updated(owner.customerId)).status).toBe(200);
    return owner;
  };

  test("a merchant is on Free until it pays, and paying the page gives the plan", async () => {
    const { cookie, subscription, organizationId } = await merchant();
    expect((await subscription.get()).data).toEqual(FREE);

    const unknown = await subscription.link.post({ plan: "PRO" });
    expect(unknown.error).toMatchObject({
      status: 409,
      value: { code: "SELLER_REQUIRED" },
    });
    expect(await rowOf(organizationId)).toBeUndefined();

    await identify(cookie);
    expect((await subscription.link.post({})).error).toMatchObject({
      status: 422,
      value: { code: "PLAN_REQUIRED" },
    });
    const { data } = await subscription.link.post({ plan: "MAX" });
    expect(data?.url).toMatch(PAY_PAGE);
    expect((await subscription.get()).data).toEqual(FREE);

    const row = await rowOf(organizationId);
    expectDefined(row);
    expect(stripe.create).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "subscription",
        customer: row.stripeCustomerId,
        line_items: [{ price: "price_rechop_max", quantity: 1 }],
        allow_promotion_codes: true,
        payment_method_collection: "if_required",
      }),
    );
    expect(stripe.billing.customers.get(row.stripeCustomerId)).toMatchObject({
      name: business.legalName,
      email: business.email,
      invoice_settings: {
        custom_fields: [{ name: "SIREN", value: business.siren }],
      },
    });

    stripe.billing.subscribe(row.stripeCustomerId, "MAX");
    expect((await updated(row.stripeCustomerId)).status).toBe(200);
    expect((await subscription.get()).data).toEqual({
      plan: "MAX",
      status: "ACTIVE",
      periodEnd: expect.any(Date),
      cancelsAt: null,
      nextPlan: null,
      billed: true,
      usage: {
        stores: { used: 0, max: 50 },
        products: { used: 0, max: null },
        messages: { used: 0, max: 300 },
      },
    });
  });

  test("the owner back from Stripe sees the plan paid without waiting for an event", async () => {
    const { customerId, subscription } = await customer();
    stripe.billing.subscribe(customerId, "PRO");
    expect((await subscription.get()).data).toMatchObject({ plan: "FREE" });
    expect(
      (await subscription.get({ query: { refresh: true } })).data,
    ).toMatchObject({ plan: "PRO", status: "ACTIVE" });
  });

  test("a merchant that pays manages its plan on Stripe and never opens a second subscription", async () => {
    const { customerId, subscription } = await subscriber("PRO");
    const { data } = await subscription.link.post({ plan: "MAX" });
    expect(data).toEqual({ url: `https://billing.stripe.com/${customerId}` });

    const paidElsewhere = await customer();
    stripe.billing.subscribe(paidElsewhere.customerId, "PRO");
    const again = await paidElsewhere.subscription.link.post({ plan: "PRO" });
    expect(again.data).toEqual({
      url: `https://billing.stripe.com/${paidElsewhere.customerId}`,
    });
  });

  test("only the last page to pay stays open", async () => {
    const { customerId, subscription } = await customer();
    const pagesOf = (status: string) =>
      [...stripe.billing.pages]
        .filter(
          ([, page]) => page.customer === customerId && page.status === status,
        )
        .map(([id]) => id);
    const [first] = pagesOf("open");
    expectDefined(first);
    await subscription.link.post({ plan: "MAX" });
    expect(pagesOf("expired")).toEqual([first]);
    const [second] = pagesOf("open");
    expectDefined(second);

    stripe.billing.beforeExpirePage.set(second, () => {
      stripe.billing.pages.set(second, {
        customer: customerId,
        status: "complete",
      });
      return Promise.resolve();
    });
    const { error } = await subscription.link.post({ plan: "PRO" });
    expect(error).toMatchObject({
      status: 503,
      value: { code: "BILLING_UNAVAILABLE" },
    });
    expect(pagesOf("open")).toEqual([]);
  });

  test("a payment that fails keeps the plan while Stripe tries again, then gives it back", async () => {
    const { customerId, subscription } = await subscriber("PRO");
    stripe.billing.subscribe(customerId, "PRO", { status: "past_due" });
    await updated(customerId);
    expect((await subscription.get()).data).toMatchObject({
      plan: "PRO",
      status: "PAST_DUE",
    });
    for (const status of ["canceled", "incomplete_expired"] as const) {
      stripe.billing.subscribe(customerId, "PRO", { status });
      // biome-ignore lint/performance/noAwaitInLoops: Each status follows the one before.
      await sendBillingEvent("customer.subscription.deleted", {
        customer: customerId,
      });
      expect((await subscription.get()).data).toEqual({
        ...FREE,
        billed: true,
      });
    }
    expect((await subscription.link.post({})).data).toEqual({
      url: `https://billing.stripe.com/${customerId}`,
    });
    expect((await subscription.link.post({ plan: "PRO" })).data?.url).toMatch(
      PAY_PAGE,
    );
  });

  test("a plan cancelled stays until the end of the month paid", async () => {
    const { customerId, subscription } = await subscriber("MAX");
    const end = inDays(12);
    stripe.billing.subscribe(customerId, "MAX", { cancel_at: end });
    await updated(customerId);
    expect((await subscription.get()).data).toMatchObject({
      plan: "MAX",
      status: "ACTIVE",
      cancelsAt: new Date(end * 1000),
    });
    stripe.billing.subscribe(customerId, "MAX", { cancel_at_period_end: true });
    await updated(customerId);
    const { data } = await subscription.get();
    expectDefined(data?.cancelsAt);
    expect(data.cancelsAt).toEqual(data.periodEnd as Date);
  });

  test("a cheaper plan starts at the end of the month paid", async () => {
    const { customerId, subscription } = await subscriber("MAX");
    const phase = (start_date: number, product: string) => ({
      start_date,
      items: [{ price: `price_${product}` }],
    });
    const schedule = {
      phases: [
        phase(inDays(-1), "rechop_max"),
        phase(inDays(30), "rechop_pro"),
      ],
    } as Stripe.SubscriptionSchedule;
    stripe.billing.subscribe(customerId, "MAX", { schedule });
    await updated(customerId);
    expect((await subscription.get()).data).toMatchObject({
      plan: "MAX",
      nextPlan: "PRO",
    });
    stripe.billing.subscribe(customerId, "PRO");
    await updated(customerId);
    expect((await subscription.get()).data).toMatchObject({
      plan: "PRO",
      nextPlan: null,
    });
  });

  test("a page opened while another one is being paid is closed", async () => {
    const { customerId, subscription } = await customer();
    stripe.billing.afterRead.set(customerId, () => {
      for (const [id, page] of stripe.billing.pages) {
        if (page.customer === customerId) {
          stripe.billing.pages.set(id, { ...page, status: "complete" });
        }
      }
      stripe.billing.subscribe(customerId, "PRO");
      return Promise.resolve();
    });
    const { data } = await subscription.link.post({ plan: "MAX" });
    expect(data).toEqual({ url: `https://billing.stripe.com/${customerId}` });
    expect(
      [...stripe.billing.pages.values()].filter(
        (page) => page.customer === customerId && page.status === "open",
      ),
    ).toEqual([]);
  });

  test("a subscription left unpaid is settled on Stripe, never doubled", async () => {
    const { customerId, subscription } = await subscriber("PRO");
    stripe.billing.subscribe(customerId, "PRO", { status: "unpaid" });
    await updated(customerId);
    expect((await subscription.get()).data).toMatchObject({ plan: "FREE" });
    expect((await subscription.link.post({ plan: "PRO" })).data).toEqual({
      url: `https://billing.stripe.com/${customerId}`,
    });
  });

  test("events late or sent twice leave what Stripe holds now", async () => {
    const { customerId, organizationId, subscription } =
      await subscriber("PRO");
    stripe.billing.subscribe(customerId, "MAX");
    const stale = {
      customer: customerId,
      status: "canceled",
      items: { data: [] },
    };
    await sendBillingEvent("customer.subscription.created", stale);
    await sendBillingEvent("customer.subscription.deleted", stale);
    expect((await subscription.get()).data).toMatchObject({ plan: "MAX" });
    expect(await rowOf(organizationId)).toMatchObject({
      stripeSubscriptionId: `sub_${customerId}`,
    });
  });

  test("a state read earlier never overwrites one read later", async () => {
    const { customerId, subscription } = await subscriber("PRO");
    const held = Promise.withResolvers<void>();
    const arrived = Promise.withResolvers<void>();
    stripe.billing.afterRead.set(customerId, () => {
      arrived.resolve();
      return held.promise;
    });
    const early = Promise.resolve(updated(customerId));
    await arrived.promise;
    stripe.billing.subscribe(customerId, "MAX");
    await updated(customerId);
    held.resolve();
    expect((await early).status).toBe(200);
    expect((await subscription.get()).data).toMatchObject({ plan: "MAX" });
  });

  test("an event Stripe did not sign, of the other mode or of an unknown customer changes nothing", async () => {
    const { customerId, subscription } = await customer();
    stripe.billing.subscribe(customerId, "MAX");
    const type = "customer.subscription.updated";
    const forged = await sendBillingEvent(
      type,
      { customer: customerId },
      { secret: "whsec_forged" },
    );
    expect(forged.status).toBe(400);
    const connect = await sendBillingEvent(
      type,
      { customer: customerId },
      { secret: "whsec_dummy" },
    );
    expect(connect.status).toBe(400);
    const live = await sendBillingEvent(
      type,
      { customer: customerId },
      { livemode: true },
    );
    expect(live.status).toBe(200);
    expect((await subscription.get()).data).toEqual(FREE);
    expect((await updated("cus_unknown")).status).toBe(200);
  });

  test.serial(
    "without its secret, the webhook refuses every event",
    async () => {
      const { customerId, subscription } = await customer();
      stripe.billing.subscribe(customerId, "MAX");
      const secret = env.STRIPE_BILLING_WEBHOOK_SECRET;
      env.STRIPE_BILLING_WEBHOOK_SECRET = "";
      try {
        const { status } = await sendBillingEvent(
          "customer.subscription.updated",
          { customer: customerId },
          { secret: " " },
        );
        expect(status).toBe(400);
      } finally {
        env.STRIPE_BILLING_WEBHOOK_SECRET = secret;
      }
      expect((await subscription.get()).data).toEqual(FREE);
    },
  );

  test("while Stripe is down, the event is sent again, the page is a 503 and the plan known stays", async () => {
    const { customerId, subscription } = await subscriber("PRO");
    stripe.billing.downFor.add(customerId);
    expect((await updated(customerId)).status).toBe(500);
    expect((await subscription.link.post({})).error).toMatchObject({
      status: 503,
      value: { code: "BILLING_UNAVAILABLE" },
    });
    expect(
      (await subscription.get({ query: { refresh: true } })).data,
    ).toMatchObject({ plan: "PRO" });
  });

  test.serial(
    "a price that Stripe does not hold is never charged",
    async () => {
      const { customerId, subscription } = await customer();
      const { amounts, pages } = stripe.billing;
      const opened = [...pages.values()].filter(
        (page) => page.customer === customerId,
      ).length;
      const right = amounts.get("rechop_max");
      expectDefined(right);
      amounts.set("rechop_max", right + 100);
      const { error } = await subscription.link.post({ plan: "MAX" });
      amounts.set("rechop_max", right);
      expect(error?.status).toBe(503);
      expect(
        [...pages.values()].filter((page) => page.customer === customerId),
      ).toHaveLength(opened);
    },
  );

  test("a draft invoice takes the business as it is now", async () => {
    const { cookie, customerId } = await subscriber("PRO");
    await identify(cookie, 1, "Maison Renommée");
    const { customers, invoices } = stripe.billing;
    const invoice = { id: `in_${customerId}`, customer: customerId };
    await sendBillingEvent("invoice.created", { ...invoice, status: "open" });
    expect(customers.get(customerId)?.name).toBe(business.legalName);
    expect(invoices.has(invoice.id)).toBe(false);
    await sendBillingEvent("invoice.created", { ...invoice, status: "draft" });
    expect(invoices.get(invoice.id)).toMatchObject({
      custom_fields: [{ name: "SIREN", value: business.siren }],
    });
    expect(customers.get(customerId)?.name).toBe("Maison Renommée");
  });

  test("a member reads the plan, only an owner changes it, and no agent does", async () => {
    const { cookie, organizationId, subscription } = await subscriber("PRO");
    const { data: key } = await treaty(organizationRouter, {
      headers: { cookie },
    }).organization["api-keys"].post({
      name: "agent",
      scopes: ["mcp:write"],
      expiresInDays: 30,
    });
    expectDefined(key);
    const agent = treaty(subscriptionRouter, {
      headers: { "x-api-key": key.key },
    }).subscription;
    expect((await agent.link.post({})).status).toBe(401);
    const member = await joinTeam(organizationId, "member");
    expect((await member.subscription.get()).data).toMatchObject({
      plan: "PRO",
    });
    expect((await member.subscription.link.post({})).error).toMatchObject({
      status: 403,
      value: { code: "SUBSCRIPTION_OWNER_REQUIRED" },
    });
    const second = await joinTeam(organizationId, "owner");
    expect((await second.subscription.link.post({})).error).toBeNull();

    const other = await merchant();
    expect((await other.subscription.get()).data).toEqual(FREE);
    expect((await subscription.get()).data).toMatchObject({ plan: "PRO" });

    const shopper = await createSession(testDb, "customer");
    expect((await apiOf(shopper.cookie).get()).status).toBe(403);
    expect((await treaty(subscriptionRouter).subscription.get()).status).toBe(
      401,
    );
  });

  test("two owners who pay together share one Stripe customer", async () => {
    const { cookie, organizationId, subscription } = await merchant();
    await identify(cookie);
    const second = await joinTeam(organizationId, "owner");
    await Promise.all([
      subscription.link.post({ plan: "PRO" }),
      second.subscription.link.post({ plan: "MAX" }),
    ]);
    const row = await rowOf(organizationId);
    expectDefined(row);
    const open = [...stripe.billing.pages.values()].filter(
      (page) =>
        page.customer === row.stripeCustomerId && page.status === "open",
    );
    expect(open.length).toBeLessThanOrEqual(1);
  });

  test("the start of the API reads again what an event missed", async () => {
    const [missed, down] = await Promise.all([customer(), subscriber("PRO")]);
    stripe.billing.subscribe(missed.customerId, "MAX");
    stripe.billing.downFor.add(down.customerId);
    await rereadSubscriptions();
    expect((await missed.subscription.get()).data).toMatchObject({
      plan: "MAX",
    });
    expect((await down.subscription.get()).data).toMatchObject({ plan: "PRO" });
  });
});
