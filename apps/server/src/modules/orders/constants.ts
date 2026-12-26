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
  links: { privacy: string; terms: string } | null;
  promised: { maxDays?: number; readyHours?: number };
  seller: string;
}

export const LEGAL_NOTICE = {
  en: ({ links, promised, seller }: Notice) =>
    `Sold by ${seller}. ${promised.maxDays ? `Delivered within ${promised.maxDays} ${promised.maxDays === 1 ? "day" : "days"} at most.` : `Ready to collect within ${promised.readyHours} h.`} ${links ? `By paying, you accept the [terms of sale](${links.terms}). See also the [privacy policy](${links.privacy}).` : "By paying, you accept the terms of sale."}`,
  fr: ({ links, promised, seller }: Notice) =>
    `Vendu par ${seller}. ${promised.maxDays ? `Livraison sous ${promised.maxDays} ${promised.maxDays === 1 ? "jour" : "jours"} au plus.` : `Commande prête à retirer sous ${promised.readyHours} h.`} ${links ? `En payant, vous acceptez les [conditions générales de vente](${links.terms}). Voir aussi la [politique de confidentialité](${links.privacy}).` : "En payant, vous acceptez les conditions générales de vente."}`,
};

export const STOCK_CHANGES = {
  reserve: { onHand: 0, reserved: 1 },
  release: { onHand: 0, reserved: -1 },
  fulfil: { onHand: -1, reserved: -1 },
  return: { onHand: 1, reserved: 0 },
} as const;

export const PREVIOUS_STEP = {
  HOME: { PREPARED: "PENDING", SHIPPED: "PREPARED", DELIVERED: "SHIPPED" },
  PICKUP: { PREPARED: "PENDING", SHIPPED: null, DELIVERED: "PREPARED" },
} as const satisfies Record<
  OrderModel.DeliveryMethod,
  Record<
    OrderModel.fulfillmentStep["status"],
    OrderModel.FulfillmentStatus | null
  >
>;

export const ORDER_NUMBER = /^[1-9]\d{0,9}$/u;
export const MAX_ORDER_NUMBER = 2_147_483_647;
