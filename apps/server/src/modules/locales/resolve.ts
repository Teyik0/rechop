import type { languageCode } from "./model";

type Texts = { [code in languageCode]?: string };
interface Value {
  value: Texts;
}
interface Attribute {
  name: Texts;
  values: Value[];
}
interface Category {
  attributes: Attribute[];
  name: Texts;
}

export const defaultLocaleOf = (
  locales: { code: languageCode; isDefault: boolean }[],
) => {
  const found = locales.find(({ isDefault }) => isDefault);
  if (!found) {
    throw new Error("The store has no default language.");
  }
  return found.code;
};

export const resolveText = (texts: Texts, locale: languageCode) =>
  texts[locale] as string;

export const resolveValues = <V extends Value>(
  values: V[],
  locale: languageCode,
) =>
  values.map(({ value, ...rest }) => ({
    ...rest,
    value: resolveText(value, locale),
  }));

export const resolveAttribute = <A extends Attribute>(
  { name, values, ...rest }: A,
  locale: languageCode,
) => ({
  ...rest,
  name: resolveText(name, locale),
  values: resolveValues<A["values"][number]>(values, locale),
});

export const resolveCategory = <C extends Category>(
  { name, attributes, ...rest }: C,
  locale: languageCode,
) => ({
  ...rest,
  name: resolveText(name, locale),
  attributes: attributes.map((attribute: C["attributes"][number]) =>
    resolveAttribute<C["attributes"][number]>(attribute, locale),
  ),
});

export const resolveProduct = <
  P extends {
    translations: { [code in languageCode]?: object };
    category: Category;
    variants: { attributeValues: Value[] }[];
  },
>(
  { category, variants, ...rest }: P,
  locale: languageCode,
) => ({
  ...rest,
  ...(rest.translations[locale] as NonNullable<
    P["translations"][languageCode]
  >),
  category: resolveCategory<P["category"]>(category, locale),
  variants: variants.map(
    ({ attributeValues, ...variant }: P["variants"][number]) => ({
      ...variant,
      attributeValues: resolveValues<
        P["variants"][number]["attributeValues"][number]
      >(attributeValues, locale),
    }),
  ),
});
