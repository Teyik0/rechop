import type { Code, Messages } from "@rechop/sdk";
import { messageOf } from "@rechop/sdk";

import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";

const SENTENCES: Partial<Record<Code, () => string>> = {
  ADDRESS_NOT_FOUND: m.cart_error_address_not_found,
  CART_EMPTY: m.cart_error_empty,
  CHECKOUT_IN_PROGRESS: m.cart_error_checkout_in_progress,
  CHECKOUT_LIMIT_REACHED: m.cart_error_checkout_limit_reached,
  CHOICE_INCOMPLETE: m.cart_error_choice_incomplete,
  CHOICE_UNAVAILABLE: m.cart_error_choice_unavailable,
  COUNTRY_NOT_SHIPPED: m.cart_error_country_not_shipped,
  DISCOUNT_ALREADY_USED: m.cart_error_discount_already_used,
  DISCOUNT_ATTEMPTS_EXCEEDED: m.cart_error_discount_attempts_exceeded,
  DISCOUNT_CODE_NOT_FOUND: m.cart_error_discount_not_found,
  DISCOUNT_EXHAUSTED: m.cart_error_discount_exhausted,
  DISCOUNT_HELD: m.cart_error_discount_held,
  DISCOUNT_NOT_APPLICABLE: m.cart_error_discount_not_applicable,
  DISCOUNT_NOT_IN_STORE: m.cart_error_discount_not_in_store,
  INSUFFICIENT_STOCK: m.cart_error_insufficient_stock,
  PAYMENTS_NOT_READY: m.cart_error_payments_not_ready,
  ORDER_AMOUNT_TOO_LARGE: m.cart_error_order_amount_too_large,
  ORDER_AMOUNT_TOO_SMALL: m.cart_error_order_amount_too_small,
  ORDER_NOT_REPLACEABLE: m.cart_error_order_not_replaceable,
  PICKUP_NOT_OFFERED: m.cart_error_pickup_not_offered,
  PICKUP_VAT_NOT_COMPUTED: m.cart_error_pickup_vat,
  PRICE_CHANGED: m.cart_error_price_changed,
  SHIPPING_VAT_NOT_COMPUTED: m.cart_error_shipping_vat,
  STORE_NOT_READY: m.cart_error_store_not_ready,
  STRIPE_UNAVAILABLE: m.cart_error_stripe_unavailable,
  TERMS_CHANGED: m.checkout_terms_changed,
  UNEXPECTED_ANSWER: m.cart_error_unavailable,
  VARIANT_NOT_AVAILABLE: m.cart_error_variant_not_available,
  WITHDRAWAL_LIMIT_REACHED: m.withdrawal_limited,
  WITHDRAWAL_ORDER_NOT_FOUND: m.withdrawal_unknown,
};

const ACCOUNT_SENTENCES: Record<string, () => string> = {
  CART_FULL: m.cart_error_full,
  PATCH_REJECTED: m.cart_error_patch_rejected,
  QUANTITY_TOO_LARGE: m.cart_error_quantity_too_large,
};

export const sentences = (): Partial<Messages> =>
  Object.fromEntries(
    Object.entries(SENTENCES).map(([code, sentence]) => [code, sentence()]),
  );

export const cartError = (code?: string) =>
  (code && ACCOUNT_SENTENCES[code]?.()) ||
  messageOf(code ? { code } : undefined, getLocale(), sentences());

export const withdrawalError = (problem: { code?: string }) =>
  messageOf(problem, getLocale(), {
    ...sentences(),
    UNEXPECTED_ANSWER: m.withdrawal_failed(),
  });

export const stockError = (available: number, held: number) => {
  if (available <= held) {
    return held ? m.cart_stock_all_held() : m.cart_stock_none_left();
  }
  return held
    ? m.cart_stock_left_held({ available, held })
    : m.cart_stock_left({ available });
};
