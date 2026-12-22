import Stripe from "stripe";

import { STRIPE_API_VERSION } from "../modules/payments/constants";
import { env } from "./env";

export const stripeClient = new Stripe(env.STRIPE_SECRET_KEY, {
  apiVersion: STRIPE_API_VERSION,
  timeout: 10_000,
  maxNetworkRetries: 1,
});
