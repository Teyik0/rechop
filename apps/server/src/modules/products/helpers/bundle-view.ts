import type * as InventoryModel from "../../inventories/model";
import { textByLocale } from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import type * as ProductModel from "../model";
import { MAX_PICKABLE_VARIANTS } from "../model";

interface Translated {
  locale: languageCode;
}

interface Counted {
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
  price: number;
  productId: string;
  sku: string | null;
  stock: Drawn[];
}

interface LoadedProduct {
  translations: (Translated & { name: string })[];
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
  id: string;
  inventory: (Counted & { id: string; name: string }) | null;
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
  high: number;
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
    return {
      units: Number.POSITIVE_INFINITY,
      high: Number.POSITIVE_INFINITY,
      low: false,
    };
  }
  const left = drawn.map(({ quantityPerUnit, inventory }) => ({
    units: Math.floor(
      (inventory.onHand - inventory.reserved) / quantityPerUnit,
    ),
    low: inventory.onHand - inventory.reserved <= inventory.lowStockAt,
  }));
  const units = Math.min(...left.map((one) => one.units));
  const low = left.some((one) => one.low);
  return { units, high: low ? 0 : units, low };
};

const stockStateOf = ({ units, low }: Units) =>
  stateOf(Number.isFinite(units) ? units : null, low);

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

const pickable = (variant: LoadedVariant, product: LoadedProduct | null) => ({
  variantId: variant.id,
  productId: variant.productId,
  productName: textByLocale(product?.translations ?? [], "name"),
  label: labelsOf(variant.attributeValues),
  sku: variant.sku,
  price: variant.price,
  stockState: stockStateOf(unitsOf(variant.stock)),
});

const eligible = (option: LoadedOption) =>
  (option.collection?.items ?? []).flatMap(({ product }) =>
    product.status === "PUBLISHED" && product.kind === "SINGLE"
      ? product.variants.map((variant) => ({ variant, product }))
      : [],
  );

const sourcesOf = (option: LoadedOption): [string, Units][] => {
  if (option.variant) {
    return [[option.variant.id, unitsOf(option.variant.stock)]];
  }
  if (option.inventory) {
    return [
      [
        option.inventory.id,
        unitsOf([{ quantityPerUnit: 1, inventory: option.inventory }]),
      ],
    ];
  }
  return eligible(option).map(({ variant }) => [
    variant.id,
    unitsOf(variant.stock),
  ]);
};

function optionView(option: LoadedOption): BundleOption {
  const { id, priceDelta, variant, inventory, collection } = option;
  if (variant) {
    return { id, ...pickable(variant, variant.product), priceDelta };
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
    variants: eligible(option)
      .slice(0, MAX_PICKABLE_VARIANTS)
      .map(({ variant: one, product }) => pickable(one, product)),
  };
}

const optionPrice = (option: LoadedOption) => {
  if (option.variant) {
    return option.variant.price;
  }
  if (option.inventory) {
    return 0;
  }
  const prices = eligible(option).map(({ variant }) => variant.price);
  return prices.length ? Math.min(...prices) : undefined;
};

const isChoiceSlot = (options: { collection: unknown }[]) =>
  options.length > 1 || options.some(({ collection }) => collection);

function choiceStock(slots: LoadedSlot[]) {
  const filled = slots.map(({ quantity, options }) => {
    const sources = new Map(options.flatMap(sourcesOf));
    const total = (key: "units" | "high") =>
      [...sources.values()].reduce((sum, one) => sum + one[key], 0);
    return {
      sellable: total("units") >= quantity,
      comfortable: total("high") >= quantity,
    };
  });
  const sellable = filled.every((slot) => slot.sellable);
  return stateOf(
    sellable ? null : 0,
    filled.some((slot) => !slot.comfortable),
  );
}

export function bundleVariantView(
  slots: LoadedSlot[],
  {
    price,
    available,
    stockState,
  }: {
    available: number | null;
    price: number;
    stockState: InventoryModel.stockState;
  },
) {
  const choice = slots.some(({ options }) => isChoiceSlot(options));
  return {
    available: choice ? null : available,
    stockState: choice ? choiceStock(slots) : stockState,
    choice,
    fromPrice:
      price +
      slots.reduce(
        (sum, { quantity, options }) =>
          sum +
          quantity * Math.min(...options.map((option) => option.priceDelta)),
        0,
      ),
    value: slots.reduce((sum, { quantity, options }) => {
      const prices = options.flatMap((option) => optionPrice(option) ?? []);
      return sum + quantity * (prices.length ? Math.min(...prices) : 0);
    }, 0),
    slots: slots.map(({ options, ...slot }) => ({
      ...slot,
      options: options.map(optionView),
    })),
  };
}
