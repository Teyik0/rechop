import { treaty } from "@elysia/eden";
import { cartRouter } from "@rechop/server/modules/carts";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { eq } from "drizzle-orm";

import {
  customerTable,
  orderTable,
  storeSiteTable,
} from "../../drizzle/schema";
import { spiceWorldStoreId, testDb } from "../setup";
import {
  delivery,
  expectDefined,
  LOCALE,
  pagesOf,
  randomLowerString,
  shopPages,
  termsIdOf,
} from "./helper";

export const inFrench = { query: { locale: LOCALE } };

export const guestEmail = () => `guest-${randomLowerString(14)}@example.com`;

type Sent = Partial<Omit<OrderModel.checkoutBody, "guest">> &
  Pick<OrderModel.guest, "items"> &
  Partial<OrderModel.guest>;

export const guestAt = (
  storeId = spiceWorldStoreId,
  headers: Record<string, string> = {},
) => {
  const { cart, checkout } = treaty(cartRouter, {
    headers: () => headers,
  }).stores({
    storeId,
  });
  const ask = async ({
    discountCode,
    email = guestEmail(),
    items,
    name = "Camille Durand",
    replaces,
    ...body
  }: Sent) =>
    await checkout.post(
      {
        ...shopPages,
        delivery,
        termsId: await termsIdOf(storeId),
        ...body,
        guest: { discountCode, email, items, name, replaces },
      },
      inFrench,
    );
  const order = async (sent: Sent) => {
    const { data, error } = await ask(sent);
    if (error) {
      throw new Error(JSON.stringify(error.value));
    }
    expectDefined(data);
    return data.order;
  };
  return { ask, cart, checkout, order };
};

export const orderRow = async (id: string) => {
  const [row] = await testDb.db
    .select()
    .from(orderTable)
    .where(eq(orderTable.id, id));
  expectDefined(row);
  return row;
};

export const guestSheets = (email: string) =>
  testDb.db.select().from(customerTable).where(eq(customerTable.email, email));

export const proveSite = async ({
  organizationId = testDb.shopOrganizationId,
  storeId = spiceWorldStoreId,
}: {
  organizationId?: string;
  storeId?: string;
} = {}) => {
  const host = `site-${randomLowerString(10)}.example.com`;
  const provenAt = new Date();
  await testDb.db.insert(storeSiteTable).values({
    host,
    organizationId,
    storeId,
    verifiedAt: provenAt,
    checkedAt: provenAt,
  });
  return { host, origin: `https://${host}`, pages: pagesOf(`https://${host}`) };
};
