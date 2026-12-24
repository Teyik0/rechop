import type Stripe from "stripe";

import type { languageCode } from "../locales/model";
import type * as OrderModel from "./model";

export const FIRST_ORDER_NUMBER = 1001;
export const CHECKOUT_HOLD_MS = 35 * 60 * 1000;
export const STALE_BATCH = 20;
export const RESEND_HOURS = 23;
export const MONEY_EVENTS_DAYS = 30;
export const APPLICATION_FEE_BPS = 200;
export const CARD_MINIMUM = 100;
export const MAX_QUANTITY = 10_000;
export const MAX_CHOICES = 20;
export const MAX_CHOICE_QUANTITY = 100;
export const MAX_CHECKOUT_ITEMS = 100;

export const PAYMENT_READS = 10;
export const MAX_PAYMENT_READ = 10_000;

export const CLOSED_DISPUTES: ReadonlySet<string> =
  new Set<Stripe.Dispute.Status>([
    "lost",
    "prevented",
    "warning_closed",
    "won",
  ]);

export const PERIODS = {
  "1d": "1 day",
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
  "365d": "365 days",
} satisfies Record<OrderModel.OrderPeriod, string>;

export const STRIPE_LOCALES: ReadonlySet<string> =
  new Set<Stripe.Checkout.SessionCreateParams.Locale>([
    "bg",
    "cs",
    "da",
    "de",
    "el",
    "en",
    "es",
    "et",
    "fi",
    "fr",
    "hr",
    "hu",
    "id",
    "it",
    "ja",
    "ko",
    "lt",
    "lv",
    "ms",
    "mt",
    "nb",
    "nl",
    "pl",
    "pt",
    "ro",
    "ru",
    "sk",
    "sl",
    "sv",
    "th",
    "tr",
    "vi",
    "zh",
  ]);

export const SHIPPING_LABEL: { [code in languageCode]?: string } = {
  en: "Shipping",
  fr: "Livraison",
};

interface Notice {
  days: number;
  privacy: string;
  seller: string;
  terms: string;
}

export const LEGAL_NOTICE = {
  en: ({ days, privacy, seller, terms }: Notice) =>
    `Sold by ${seller}. Delivered within ${days} ${days === 1 ? "day" : "days"} at most. By paying, you accept the [terms of sale](${terms}). See also the [privacy policy](${privacy}).`,
  fr: ({ days, privacy, seller, terms }: Notice) =>
    `Vendu par ${seller}. Livraison sous ${days} ${days === 1 ? "jour" : "jours"} au plus. En payant, vous acceptez les [conditions générales de vente](${terms}). Voir aussi la [politique de confidentialité](${privacy}).`,
};

export const STOCK_CHANGES = {
  reserve: { onHand: 0, reserved: 1 },
  release: { onHand: 0, reserved: -1 },
  fulfil: { onHand: -1, reserved: -1 },
  return: { onHand: 1, reserved: 0 },
} as const;

export const PREVIOUS_STEP = {
  PREPARED: "PENDING",
  SHIPPED: "PREPARED",
  DELIVERED: "SHIPPED",
} as const satisfies Record<
  OrderModel.fulfillmentStep["status"],
  OrderModel.FulfillmentStatus
>;

export const ORDER_NUMBER = /^[1-9]\d{0,9}$/u;
export const MAX_ORDER_NUMBER = 2_147_483_647;
