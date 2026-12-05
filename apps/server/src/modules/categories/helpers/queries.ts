import { db } from "@spice-world/server/lib/db";

import { names, values } from "../../attributes/helpers/translations";
import { textByLocale } from "../../locales/helpers/translations";

export const findOptions = {
  columns: { imageId: false as const },
  with: {
    translations: names,
    image: { columns: { productId: false as const } },
    attributes: {
      columns: { categoryId: false as const },
      orderBy: { id: "asc" as const },
      with: {
        translations: names,
        values: {
          columns: { attributeId: false as const },
          orderBy: { id: "asc" as const },
          with: { translations: values },
        },
      },
    },
  },
};

export const findCategories = (
  ids: string[],
  tx: Pick<typeof db, "query"> = db,
) => tx.query.category.findMany({ where: { id: { in: ids } }, ...findOptions });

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
