import type Stripe from "stripe";

import type { languageCode } from "../locales/model";
import type * as OrderModel from "./model";

export const FIRST_ORDER_NUMBER = 1001;
export const CHECKOUT_HOLD_MS = 35 * 60 * 1000;
export const STALE_BATCH = 20;
export const RESEND_HOURS = 23;
export const SHIP_WITHIN_DAYS = 2;
export const MONEY_EVENTS_DAYS = 30;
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
  due: { days: number } | { pickup: string };
  links: { privacy: string; terms: string } | null;
  seller: string;
}

export const LEGAL_NOTICE = {
  en: ({ due, links, seller }: Notice) =>
    `Sold by ${seller}. ${"days" in due ? `Delivered within ${due.days} ${due.days === 1 ? "day" : "days"} at most.` : `Ready to collect on ${due.pickup}.`} ${links ? `By paying, you accept the [terms of sale](${links.terms}). See also the [privacy policy](${links.privacy}).` : "By paying, you accept the terms of sale."}`,
  fr: ({ due, links, seller }: Notice) =>
    `Vendu par ${seller}. ${"days" in due ? `Livraison sous ${due.days} ${due.days === 1 ? "jour" : "jours"} au plus.` : `Commande à retirer ${due.pickup}.`} ${links ? `En payant, vous acceptez les [conditions générales de vente](${links.terms}). Voir aussi la [politique de confidentialité](${links.privacy}).` : "En payant, vous acceptez les conditions générales de vente."}`,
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
  RELAY: { PREPARED: "PENDING", SHIPPED: "PREPARED", DELIVERED: "SHIPPED" },
} as const satisfies Record<
  OrderModel.DeliveryMethod,
  Record<
    OrderModel.fulfillmentStep["status"],
    OrderModel.FulfillmentStatus | null
  >
>;

export const ORDER_NUMBER = /^[1-9]\d{0,9}$/u;
export const MAX_ORDER_NUMBER = 2_147_483_647;

export const TAX_SCHEMES = ["DOMESTIC", "FRANCHISE", "EXPORT"] as const;

const WHOLE = /^/u;
export const FRENCH_VAT_AREA = /^(?!97|98[1-9])/u;

export const VAT_AREA: ReadonlyMap<string, RegExp> = new Map([
  ["AT", WHOLE],
  ["BE", WHOLE],
  ["BG", WHOLE],
  ["CY", WHOLE],
  ["CZ", WHOLE],
  ["DE", /^(?!27498|78266)/u],
  ["DK", WHOLE],
  ["EE", WHOLE],
  ["ES", /^(?!35|38|51|52)/u],
  ["FI", /^(?!22)/u],
  ["FR", FRENCH_VAT_AREA],
  ["GB", /^BT/u],
  ["GR", /^(?!63086|63087)/u],
  ["HR", WHOLE],
  ["HU", WHOLE],
  ["IE", WHOLE],
  ["IT", /^(?!22061|23041)/u],
  ["LT", WHOLE],
  ["LU", WHOLE],
  ["LV", WHOLE],
  ["MC", WHOLE],
  ["MT", WHOLE],
  ["NL", WHOLE],
  ["PL", WHOLE],
  ["PT", WHOLE],
  ["RO", WHOLE],
  ["SE", WHOLE],
  ["SI", WHOLE],
  ["SK", WHOLE],
]);

export const FRENCH_VAT = ["FR", "MC"];

export const EU_VAT_AREA = [...VAT_AREA].filter(
  ([country]) => !FRENCH_VAT.includes(country),
);

export const EU_SALES_LIMIT = 1_000_000;
export const EU_SALES_ALERT = 800_000;
