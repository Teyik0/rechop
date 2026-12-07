import type { Tx } from "@spice-world/server/lib/db";
import { rowColumn } from "@spice-world/server/lib/db";
import { and, eq, inArray, or } from "drizzle-orm";

import {
  productSlugRedirectTable,
  productTranslationTable,
} from "../../../../drizzle/schema";
import { TranslationIncomplete } from "../../locales/errors";
import type { LockedLocales } from "../../locales/helpers/queries";
import { textTaken } from "../../locales/helpers/translations";
import type * as ProductModel from "../model";
import { slugOf } from "./slug";

export const firstName = (
  translations: Record<string, { name: string } | null | undefined>,
) => Object.values(translations).find((text) => text)?.name as string;

export function completed(
  current: ProductModel.productResult["translations"],
  translations: ProductModel.patchBody["translations"] = {},
) {
  const texts: Record<string, ProductModel.productTranslation | null> = {};
  for (const [locale, text] of Object.entries(translations)) {
    const { name, description } = { ...current[locale], ...text };
    if (text && !(name && description)) {
      return new TranslationIncomplete(locale);
    }
    texts[locale] =
      text && ({ name, description } as ProductModel.productTranslation);
  }
  return texts;
}

export const nameTaken = (
  translations: Record<string, ProductModel.productTranslation>,
) =>
  textTaken(
    productTranslationTable,
    productTranslationTable.name,
    Object.fromEntries(
      Object.entries(translations).map(([code, { name }]) => [code, name]),
    ),
  );

export interface TranslationChange {
  current?: ProductModel.productResult["translations"];
  productId: string;
  texts: Record<string, ProductModel.productTranslation | null>;
}

export async function writeProductTranslations(
  tx: Tx,
  changes: TranslationChange[],
  locales: LockedLocales,
): Promise<string[]> {
  const removed = changes.flatMap(({ productId, texts }) => {
    const codes = Object.entries(texts).flatMap(([locale, text]) =>
      text ? [] : [locale],
    );
    return codes.length ? [{ productId, codes }] : [];
  });
  const rows = changes.flatMap(({ productId, texts }) =>
    Object.entries(texts).flatMap(([locale, text]) =>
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
