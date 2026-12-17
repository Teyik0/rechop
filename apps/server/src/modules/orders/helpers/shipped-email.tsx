import OrderShipped, { shippedSubject } from "@rechop/emails/src/order-shipped";
import type { Tx } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { eq } from "drizzle-orm";
import { log } from "evlog";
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

export async function sendShipped(
  { fulfillments, locale, number, user }: OrderModel.orderResult,
  fulfillmentId: string,
  storeName: string,
) {
  const index = fulfillments.findIndex(({ id }) => id === fulfillmentId);
  const parcel = fulfillments[index];
  if (!parcel) {
    return;
  }
  const shipped = {
    items: parcel.items,
    locale,
    order: number,
    parcel: index + 1,
    parcels: fulfillments.length,
    storeName,
    trackingNumber: parcel.trackingNumber ?? "",
  };
  const { error } = await resend.emails.send({
    from: "Spice World <orders@spiceworld.com>",
    to: user.email,
    subject: shippedSubject(shipped),
    react: <OrderShipped {...shipped} />,
  });
  if (error) {
    log.warn({
      message: "Shipping email not sent",
      id: fulfillmentId,
      error,
    });
  }
}
