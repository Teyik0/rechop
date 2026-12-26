import { languageOf } from "@rechop/emails/src/_components/brand";
import { pickupTime } from "@rechop/emails/src/_components/pickup-time";
import { log } from "evlog";
import Stripe from "stripe";

import { deployment } from "../../lib/env";
import { stripeClient } from "../../lib/stripe";
import type { publicSeller } from "../legal/model";
import type { languageCode } from "../locales/model";
import { MONEY_EVENTS } from "../payments/constants";
import {
  CLOSED_DISPUTES,
  LEGAL_NOTICE,
  MAX_PAYMENT_READ,
  MONEY_EVENTS_DAYS,
  SHIPPING_LABEL,
  STRIPE_LOCALES,
} from "./constants";
import type { CartLine, Promised } from "./helpers/cart";

export interface CheckoutItem {
  currency: string;
  description?: string | null;
  images?: string[];
  name: string;
  priceInCents: number;
  quantity: number;
}

export interface OnAccount {
  stripeAccount: string;
}

export const ours = (metadata: Stripe.Metadata | null | undefined) =>
  metadata?.deployment === deployment;

export const checkoutSession = (sessionId: string, options: OnAccount) =>
  stripeClient.checkout.sessions.retrieve(sessionId, {}, options);

const isStripeLocale = (
  code: string,
): code is Stripe.Checkout.SessionCreateParams.Locale =>
  STRIPE_LOCALES.has(code);

const withSession = (returnUrl: URL) => {
  const page = new URL(returnUrl);
  page.hash = "";
  page.searchParams.delete("session_id");
  return `${page.href}${page.href.includes("?") ? "&" : "?"}session_id={CHECKOUT_SESSION_ID}`;
};

export async function createStripeCheckout({
  stripeAccount,
  orderId,
  applicationFeeAmount,
  items,
  expiresAt,
  email,
  discount,
  pages,
  locale,
  notice,
}: OnAccount & {
  orderId: string;
  applicationFeeAmount: number;
  items: CheckoutItem[];
  expiresAt: Date;
  email: string;
  discount?: { name: string; amount: number };
  pages: { cancelUrl: URL; returnUrl: URL };
  locale: string;
  notice: string;
}) {
  const options = { stripeAccount };
  const metadata = { orderId, deployment };
  let coupon: Stripe.Coupon | undefined;
  try {
    coupon =
      discount &&
      (await stripeClient.coupons.create(
        {
          amount_off: discount.amount,
          currency: items[0]?.currency.toLowerCase() ?? "eur",
          duration: "once",
          max_redemptions: 1,
          name: discount.name,
        },
        { ...options, idempotencyKey: `coupon:${orderId}` },
      ));
    const session = await stripeClient.checkout.sessions.create(
      {
        locale: isStripeLocale(locale) ? locale : "auto",
        allowed_payment_method_types: ["card"],
        line_items: items.map((item) => ({
          price_data: {
            currency: item.currency.toLowerCase(),
            product_data: {
              name: item.name,
              description: item.description ?? undefined,
              images: item.images,
            },
            unit_amount: item.priceInCents,
          },
          quantity: item.quantity,
        })),
        mode: "payment",
        expires_at: Math.floor(expiresAt.getTime() / 1000),
        success_url: withSession(pages.returnUrl),
        cancel_url: pages.cancelUrl.href,
        metadata,
        payment_intent_data: {
          ...(applicationFeeAmount > 0 && {
            application_fee_amount: applicationFeeAmount,
          }),
          metadata,
        },
        customer_email: email,
        custom_text: { submit: { message: notice } },
        ...(coupon && { discounts: [{ coupon: coupon.id }] }),
      },
      { ...options, idempotencyKey: `checkout:${orderId}` },
    );
    return {
      id: session.id,
      url: session.url,
      status: session.status,
      couponId: coupon?.id,
    };
  } catch (error) {
    log.error({ message: "Stripe checkout failed", error });
    if (coupon) {
      await deleteStripeCoupon(coupon.id, options);
    }
    return null;
  }
}

export async function deleteStripeCoupon(couponId: string, options: OnAccount) {
  try {
    await stripeClient.coupons.del(couponId, {}, options);
  } catch (error) {
    log.warn({ message: "Unused Stripe coupon not deleted", couponId, error });
  }
}

export async function closeStripeCheckout(
  sessionId: string,
  options: OnAccount,
) {
  const { sessions } = stripeClient.checkout;
  const { status } = await sessions.retrieve(sessionId, {}, options);
  if (status !== "open") {
    return status !== "complete";
  }
  try {
    await sessions.expire(sessionId, {}, options);
    return true;
  } catch (error) {
    const { status: settled } = await sessions.retrieve(sessionId, {}, options);
    if (settled === "open") {
      throw error;
    }
    return settled !== "complete";
  }
}

export interface StripePaymentState {
  disputed: boolean;
  lost: number;
  refunded: number;
}

