import { MAX_STORES } from "../stores/constants";

export const PLAN_NAMES = ["FREE", "PRO", "MAX"] as const;

export const PAID_PLANS = ["PRO", "MAX"] as const;

export const PLANS = {
  FREE: {
    monthly: 0,
    feeBps: 200,
    stores: 1,
    products: 100,
    messages: 20,
    searches: 5,
  },
  PRO: {
    monthly: 1900,
    feeBps: 50,
    stores: 1,
    products: null,
    messages: 100,
    searches: 30,
  },
  MAX: {
    monthly: 3900,
    feeBps: 0,
    stores: MAX_STORES,
    products: null,
    messages: 300,
    searches: 60,
  },
} as const satisfies Record<
  (typeof PLAN_NAMES)[number],
  {
    feeBps: number;
    messages: number;
    monthly: number;
    products: number | null;
    searches: number;
    stores: number;
  }
>;

export const SUBSCRIPTION_STATUSES = [
  "INACTIVE",
  "ACTIVE",
  "PAST_DUE",
] as const;

export const PLAN_PRODUCTS = {
  PRO: "rechop_pro",
  MAX: "rechop_max",
} as const satisfies Record<(typeof PAID_PLANS)[number], string>;

export const BILLING_EVENTS = [
  "customer.subscription.created",
  "customer.subscription.deleted",
  "customer.subscription.updated",
  "invoice.created",
] as const;

export const VAT_NOTICE = "TVA non applicable, art. 293 B du CGI";
