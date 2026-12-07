import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";

import {
  nameTexts,
  textByLocale,
  valueTexts,
} from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import {
  resolveAttribute as resolveNamed,
  resolveText,
} from "../../locales/resolve";
import type * as AttributeModel from "../model";

export const findOptions = {
  columns: { categoryId: false as const },
  with: {
    translations: nameTexts,
    values: {
      orderBy: { id: "asc" as const },
      with: { translations: valueTexts },
    },
    category: { with: { translations: nameTexts } },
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
  { category, ...attribute }: AttributeModel.attributeResult,
  locale: languageCode,
): AttributeModel.publicAttributeResult => ({
  ...resolveNamed(attribute, locale),
  category: { ...category, name: resolveText(category.name, locale) },
});

export async function findValue(id: string, tx: Pick<Tx, "query"> = db) {
  const value = await tx.query.attributeValue.findFirst({
    where: { id },
    with: { translations: valueTexts },
  });
  if (!value) {
    return;
  }
  const { translations, ...attributeValue } = value;
  return { ...attributeValue, value: textByLocale(translations, "value") };
}
