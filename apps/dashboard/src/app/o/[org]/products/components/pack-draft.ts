import type * as InventoryModel from "@rechop/server/modules/inventories/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import { resolveText } from "@rechop/server/modules/locales/resolve";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { variantSku } from "@rechop/server/modules/products/model";
import { catalogName } from "@rechop/server/modules/shared";
import { standardSchema } from "@rechop/ui/lib/schema";
import { t } from "elysia";

import {
  formatList,
  formatRate,
  languageName,
} from "../../../../../lib/format";
import type { Texts } from "../../../../../lib/locales";
import {
  hasEdits,
  nameEdits,
  translationsOf,
} from "../../../../../lib/locales";
import type { PriceList, Prices } from "../../../../../lib/prices";
import {
  amountsIn,
  changedPrices,
  listLabel,
  priceEntries,
  priceIn,
  pricesValid,
  validAmount,
} from "../../../../../lib/prices";
import { m } from "../../../../../paraglide/messages";
import type { ImageDraft } from "./product-images";
import {
  newVariantImages,
  variantImageEdits,
  variantImages,
} from "./product-images";

export type Pack = ProductModel.bundleResult;
type SavedVariant = Pack["variants"][number];
type SavedOption = SavedVariant["slots"][number]["options"][number];
export type FoundComponents = ProductModel.componentsResult;

export const packView = (pack: Pack, locale: languageCode) => ({
  ...pack,
  ...(pack.translations[locale] ??
    Object.values(pack.translations)[0] ?? {
      name: "",
      slug: "",
      description: "",
    }),
});
export type PackDetails = ReturnType<typeof packView>;

type WithoutSurcharges<T> = T extends unknown ? Omit<T, "surcharges"> : never;
export type Target = WithoutSurcharges<ProductModel.slotOption>;

export function targetId(target: Target) {
  if ("variantId" in target) {
    return target.variantId;
  }
  return "inventoryId" in target ? target.inventoryId : target.collectionId;
}

export interface OptionDraft {
  detail: string | null;
  id?: string;
  key: string;
  kind: "variant" | "stock" | "collection";
  name: string;
  prices: Prices | null;
  product?: {
    id: string;
    image: string | null;
    slug: string;
    status: ProductModel.productStatus;
  };
  stockState: InventoryModel.stockState | null;
  surcharges: Prices;
  target: Target;
  taxRate: ProductModel.taxRate | null;
}

export interface SlotDraft {
  id?: string;
  key: string;
  options: OptionDraft[];
  quantity: number;
}

export interface VariantDraft {
  id?: string;
  images: string[];
  key: string;
  names: Texts<string>;
  prices: Prices;
  sku: string;
  slots: SlotDraft[];
}

export function targetKey(target: Target) {
  if ("variantId" in target) {
    return `variant:${target.variantId}`;
  }
  if ("inventoryId" in target) {
    return `stock:${target.inventoryId}`;
  }
  return `collection:${target.collectionId}`;
}

export const isChoice = ({ options }: Pick<SlotDraft, "options">) =>
  options.length > 1 || options.some(({ target }) => "collectionId" in target);

export const soldLists = (prices: Prices, lists: PriceList[]) =>
  lists.filter((list) => priceIn(prices, list) !== undefined);

function optionDraft(option: SavedOption, locale: languageCode): OptionDraft {
  const saved = {
    id: option.id,
    key: option.id,
    surcharges: option.surcharges,
  };
  if ("variantId" in option) {
    return { ...foundOption({ kind: "variant", ...option }, locale), ...saved };
  }
  if ("inventoryId" in option) {
    const found = {
      kind: "stock" as const,
      ...option,
      name: option.inventoryName,
    };
    return { ...foundOption(found, locale), ...saved };
  }
  const found = {
    kind: "collection" as const,
    ...option,
    name: option.collectionName,
  };
  return {
    ...foundOption(found, locale),
    ...saved,
    prices: option.cheapestPrice,
  };
}

