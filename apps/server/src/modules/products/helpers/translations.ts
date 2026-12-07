import type { Tx } from "@spice-world/server/lib/db";
import { rowColumn } from "@spice-world/server/lib/db";
import { and, eq, inArray, or } from "drizzle-orm";

import {
  productSlugRedirectTable,
  productTranslationTable,
} from "../../../../drizzle/schema";
import type { LockedLocales } from "../../locales/helpers/queries";
import { editProblem, textTaken } from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import { localeEntries } from "../../locales/model";
import type * as ProductModel from "../model";
import { slugOf } from "./slug";

type Texts<T> = { [code in languageCode]?: T };

export const firstName = (translations: Texts<{ name: string } | null>) =>
  Object.values(translations).find((text) => text)?.name as string;

export const createdTranslations = (
  translations: ProductModel.postBody["translations"],
) => {
  const texts: Texts<ProductModel.productTranslation> = {};
  for (const { locale, name, description } of translations) {
    texts[locale] = { name, description };
  }
  return texts;
};

export function editedTranslations(
  current: ProductModel.productResult["translations"],
  translations: ProductModel.productTranslationEdits | undefined,
) {
  const texts: TranslationChange["texts"] = {};
  if (!translations) {
    return texts;
  }
  const problem = editProblem("This product", current, translations);
  if (problem) {
    return problem;
  }
  for (const { locale, name, description } of translations.create ?? []) {
    texts[locale] = { name, description };
  }
  for (const { locale, name, description } of translations.update ?? []) {
    const saved = current[locale];
    if (saved) {
      texts[locale] = {
        name: name ?? saved.name,
        description: description ?? saved.description,
      };
    }
  }
  for (const locale of translations.delete ?? []) {
    texts[locale] = null;
  }
  return texts;
}

export const nameTaken = (
  translations: Texts<ProductModel.productTranslation>,
) =>
  textTaken(
    productTranslationTable,
    productTranslationTable.name,
    localeEntries(translations).map(
      ([code, { name }]) => [code, name] as const,
    ),
  );

export interface TranslationChange {
  current?: ProductModel.productResult["translations"];
  productId: string;
  texts: Texts<ProductModel.productTranslation | null>;
}

export async function writeProductTranslations(
  tx: Tx,
  changes: TranslationChange[],
  locales: LockedLocales,
): Promise<string[]> {
  const removed = changes.flatMap(({ productId, texts }) => {
    const codes = localeEntries(texts).flatMap(([locale, text]) =>
      text ? [] : [locale],
    );
    return codes.length ? [{ productId, codes }] : [];
  });
  const rows = changes.flatMap(({ productId, texts }) =>
    localeEntries(texts).flatMap(([locale, text]) =>
      text
        ? [
            {
              productId,
              locale,
              searchConfig: locales.find((l) => l.code === locale)
                ?.searchConfig as string,
              name: text.name,
              slug: slugOf(text.name),
              description: text.description,
            },
          ]
        : [],
    ),
  );
  if (removed.length) {
    await tx
      .delete(productTranslationTable)
      .where(
        or(
          ...removed.map(({ productId, codes }) =>
            and(
              eq(productTranslationTable.productId, productId),
              inArray(productTranslationTable.locale, codes),
            ),
          ),
        ),
      );
  }
  if (!rows.length) {
    return [];
  }
  const freed = await tx
    .delete(productSlugRedirectTable)
    .where(
      or(
        ...rows.map((row) =>
          and(
            eq(productSlugRedirectTable.locale, row.locale),
            eq(productSlugRedirectTable.slug, row.slug),
          ),
        ),
      ),
    )
    .returning({ owner: productSlugRedirectTable.productId });
  const taken = new Set(rows.map((row) => `${row.locale}:${row.slug}`));
  const moved = rows.flatMap((row) => {
    const before = changes.find((change) => change.productId === row.productId)
      ?.current?.[row.locale]?.slug;
    return before &&
      before !== row.slug &&
      !taken.has(`${row.locale}:${before}`)
      ? [{ locale: row.locale, slug: before, productId: row.productId }]
      : [];
  });
  if (moved.length) {
    await tx
      .insert(productSlugRedirectTable)
      .values(moved)
      .onConflictDoUpdate({
        target: [
          productSlugRedirectTable.locale,
          productSlugRedirectTable.slug,
        ],
        set: {
          productId: rowColumn("excluded", productSlugRedirectTable.productId),
        },
      });
  }
  await tx
    .insert(productTranslationTable)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        productTranslationTable.productId,
        productTranslationTable.locale,
      ],
      set: {
        name: rowColumn("excluded", productTranslationTable.name),
        slug: rowColumn("excluded", productTranslationTable.slug),
        description: rowColumn("excluded", productTranslationTable.description),
      },
    });
  const written = new Set(changes.map((change) => change.productId));
  return [
    ...new Set(
      freed.flatMap(({ owner }) => (written.has(owner) ? [] : [owner])),
    ),
  ];
}
