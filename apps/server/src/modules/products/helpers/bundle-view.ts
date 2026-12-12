import type * as InventoryModel from "../../inventories/model";
import { textByLocale } from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import type { priceEntry, priceMap } from "../../price-lists/model";
import { priceMapOf } from "../../price-lists/model";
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
  prices: priceEntry[];
  productId: string;
  sku: string | null;
  stock: Drawn[];
}

interface LoadedProduct {
  images: { urlThumb: string }[];
  status: ProductModel.productStatus;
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
  priceDelta: number;
  variant: (LoadedVariant & { product: LoadedProduct | null }) | null;
}

export interface LoadedSlot {
  id: string;
  options: LoadedOption[];
  position: number;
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
  productImage: product?.images[0]?.urlThumb ?? null,
  label: labelsOf(variant.attributeValues),
  sku: variant.sku,
  prices: priceMapOf(variant.prices),
  stockState: stockStateOf(unitsOf(variant.stock)),
});

const eligible = (option: LoadedOption) =>
  (option.collection?.items ?? []).flatMap(({ product }) =>
    product.status === "PUBLISHED" && product.kind === "SINGLE"
      ? product.variants.map((variant) => ({ variant, product }))
      : [],
  );

const priceIn = ({ prices }: { prices: priceEntry[] }, priceListId: string) =>
  prices.find((price) => price.priceListId === priceListId)?.amount;

const optionPrice = (option: LoadedOption, priceListId: string) => {
  if (option.variant) {
    return priceIn(option.variant, priceListId);
  }
  if (option.inventory) {
    return 0;
  }
  const prices = eligible(option).flatMap(
    ({ variant }) => priceIn(variant, priceListId) ?? [],
  );
  return prices.length ? Math.min(...prices) : undefined;
};

const cheapest = (option: LoadedOption): priceMap => {
  const lowest: priceMap = {};
  for (const { variant } of eligible(option)) {
    for (const { priceListId, amount } of variant.prices) {
      lowest[priceListId] = Math.min(lowest[priceListId] ?? amount, amount);
    }
  }
  return lowest;
};

function optionView(option: LoadedOption): BundleOption {
  const { id, priceDelta, variant, inventory, collection } = option;
  if (variant) {
    return { id, ...pickView(variant, variant.product), priceDelta };
  }
  if (inventory) {
    return {
      id,
      inventoryId: inventory.id,
      inventoryName: inventory.name,
      priceDelta,
      stockState: stockStateOf(unitsOf([{ quantityPerUnit: 1, inventory }])),
    };
  }
  const picked = collection as NonNullable<LoadedOption["collection"]>;
  return {
    id,
    collectionId: picked.id,
    collectionName: textByLocale(picked.translations, "name"),
    priceDelta,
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

const leastDelta = (options: LoadedOption[]) => {
  const open = options.filter(
    (option) => !option.collection || eligible(option).length,
  );
  return Math.min(
    ...(open.length ? open : options).map((option) => option.priceDelta),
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
    prices: priceEntry[];
    stockState: InventoryModel.stockState;
  },
) {
  const choice = slots.some(({ options }) => isChoiceSlot(options));
  const surcharge = slots.reduce(
    (sum, { quantity, options }) => sum + quantity * leastDelta(options),
    0,
  );
  const valueIn = (priceListId: string) => {
    let sum = 0;
    for (const { quantity, options } of slots) {
      const costs = options.flatMap(
        (option) => optionPrice(option, priceListId) ?? [],
      );
      if (!costs.length) {
        return;
      }
      sum += quantity * Math.min(...costs);
    }
    return sum;
  };
  const byList = (of: (price: priceEntry) => number | undefined): priceMap =>
    Object.fromEntries(
      prices.flatMap((price) => {
        const amount = of(price);
        return amount === undefined ? [] : [[price.priceListId, amount]];
      }),
    );
  return {
    prices: priceMapOf(prices),
    available: choice ? null : available,
    stockState: choice
      ? stateOf(fill.sellable ? null : 0, fill.low)
      : stockState,
    choice,
    fromPrice: byList(({ amount }) => amount + surcharge),
    value: byList(({ priceListId }) => valueIn(priceListId)),
    slots: slots.map(({ options, ...slot }) => ({
      ...slot,
      options: options.map(optionView),
    })),
  };
}
