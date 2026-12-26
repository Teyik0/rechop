import Stripe from "stripe";

import { STRIPE_API_VERSION } from "../src/modules/payments/constants";
import {
  PAID_PLANS,
  PLAN_PRODUCTS,
  PLANS,
} from "../src/modules/subscriptions/constants";

const key = Bun.env.STRIPE_SECRET_KEY;
if (!key) {
  throw new Error("Usage: STRIPE_SECRET_KEY=<key> bun load/stripe-plans.ts");
}
const stripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION });

async function productOf(plan: (typeof PAID_PLANS)[number]) {
  const id = PLAN_PRODUCTS[plan];
  const { feeBps } = PLANS[plan];
  const shown = {
    name: `Rechop ${plan === "PRO" ? "Pro" : "Max"}`,
    description: feeBps
      ? `Commission de ${(feeBps / 100).toLocaleString("fr-FR")} % par commande payée`
      : "Aucune commission sur vos commandes",
  };
  try {
    return await stripe.products.update(id, { ...shown, active: true });
  } catch (error) {
    if (
      error instanceof Stripe.errors.StripeError &&
      error.code === "resource_missing"
    ) {
      return await stripe.products.create({ id, ...shown });
    }
    throw error;
  }
}

async function publish(plan: (typeof PAID_PLANS)[number]) {
  const { id: product } = await productOf(plan);
  const { data } = await stripe.prices.list({
    lookup_keys: [product],
    active: true,
  });
  const [current] = data;
  const amount = PLANS[plan].monthly;
  const price =
    current?.unit_amount === amount
      ? current
      : await stripe.prices.create({
          product,
          currency: "eur",
          unit_amount: amount,
          recurring: { interval: "month" },
          tax_behavior: "exclusive",
          lookup_key: product,
          transfer_lookup_key: true,
        });
  console.log(`${plan}: ${amount / 100} € a month, ${price.id}`);
  return { product, prices: [price.id] };
}

const products = await Promise.all(PAID_PLANS.map(publish));
const portal = {
  features: {
    customer_update: { enabled: false },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: "at_period_end" },
    subscription_update: {
      enabled: true,
      default_allowed_updates: ["price"],
      products,
      proration_behavior: "always_invoice",
      schedule_at_period_end: {
        conditions: [{ type: "decreasing_item_amount" }],
      },
    },
  },
} satisfies Stripe.BillingPortal.ConfigurationCreateParams;
const { configurations } = stripe.billingPortal;
const { data: defaults } = await configurations.list({ is_default: true });
const [known] = defaults;
const { id, is_default } = known
  ? await configurations.update(known.id, portal)
  : await configurations.create(portal);
if (!is_default) {
  throw new Error(
    `The portal ${id} is not the default one, which every merchant opens: make it so in the Stripe Dashboard`,
  );
}
console.log(`Portal: ${id}`);
