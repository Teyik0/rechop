import type { Tx } from "@spice-world/server/lib/db";

import { collectionTranslationTable } from "../../../../drizzle/schema";
import type { Texts } from "../../locales/helpers/translations";
import { replaceTexts } from "../../locales/helpers/translations";

export async function writeCollectionName(
  tx: Pick<Tx, "delete" | "insert">,
  collectionId: string,
  name: Texts,
) {
  await replaceTexts(
    tx,
    collectionTranslationTable,
    collectionTranslationTable.collectionId,
    [{ id: collectionId, texts: name }],
    (rows) =>
      tx.insert(collectionTranslationTable).values(
        rows.map(({ locale, text }) => ({
          collectionId,
          locale,
          name: text,
        })),
      ),
  );
}
