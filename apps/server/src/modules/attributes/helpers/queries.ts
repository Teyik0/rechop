import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";

import { textByLocale } from "../../locales/helpers/translations";
import type * as AttributeModel from "../model";
import { names, values } from "./translations";

export const findOptions = {
  columns: { categoryId: false as const },
  with: {
    translations: names,
    values: {
      orderBy: { id: "asc" as const },
      with: { translations: values },
    },
    category: { with: { translations: names } },
  },
};

export const localize = ({
  translations,
  category: { translations: categoryNames, ...category },
  values: attributeValues,
  ...attribute
}: NonNullable<Awaited<ReturnType<typeof findAttribute>>>) => ({
  ...attribute,
  name: textByLocale(translations, "name"),
  category: { ...category, name: textByLocale(categoryNames, "name") },
  values: attributeValues.map(({ translations: texts, ...value }) => ({
    ...value,
    value: textByLocale(texts, "value"),
  })),
});

export const findAttribute = (id: string, tx: Pick<Tx, "query"> = db) =>
  tx.query.attribute.findFirst({ where: { id }, ...findOptions });

export const find = async (id: string, tx: Pick<Tx, "query"> = db) => {
  const attribute = await findAttribute(id, tx);
  return attribute && (localize(attribute) as AttributeModel.attributeResult);
};

export const resolveAttribute = (
  {
    name,
    category,
    values: attributeValues,
    ...attribute
  }: AttributeModel.attributeResult,
  locale: string,
): AttributeModel.publicAttributeResult => ({
  ...attribute,
  name: name[locale] as string,
  category: { ...category, name: category.name[locale] as string },
  values: attributeValues.map((value) => ({
    ...value,
    value: value.value[locale] as string,
  })),
});

export async function findValue(id: string, tx: Pick<Tx, "query"> = db) {
  const value = await tx.query.attributeValue.findFirst({
    where: { id },
    with: { translations: values },
  });
  if (!value) {
    return;
  }
  const { translations, ...attributeValue } = value;
  return { ...attributeValue, value: textByLocale(translations, "value") };
}
