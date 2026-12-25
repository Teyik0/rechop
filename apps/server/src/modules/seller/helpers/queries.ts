import type { Tx } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { isLiveKey } from "@rechop/server/lib/stripe-key";
import { eq, sql } from "drizzle-orm";

import { sellerTable } from "../../../../drizzle/schema";
import { currentText } from "../../legal-texts/helpers/queries";
import type { languageCode } from "../../locales/model";
import { DEMO_SIREN, MISSING_TO_SELL } from "../constants";
import { StoreNotReady } from "../errors";
import type * as SellerModel from "../model";

export const readSeller = async (tx: Tx) =>
  await tx.query.seller.findFirst({
    columns: { organizationId: false, createdAt: false, updatedAt: false },
  });

export const isInvented = (siren: string | null | undefined) =>
  siren === DEMO_SIREN && isLiveKey(env.STRIPE_SECRET_KEY);

export async function readyToSell(tx: Tx, locale: languageCode) {
  const seller = await readSeller(tx);
  const terms = await currentText(tx, "TERMS", locale);
  const privacy = await currentText(tx, "PRIVACY", locale);
  const invented = isInvented(seller?.siren);
  if (seller?.vatExempt && !invented && terms && privacy) {
    return { seller, termsId: terms.id };
  }
  const missing: Record<(typeof MISSING_TO_SELL)[number], boolean> = {
    SELLER: !seller || invented,
    VAT: seller?.vatExempt === false,
    TERMS: !terms,
    PRIVACY: !privacy,
  };
  return new StoreNotReady(MISSING_TO_SELL.filter((what) => missing[what]));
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
