import type { Tx } from "@spice-world/server/lib/db";

import { categoryTranslationTable } from "../../../../drizzle/schema";
import type { Texts } from "../../locales/helpers/translations";
import { replaceTexts } from "../../locales/helpers/translations";

export async function writeCategoryName(
  tx: Pick<Tx, "delete" | "insert">,
  categoryId: string,
  name: Texts,
) {
  await replaceTexts(
    tx,
    categoryTranslationTable,
    categoryTranslationTable.categoryId,
    [{ id: categoryId, texts: name }],
    (rows) =>
      tx
        .insert(categoryTranslationTable)
        .values(
          rows.map(({ locale, text }) => ({ categoryId, locale, name: text })),
        ),
  );
}
