import type * as InventoryModel from "../../inventories/model";
import { textByLocale } from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import { costingMore } from "../../price-lists/helpers/prices";
import type { LoadedPrice, priceMap } from "../../price-lists/model";
import { priceMapOf } from "../../price-lists/model";
import { DEFAULT_TAX_RATE } from "../constants";
import type * as ProductModel from "../model";
import { INLINE_PICKS } from "../model";
import type { ChoiceFill } from "./fill";
import { isChoiceSlot } from "./slots";

interface Translated {
  locale: languageCode;
}

interface Counted {
  id: string;
  lowStockAt: number;
  onHand: number;
  reserved: number;
}

interface Drawn {
  inventory: Counted;
  quantityPerUnit: number;
}

interface LoadedVariant {
  attributeValues: { translations: (Translated & { value: string })[] }[];
  id: string;
  images: { image: { urlThumb: string } }[];
  prices: LoadedPrice[];
  productId: string;
  sku: string | null;
  stock: Drawn[];
}

interface LoadedProduct {
  images: { urlThumb: string }[];
  status: ProductModel.productStatus;
  taxRate: ProductModel.taxRate | null;
  translations: (Translated & { name: string; slug: string })[];
}

export interface LoadedOption {
  collection: {
    id: string;
    items: {
      product: LoadedProduct & {
        kind: ProductModel.productKind;
        status: ProductModel.productStatus;
        variants: LoadedVariant[];
      };
    }[];
    translations: (Translated & { name: string })[];
  } | null;
  collectionId: string | null;
  id: string;
  inventory: (Counted & { name: string }) | null;
  surcharges: LoadedPrice[];
  variant: (LoadedVariant & { product: LoadedProduct | null }) | null;
}

export interface LoadedSlot {
  id: string;
  options: LoadedOption[];
  quantity: number;
}

type BundleOption =
  ProductModel.bundleResult["variants"][number]["slots"][number]["options"][number];

interface Units {
  low: boolean;
  units: number;
}

export const stateOf = (
  units: number | null,
  low: boolean,
): InventoryModel.stockState => {
  if (units === 0) {
    return "out";
  }
  return low ? "low" : "in";
};

const unitsOf = (drawn: Drawn[]): Units => {
  if (!drawn.length) {
    return { units: Number.POSITIVE_INFINITY, low: false };
  }
  const left = drawn.map(({ quantityPerUnit, inventory }) => ({
    units: Math.floor(
      (inventory.onHand - inventory.reserved) / quantityPerUnit,
    ),
    low: inventory.onHand - inventory.reserved <= inventory.lowStockAt,
  }));
  return {
    units: Math.min(...left.map((one) => one.units)),
    low: left.some((one) => one.low),
  };
};

const stockStateOf = ({ units, low }: Units) =>
  stateOf(Number.isFinite(units) ? units : null, low);

export const availableOf = (drawn: Drawn[]) => {
  const { units } = unitsOf(drawn);
  return Number.isFinite(units) ? units : null;
};

const labelsOf = (
  values: { translations: (Translated & { value: string })[] }[],
) => {
  const labels: { [code in languageCode]?: string } = {};
  for (const [code, value] of values.flatMap(({ translations }) =>
    translations.map(({ locale, value: text }) => [locale, text] as const),
  )) {
    labels[code] = labels[code] ? `${labels[code]} · ${value}` : value;
  }
  return Object.keys(labels).length ? labels : null;
};

export const pickView = (
  variant: LoadedVariant,
  product: LoadedProduct | null,
) => ({
  variantId: variant.id,
  productId: variant.productId,
  productName: textByLocale(product?.translations ?? [], "name"),
  productSlug: textByLocale(product?.translations ?? [], "slug"),
  productStatus: product?.status ?? "DRAFT",
  productImage:
    variant.images[0]?.image.urlThumb ?? product?.images[0]?.urlThumb ?? null,
  label: labelsOf(variant.attributeValues),
  sku: variant.sku,
  taxRate: product?.taxRate ?? DEFAULT_TAX_RATE,
  prices: priceMapOf(variant.prices),
  stockState: stockStateOf(unitsOf(variant.stock)),
});

