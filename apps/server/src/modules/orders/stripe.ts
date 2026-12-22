import { log } from "evlog";
import Stripe from "stripe";

import { deployment } from "../../lib/env";
import { stripeClient } from "../../lib/stripe";
import type { languageCode } from "../locales/model";
import { SHIPPING_LABEL, STRIPE_LOCALES } from "./constants";
import type { CartLine } from "./helpers/cart";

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

export async function createStripeCheckout({
  stripeAccount,
  orderId,
  applicationFeeAmount,
  items,
  expiresAt,
  email,
  discount,
  origin,
  locale,
}: OnAccount & {
  orderId: string;
  applicationFeeAmount: number;
  items: CheckoutItem[];
  expiresAt: Date;
  email: string;
  discount?: { name: string; amount: number };
  origin: string;
  locale: string;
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
        success_url: new URL(`/${locale}/checkout/success`, origin).href,
        cancel_url: new URL(`/${locale}/cart`, origin).href,
        metadata,
        payment_intent_data: {
          application_fee_amount: applicationFeeAmount,
          metadata,
        },
        customer_email: email,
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

export async function isFullyRefunded(chargeId: string, options: OnAccount) {
  const { refunded, payment_intent } = await stripeClient.charges.retrieve(
    chargeId,
    { expand: ["payment_intent"] },
    options,
  );
  return (
    refunded &&
    typeof payment_intent === "object" &&
    ours(payment_intent?.metadata)
  );
}

export async function refundStripePayment(
  paymentIntentId: string,
  options: OnAccount,
) {
  try {
    const { status } = await stripeClient.refunds.create(
      { payment_intent: paymentIntentId },
      options,
    );
    return status;
  } catch (error) {
    if (
      error instanceof Stripe.errors.StripeError &&
      error.code === "charge_already_refunded"
    ) {
      return "succeeded";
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
