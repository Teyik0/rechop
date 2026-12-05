import type * as ProductModel from "@spice-world/server/modules/products/model";

export function productView(
  product: ProductModel.productResult,
  locale: string,
) {
  const text = (texts: Record<string, string>) => texts[locale] ?? "";
  const { category, translations, variants } = product;
  return {
    ...product,
    name: translations[locale]?.name ?? "",
    slug: translations[locale]?.slug ?? "",
    description: translations[locale]?.description ?? "",
    category: {
      id: category.id,
      name: text(category.name),
      attributes: category.attributes.map((attribute) => ({
        id: attribute.id,
        name: text(attribute.name),
        values: attribute.values.map(({ id, value }) => ({
          id,
          value: text(value),
        })),
      })),
    },
    variants: variants.map((variant) => ({
      ...variant,
      attributeValues: variant.attributeValues.map((value) => ({
        ...value,
        value: text(value.value),
      })),
    })),
  };
}

export type Product = ReturnType<typeof productView>;
