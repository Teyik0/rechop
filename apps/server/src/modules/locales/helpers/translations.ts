import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import { and, eq, inArray, or } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

import { patchProblem } from "../../errors";
import type { Translated } from "../errors";
import {
  TranslationExists,
  TranslationLocaleNotFound,
  TranslationMissing,
  TranslationNotFound,
  TranslationRequired,
} from "../errors";
import type {
  languageCode,
  textEdits,
  textTranslation,
  TranslationEdits,
} from "../model";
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

type Coded = { [code in languageCode]?: unknown };

interface Written {
  field: string;
  texts: Coded;
}

export function translationProblems(
  locales: LockedLocales,
  { created = [], edited = [] }: { created?: Written[]; edited?: Written[] },
) {
  const known = new Set(locales.map((locale) => locale.code));
  const enabled = locales.flatMap((locale) =>
    locale.enabled ? [locale.code] : [],
  );
  const unknown = [...created, ...edited].flatMap(({ field, texts }) => {
    const codes = localeEntries(texts).flatMap(([code]) =>
      known.has(code) ? [] : [code],
    );
    return codes.length ? [new TranslationLocaleNotFound(field, codes)] : [];
  });
  const missing = created.flatMap(({ field, texts }) => {
    const codes = enabled.filter((code) => !texts[code]);
    return codes.length ? [new TranslationMissing(field, codes)] : [];
  });
  const removed = edited.flatMap(({ field, texts }) => {
    const codes = enabled.filter((code) => texts[code] === null);
    return codes.length ? [new TranslationRequired(field, codes)] : [];
  });
  return [...unknown, ...missing, ...removed];
}

export function editProblems(
  target: Translated,
  current: Coded,
  { create = [], update = [], delete: removed = [] }: TranslationEdits,
) {
  const added = create.flatMap(({ locale }) =>
    current[locale] === undefined ? [] : [locale],
  );
  const absent = [...update.map(({ locale }) => locale), ...removed].filter(
    (locale) => current[locale] === undefined,
  );
  return [
    ...(absent.length ? [new TranslationNotFound(target, absent)] : []),
    ...(added.length ? [new TranslationExists(target, added)] : []),
  ];
}

export const createdTexts = (translations: textTranslation[]) => {
  const texts: { [code in languageCode]?: string } = {};
  for (const { locale, name } of translations) {
    texts[locale] = name;
  }
  return texts;
};

export const editedTexts = ({
  create = [],
  update = [],
  delete: removed = [],
}: textEdits) => {
  const texts: Texts = createdTexts([...create, ...update]);
  for (const locale of removed) {
    texts[locale] = null;
  }
  return texts;
};

export const textEditProblems = (
  target: Translated,
  locales: LockedLocales,
  current: { [code in languageCode]?: string },
  edits: textEdits,
) => [
  ...editProblems(target, current, edits),
  ...translationProblems(locales, {
    edited: [{ field: target.field, texts: editedTexts(edits) }],
  }),
];

export async function lockEdited(tx: Tx, edited: Coded | undefined) {
  if (!edited) {
    return [] as LockedLocales;
  }
  const locales = await lockLocales(tx);
  return (
    patchProblem(
      translationProblems(locales, {
        edited: [{ field: "translations", texts: edited }],
      }),
    ) ?? locales
  );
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
