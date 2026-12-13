import type { languageCode } from "../../locales/model";
import { resolveProduct, resolveText } from "../../locales/resolve";
import type { ListPricing, priceMap } from "../../price-lists/model";
import type * as ProductModel from "../model";

export type ShopPrices = ListPricing;

export interface Shelf {
  priceMax: number | null;
  priceMin: number | null;
  stockState: ProductModel.productListItem["stockState"];
  variantCount: number;
}

export const EMPTY_SHELF: Shelf = {
  stockState: "out",
  variantCount: 0,
  priceMin: null,
  priceMax: null,
};

export const publicItem = ({
  totalStock: _,
  stockCount: _count,
  stockDimension: _dimension,
  version: _version,
  lowestStock: _lowest,
  bundleOnlyCount: _bundleOnly,
  unsoldCount: _unsold,
  carried: _carried,
  priceMin = null,
  priceMax = null,
  ...item
}: ProductModel.productListItem &
  Partial<Shelf>): ProductModel.publicListItem => ({
  ...item,
  priceMin,
  priceMax,
});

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
  { priceListId, currency }: ShopPrices,
  sold: ReadonlySet<string>,
  alone: boolean,
) => {
  const {
    translations: _translations,
    variants,
    ...resolved
  } = resolveProduct(product, locale);
  const packs = new Map(
    variants.flatMap(({ bundles }) =>
      bundles.flatMap(({ id, status, translations }) => {
        const text = translations[locale];
        return status === "PUBLISHED" && text && sold.has(id)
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
        prices,
        ...variant
      }) => {
        const price = prices[priceListId];
        return bundleOnly || price === undefined || !alone
          ? []
          : [{ ...variant, price, currency }];
      },
    ),
    bundles: [...packs.values()],
  };
};

export const shopPick = <
  T extends {
    label: Parameters<typeof resolveText>[0] | null;
    productName: Parameters<typeof resolveText>[0];
    productSlug: Parameters<typeof resolveText>[0];
    prices: priceMap;
  },
>(
  { prices, ...pick }: T,
  locale: languageCode,
  priceListId: string,
) => ({
  ...pick,
  productName: resolveText(pick.productName, locale),
  productSlug: resolveText(pick.productSlug, locale),
  label: pick.label && resolveText(pick.label, locale),
  price: prices[priceListId] ?? null,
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
  { priceListId, currency }: ShopPrices,
) => ({
  ...product,
  ...(translations[locale] as NonNullable<(typeof translations)[languageCode]>),
  variants: variants.flatMap(
    ({
      available: _available,
      ready: _ready,
      names,
      slots,
      prices,
      fromPrice,
      value,
      ...variant
    }) => {
      const price = prices[priceListId];
      if (price === undefined) {
        return [];
      }
      return [
        {
          ...variant,
          price,
          currency,
          fromPrice: fromPrice[priceListId] ?? price,
          value: value[priceListId] ?? null,
          name: resolveText(names, locale),
          slots: slots.map(({ options, ...slot }) => ({
            ...slot,
            options: options.map((option) => {
              if ("variantId" in option) {
                return shopPick(option, locale, priceListId);
              }
              if ("inventoryId" in option) {
                const { id, inventoryName, priceDelta, stockState } = option;
                return { id, name: inventoryName, priceDelta, stockState };
              }
              const {
                collectionName,
                cheapestPrice,
                variants: picks,
                ...collection
              } = option;
              return {
                ...collection,
                collectionName: resolveText(collectionName, locale),
                cheapestPrice: cheapestPrice[priceListId] ?? null,
                variants: picks.map((pick) =>
                  shopPick(pick, locale, priceListId),
                ),
              };
            }),
          })),
        },
      ];
    },
  ),
});

export const heldBy = (product: ProductModel.productResult) =>
  product.kind === "BUNDLE"
    ? []
    : [
        ...new Set(
          product.variants.flatMap(({ bundles }) =>
            bundles.map(({ id }) => id),
          ),
        ),
      ];

export const publicProduct = (
  product: ProductModel.productResult,
  locale: languageCode,
  store: ShopPrices,
  { stockState, variantCount, priceMin, priceMax }: Shelf,
  sold: ReadonlySet<string>,
): ProductModel.publicProductResult => ({
  ...(product.kind === "BUNDLE"
    ? publicBundle(product, locale, store)
    : publicSingle(product, locale, store, sold, variantCount > 0)),
  stockState,
  variantCount,
  priceMin,
  priceMax,
});
