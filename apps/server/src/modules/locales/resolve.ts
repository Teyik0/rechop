import type { languageCode } from "./model";

type Texts = { [code in languageCode]?: string };
interface Value {
  value: Texts;
}
interface Attribute {
  name: Texts;
  values: Value[];
}
interface Component {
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

const resolveComponent = <C extends Component>(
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

type Held<P extends { variants: { components: Component[] | null }[] }> =
  NonNullable<P["variants"][number]["components"]>[number];

export const resolveProduct = <
  P extends {
    translations: { [code in languageCode]?: object };
    category: Category;
    variants: { attributeValues: Value[]; components: Component[] | null }[];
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
    ({ attributeValues, components, ...variant }: P["variants"][number]) => ({
      ...variant,
      components:
        components?.map((component: Held<P>) =>
          resolveComponent<Held<P>>(component, locale),
        ) ?? null,
      attributeValues: resolveValues<
        P["variants"][number]["attributeValues"][number]
      >(attributeValues, locale),
    }),
  ),
});