export const variantDraftsOf = (
  pack: Pack | undefined,
  locale: languageCode,
): VariantDraft[] =>
  (pack?.variants ?? []).map((variant) => ({
    id: variant.id,
    key: variant.id,
    images: variant.images.map(({ imageId }) => imageId),
    names: { ...variant.names },
    prices: { ...variant.prices },
    sku: variant.sku ?? "",
    slots: variant.slots.map((slot) => ({
      id: slot.id,
      key: slot.id,
      quantity: slot.quantity,
      options: slot.options.map((option) => optionDraft(option, locale)),
    })),
  }));

export const newVariant = (names: Texts<string> = {}): VariantDraft => ({
  key: crypto.randomUUID(),
  images: [],
  names,
  prices: {},
  sku: "",
  slots: [],
});

export type Found =
  | ({ kind: "variant" } & FoundComponents["variants"][number])
  | ({ kind: "stock" } & FoundComponents["stocks"][number])
  | ({ kind: "collection" } & FoundComponents["collections"][number]);

type Shown =
  | ({ kind: "variant" } & Omit<
      FoundComponents["variants"][number],
      "available"
    >)
  | ({ kind: "stock" } & Pick<
      FoundComponents["stocks"][number],
      "inventoryId" | "name" | "stockState"
    >)
  | ({ kind: "collection" } & FoundComponents["collections"][number]);

export function foundOption(found: Shown, locale: languageCode): OptionDraft {
  const key = crypto.randomUUID();
  if (found.kind === "variant") {
    const label = found.label && resolveText(found.label, locale);
    return {
      key,
      kind: "variant",
      target: { variantId: found.variantId },
      name: resolveText(found.productName, locale),
      detail: label || found.sku,
      prices: found.prices,
      surcharges: {},
      stockState: found.stockState,
      product: {
        id: found.productId,
        image: found.productImage,
        slug: resolveText(found.productSlug, locale),
        status: found.productStatus,
      },
      taxRate: found.taxRate,
    };
  }
  if (found.kind === "stock") {
    return {
      key,
      kind: "stock",
      target: { inventoryId: found.inventoryId },
      name: found.name,
      detail: null,
      prices: {},
      surcharges: {},
      stockState: found.stockState,
      taxRate: null,
    };
  }
  return {
    key,
    kind: "collection",
    target: { collectionId: found.collectionId },
    name: resolveText(found.name, locale),
    detail: null,
    prices: null,
    surcharges: {},
    stockState: null,
    taxRate: found.highestTaxRate,
  };
}

export interface PackContents {
  collections: string[];
  items: string[];
  rates: ProductModel.taxRate[];
  stocks: string[];
  unpriced: string[];
}

export function contentsOf(
  variants: VariantDraft[],
  lists: PriceList[],
): PackContents {
  const held = variants.flatMap(({ prices, slots }) =>
    slots.flatMap(({ options }) =>
      options.map((option) => ({ option, sold: soldLists(prices, lists) })),
    ),
  );
  const namesOf = (shown: typeof held) => [
    ...new Set(shown.map(({ option }) => option.name)),
  ];
  return {
    collections: namesOf(
      held.filter(({ option }) => option.kind === "collection"),
    ),
    items: [
      ...new Set(
        held.map(({ option: { name, taxRate } }) =>
          taxRate ? `${name} (${formatRate(taxRate)})` : name,
        ),
      ),
    ],
    rates: held.flatMap(({ option }) => option.taxRate ?? []),
    stocks: namesOf(held.filter(({ option }) => option.kind === "stock")),
    unpriced: namesOf(
      held.filter(
        ({ option: { kind, prices }, sold }) =>
          kind !== "stock" &&
          prices !== null &&
          sold.some((list) => priceIn(prices, list) === undefined),
      ),
    ),
  };
}

