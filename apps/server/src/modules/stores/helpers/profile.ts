import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { eq } from "drizzle-orm";

import { storeTable } from "../../../../drizzle/schema";
import { googleOffered } from "../../customer-accounts/helpers/google";
import { freeShippingFrom } from "../../discounts/helpers/redeem";
import { storePricing } from "../../price-lists/helpers/queries";
import { StoreNotFound } from "../errors";
import type * as StoreModel from "../model";
import type { Shop } from "./queries";
import { ratesOf, readRates } from "./shipping";

export const readProfile = async ({
  id,
  locales,
  name,
  organizationId,
}: Shop): Promise<StoreModel.hostResult | StoreNotFound> =>
  await withTenant(
    organizationId,
    async (tx) => {
      const [[contact], pricing] = await Promise.all([
        tx
          .select({ email: storeTable.contactEmail })
          .from(storeTable)
          .where(eq(storeTable.id, id)),
        storePricing(tx, id),
      ]);
      return !contact || pricing instanceof Error
        ? new StoreNotFound()
        : {
            id,
            name,
            contactEmail: contact.email,
            currency: pricing.currency,
            locales,
            shipping: ratesOf(await readRates(tx, [id]), id),
            freeShippingFrom: await freeShippingFrom(tx, pricing),
            googleSignIn: googleOffered(),
          };
    },
    SNAPSHOT,
  );
