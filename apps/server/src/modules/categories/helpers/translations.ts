import type { Tx } from "@spice-world/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";

import { categoryTranslationTable } from "../../../../drizzle/schema";
import type { LockedLocales } from "../../locales/helpers/queries";

export type Texts = Record<string, string | null>;

export const defaultName = (name: Texts, locales: LockedLocales) =>
  name[locales.find((locale) => locale.isDefault)?.code ?? ""] ?? null;

export async function writeCategoryName(
  tx: Pick<Tx, "delete" | "insert">,
  categoryId: string,
  name: Texts,
) {
  const { locale } = categoryTranslationTable;
  await tx
    .delete(categoryTranslationTable)
    .where(
      and(
        eq(categoryTranslationTable.categoryId, categoryId),
        inArray(locale, Object.keys(name)),
      ),
    );
  const rows = Object.entries(name).flatMap(([code, text]) =>
    text === null ? [] : [{ categoryId, locale: code, name: text }],
  );
  if (rows.length) {
    await tx.insert(categoryTranslationTable).values(rows);
  }
}
