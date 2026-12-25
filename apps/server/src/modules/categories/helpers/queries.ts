import type { Tx } from "@rechop/server/lib/db";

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

export async function readCategory(tx: Pick<Tx, "query">, id: string) {
  const [category] = await findCategories([id], tx);
  return category
    ? (localize(category) as CategoryModel.categoryResult)
    : new CategoryNotFound();
}
