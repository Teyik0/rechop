import type { Tx } from "@spice-world/server/lib/db";
import { and, eq } from "drizzle-orm";

import {
  discountTable,
  discountTranslationTable,
} from "../../../../drizzle/schema";
import { patchProblem } from "../../errors";
import { lockLocales } from "../../locales/helpers/queries";
import type { Texts } from "../../locales/helpers/translations";
import {
  replaceTexts,
  textByLocale,
  textEditProblems,
} from "../../locales/helpers/translations";
import type { textEdits } from "../../locales/model";
import { DiscountNotFound } from "../errors";
import { ownDiscount } from "./queries";

export async function reviewNames(
  tx: Tx,
  discountId: string,
  translations: textEdits | undefined,
) {
  if (!translations) {
    return;
  }
  const locales = await lockLocales(tx);
  const names = await tx
    .select({
      locale: discountTranslationTable.locale,
      name: discountTranslationTable.name,
    })
    .from(discountTranslationTable)
    .innerJoin(
      discountTable,
      eq(discountTable.id, discountTranslationTable.discountId),
    )
    .where(
      and(eq(discountTranslationTable.discountId, discountId), ownDiscount),
    );
  if (!names.length) {
    return new DiscountNotFound();
  }
  return patchProblem(
    textEditProblems(
      { field: "translations", owner: "This discount" },
      locales,
      textByLocale(names, "name"),
      translations,
    ),
  );
}

export async function writeDiscountName(
  tx: Pick<Tx, "delete" | "insert">,
  discountId: string,
  name: Texts,
) {
  await replaceTexts(
    tx,
    discountTranslationTable,
    discountTranslationTable.discountId,
    [{ id: discountId, texts: name }],
    (rows) =>
      tx
        .insert(discountTranslationTable)
        .values(
          rows.map(({ locale, text }) => ({ discountId, locale, name: text })),
        ),
  );
}
