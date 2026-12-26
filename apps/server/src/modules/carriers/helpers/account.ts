import { boxtalTestMode } from "@rechop/server/lib/boxtal";
import type { Tx } from "@rechop/server/lib/db";
import { unseal } from "@rechop/server/lib/seal";
import { and, eq, isNull, sql } from "drizzle-orm";

import { carrierAccountTable } from "../../../../drizzle/schema";
import type * as CarrierModel from "../model";
import type { SealedKeys } from "./keys";

export async function readAccount(
  tx: Tx,
): Promise<CarrierModel.carrierAccount | undefined> {
  const account = await tx.query.carrierAccount.findFirst({
    columns: { organizationId: true, refusedAt: true, secretKey: true },
  });
  if (!account) {
    return;
  }
  const { organizationId, refusedAt, secretKey } = account;
  const usable = !refusedAt && unseal(secretKey, organizationId);
  return { status: usable ? "ACTIVE" : "REFUSED", testMode: boxtalTestMode };
}

export async function saveKeys(tx: Tx, keys: SealedKeys) {
  await tx
    .insert(carrierAccountTable)
    .values(keys)
    .onConflictDoUpdate({
      target: carrierAccountTable.organizationId,
      set: { ...keys, refusedAt: null },
    });
}

export async function refuseKeys(tx: Tx, { secretKey }: SealedKeys) {
  await tx
    .update(carrierAccountTable)
    .set({ refusedAt: sql`CURRENT_TIMESTAMP` })
    .where(
      and(
        eq(carrierAccountTable.secretKey, secretKey),
        isNull(carrierAccountTable.refusedAt),
      ),
    );
}

export async function dropAccount(tx: Tx) {
  const dropped = await tx
    .delete(carrierAccountTable)
    .returning({ id: carrierAccountTable.organizationId });
  return dropped.length > 0;
}