const eligible = (option: LoadedOption) =>
  (option.collection?.items ?? []).flatMap(({ product }) =>
    product.status === "PUBLISHED" && product.kind === "SINGLE"
      ? product.variants.map((variant) => ({ variant, product }))
      : [],
  );

const priceIn = ({ prices }: { prices: LoadedPrice[] }, storeId: string) =>
  priceMapOf(prices)[storeId];

const optionPrice = (option: LoadedOption, storeId: string) => {
  if (option.variant) {
    return priceIn(option.variant, storeId);
  }
  if (option.inventory) {
    return 0;
  }
  const prices = eligible(option).flatMap(
    ({ variant }) => priceIn(variant, storeId) ?? [],
  );
  return prices.length ? Math.min(...prices) : undefined;
};

const cheapest = (option: LoadedOption): priceMap => {
  const lowest: priceMap = {};
  for (const { variant } of eligible(option)) {
    for (const [storeId, amount] of Object.entries(
      priceMapOf(variant.prices),
    )) {
      lowest[storeId] = Math.min(lowest[storeId] ?? amount, amount);
    }
  }
  return lowest;
};

const highestRate = (option: LoadedOption) =>
  eligible(option)
    .map(({ product }) => product.taxRate ?? DEFAULT_TAX_RATE)
    .toSorted((a, b) => b - a)[0] ?? null;

function optionView(option: LoadedOption): BundleOption {
  const { id, variant, inventory, collection } = option;
  const surcharges = costingMore(priceMapOf(option.surcharges));
  if (variant) {
    return { id, ...pickView(variant, variant.product), surcharges };
  }
  if (inventory) {
    return {
      id,
      inventoryId: inventory.id,
      inventoryName: inventory.name,
      surcharges,
      stockState: stockStateOf(unitsOf([{ quantityPerUnit: 1, inventory }])),
    };
  }
  const picked = collection as NonNullable<LoadedOption["collection"]>;
  return {
    id,
    collectionId: picked.id,
    collectionName: textByLocale(picked.translations, "name"),
    surcharges,
    highestTaxRate: highestRate(option),
    cheapestPrice: cheapest(option),
    variants: eligible(option)
      .map(({ variant: one, product }) => pickView(one, product))
      .toSorted(
        (a, b) =>
          Number(a.stockState === "out") - Number(b.stockState === "out"),
      )
      .slice(0, INLINE_PICKS),
  };
}

const leastSurcharge = (options: LoadedOption[], storeId: string) => {
  const open = options.filter(
    (option) => !option.collection || eligible(option).length,
  );
  return Math.min(
    ...(open.length ? open : options).map(
      ({ surcharges }) => priceMapOf(surcharges)[storeId] ?? 0,
    ),
  );
};

export function bundleVariantView(
  slots: LoadedSlot[],
  {
    prices,
    available,
    stockState,
    fill = { sellable: true, low: false },
  }: {
    available: number | null;
    fill?: ChoiceFill;
    prices: LoadedPrice[];
    stockState: InventoryModel.stockState;
  },
) {
  const choice = slots.some(({ options }) => isChoiceSlot(options));
  const fromIn = (storeId: string, price: number) =>
    slots.reduce(
      (sum, { quantity, options }) =>
        sum + quantity * leastSurcharge(options, storeId),
      price,
    );
  const valueIn = (storeId: string) => {
    let sum = 0;
    for (const { quantity, options } of slots) {
      const costs = options.flatMap(
        (option) => optionPrice(option, storeId) ?? [],
      );
      if (!costs.length) {
        return;
      }
      sum += quantity * Math.min(...costs);
    }
    return sum;
  };
  const own = priceMapOf(prices);
  const byStore = (
    of: (storeId: string, amount: number) => number | undefined,
  ): priceMap =>
    Object.fromEntries(
      Object.entries(own).flatMap(([storeId, price]) => {
        const amount = of(storeId, price);
        return amount === undefined ? [] : [[storeId, amount]];
      }),
    );
  return {
    prices: own,
    available: choice ? null : available,
    stockState: choice
      ? stateOf(fill.sellable ? null : 0, fill.low)
      : stockState,
    choice,
    fromPrice: byStore(fromIn),
    value: byStore((storeId) => valueIn(storeId)),
    slots: slots.map(({ options, ...slot }) => ({
      ...slot,
      options: options.map(optionView),
    })),
  };
}
