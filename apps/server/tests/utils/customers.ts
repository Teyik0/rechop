import { eq } from "drizzle-orm";

import {
  customerCodeTable,
  customerLoginTable,
  customerSessionTable,
  customerTable,
} from "../../drizzle/schema";
import { spiceWorldStoreId, testDb } from "../setup";
import { proveSite } from "./guests";
import { createMember, createShop } from "./helper";
import { visitorOn as visitorAt } from "./visitors";

export { codeSentTo, customerEmail, PASSWORD, wrong } from "./visitors";

export const otherMerchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  const { id: storeId } = await createShop(cookie);
  return { storeId, site: await proveSite({ organizationId, storeId }) };
};

export const visitorOn = (
  origin: string | null,
  storeId = spiceWorldStoreId,
  extra: Record<string, string> = {},
) => visitorAt(origin, storeId, extra);

export const sheetsOf = (email: string) =>
  testDb.db.select().from(customerTable).where(eq(customerTable.email, email));

export const heldOn = async (customerId: string, email: string) => ({
  logins: await testDb.db.$count(
    customerLoginTable,
    eq(customerLoginTable.customerId, customerId),
  ),
  sessions: await testDb.db.$count(
    customerSessionTable,
    eq(customerSessionTable.customerId, customerId),
  ),
  codes: await testDb.db.$count(
    customerCodeTable,
    eq(customerCodeTable.email, email),
  ),
});
