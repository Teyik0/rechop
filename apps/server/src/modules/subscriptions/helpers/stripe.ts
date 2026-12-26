import { deployment, env } from "@rechop/server/lib/env";
import { stripeClient } from "@rechop/server/lib/stripe";
import { log } from "evlog";
import type Stripe from "stripe";

import type * as LegalModel from "../../legal/model";
import { PAID_PLANS, PLAN_PRODUCTS, PLANS, VAT_NOTICE } from "../constants";
import type * as SubscriptionModel from "../model";

export interface SubscriptionState extends Omit<
  SubscriptionModel.subscription,
  "billed" | "usage"
> {
  stripeSubscriptionId: string | null;
}

const NONE = {
  plan: "FREE",
  status: "INACTIVE",
  periodEnd: null,
  cancelsAt: null,
  nextPlan: null,
} as const satisfies Omit<SubscriptionModel.subscription, "billed" | "usage">;

const PAID_STATUSES = new Map<string, SubscriptionModel.status>([
  ["active", "ACTIVE"],
  ["trialing", "ACTIVE"],
  ["past_due", "PAST_DUE"],
]);

const settings = () => new URL("/settings", env.DASHBOARD_URL).href;

const dateOf = (seconds: number) => new Date(seconds * 1000);

export const openBillingCustomer = (organizationId: string) =>
  stripeClient.customers.create(
    { metadata: { organizationId, deployment } },
    { idempotencyKey: `customer:${deployment}:${organizationId}` },
  );

const legalMentions = ({ siren }: LegalModel.seller) => ({
  custom_fields: [{ name: "SIREN", value: siren }],
  footer: VAT_NOTICE,
});

export const nameOnInvoice = (
  draftInvoiceId: string,
  seller: LegalModel.seller,
) => stripeClient.invoices.update(draftInvoiceId, legalMentions(seller));

export const billTo = (stripeCustomerId: string, seller: LegalModel.seller) => {
  const { address, email, legalName } = seller;
  return stripeClient.customers.update(stripeCustomerId, {
    name: legalName,
    email,
    address: {
      line1: address.line1,
      line2: address.line2 ?? "",
      postal_code: address.postalCode,
      city: address.city,
      country: "FR",
    },
    preferred_locales: ["fr"],
    invoice_settings: legalMentions(seller),
  });
};

const planOfPrice = ({ product }: Stripe.Price) =>
  PAID_PLANS.find((plan) => PLAN_PRODUCTS[plan] === product);

async function scheduledPlan({ schedule }: Stripe.Subscription) {
  const phases =
    schedule && typeof schedule !== "string" ? schedule.phases : [];
  const next = phases.find(({ start_date }) => dateOf(start_date) > new Date());
  const price = next?.items[0]?.price;
  if (!price) {
    return null;
  }
  const { id } = typeof price === "string" ? { id: price } : price;
  return planOfPrice(await stripeClient.prices.retrieve(id)) ?? null;
}

async function stateOf(
  subscription: Stripe.Subscription,
): Promise<SubscriptionState> {
  const stripeSubscriptionId = subscription.id;
  const status = PAID_STATUSES.get(subscription.status);
  const [item] = subscription.items.data;
  const plan = item && planOfPrice(item.price);
  if (!(status && plan)) {
    return { ...NONE, stripeSubscriptionId };
  }
  const { cancel_at, cancel_at_period_end } = subscription;
  const endsAt = cancel_at_period_end ? item.current_period_end : null;
  const cancelsAt = cancel_at ?? endsAt;
  return {
    plan,
    status,
    periodEnd: dateOf(item.current_period_end),
    cancelsAt: cancelsAt === null ? null : dateOf(cancelsAt),
    nextPlan: cancelsAt === null ? await scheduledPlan(subscription) : null,
    stripeSubscriptionId,
  };
}

export async function readStripeSubscription(
  stripeCustomerId: string,
): Promise<SubscriptionState> {
  const { data } = await stripeClient.subscriptions.list({
    customer: stripeCustomerId,
    status: "all",
    limit: 100,
    expand: ["data.schedule"],
  });
  const states = await Promise.all(data.map(stateOf));
  const paid = states.filter(({ status }) => status !== "INACTIVE");
  if (paid.length > 1) {
    log.error({
      message: "A merchant pays two subscriptions: cancel and refund one",
      stripeCustomerId,
    });
  }
  return (
    paid.find(({ plan }) => plan === "MAX") ??
    paid[0] ??
    states[0] ?? { ...NONE, stripeSubscriptionId: null }
  );
}

async function priceOf(plan: SubscriptionModel.paidPlan) {
  const { data } = await stripeClient.prices.list({
    lookup_keys: [PLAN_PRODUCTS[plan]],
    active: true,
  });
  const [price] = data;
  if (price?.unit_amount !== PLANS[plan].monthly) {
    throw new Error(
      `Stripe does not hold the price of ${plan} shown here: run load/stripe-plans.ts`,
    );
  }
  return price.id;
}

const NEVER_STARTED = new Set<string>(["incomplete", "incomplete_expired"]);

async function holdsSubscription(customer: string) {
  const { data: notCanceled } = await stripeClient.subscriptions.list({
    customer,
    limit: 100,
  });
  return notCanceled.some(({ status }) => !NEVER_STARTED.has(status));
}

const { sessions } = stripeClient.checkout;

export async function checkoutUrl(
  customer: string,
  plan: SubscriptionModel.paidPlan,
) {
  const { id, url } = await sessions.create({
    mode: "subscription",
    customer,
    line_items: [{ price: await priceOf(plan), quantity: 1 }],
    allowed_payment_method_types: ["card"],
    allow_promotion_codes: true,
    payment_method_collection: "if_required",
    success_url: settings(),
    cancel_url: settings(),
  });
  const { data: open } = await sessions.list({
    customer,
    status: "open",
    limit: 100,
  });
  try {
    await Promise.all(
      open
        .filter((other) => other.id !== id)
        .map((other) => sessions.expire(other.id)),
    );
    if (await holdsSubscription(customer)) {
      await sessions.expire(id);
      return;
    }
  } catch (error) {
    await sessions.expire(id);
    throw error;
  }
  if (!url) {
    throw new Error("Stripe opened a page to pay without a link");
  }
  return url;
}

export async function portalUrl(customer: string) {
  const { url } = await stripeClient.billingPortal.sessions.create({
    customer,
    return_url: settings(),
  });
  return url;
}