export async function stripePaymentState(
  paymentIntentId: string,
  options: OnAccount,
): Promise<StripePaymentState> {
  const payment = { payment_intent: paymentIntentId, limit: 100 };
  const every = { limit: MAX_PAYMENT_READ };
  const [refunds, disputes] = await Promise.all([
    stripeClient.refunds.list(payment, options).autoPagingToArray(every),
    stripeClient.disputes.list(payment, options).autoPagingToArray(every),
  ]);
  const sum = (rows: { amount: number; status: string | null }[], of: string) =>
    rows.reduce(
      (total, { amount, status }) => total + (status === of ? amount : 0),
      0,
    );
  return {
    refunded: sum(refunds, "succeeded"),
    disputed: disputes.some(({ status }) => !CLOSED_DISPUTES.has(status)),
    lost: sum(disputes, "lost"),
  };
}

export async function recentlyMoved(options: OnAccount) {
  const since = Math.floor(Date.now() / 1000) - MONEY_EVENTS_DAYS * 86_400;
  const paymentIntentIds = new Set<string>();
  for await (const { data } of stripeClient.events.list(
    { types: [...MONEY_EVENTS], created: { gte: since }, limit: 100 },
    options,
  )) {
    const { payment_intent } = data.object as Stripe.Refund | Stripe.Dispute;
    if (typeof payment_intent === "string") {
      paymentIntentIds.add(payment_intent);
    }
  }
  return [...paymentIntentIds];
}

export async function paidOrderId(paymentIntentId: string, options: OnAccount) {
  const { metadata } = await stripeClient.paymentIntents.retrieve(
    paymentIntentId,
    {},
    options,
  );
  return ours(metadata) ? metadata.orderId : undefined;
}

async function returnFee(paymentIntentId: string, options: OnAccount) {
  try {
    const { latest_charge } = await stripeClient.paymentIntents.retrieve(
      paymentIntentId,
      { expand: ["latest_charge.application_fee"] },
      options,
    );
    const fee =
      typeof latest_charge === "string" ? null : latest_charge?.application_fee;
    if (fee && typeof fee !== "string" && fee.amount_refunded < fee.amount) {
      await stripeClient.applicationFees.createRefund(fee.id);
    }
    return "succeeded";
  } catch (error) {
    log.error({ message: "Rechop fee not returned", paymentIntentId, error });
    return null;
  }
}

export async function refundStripePayment(
  paymentIntentId: string,
  options: OnAccount,
  { withFee = false } = {},
) {
  try {
    const { status } = await stripeClient.refunds.create(
      {
        payment_intent: paymentIntentId,
        ...(withFee && { refund_application_fee: true }),
      },
      options,
    );
    return status;
  } catch (error) {
    const code =
      error instanceof Stripe.errors.StripeError ? error.code : undefined;
    if (code === "charge_already_refunded") {
      return withFee ? await returnFee(paymentIntentId, options) : "succeeded";
    }
    if (code === "charge_disputed") {
      return "disputed";
    }
    log.error({ message: "Stripe refund failed", paymentIntentId, error });
    return null;
  }
}

export const stripeItems = (
  {
    lines,
    shippingAmount,
    currency,
  }: {
    currency: CartLine["currency"];
    lines: CartLine[];
    shippingAmount: number;
  },
  covers: { url: string | null; variantId: string }[],
  locale: languageCode,
) => [
  ...lines.map(({ variantId, productName, unitPrice, quantity }) => ({
    name: productName,
    priceInCents: unitPrice,
    currency,
    quantity,
    images: covers
      .filter((cover) => cover.variantId === variantId)
      .flatMap(({ url }) => url ?? []),
  })),
  ...(shippingAmount
    ? [
        {
          name: SHIPPING_LABEL[locale] ?? "Shipping",
          priceInCents: shippingAmount,
          currency,
          quantity: 1,
        },
      ]
    : []),
];

const LINK_BRACKETS = /[[\]]/gu;

export function legalNotice({
  locale,
  promised,
  seller,
  servedAt,
}: {
  locale: languageCode;
  promised: Promised;
  seller: Pick<publicSeller, "legalName" | "siren">;
  servedAt?: string;
}) {
  const page = (path: string) => new URL(`/${locale}/${path}`, servedAt).href;
  const language = languageOf(locale);
  const { maxDays = 0, pickup } = promised;
  return LEGAL_NOTICE[language]({
    due: pickup ? { pickup: pickupTime(pickup, language) } : { days: maxDays },
    seller: `${seller.legalName.replaceAll(LINK_BRACKETS, "")} (SIREN ${seller.siren})`,
    links: servedAt ? { terms: page("terms"), privacy: page("privacy") } : null,
  });
}

export async function expireUnused(sessionId: string, options: OnAccount) {
  try {
    await closeStripeCheckout(sessionId, options);
  } catch (error) {
    log.warn({
      message: "Unused Stripe session not expired",
      sessionId,
      error,
    });
  }
}