const componentPrice = (option: OptionDraft, storeId: string) => {
  if (option.kind === "stock") {
    return 0;
  }
  return option.prices?.[storeId] ?? null;
};

export const slotPrice = (
  { options, quantity }: SlotDraft,
  storeId: string,
) => {
  const prices = options.flatMap(
    (option) => componentPrice(option, storeId) ?? [],
  );
  return prices.length ? Math.min(...prices) * quantity : null;
};

export const notSoldApart = (slot: SlotDraft, storeId: string) =>
  slotPrice(slot, storeId) === null &&
  slot.options.every(({ prices }) => prices !== null);

export function apartValue(
  { slots }: Pick<VariantDraft, "slots">,
  storeId: string,
) {
  let sum = 0;
  for (const slot of slots) {
    const price = slotPrice(slot, storeId);
    if (price === null) {
      return null;
    }
    sum += price;
  }
  return sum;
}

const costsMore = (
  slot: SlotDraft,
  { surcharges }: OptionDraft,
  sold: PriceList[],
) => isChoice(slot) && sold.some((list) => Boolean(priceIn(surcharges, list)));

const slotBodies = (
  { prices, slots }: Pick<VariantDraft, "prices" | "slots">,
  lists: PriceList[],
) => {
  const sold = soldLists(prices, lists);
  return slots.map((slot) => ({
    ...(slot.id ? { id: slot.id } : {}),
    quantity: slot.quantity,
    options: slot.options.map((option) => ({
      ...option.target,
      ...(costsMore(slot, option, sold)
        ? {
            surcharges: sold.flatMap((list) => {
              const amount = priceIn(option.surcharges, list);
              return amount === undefined ? [] : [{ storeId: list.id, amount }];
            }),
          }
        : {}),
    })),
  }));
};

const trimmed = (names: Texts<string>): Texts<string> =>
  Object.fromEntries(
    Object.entries(names).map(([code, name]) => [code, name?.trim()]),
  );

const newBody = (draft: VariantDraft, lists: PriceList[]) => ({
  prices: priceEntries(draft.prices),
  ...(draft.sku.trim() ? { sku: draft.sku.trim() } : {}),
  names: translationsOf(trimmed(draft.names)),
  slots: slotBodies(draft, lists),
});

export function variantOperations(
  saved: VariantDraft[],
  drafts: VariantDraft[],
  lists: PriceList[],
  images: ImageDraft[],
): ProductModel.bundleVariantOperations | undefined {
  const kept = new Set(drafts.flatMap(({ id }) => id ?? []));
  const operations = {
    create: drafts
      .filter(({ id }) => !id)
      .map((draft) => ({
        ...newBody(draft, lists),
        images: variantImages(draft.images, images),
      })),
    update: drafts.flatMap((draft) => {
      const before = saved.find(({ id }) => id === draft.id);
      if (!(draft.id && before)) {
        return [];
      }
      const names = nameEdits(before.names, trimmed(draft.names));
      const sku = draft.sku.trim();
      const prices = changedPrices(before.prices, draft.prices);
      const slots = slotBodies(draft, lists);
      const imageEdits = variantImageEdits(before.images, draft.images, images);
      const edit = {
        ...(imageEdits ? { images: imageEdits } : {}),
        ...(prices ? { prices } : {}),
        ...(sku && sku !== before.sku ? { sku } : {}),
        ...(hasEdits(names) ? { names } : {}),
        ...(JSON.stringify(slots) === JSON.stringify(slotBodies(before, lists))
          ? {}
          : { slots }),
      };
      return Object.keys(edit).length ? [{ id: draft.id, ...edit }] : [];
    }),
    delete: saved.flatMap(({ id }) => (id && !kept.has(id) ? [id] : [])),
  } satisfies ProductModel.bundleVariantOperations;
  return hasEdits(operations) ? operations : undefined;
}

