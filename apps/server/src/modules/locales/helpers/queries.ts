import type { Tx } from "@spice-world/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, asc, eq, notExists, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { QueryBuilder } from "drizzle-orm/pg-core";

import type { categoryTranslationTable } from "../../../../drizzle/schema";
import { localeTable } from "../../../../drizzle/schema";
import { TRANSLATED } from "../constants";
import { LocaleNotAvailable } from "../errors";
import type { languageCode } from "../model";

export const localeColumns = {
  code: localeTable.code,
  searchConfig: localeTable.searchConfig,
  enabled: localeTable.enabled,
  isDefault: localeTable.isDefault,
};

export const listedColumns = {
  code: localeTable.code,
  enabled: localeTable.enabled,
  isDefault: localeTable.isDefault,
};

export const lockLocalesForChange = async (tx: Pick<Tx, "select">) =>
  await tx
    .select(localeColumns)
    .from(localeTable)
    .orderBy(asc(localeTable.code))
    .for("no key update");

export const lockLocales = async (tx: Pick<Tx, "select">) =>
  await tx
    .select(localeColumns)
    .from(localeTable)
    .orderBy(asc(localeTable.code))
    .for("share");

export type LockedLocales = Awaited<ReturnType<typeof lockLocales>>;

export async function availableLocale(
  tx: Pick<Tx, "select">,
  code: languageCode,
) {
  const [locale] = await tx
    .select({ code: localeTable.code })
    .from(localeTable)
    .where(and(eq(localeTable.code, code), eq(localeTable.enabled, true)));
  return locale ? undefined : new LocaleNotAvailable();
}

export const defaultLocale = new QueryBuilder()
  .select({ code: localeTable.code })
  .from(localeTable)
  .where(eq(localeTable.isDefault, true));

export const inDefaultLocale = (translation: { locale: AnyPgColumn }): SQL =>
  sql`${translation.locale} = (${defaultLocale})`;

export async function untranslated(tx: Tx, code: languageCode) {
  const counts = await Promise.all(
    TRANSLATED.map(
      async ([kind, table, id, translations, owner, scope]) =>
        [
          kind,
          await tx.$count(
            table,
            and(
              scope,
              notExists(
                tx
                  .select({ owner })
                  .from(translations)
                  .where(
                    and(
                      eq(owner, id),
                      eq(
                        (translations as typeof categoryTranslationTable)
                          .locale,
                        code,
                      ),
                    ),
                  ),
              ),
            ),
          ),
        ] as const,
    ),
  );
  return Object.fromEntries(counts.filter(([, count]) => count > 0));
}
