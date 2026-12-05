import type { Tx } from "@spice-world/server/lib/db";
import { rowColumn } from "@spice-world/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";

import { collectionTranslationTable } from "../../../../drizzle/schema";
import { TranslationIncomplete } from "../../locales/errors";
import type * as CollectionModel from "../model";

export async function writeTranslations(
  tx: Tx,
  collectionId: string,
  translations: Record<string, CollectionModel.collectionTranslation | null>,
) {
  const entries = Object.entries(translations);
  const removed = entries.flatMap(([locale, text]) => (text ? [] : [locale]));
  const rows = entries.flatMap(([locale, text]) =>
    text ? [{ collectionId, locale, ...text }] : [],
  );
  if (removed.length) {
    await tx
      .delete(collectionTranslationTable)
      .where(
        and(
          eq(collectionTranslationTable.collectionId, collectionId),
          inArray(collectionTranslationTable.locale, removed),
        ),
      );
  }
  if (rows.length) {
    await tx
      .insert(collectionTranslationTable)
      .values(rows)
      .onConflictDoUpdate({
        target: [
          collectionTranslationTable.collectionId,
          collectionTranslationTable.locale,
        ],
        set: {
          handle: rowColumn("excluded", collectionTranslationTable.handle),
          name: rowColumn("excluded", collectionTranslationTable.name),
        },
      });
  }
}

export function completed(
  current: CollectionModel.collectionResult["translations"],
  translations: NonNullable<CollectionModel.patchBody["translations"]>,
) {
  const texts: Record<string, CollectionModel.collectionTranslation | null> =
    {};
  for (const [locale, text] of Object.entries(translations)) {
    const { handle, name } = { ...current[locale], ...text };
    if (text && !(handle && name)) {
      return new TranslationIncomplete(locale);
    }
    texts[locale] =
      text && ({ handle, name } as CollectionModel.collectionTranslation);
  }
  return texts;
}
