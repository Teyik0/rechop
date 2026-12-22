import type { Brand } from "@rechop/emails/src/_components/brand";
import {
  languageOf,
  storeBrandName,
} from "@rechop/emails/src/_components/brand";
import OrderConfirmed, {
  confirmedSubject,
} from "@rechop/emails/src/order-confirmed";
import OrderShipped, { shippedSubject } from "@rechop/emails/src/order-shipped";
import { sender } from "@rechop/server/lib/brand";
import type { Tx } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { eq } from "drizzle-orm";
import { log } from "evlog";
import type { ReactNode } from "react";
import { Resend } from "resend";

import { storeTable } from "../../../../drizzle/schema";
import type * as OrderModel from "../model";

const resend = new Resend(env.RESEND_API_KEY);

export const readStoreName = async (tx: Tx, storeId: string) => {
  const [store] = await tx
    .select({ name: storeTable.name })
    .from(storeTable)
    .where(eq(storeTable.id, storeId));
  return store?.name;
};

const brandOf = (order: OrderModel.orderResult, storeName: string): Brand => ({
  language: languageOf(order.locale),
  name: storeBrandName(storeName),
});

async function send(
  order: OrderModel.orderResult,
  { name }: Brand,
  email: { react: ReactNode; subject: string },
) {
  const to = order.customer.email;
  if (!to) {
    return;
  }
  try {
    const { error } = await resend.emails.send({
      from: sender(name),
      to,
      ...email,
    });
    if (error) {
      throw error;
    }
  } catch (error) {
    log.error({ message: "Order email not sent", id: order.id, error });
  }
}

export async function sendConfirmed(
  order: OrderModel.orderResult,
  storeName: string,
) {
  const brand = brandOf(order, storeName);
  await send(order, brand, {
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
  });
}

export async function sendShipped(
  order: OrderModel.orderResult,
  fulfillmentId: string,
  storeName: string,
) {
  const { fulfillments, number } = order;
  const index = fulfillments.findIndex(({ id }) => id === fulfillmentId);
  const parcel = fulfillments[index];
  if (!parcel) {
    return;
  }
  const shipped = {
    brand: brandOf(order, storeName),
    items: parcel.items,
    order: number,
    parcel: index + 1,
    parcels: fulfillments.length,
    trackingNumber: parcel.trackingNumber ?? "",
  };
  await send(order, shipped.brand, {
    subject: shippedSubject(shipped),
    react: <OrderShipped {...shipped} />,
  });
}
