import type { Brand } from "@rechop/emails/src/_components/brand";
import {
  languageOf,
  storeBrandName,
} from "@rechop/emails/src/_components/brand";
import OrderConfirmed, {
  confirmedSubject,
} from "@rechop/emails/src/order-confirmed";
import OrderShipped, { shippedSubject } from "@rechop/emails/src/order-shipped";
import WithdrawalReceived, {
  withdrawnSubject,
} from "@rechop/emails/src/withdrawal-received";
import { sender } from "@rechop/server/lib/brand";
import { deployment, env } from "@rechop/server/lib/env";
import { log } from "evlog";
import type { ReactNode } from "react";
import { Resend } from "resend";

import type { withdrawalTable } from "../../../../drizzle/schema";
import type * as OrderModel from "../model";

const resend = new Resend(env.RESEND_API_KEY);

export interface Sender {
  name: string;
  replyTo: string | null;
}

const SEND_MS = 10_000;
const ALREADY_SENT = "invalid_idempotent_request";

const brandOf = (
  { locale }: Pick<OrderModel.orderResult, "locale">,
  { name, replyTo }: Sender,
): Brand => ({
  contactEmail: replyTo,
  language: languageOf(locale),
  name: storeBrandName(name),
});

const RETRY_MS = 1000;
const TOO_FAST = "rate_limit_exceeded";

async function send(
  to: string,
  brand: Brand,
  key: string,
  email: { react: ReactNode; subject: string },
  triesLeft = 3,
): Promise<boolean> {
  const { contactEmail, name } = brand;
  const { error } = await resend.emails.send(
    {
      from: sender(name),
      to,
      replyTo: contactEmail ?? undefined,
      ...email,
    },
    {
      idempotencyKey: `${deployment}/${key}`,
      signal: AbortSignal.timeout(SEND_MS),
    },
  );
  if (error?.name === TOO_FAST && triesLeft > 1) {
    await Bun.sleep(RETRY_MS);
    return await send(to, brand, key, email, triesLeft - 1);
  }
  if (error && error.name !== ALREADY_SENT) {
    log.error({ message: "Email not sent", key, error });
    return false;
  }
  return true;
}

export async function sendConfirmed(
  order: OrderModel.orderResult,
  from: Sender,
) {
  const brand = brandOf(order, from);
  return await send(
    order.customer.email,
    brand,
    `order-confirmed/${order.id}`,
    {
      subject: confirmedSubject({ brand, order: order.number }),
      react: (
        <OrderConfirmed
          amounts={{
            discount: order.discountAmount,
            shipping: order.shippingAmount,
            subtotal: order.subtotalAmount,
            tax: order.taxAmount,
            total: order.totalAmount,
          }}
          brand={brand}
          currency={order.currency}
          items={order.items}
          order={order.number}
          shippingAddress={order.shippingAddress}
        />
      ),
    },
  );
}

export async function sendShipped(
  order: OrderModel.orderResult,
  fulfillmentId: string,
  from: Sender,
) {
  const { fulfillments, number } = order;
  const index = fulfillments.findIndex(({ id }) => id === fulfillmentId);
  const parcel = fulfillments[index];
  if (!parcel) {
    return false;
  }
  const shipped = {
    brand: brandOf(order, from),
    items: parcel.items,
    order: number,
    parcel: index + 1,
    parcels: fulfillments.length,
    trackingNumber: parcel.trackingNumber ?? "",
  };
  return await send(
    order.customer.email,
    shipped.brand,
    `order-shipped/${fulfillmentId}`,
    {
      subject: shippedSubject(shipped),
      react: <OrderShipped {...shipped} />,
    },
  );
}

export async function sendWithdrawn(
  {
    email,
    id,
    items,
    locale,
    name,
    orderId,
    orderNumber,
    receivedAt,
  }: typeof withdrawalTable.$inferSelect,
  from: Sender,
) {
  const brand = brandOf({ locale }, from);
  return await send(email, brand, `withdrawal-received/${id}`, {
    subject: withdrawnSubject({ brand, order: orderNumber }),
    react: (
      <WithdrawalReceived
        brand={brand}
        email={email}
        order={orderNumber}
        receivedAt={receivedAt}
        someItems={items !== null}
        typed={orderId ? { items, name } : null}
      />
    ),
  });
}
