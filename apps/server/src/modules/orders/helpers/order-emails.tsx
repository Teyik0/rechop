import type { Brand } from "@rechop/emails/src/_components/brand";
import {
  languageOf,
  storeBrandName,
} from "@rechop/emails/src/_components/brand";
import OrderConfirmed, {
  confirmedSubject,
} from "@rechop/emails/src/order-confirmed";
import OrderReady, { readySubject } from "@rechop/emails/src/order-ready";
import OrderShipped, { shippedSubject } from "@rechop/emails/src/order-shipped";
import { sender } from "@rechop/server/lib/brand";
import { deployment, env } from "@rechop/server/lib/env";
import { log } from "evlog";
import type { ReactNode } from "react";
import { Resend } from "resend";

import type { readHours } from "../../locations/helpers/pickup";
import type * as OrderModel from "../model";

const resend = new Resend(env.RESEND_API_KEY);

export interface Sender {
  name: string;
  replyTo: string | null;
}

const SEND_MS = 10_000;
const ALREADY_SENT = "invalid_idempotent_request";

const brandOf = (
  order: OrderModel.orderResult,
  { name, replyTo }: Sender,
): Brand => ({
  contactEmail: replyTo,
  language: languageOf(order.locale),
  name: storeBrandName(name),
});

const RETRY_MS = 1000;
const TOO_FAST = "rate_limit_exceeded";

async function send(
  order: OrderModel.orderResult,
  brand: Brand,
  key: string,
  email: { react: ReactNode; subject: string },
  triesLeft = 3,
): Promise<boolean> {
  const { contactEmail, name } = brand;
  const { error } = await resend.emails.send(
    {
      from: sender(name),
      to: order.customer.email,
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
    return await send(order, brand, key, email, triesLeft - 1);
  }
  if (error && error.name !== ALREADY_SENT) {
    log.error({ message: "Order email not sent", id: order.id, key, error });
    return false;
  }
  return true;
}

const placeOf = ({ address, name }: OrderModel.orderPickup) => ({
  ...address,
  name,
});

export async function sendConfirmed(
  order: OrderModel.orderResult,
  from: Sender,
) {
  const { delivery } = order;
  const brand = brandOf(order, from);
  return await send(order, brand, `order-confirmed/${order.id}`, {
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
        pickup={
          delivery.method === "PICKUP"
            ? { place: placeOf(delivery), readyHours: delivery.readyHours }
            : null
        }
        shippingAddress={delivery.method === "HOME" ? delivery.address : null}
      />
    ),
  });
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
  return await send(order, shipped.brand, `order-shipped/${fulfillmentId}`, {
    subject: shippedSubject(shipped),
    react: <OrderShipped {...shipped} />,
  });
}

export async function sendReady(
  order: OrderModel.orderResult,
  fulfillmentId: string,
  from: Sender,
  hours: Awaited<ReturnType<typeof readHours>> | null,
) {
  const { delivery, fulfillments } = order;
  const parcel = fulfillments.find(({ id }) => id === fulfillmentId);
  if (!parcel || delivery.method === "HOME") {
    return false;
  }
  const ready = {
    brand: brandOf(order, from),
    hours,
    instructions: delivery.instructions,
    items: parcel.items,
    order: order.number,
    place: placeOf(delivery),
  };
  return await send(order, ready.brand, `order-ready/${fulfillmentId}`, {
    subject: readySubject(ready),
    react: <OrderReady {...ready} />,
  });
}
