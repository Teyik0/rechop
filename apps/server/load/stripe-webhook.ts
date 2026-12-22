import Stripe from "stripe";

import {
  CONNECT_EVENTS,
  STRIPE_API_VERSION,
} from "../src/modules/payments/constants";

const args = Bun.argv.slice(2);
const remove = args[0] === "--remove";
const url = remove ? args[1] : args[0];
const key = Bun.env.STRIPE_SECRET_KEY;
if (!(key && url)) {
  throw new Error(
    "Usage: STRIPE_SECRET_KEY=<key> bun load/stripe-webhook.ts [--remove] <webhook url>",
  );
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
    connect: true,
    enabled_events: [...CONNECT_EVENTS],
    api_version: STRIPE_API_VERSION,
    description: `Rechop ${new URL(url).host}`,
  });
  console.log(secret);
}
