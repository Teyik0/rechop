import type { Tx } from "@rechop/server/lib/db";
import { and, asc, desc, eq, notExists, sql } from "drizzle-orm";

import {
  legalTextTable,
  localeTable,
  storeLocaleTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { LEGAL_TEXT_KINDS } from "../constants";
import type * as LegalTextModel from "../model";

const listed = {
  id: legalTextTable.id,
  kind: legalTextTable.kind,
  locale: legalTextTable.locale,
  version: legalTextTable.version,
  createdAt: legalTextTable.createdAt,
};

export const currentTexts = async (tx: Pick<Tx, "selectDistinctOn">) =>
  await tx
    .selectDistinctOn([legalTextTable.kind, legalTextTable.locale], listed)
    .from(legalTextTable)
    .orderBy(
      asc(legalTextTable.kind),
      asc(legalTextTable.locale),
      desc(legalTextTable.version),
    );

export async function currentText(
  tx: Pick<Tx, "select">,
  kind: LegalTextModel.kind,
  locale: languageCode,
) {
  const [text] = await tx
    .select({ ...listed, text: legalTextTable.text })
    .from(legalTextTable)
    .where(
      and(eq(legalTextTable.kind, kind), eq(legalTextTable.locale, locale)),
    )
    .orderBy(desc(legalTextTable.version))
    .limit(1);
  return text;
}

export async function readText(tx: Pick<Tx, "select">, id: string) {
  const [text] = await tx
    .select({ ...listed, text: legalTextTable.text })
    .from(legalTextTable)
    .where(eq(legalTextTable.id, id));
  return text;
}

export async function missingTexts(tx: Pick<Tx, "select" | "selectDistinct">) {
  const missing = await Promise.all(
    LEGAL_TEXT_KINDS.map(async (kind) => {
      const locales = await tx
        .selectDistinct({ locale: storeLocaleTable.locale })
        .from(storeLocaleTable)
        .where(
          notExists(
            tx
              .select({ one: sql`1` })
              .from(legalTextTable)
              .where(
                and(
                  eq(legalTextTable.kind, kind),
                  eq(legalTextTable.locale, storeLocaleTable.locale),
                ),
              ),
          ),
        )
        .orderBy(asc(storeLocaleTable.locale));
      return locales.map(({ locale }) => ({ kind, locale }));
    }),
  );
  return missing.flat();
}

export async function hasLocale(tx: Pick<Tx, "$count">, locale: languageCode) {
  return (await tx.$count(localeTable, eq(localeTable.code, locale))) > 0;
}

export async function addVersion(
  tx: Pick<Tx, "insert">,
  text: LegalTextModel.publishBody,
  version: number,
) {
  const [added] = await tx
    .insert(legalTextTable)
    .values({ id: Bun.randomUUIDv7(), ...text, version })
    .onConflictDoNothing()
    .returning();
  return added !== undefined;
}
