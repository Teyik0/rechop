import Stripe from "stripe";

import { isLiveKey } from "../src/lib/stripe-key";
import {
  CONNECT_EVENTS,
  STRIPE_API_VERSION,
} from "../src/modules/payments/constants";
import { BILLING_EVENTS } from "../src/modules/subscriptions/constants";

const args = Bun.argv.slice(2);
const remove = args.includes("--remove");
const billing = args.includes("--billing");
const url = args.find((arg) => !arg.startsWith("--"));
const key = Bun.env.STRIPE_SECRET_KEY;
if (!(key && url)) {
  throw new Error(
    "Usage: STRIPE_SECRET_KEY=<key> bun load/stripe-webhook.ts [--remove | --billing] <webhook url>",
  );
}

if (isLiveKey(key) && !billing) {
  throw new Error("Refused: a preview never uses a live Stripe key");
}

const stripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION });
for await (const endpoint of stripe.webhookEndpoints.list({ limit: 100 })) {
  if (endpoint.url === url) {
    await stripe.webhookEndpoints.del(endpoint.id);
  }
}
if (!remove) {
  const { secret } = await stripe.webhookEndpoints.create({
    url,
    connect: !billing,
    enabled_events: billing ? [...BILLING_EVENTS] : [...CONNECT_EVENTS],
    api_version: STRIPE_API_VERSION,
    description: `Rechop ${new URL(url).host}`,
  });
  console.log(secret);
}
