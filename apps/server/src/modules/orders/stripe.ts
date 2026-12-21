import { log } from "evlog";
import Stripe from "stripe";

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

export const checkoutSession = (sessionId: string) =>
  stripeClient.checkout.sessions.retrieve(sessionId);

const isStripeLocale = (
  code: string,
): code is Stripe.Checkout.SessionCreateParams.Locale =>
  STRIPE_LOCALES.has(code);

export async function createStripeCheckout({
  items,
  metadata,
  expiresAt,
  email,
  discount,
  origin,
  locale,
}: {
  items: CheckoutItem[];
  metadata: Record<string, string>;
  expiresAt: Date;
  email: string;
  discount?: { name: string; amount: number };
  origin: string;
  locale: string;
}) {
  let coupon: Stripe.Coupon | undefined;
  try {
    coupon =
      discount &&
      (await stripeClient.coupons.create({
        amount_off: discount.amount,
        currency: items[0]?.currency.toLowerCase() ?? "eur",
        duration: "once",
        max_redemptions: 1,
        name: discount.name,
      }));
    const session = await stripeClient.checkout.sessions.create({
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
      customer_email: email,
      ...(coupon && { discounts: [{ coupon: coupon.id }] }),
    });
    return {
      id: session.id,
      url: session.url,
      status: session.status,
      couponId: coupon?.id,
    };
  } catch (error) {
    log.error({ message: "Stripe checkout failed", error });
    if (coupon) {
      await deleteStripeCoupon(coupon.id);
    }
    return null;
  }
}

export async function deleteStripeCoupon(couponId: string) {
  try {
    await stripeClient.coupons.del(couponId);
  } catch (error) {
    log.warn({ message: "Unused Stripe coupon not deleted", couponId, error });
  }
}

export async function closeStripeCheckout(sessionId: string) {
  const { sessions } = stripeClient.checkout;
  const { status } = await sessions.retrieve(sessionId);
  if (status !== "open") {
    return status !== "complete";
  }
  try {
    await sessions.expire(sessionId);
    return true;
  } catch (error) {
    const { status: settled } = await sessions.retrieve(sessionId);
    if (settled === "open") {
      throw error;
    }
    return settled !== "complete";
  }
}

export async function isFullyRefunded(chargeId: string) {
  const { refunded } = await stripeClient.charges.retrieve(chargeId);
  return refunded;
}

export async function refundStripePayment(
  paymentIntentId: string,
  idempotencyKey?: string,
) {
  try {
    const params = { payment_intent: paymentIntentId };
    const { status } = await (idempotencyKey
      ? stripeClient.refunds.create(params, { idempotencyKey })
      : stripeClient.refunds.create(params));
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
  covers: { productId: string | null; url: string }[],
  locale: languageCode,
) => [
  ...lines.map(({ productId, productName, unitPrice, quantity }) => ({
    name: productName,
    priceInCents: unitPrice,
    currency,
    quantity,
    images: covers
      .filter((cover) => cover.productId === productId)
      .map(({ url }) => url),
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

export async function expireUnused(sessionId: string) {
  try {
    await closeStripeCheckout(sessionId);
  } catch (error) {
    log.warn({
      message: "Unused Stripe session not expired",
      sessionId,
      error,
    });
  }
}
