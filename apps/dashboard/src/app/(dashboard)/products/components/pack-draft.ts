import type * as InventoryModel from "@spice-world/server/modules/inventories/model";
import type { languageCode } from "@spice-world/server/modules/locales/model";
import { resolveText } from "@spice-world/server/modules/locales/resolve";
import type * as ProductModel from "@spice-world/server/modules/products/model";
import {
  MAX_PRICE,
  variantSku,
} from "@spice-world/server/modules/products/model";
import { nameLowerPatternWithNumber } from "@spice-world/server/modules/shared";
import { standardSchema } from "@spice-world/ui/lib/schema";

import type { Texts } from "../../../../lib/locales";
import { hasEdits, nameEdits, translationsOf } from "../../../../lib/locales";

export type Pack = ProductModel.bundleResult;
type SavedVariant = Pack["variants"][number];
type SavedSlot = SavedVariant["slots"][number];
type SavedOption = SavedSlot["options"][number];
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

type WithoutDelta<T> = T extends unknown ? Omit<T, "priceDelta"> : never;
export type Target = WithoutDelta<ProductModel.slotOption>;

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
  price: number | null;
  priceDelta: number;
  product?: {
    id: string;
    image: string | null;
    slug: string;
    status: ProductModel.productStatus;
  };
  stockState: InventoryModel.stockState | null;
  target: Target;
}

export interface SlotDraft {
  id?: string;
  key: string;
  options: OptionDraft[];
  quantity: number;
}