export const createdVariants = (
  drafts: VariantDraft[],
  lists: PriceList[],
  images: ImageDraft[],
) =>
  drafts.map((draft) => ({
    ...newBody(draft, lists),
    images: newVariantImages(draft.images, images),
  }));

export type FieldErrors = Record<string, { message: string }>;

const variantName = standardSchema(
  t.With(catalogName, { error: () => m.rules_name() }),
)["~standard"];
const skuRule = standardSchema(
  t.With(variantSku, { error: () => m.rules_sku() }),
)["~standard"];

const firstIssue = (
  result: { issues?: readonly { message: string }[] } | Promise<unknown>,
) => (result instanceof Promise ? undefined : result.issues?.[0]?.message);
const nameProblem = (name: string) => firstIssue(variantName.validate(name));
const skuProblem = (text: string) => firstIssue(skuRule.validate(text));

export const uncharged = (
  slot: SlotDraft,
  option: OptionDraft,
  sold: PriceList[],
) =>
  costsMore(slot, option, sold)
    ? sold.filter((list) => priceIn(option.surcharges, list) === undefined)
    : [];

function surchargesProblem(
  { prices, slots }: VariantDraft,
  lists: PriceList[],
) {
  const sold = soldLists(prices, lists);
  for (const slot of slots) {
    for (const option of slot.options) {
      const missing = uncharged(slot, option, sold);
      if (missing.length) {
        return m.packs_extra_missing({
          option: option.name,
          stores: formatList(missing.map(listLabel)),
        });
      }
      if (!isChoice(slot)) {
        continue;
      }
      const twoAmounts = sold.find(
        (list) => amountsIn(option.surcharges, list).size > 1,
      );
      if (twoAmounts) {
        return m.packs_extra_two({
          option: option.name,
          store: listLabel(twoAmounts),
        });
      }
      const amounts = sold.flatMap(
        (list) => priceIn(option.surcharges, list) ?? [],
      );
      if (!amounts.every(validAmount)) {
        return m.packs_extra_range({ option: option.name });
      }
    }
  }
  return "";
}

function variantFieldErrors(
  draft: VariantDraft,
  live: languageCode[],
  taken: Set<string>,
  saved: SavedVariant[],
  lists: PriceList[],
) {
  const names = live.map((code) => {
    const name = draft.names[code]?.trim() ?? "";
    const seen = taken.has(`${code}:${name}`);
    taken.add(`${code}:${name}`);
    if (!name) {
      return [
        `name.${code}`,
        m.packs_name_missing({ language: languageName(code) }),
      ];
    }
    return [
      `name.${code}`,
      nameProblem(name) ?? (seen ? m.packs_name_taken() : ""),
    ];
  });
  const sku = draft.sku.trim();
  return [
    ...names,
    ["prices", pricesValid(draft.prices) ? "" : m.packs_price_missing()],
    ["slots", draft.slots.length ? "" : m.packs_items_missing()],
    ["surcharges", surchargesProblem(draft, lists)],
    [
      "sku",
      (sku && skuProblem(sku)) ||
        (!sku &&
          saved.some(({ id, sku: kept }) => id === draft.id && kept) &&
          m.packs_sku_kept()) ||
        "",
    ],
  ];
}

export function variantErrors(
  drafts: VariantDraft[],
  live: languageCode[],
  lists: PriceList[],
  saved: SavedVariant[] = [],
): FieldErrors {
  const taken = new Set<string>();
  return Object.fromEntries(
    drafts.flatMap((draft, index) =>
      variantFieldErrors(draft, live, taken, saved, lists).flatMap(
        ([field, message]) =>
          message ? [[`variants[${index}].${field}`, { message }]] : [],
      ),
    ),
  );
}

export const namesMissing = (drafts: VariantDraft[], codes: languageCode[]) =>
  codes.filter((code) => drafts.some((draft) => !draft.names[code]?.trim()));
