import type { Tx } from "@rechop/server/lib/db";
import { eq } from "drizzle-orm";

import { categoryTable } from "../../../../drizzle/schema";
import {
  nameTexts,
  textByLocale,
  valueTexts,
} from "../../locales/helpers/translations";
import { CategoryNotFound } from "../errors";
import type * as CategoryModel from "../model";

export const findOptions = {
  columns: {
    imageId: false as const,
    organizationId: false as const,
    position: false as const,
  },
  with: {
    translations: nameTexts,
    image: {
      columns: { productId: false as const, organizationId: false as const },
    },
    attributes: {
      columns: { categoryId: false as const, organizationId: false as const },
      orderBy: { id: "asc" as const },
      with: {
        translations: nameTexts,
        values: {
          columns: {
            attributeId: false as const,
            organizationId: false as const,
          },
          orderBy: { id: "asc" as const },
          with: { translations: valueTexts },
        },
      },
    },
  },
};

export const findCategories = (ids: string[], tx: Pick<Tx, "query">) =>
  tx.query.category.findMany({ where: { id: { in: ids } }, ...findOptions });

export const localize = ({
  translations,
  attributes,
  ...category
}: Awaited<ReturnType<typeof findCategories>>[number]) => ({
  ...category,
  name: textByLocale(translations, "name"),
  attributes: attributes.map(
    ({
      translations: attributeNames,
      values: attributeValues,
      ...attribute
    }) => ({
      ...attribute,
      name: textByLocale(attributeNames, "name"),
      values: attributeValues.map(({ translations: texts, ...value }) => ({
        ...value,
        value: textByLocale(texts, "value"),
      })),
    }),
  ),
});

export const shopCategory = ({
  defaultTaxRate: _,
  ...category
}: CategoryModel.listedCategory): CategoryModel.publicCategoryResult =>
  category;

export async function categoryTaxRate(tx: Pick<Tx, "select">, id: string) {
  const [category] = await tx
    .select({ defaultTaxRate: categoryTable.defaultTaxRate })
    .from(categoryTable)
    .where(eq(categoryTable.id, id));
  return category?.defaultTaxRate;
}

export async function readCategory(tx: Pick<Tx, "query">, id: string) {
  const [category] = await findCategories([id], tx);
  return category
    ? (localize(category) as CategoryModel.categoryResult)
    : new CategoryNotFound();
}