export interface VariantDraft {
  id?: string;
  key: string;
  names: Texts<string>;
  price: number;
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
  options.length > 1 || options.some(({ kind }) => kind === "collection");

function optionDraft(option: SavedOption, locale: languageCode): OptionDraft {
  if ("variantId" in option) {
    const label = option.label && resolveText(option.label, locale);
    return {
      id: option.id,
      key: option.id,
      kind: "variant",
      target: { variantId: option.variantId },
      name: resolveText(option.productName, locale),
      detail: label || option.sku,
      price: option.price,
      priceDelta: option.priceDelta,
      stockState: option.stockState,
      product: {
        id: option.productId,
        image: option.productImage,
        slug: resolveText(option.productSlug, locale),
        status: option.productStatus,
      },
    };
  }
  if ("inventoryId" in option) {
    return {
      id: option.id,
      key: option.id,
      kind: "stock",
      target: { inventoryId: option.inventoryId },
      name: option.inventoryName,
      detail: "Stock, not sold apart",
      price: 0,
      priceDelta: option.priceDelta,
      stockState: option.stockState,
    };
  }
  return {
    id: option.id,
    key: option.id,
    kind: "collection",
    target: { collectionId: option.collectionId },
    name: resolveText(option.collectionName, locale),
    detail: "Any product of this collection",
    price: option.cheapestPrice,
    priceDelta: option.priceDelta,
    stockState: null,
  };
}

export const variantDraftsOf = (
  pack: Pack | undefined,
  locale: languageCode,
): VariantDraft[] =>
  (pack?.variants ?? []).map((variant) => ({
    id: variant.id,
    key: variant.id,
    names: { ...variant.names },
    price: variant.price,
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
  names,
  price: Number.NaN,
  sku: "",
  slots: [],
});

export type Found =
  | ({ kind: "variant" } & FoundComponents["variants"][number])
  | ({ kind: "stock" } & FoundComponents["stocks"][number])
  | ({ kind: "collection" } & FoundComponents["collections"][number]);

export function foundOption(found: Found, locale: languageCode): OptionDraft {
  const key = crypto.randomUUID();
  if (found.kind === "variant") {
    const label = found.label && resolveText(found.label, locale);
    return {
      key,
      kind: "variant",
      target: { variantId: found.variantId },
      name: resolveText(found.productName, locale),
      detail: label || found.sku,
      price: found.price,
      priceDelta: 0,
      stockState: found.stockState,
      product: {
        id: found.productId,
        image: found.productImage,
        slug: resolveText(found.productSlug, locale),
        status: found.productStatus,
      },
    };
  }
  if (found.kind === "stock") {
    return {
      key,
      kind: "stock",
      target: { inventoryId: found.inventoryId },
      name: found.name,
      detail: "Stock, not sold apart",
      price: 0,
      priceDelta: 0,
      stockState: found.stockState,
    };
  }
  return {
    key,
    kind: "collection",
    target: { collectionId: found.collectionId },
    name: resolveText(found.name, locale),
    detail: "Any product of this collection",
    price: null,
    priceDelta: 0,
    stockState: null,
  };
}

export const slotPrice = ({ options, quantity }: SlotDraft) => {
  const prices = options.flatMap(({ price }) => (price === null ? [] : price));
  return prices.length === options.length && prices.length
    ? Math.min(...prices) * quantity
    : null;
};

export function apartValue({ slots }: Pick<VariantDraft, "slots">) {
  let sum = 0;
  for (const slot of slots) {
    const price = slotPrice(slot);
    if (price === null) {
      return null;
    }
    sum += price;
  }
  return sum;
}

const optionBody = ({ target, priceDelta }: OptionDraft) => ({
  ...target,
  ...(priceDelta ? { priceDelta } : {}),
});

const slotBody = ({ quantity, options }: SlotDraft) => ({
  quantity,
  options: options.map(optionBody),
});

function optionOperations(saved: SavedSlot, draft: SlotDraft) {
  const kept = new Set(draft.options.flatMap(({ id }) => id ?? []));
  const operations = {
    create: draft.options.filter(({ id }) => !id).map(optionBody),
    update: draft.options.flatMap(({ id, priceDelta }) => {
      const before = saved.options.find((option) => option.id === id);
      return id && before && before.priceDelta !== priceDelta
        ? [{ id, priceDelta }]
        : [];
    }),
    delete: saved.options.flatMap(({ id }) => (kept.has(id) ? [] : [id])),
  } satisfies ProductModel.optionOperations;
  return hasEdits(operations) ? operations : undefined;
}

function slotOperations(saved: SavedVariant, draft: VariantDraft) {
  const kept = new Set(draft.slots.flatMap(({ id }) => id ?? []));
  const operations = {
    create: draft.slots.filter(({ id }) => !id).map(slotBody),
    update: draft.slots.flatMap((slot) => {
      const before = saved.slots.find(({ id }) => id === slot.id);
      if (!(slot.id && before)) {
        return [];
      }
      const options = optionOperations(before, slot);
      const quantity =
        before.quantity === slot.quantity ? undefined : slot.quantity;
      return options || quantity !== undefined
        ? [
            {
              id: slot.id,
              ...(quantity === undefined ? {} : { quantity }),
              ...(options ? { options } : {}),
            },
          ]
        : [];
    }),
    delete: saved.slots.flatMap(({ id }) => (kept.has(id) ? [] : [id])),
  } satisfies ProductModel.slotOperations;
  const order = draft.slots.flatMap(({ id }) => id ?? []);
  const before = saved.slots.flatMap(({ id }) => (kept.has(id) ? [id] : []));
  return {
    slots: hasEdits(operations) ? operations : undefined,
    slotIds: order.join() === before.join() ? undefined : order,
  };
}

const trimmed = (names: Texts<string>): Texts<string> =>
  Object.fromEntries(
    Object.entries(names).map(([code, name]) => [code, name?.trim()]),
  );

export function variantOperations(
  saved: SavedVariant[],
  drafts: VariantDraft[],
): ProductModel.bundleVariantOperations | undefined {
  const kept = new Set(drafts.flatMap(({ id }) => id ?? []));
  const operations = {
    create: drafts
      .filter(({ id }) => !id)
      .map(({ names, price, sku, slots }) => ({
        price,
        ...(sku.trim() ? { sku: sku.trim() } : {}),
        names: translationsOf(trimmed(names)),
        slots: slots.map(slotBody),
      })),
    update: drafts.flatMap((draft) => {
      const before = saved.find(({ id }) => id === draft.id);
      if (!(draft.id && before)) {
        return [];
      }
      const names = nameEdits(before.names, trimmed(draft.names));
      const sku = draft.sku.trim();
      const edit = {
        ...(before.price === draft.price ? {} : { price: draft.price }),
        ...(sku && sku !== (before.sku ?? "") ? { sku } : {}),
        ...(hasEdits(names) ? { names } : {}),
        ...Object.fromEntries(
          Object.entries(slotOperations(before, draft)).filter(
            ([, value]) => value !== undefined,
          ),
        ),
      };
      return Object.keys(edit).length ? [{ id: draft.id, ...edit }] : [];
    }),
    delete: saved.flatMap(({ id }) => (kept.has(id) ? [] : [id])),
  } satisfies ProductModel.bundleVariantOperations;
  return hasEdits(operations) ? operations : undefined;
}

export const createdVariants = (drafts: VariantDraft[]) =>
  variantOperations([], drafts)?.create ?? [];

export type FieldErrors = Record<string, { message: string }>;

const variantName = standardSchema(nameLowerPatternWithNumber)["~standard"];
const skuRule = standardSchema(variantSku)["~standard"];

const firstIssue = (
  result: { issues?: readonly { message: string }[] } | Promise<unknown>,
) => (result instanceof Promise ? undefined : result.issues?.[0]?.message);
const nameProblem = (name: string) => firstIssue(variantName.validate(name));
const skuProblem = (text: string) => firstIssue(skuRule.validate(text));

function variantFieldErrors(
  draft: VariantDraft,
  live: languageCode[],
  taken: Set<string>,
  saved: SavedVariant[],
) {
  const names = live.map((code) => {
    const name = draft.names[code]?.trim() ?? "";
    const seen = taken.has(`${code}:${name}`);
    taken.add(`${code}:${name}`);
    if (!name) {
      return [`name.${code}`, `Name this variant in ${code.toUpperCase()}.`];
    }
    return [
      `name.${code}`,
      nameProblem(name) ?? (seen ? "Another variant has this name." : ""),
    ];
  });
  const sku = draft.sku.trim();
  return [
    ...names,
    [
      "price",
      Number.isInteger(draft.price) &&
      draft.price >= 0 &&
      draft.price <= MAX_PRICE
        ? ""
        : "Set a price.",
    ],
    ["slots", draft.slots.length ? "" : "Add an item to this variant."],
    [
      "sku",
      (sku && skuProblem(sku)) ||
        (!sku &&
          saved.some(({ id, sku: kept }) => id === draft.id && kept) &&
          "A saved SKU can be changed but not cleared.") ||
        "",
    ],
  ];
}

export function variantErrors(
  drafts: VariantDraft[],
  live: languageCode[],
  saved: SavedVariant[] = [],
): FieldErrors {
  const taken = new Set<string>();
  return Object.fromEntries(
    drafts.flatMap((draft, index) =>
      variantFieldErrors(draft, live, taken, saved).flatMap(
        ([field, message]) =>
          message ? [[`variants[${index}].${field}`, { message }]] : [],
      ),
    ),
  );
}

export const namesMissing = (drafts: VariantDraft[], codes: languageCode[]) =>
  codes.filter((code) => drafts.some((draft) => !draft.names[code]?.trim()));
