import type * as InventoryModel from "../../inventories/model";
import type { languageCode } from "../../locales/model";
import { resolveProduct, resolveText } from "../../locales/resolve";
import type * as PriceListModel from "../../price-lists/model";
import type * as ProductModel from "../model";

export interface ShopPrices {
  currency: PriceListModel.currency;
  id: string;
}

export interface Shelf {
  priceMax: number | null;
  priceMin: number | null;
  stockState: InventoryModel.stockState;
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
  taxRate: _taxRate,
  lowestStock: _lowest,
  carried: _carried,
  stockState,
  priceMin = null,
  priceMax = null,
  ...item
}: ProductModel.productListItem): ProductModel.publicListItem => ({
  ...item,
  stockState: stockState ?? EMPTY_SHELF.stockState,
  priceMin,
  priceMax,
});

const publicSingle = (
  {
    totalStock: _,
    stockCount: _count,
    stockDimension: _dimension,
    version: _version,
    taxRate: _taxRate,
    inventories: _inventories,
    ...product
  }: ProductModel.singleResult,
  locale: languageCode,
  { id: storeId, currency }: ShopPrices,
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
        bundles: _bundles,
        prices,
        ...variant
      }) => {
        const price = prices[storeId];
        return price === undefined || !alone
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
    taxRate: ProductModel.taxRate;
    prices: PriceListModel.priceMap;
  },
>(
  { prices, taxRate: _, ...pick }: T,
  locale: languageCode,
  storeId: string,
) => ({
  ...pick,
  productName: resolveText(pick.productName, locale),
  productSlug: resolveText(pick.productSlug, locale),
  label: pick.label && resolveText(pick.label, locale),
  price: prices[storeId] ?? null,
});

const publicBundle = (
  {
    totalStock: _,
    stockCount: _count,
    stockDimension: _dimension,
    version: _version,
    taxRate: _taxRate,
    translations,
    variants,
    ...product
  }: ProductModel.bundleResult,
  locale: languageCode,
  { id: storeId, currency }: ShopPrices,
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
      const price = prices[storeId];
      if (price === undefined) {
        return [];
      }
      return [
        {
          ...variant,
          price,
          currency,
          fromPrice: fromPrice[storeId] ?? price,
          value: value[storeId] ?? null,
          name: resolveText(names, locale),
          slots: slots.map(({ options, ...slot }) => ({
            ...slot,
            options: options.map((option) => {
              const { surcharges, ...held } = option;
              const surcharge = surcharges[storeId] ?? 0;
              if ("variantId" in held) {
                return { ...shopPick(held, locale, storeId), surcharge };
              }
              if ("inventoryId" in held) {
                const { id, inventoryName, stockState } = held;
                return { id, name: inventoryName, surcharge, stockState };
              }
              const {
                collectionName,
                cheapestPrice: _cheapest,
                highestTaxRate: _highest,
                variants: picks,
                ...collection
              } = held;
              return {
                ...collection,
                surcharge,
                collectionName: resolveText(collectionName, locale),
                variants: picks.map((pick) => shopPick(pick, locale, storeId)),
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
