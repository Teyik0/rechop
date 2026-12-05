import type { Tx } from "@spice-world/server/lib/db";
import { and, eq, inArray, or } from "drizzle-orm";

import {
  attributeTranslationTable,
  attributeValueTranslationTable,
} from "../../../../drizzle/schema";

export type Texts = Record<string, string | null>;

export const names = {
  columns: { locale: true as const, name: true as const },
  orderBy: { locale: "asc" as const },
};
export const values = {
  columns: { locale: true as const, value: true as const },
  orderBy: { locale: "asc" as const },
};

export const entries = (texts: Texts) =>
  Object.entries(texts).flatMap(([locale, text]) =>
    text === null ? [] : [{ locale, text }],
  );

export async function writeAttributeNames(
  tx: Pick<Tx, "delete" | "insert">,
  categoryId: string,
  edits: { id: string; name: Texts }[],
) {
  const { attributeId, locale } = attributeTranslationTable;
  if (!edits.length) {
    return;
  }
  await tx
    .delete(attributeTranslationTable)
    .where(
      or(
        ...edits.map(({ id, name }) =>
          and(eq(attributeId, id), inArray(locale, Object.keys(name))),
        ),
      ),
    );
  const rows = edits.flatMap(({ id, name }) =>
    entries(name).map(({ locale: code, text }) => ({
      attributeId: id,
      categoryId,
      locale: code,
      name: text,
    })),
  );
  if (rows.length) {
    await tx.insert(attributeTranslationTable).values(rows);
  }
}

export async function writeAttributeValues(
  tx: Pick<Tx, "delete" | "insert">,
  edits: { id: string; attributeId: string; value: Texts }[],
) {
  const { attributeValueId, locale } = attributeValueTranslationTable;
  if (!edits.length) {
    return;
  }
  await tx
    .delete(attributeValueTranslationTable)
    .where(
      or(
        ...edits.map(({ id, value }) =>
          and(eq(attributeValueId, id), inArray(locale, Object.keys(value))),
        ),
      ),
    );
  const rows = edits.flatMap(({ id, attributeId, value }) =>
    entries(value).map(({ locale: code, text }) => ({
      attributeValueId: id,
      attributeId,
      locale: code,
      value: text,
    })),
  );
  if (rows.length) {
    await tx.insert(attributeValueTranslationTable).values(rows);
  }
}
