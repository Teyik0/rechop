import type { Tx } from "@spice-world/server/lib/db";

import {
  attributeTranslationTable,
  attributeValueTranslationTable,
} from "../../../../drizzle/schema";
import type { Texts } from "../../locales/helpers/translations";
import { replaceTexts } from "../../locales/helpers/translations";

export async function writeAttributeNames(
  tx: Pick<Tx, "delete" | "insert">,
  categoryId: string,
  edits: { id: string; name: Texts }[],
) {
  await replaceTexts(
    tx,
    attributeTranslationTable,
    attributeTranslationTable.attributeId,
    edits.map(({ id, name }) => ({ id, texts: name })),
    (rows) =>
      tx.insert(attributeTranslationTable).values(
        rows.map(({ edit, locale, text }) => ({
          attributeId: edit.id,
          categoryId,
          locale,
          name: text,
        })),
      ),
  );
}

export async function writeAttributeValues(
  tx: Pick<Tx, "delete" | "insert">,
  edits: { id: string; attributeId: string; value: Texts }[],
) {
  await replaceTexts(
    tx,
    attributeValueTranslationTable,
    attributeValueTranslationTable.attributeValueId,
    edits.map(({ id, attributeId, value }) => ({
      id,
      attributeId,
      texts: value,
    })),
    (rows) =>
      tx.insert(attributeValueTranslationTable).values(
        rows.map(({ edit, locale, text }) => ({
          attributeValueId: edit.id,
          attributeId: edit.attributeId,
          locale,
          value: text,
        })),
      ),
  );
}
