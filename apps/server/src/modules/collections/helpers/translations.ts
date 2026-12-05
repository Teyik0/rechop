import type { Tx } from "@spice-world/server/lib/db";
import { rowColumn } from "@spice-world/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";

import { collectionTranslationTable } from "../../../../drizzle/schema";

export async function writeCollectionName(
  tx: Tx,
  collectionId: string,
  name: Record<string, string | null>,
) {
  const entries = Object.entries(name);
  const removed = entries.flatMap(([locale, text]) =>
    text === null ? [locale] : [],
  );
  const rows = entries.flatMap(([locale, text]) =>
    text === null ? [] : [{ collectionId, locale, name: text }],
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
        set: { name: rowColumn("excluded", collectionTranslationTable.name) },
      });
  }
}
