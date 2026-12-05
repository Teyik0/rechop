import type { Tx } from "@spice-world/server/lib/db";
import { db, rowColumn } from "@spice-world/server/lib/db";
import { and, eq, inArray, or } from "drizzle-orm";

import {
  productSlugRedirectTable,
  productTranslationTable,
} from "../../../../drizzle/schema";
import { TranslationIncomplete } from "../../locales/errors";
import type { LockedLocales } from "../../locales/helpers/queries";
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

export async function nameTaken(
  translations: Record<string, ProductModel.productTranslation>,
) {
  const { locale, name } = productTranslationTable;
  return await db.$count(
    productTranslationTable,
    or(
      ...Object.entries(translations).map(([code, text]) =>
        and(eq(locale, code), eq(name, text.name)),
      ),
    ),
  );
}

export async function writeProductTranslations(
  tx: Tx,
  productId: string,
  translations: Record<string, ProductModel.productTranslation | null>,
  locales: LockedLocales,
  current: ProductModel.productResult["translations"] = {},
): Promise<string[]> {
  const entries = Object.entries(translations);
  const removed = entries.flatMap(([locale, text]) => (text ? [] : [locale]));
  const rows = entries.flatMap(([locale, text]) =>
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
  );
  if (removed.length) {
    await tx
      .delete(productTranslationTable)
      .where(
        and(
          eq(productTranslationTable.productId, productId),
          inArray(productTranslationTable.locale, removed),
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
  const moved = rows.flatMap((row) => {
    const before = current[row.locale]?.slug;
    return before && before !== row.slug
      ? [{ locale: row.locale, slug: before, productId }]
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
  return [
    ...new Set(
      freed.flatMap(({ owner }) => (owner === productId ? [] : [owner])),
    ),
  ];
}
