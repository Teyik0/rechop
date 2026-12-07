import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import { and, eq, inArray, or } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

import {
  LocaleNotFound,
  TranslationMissing,
  TranslationRequired,
} from "../errors";
import type { languageCode } from "../model";
import { localeEntries } from "../model";
import type { LockedLocales } from "./queries";
import { lockLocales } from "./queries";

export type Texts = { [code in languageCode]?: string | null };
interface Edit {
  id: string;
  texts: Texts;
}
type TranslationTable = PgTable & { locale: AnyPgColumn };

const EDITS_PER_STATEMENT = 500;

export const nameTexts = {
  columns: { locale: true, name: true },
  orderBy: { locale: "asc" },
} as const;
export const valueTexts = {
  columns: { locale: true, value: true },
  orderBy: { locale: "asc" },
} as const;

export function translationProblem(
  locales: LockedLocales,
  {
    created = [],
    edited = [],
  }: {
    created?: Record<string, unknown>[];
    edited?: Record<string, unknown>[];
  },
) {
  const unknown = [...created, ...edited]
    .flatMap(Object.keys)
    .find((code) => !locales.some((locale) => locale.code === code));
  if (unknown) {
    return new LocaleNotFound();
  }
  const enabled = locales.filter((locale) => locale.enabled);
  for (const translations of created) {
    const missing = enabled.find(({ code }) => !translations[code]);
    if (missing) {
      return new TranslationMissing(missing.code);
    }
  }
  for (const translations of edited) {
    const removed = enabled.find(({ code }) => translations[code] === null);
    if (removed) {
      return new TranslationRequired(removed.code);
    }
  }
}

export async function lockEdited(
  tx: Tx,
  edited: Record<string, unknown> | undefined,
) {
  if (!edited) {
    return [] as LockedLocales;
  }
  const locales = await lockLocales(tx);
  return translationProblem(locales, { edited: [edited] }) ?? locales;
}

export const textByLocale = <K extends string>(
  rows: ({ locale: languageCode } & Record<K, string>)[],
  key: K,
) => Object.fromEntries(rows.map((row) => [row.locale, row[key]]));

export const textTaken = (
  table: TranslationTable,
  column: AnyPgColumn,
  texts: (readonly [languageCode, string])[],
) =>
  db.$count(
    table,
    or(
      ...texts.map(([code, text]) =>
        and(eq(table.locale, code), eq(column, text)),
      ),
    ),
  );

export async function replaceTexts<E extends Edit>(
  tx: Pick<Tx, "delete">,
  table: TranslationTable,
  owner: AnyPgColumn,
  edits: E[],
  insert: (
    rows: { edit: E; locale: languageCode; text: string }[],
  ) => Promise<unknown>,
) {
  for (let from = 0; from < edits.length; from += EDITS_PER_STATEMENT) {
    const batch = edits.slice(from, from + EDITS_PER_STATEMENT);
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .delete(table)
      .where(
        or(
          ...batch.map(({ id, texts }) =>
            and(eq(owner, id), inArray(table.locale, Object.keys(texts))),
          ),
        ),
      );
    const rows = batch.flatMap((edit) =>
      localeEntries(edit.texts).flatMap(([locale, text]) =>
        text === null ? [] : [{ edit, locale, text }],
      ),
    );
    if (rows.length) {
      await insert(rows);
    }
  }
}
