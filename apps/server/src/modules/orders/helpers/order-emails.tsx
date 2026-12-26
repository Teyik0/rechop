import type { Brand, Language } from "@rechop/emails/src/_components/brand";
import {
  languageOf,
  storeBrandName,
} from "@rechop/emails/src/_components/brand";
import NewOrder, { newOrderSubject } from "@rechop/emails/src/new-order";
import OrderConfirmed, {
  confirmedSubject,
} from "@rechop/emails/src/order-confirmed";
import OrderReady, { readySubject } from "@rechop/emails/src/order-ready";
import OrderShipped, { shippedSubject } from "@rechop/emails/src/order-shipped";
import WithdrawalReceived, {
  withdrawnSubject,
} from "@rechop/emails/src/withdrawal-received";
import { sender } from "@rechop/server/lib/brand";
import { deployment, env } from "@rechop/server/lib/env";
import { log } from "evlog";
import type { ComponentProps, ReactNode } from "react";
import { Resend } from "resend";

import type { withdrawalTable } from "../../../../drizzle/schema";
import { NETWORK_NAMES } from "../../carriers/constants";
import type { readHours } from "../../locations/helpers/pickup";
import type * as OrderModel from "../model";
import type { Contract } from "./attachments";
import { contractFiles } from "./attachments";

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
  email: {
    attachments?: { content: Buffer; filename: string }[];
    react: ReactNode;
    subject: string;
  },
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

const placeOf = ({
  address,
  name,
}: OrderModel.orderPickup | OrderModel.orderRelay) => ({
  ...address,
  name,
});

const relayOf = ({ delivery }: OrderModel.orderResult) =>
  delivery.method === "RELAY"
    ? { network: NETWORK_NAMES[delivery.network], place: placeOf(delivery) }
    : null;

export async function sendConfirmed(
  order: OrderModel.orderResult,
  from: Sender,
  contract: Contract,
) {
  const { delivery } = order;
  const brand = brandOf(order, from);
  return await send(
    order.customer.email,
    brand,
    `order-confirmed/${order.id}`,
    {
      subject: confirmedSubject({ brand, order: order.number }),
      attachments: await contractFiles(order, brand.language, contract),
      react: (
        <OrderConfirmed
          amounts={{
            discount: order.discountAmount,
            shipping: order.shippingAmount,
            subtotal: order.subtotalAmount,
            total: order.totalAmount,
          }}
          brand={brand}
          currency={order.currency}
          exported={order.taxScheme === "EXPORT"}
          items={order.items}
          maxDays={order.maxDays}
          order={order.number}
          pickup={
            delivery.method === "PICKUP" && order.pickupAt
              ? {
                  at: order.pickupAt,
                  place: placeOf(delivery),
                  timeZone: delivery.timeZone,
                }
              : null
          }
          relay={relayOf(order)}
          seller={contract.seller ?? null}
          shippingAddress={delivery.method === "HOME" ? delivery.address : null}
          taxes={order.taxes}
          withdrawal={contract.withdrawal}
          withTerms={contract.terms !== undefined}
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
    relay: relayOf(order),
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
    orderNumber,
    receivedAt,
  }: typeof withdrawalTable.$inferSelect & {
    items: ComponentProps<typeof WithdrawalReceived>["items"];
    orderNumber: number;
  },
  from: Sender,
) {
  const brand = brandOf({ locale }, from);
  return await send(email, brand, `withdrawal-received/${id}`, {
    subject: withdrawnSubject({ brand, order: orderNumber }),
    react: (
      <WithdrawalReceived
        brand={brand}
        email={email}
        items={items}
        name={name}
        order={orderNumber}
        receivedAt={receivedAt}
      />
    ),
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
  if (!parcel || delivery.method !== "PICKUP") {
    return false;
  }
  const ready = {
    brand: brandOf(order, from),
    hours,
    instructions: delivery.instructions,
    items: parcel.items,
    order: order.number,
    pickup: order.pickupAt && {
      at: order.pickupAt,
      timeZone: delivery.timeZone,
    },
    place: placeOf(delivery),
  };
  return await send(
    order.customer.email,
    ready.brand,
    `order-ready/${fulfillmentId}`,
    {
      subject: readySubject(ready),
      react: <OrderReady {...ready} />,
    },
  );
}

export interface Alert {
  language: Language;
  order: OrderModel.orderResult;
  place: { email: string; name: string };
  store: string;
}

const withContents =
  (lines: OrderModel.orderResult["items"]) =>
  ({ orderItemId, quantity, ...item }: OrderModel.parcelItem) => {
    const line = lines.find(({ id }) => id === orderItemId);
    return {
      ...item,
      id: orderItemId,
      quantity,
      contents:
        line && quantity !== null
          ? line.children.map((child) => ({
              ...child,
              quantity: (child.quantity * quantity) / line.quantity,
            }))
          : [],
    };
  };

export async function sendNewOrder(
  { language, order, place, store }: Alert,
  fulfillmentId: string,
) {
  const {
    customer,
    delivery,
    fulfillments,
    id,
    items,
    number,
    paidAt,
    pickupAt,
  } = order;
  const parcel = fulfillments.find((one) => one.id === fulfillmentId);
  if (!parcel) {
    return false;
  }
  const brand = { language, name: storeBrandName(store) };
  const alert = {
    brand,
    buyer: customer.name,
    items: parcel.items.map(withContents(items)),
    link: new URL(`/orders/${id}`, env.DASHBOARD_URL).href,
    moved: fulfillments.some(
      ({ createdAt }) => paidAt !== null && createdAt > paidAt,
    ),
    order: number,
    partial: fulfillments.length > 1,
    pickup:
      delivery.method === "PICKUP" && pickupAt
        ? { at: pickupAt, timeZone: delivery.timeZone }
        : null,
    place: place.name,
  };
  return await send(place.email, brand, `order-new/${fulfillmentId}`, {
    subject: newOrderSubject(alert),
    react: <NewOrder {...alert} />,
  });
}
