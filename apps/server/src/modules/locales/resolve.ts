import type { languageCode } from "./model";

type Texts = { [code in languageCode]?: string };
interface Value {
  value: Texts;
}
interface Attribute {
  name: Texts;
  values: Value[];
}
interface Item {
  attributeValues: Value[];
  productName: Texts;
  productSlug: Texts | null;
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

const resolveItem = <C extends Item>(
  { productName, productSlug, attributeValues, ...rest }: C,
  locale: languageCode,
) => ({
  ...rest,
  productName: resolveText(productName, locale),
  productSlug: productSlug && resolveText(productSlug, locale),
  attributeValues: resolveValues<C["attributeValues"][number]>(
    attributeValues,
    locale,
  ),
});

type Held<P extends { variants: { items: Item[] | null }[] }> = NonNullable<
  P["variants"][number]["items"]
>[number];

export const resolveProduct = <
  P extends {
    translations: { [code in languageCode]?: object };
    category: Category;
    variants: { attributeValues: Value[]; items: Item[] | null }[];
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
    ({ attributeValues, items, ...variant }: P["variants"][number]) => ({
      ...variant,
      items:
        items?.map((item: Held<P>) => resolveItem<Held<P>>(item, locale)) ??
        null,
      attributeValues: resolveValues<
        P["variants"][number]["attributeValues"][number]
      >(attributeValues, locale),
    }),
  ),
});
