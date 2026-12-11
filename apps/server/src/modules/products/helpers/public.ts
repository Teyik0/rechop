import type { languageCode } from "../../locales/model";
import { resolveProduct, resolveText } from "../../locales/resolve";
import type * as ProductModel from "../model";

export const publicItem = ({
  totalStock: _,
  stockCount: _count,
  stockDimension: _dimension,
  version: _version,
  lowestStock: _lowest,
  bundleOnlyCount: _bundleOnly,
  unsoldCount: _unsold,
  ...item
}: ProductModel.productListItem): ProductModel.publicListItem => item;

const publicSingle = (
  {
    totalStock: _,
    stockCount: _count,
    stockDimension: _dimension,
    version: _version,
    inventories: _inventories,
    ...product
  }: ProductModel.singleResult,
  locale: languageCode,
): ProductModel.publicProductResult => {
  const {
    translations: _translations,
    variants,
    ...resolved
  } = resolveProduct(product, locale);
  const packs = new Map(
    variants.flatMap(({ bundles }) =>
      bundles.flatMap(({ id, status, translations }) => {
        const text = translations[locale];
        return status === "PUBLISHED" && text
          ? [[id, { id, ...text }] as const]
          : [];
      }),
    ),
  );
  return {
    ...resolved,
    variants: variants.flatMap(
      ({
        available: _available,
        stock: _stock,
        bundleOnly,
        bundles: _bundles,
        ...variant
      }) => (bundleOnly ? [] : [variant]),
    ),
    bundles: [...packs.values()],
  };
};

export const resolvePickable = <
  T extends {
    label: Parameters<typeof resolveText>[0] | null;
    productName: Parameters<typeof resolveText>[0];
    productSlug: Parameters<typeof resolveText>[0];
  },
>(
  pick: T,
  locale: languageCode,
) => ({
  ...pick,
  productName: resolveText(pick.productName, locale),
  productSlug: resolveText(pick.productSlug, locale),
  label: pick.label && resolveText(pick.label, locale),
});

const publicBundle = (
  {
    totalStock: _,
    stockCount: _count,
    stockDimension: _dimension,
    version: _version,
    translations,
    variants,
    ...product
  }: ProductModel.bundleResult,
  locale: languageCode,
): ProductModel.publicProductResult => ({
  ...product,
  ...(translations[locale] as NonNullable<(typeof translations)[languageCode]>),
  variants: variants.map(
    ({ available: _available, ready: _ready, names, slots, ...variant }) => ({
      ...variant,
      name: resolveText(names, locale),
      slots: slots.map(({ options, ...slot }) => ({
        ...slot,
        options: options.map((option) => {
          if ("variantId" in option) {
            return resolvePickable(option, locale);
          }
          if ("inventoryId" in option) {
            const { id, inventoryName, priceDelta, stockState } = option;
            return { id, name: inventoryName, priceDelta, stockState };
          }
          const { collectionName, variants: picks, ...collection } = option;
          return {
            ...collection,
            collectionName: resolveText(collectionName, locale),
            variants: picks.map((pick) => resolvePickable(pick, locale)),
          };
        }),
      })),
    }),
  ),
});

export const publicProduct = (
  product: ProductModel.productResult,
  locale: languageCode,
) =>
  product.kind === "BUNDLE"
    ? publicBundle(product, locale)
    : publicSingle(product, locale);
