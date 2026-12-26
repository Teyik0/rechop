import type { Tx } from "@rechop/server/lib/db";
import { unseal } from "@rechop/server/lib/seal";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

import {
  carrierAccountTable,
  shippingRateTable,
} from "../../../../drizzle/schema";
import { RELAY_COUNTRY } from "../constants";

const usable = isNull(carrierAccountTable.refusedAt);

export async function carrierKeys(
  tx: Pick<Tx, "select">,
  organizationId: string,
) {
  const [account] = await tx
    .select({
      accessKey: carrierAccountTable.accessKey,
      secretKey: carrierAccountTable.secretKey,
    })
    .from(carrierAccountTable)
    .where(and(eq(carrierAccountTable.organizationId, organizationId), usable));
  return account;
}

export type SealedKeys = NonNullable<Awaited<ReturnType<typeof carrierKeys>>>;

export async function relayPrice(tx: Pick<Tx, "select">, storeId: string) {
  const [offer] = await tx
    .select({
      amount: shippingRateTable.relayAmount,
      organizationId: carrierAccountTable.organizationId,
      secretKey: carrierAccountTable.secretKey,
    })
    .from(shippingRateTable)
    .innerJoin(
      carrierAccountTable,
      and(
        eq(
          carrierAccountTable.organizationId,
          shippingRateTable.organizationId,
        ),
        usable,
      ),
    )
    .where(
      and(
        eq(shippingRateTable.storeId, storeId),
        eq(shippingRateTable.country, RELAY_COUNTRY),
        isNotNull(shippingRateTable.relayAmount),
      ),
    );
  return offer && unseal(offer.secretKey, offer.organizationId)
    ? offer.amount
    : null;
}
