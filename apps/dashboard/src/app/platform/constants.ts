import type * as PlatformModel from "@rechop/server/modules/platform/model";

export const STEPS: Record<
  PlatformModel.setupStep,
  { hint: string; short: string; title: string }
> = {
  PRODUCT: {
    short: "Product",
    title: "Add a product",
    hint: "Its name, photos and variants.",
  },
  PRICE: {
    short: "Price",
    title: "Price it in a store",
    hint: "A published product, in the store’s currency.",
  },
  SHIPPING: {
    short: "Shipping",
    title: "Ship or offer pickup",
    hint: "A flat rate for a country in that store, or order pickup at a location it sells from.",
  },
  SELLER: {
    short: "Legal",
    title: "Say who sells, and on what terms",
    hint: "Its business, not charging VAT yet, then its terms and privacy policy in a language of that store.",
  },
  PAYMENTS: {
    short: "Payments",
    title: "Turn on payments",
    hint: "Its Stripe account is active.",
  },
  SITE: {
    short: "Site",
    title: "Connect a site",
    hint: "An address where that store’s customers can order.",
  },
};

export const STATES: Record<
  PlatformModel.merchantState,
  { className: string; label: string }
> = {
  SELLING: {
    label: "Selling",
    className: "bg-success/10 text-success dark:bg-success/20",
  },
  READY: { label: "Ready", className: "bg-primary/15 text-foreground" },
  SETTING_UP: {
    label: "Setting Up",
    className: "bg-secondary text-secondary-foreground",
  },
};

export const NEW_DAYS = 14;
