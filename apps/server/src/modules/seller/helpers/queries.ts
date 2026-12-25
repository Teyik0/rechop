import type { Tx } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { isLiveKey } from "@rechop/server/lib/stripe-key";
import { eq, sql } from "drizzle-orm";

import { sellerTable } from "../../../../drizzle/schema";
import type { MISSING_TO_SELL } from "../constants";
import { DEMO_SIREN } from "../constants";
import type * as SellerModel from "../model";

export const readSeller = async (tx: Tx) =>
  await tx.query.seller.findFirst({
    columns: { organizationId: false, createdAt: false, updatedAt: false },
  });

export const isInvented = (siren: string | null | undefined) =>
  siren === DEMO_SIREN && isLiveKey(env.STRIPE_SECRET_KEY);

export async function missingToSell(
  tx: Tx,
): Promise<(typeof MISSING_TO_SELL)[number][]> {
  const seller = await tx.query.seller.findFirst({
    columns: { siren: true, vatExempt: true },
  });
  if (!seller || isInvented(seller.siren)) {
    return ["SELLER"];
  }
  return seller.vatExempt ? [] : ["VAT"];
}

export async function writeSeller(
  tx: Tx,
  seller: SellerModel.putBody,
  expectedVersion: number,
) {
  const written =
    expectedVersion === 0
      ? await tx
          .insert(sellerTable)
          .values(seller)
          .onConflictDoNothing()
          .returning({ version: sellerTable.version })
      : await tx
          .update(sellerTable)
          .set({ ...seller, version: sql`${sellerTable.version} + 1` })
          .where(eq(sellerTable.version, expectedVersion))
          .returning({ version: sellerTable.version });
  return written.length > 0;
}
