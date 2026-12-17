import OrderShipped, { shippedSubject } from "@rechop/emails/src/order-shipped";
import type { Tx } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { eq } from "drizzle-orm";
import { log } from "evlog";
import { Resend } from "resend";

import { orderTable, storeTable, userTable } from "../../../../drizzle/schema";
import type * as FulfillmentModel from "../model";

const resend = new Resend(env.RESEND_API_KEY);

export const readRecipient = async (tx: Tx, orderId: string) => {
  const [recipient] = await tx
    .select({
      email: userTable.email,
      locale: orderTable.locale,
      storeName: storeTable.name,
    })
    .from(orderTable)
    .innerJoin(userTable, eq(userTable.id, orderTable.userId))
    .innerJoin(storeTable, eq(storeTable.id, orderTable.storeId))
    .where(eq(orderTable.id, orderId));
  return recipient;
};

export async function sendShipped(
  {
    id,
    items,
    number,
    order,
    parcels,
    ...parcel
  }: FulfillmentModel.fulfillmentResult,
  recipient: Awaited<ReturnType<typeof readRecipient>>,
) {
  if (!recipient) {
    return;
  }
  const shipped = {
    items,
    locale: recipient.locale,
    order: order.number,
    parcel: number,
    parcels,
    storeName: recipient.storeName,
    trackingNumber: parcel.trackingNumber ?? "",
  };
  const { error } = await resend.emails.send({
    from: "Spice World <orders@spiceworld.com>",
    to: recipient.email,
    subject: shippedSubject(shipped),
    react: <OrderShipped {...shipped} />,
  });
  if (error) {
    log.warn({ message: "Shipping email not sent", id, error });
  }
}
