import type { Tx } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { isLiveKey } from "@rechop/server/lib/stripe-key";
import { desc, eq } from "drizzle-orm";

import { orderTable, sellerTable } from "../../../../drizzle/schema";
import { currentText } from "../../legal-texts/helpers/queries";
import type { languageCode } from "../../locales/model";
import { DEMO_SIREN, MISSING_TO_SELL } from "../constants";
import { StoreNotReady } from "../errors";
import type * as SellerModel from "../model";

const shown = {
  id: sellerTable.id,
  version: sellerTable.version,
  legalName: sellerTable.legalName,
  legalForm: sellerTable.legalForm,
  shareCapital: sellerTable.shareCapital,
  siren: sellerTable.siren,
  registry: sellerTable.registry,
  vatExempt: sellerTable.vatExempt,
  vatNumber: sellerTable.vatNumber,
  address: sellerTable.address,
  email: sellerTable.email,
  phone: sellerTable.phone,
  publisher: sellerTable.publisher,
  mediator: sellerTable.mediator,
  packagingId: sellerTable.packagingId,
  createdAt: sellerTable.createdAt,
};

export async function currentSeller(tx: Pick<Tx, "select">) {
  const [seller] = await tx
    .select(shown)
    .from(sellerTable)
    .orderBy(desc(sellerTable.version))
    .limit(1);
  return seller;
}

export async function sellerOf(tx: Pick<Tx, "select">, orderId: string) {
  const [seller] = await tx
    .select(shown)
    .from(orderTable)
    .innerJoin(sellerTable, eq(sellerTable.id, orderTable.sellerId))
    .where(eq(orderTable.id, orderId));
  return seller;
}

export const isInvented = (siren: string | null | undefined) =>
  siren === DEMO_SIREN && isLiveKey(env.STRIPE_SECRET_KEY);

export async function readyToSell(tx: Tx, locale: languageCode) {
  const seller = await currentSeller(tx);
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

export async function addSeller(
  tx: Pick<Tx, "insert">,
  seller: SellerModel.putBody,
  version: number,
) {
  const [added] = await tx
    .insert(sellerTable)
    .values({ id: Bun.randomUUIDv7(), ...seller, version })
    .onConflictDoNothing()
    .returning({ id: sellerTable.id });
  return added !== undefined;
}
