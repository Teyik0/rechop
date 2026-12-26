import { editProblems } from "../../locales/helpers/translations";
import { MAX_CHOICES } from "../../orders/constants";
import { MAX_PRICE } from "../../price-lists/constants";
import type {
  PricedVariants,
  StoreLists,
} from "../../price-lists/helpers/prices";
import {
  costingMore,
  sharedEdits,
  sharedPrices,
  sharedSurcharges,
} from "../../price-lists/helpers/prices";
import type { priceMap } from "../../price-lists/model";
import { applyPriceEdits, pricesChange } from "../../price-lists/model";
import { repeated } from "../../shared";
import {
  BundleComponentNotFound,
  BundleInBundle,
  BundleOptionTwice,
  BundleSlotNotFound,
  InvalidBundle,
  PublishImageRequired,
  PublishPriceRequired,
  VariantKindMismatch,
  VariantsValidationFailed,
} from "../errors";
import type { Components } from "../helpers/bundles";
import { isChoiceSlot } from "../helpers/slots";
import type * as ProductModel from "../model";
import { variantImagesChange } from "../model";

type BundleVariant = ProductModel.bundleResult["variants"][number];
type SavedSlot = BundleVariant["slots"][number];
type SavedOption = SavedSlot["options"][number];
type Option = ProductModel.slotOption;
type Operations = ProductModel.bundleVariantOperations;
type Target =
  { variantId: string } | { inventoryId: string } | { collectionId: string };
type HeldOption = SavedOption | (Target & { surcharges: priceMap });

export const targetOf = (option: Option | HeldOption) => {
  if ("variantId" in option) {
    return option.variantId;
  }
  return "inventoryId" in option ? option.inventoryId : option.collectionId;
};

export function splitVariantOperations(
  kind: ProductModel.productKind,
  vOps?: ProductModel.variantOperations,
) {
  const { create = [], update = [] } = vOps ?? {};
  if (kind === "BUNDLE") {
    const single =
      create.some((variant) => "stock" in variant) ||
      update.some(
        (variant) => "stock" in variant || "attributeValueIds" in variant,
      );
    return single
      ? new VariantKindMismatch(
          "A pack variant takes names and slots, not attributeValueIds or stock",
        )
      : { bundle: vOps as ProductModel.bundleVariantOperations | undefined };
  }
  const bundle =
    create.some((variant) => "slots" in variant) ||
    update.some((variant) => "slots" in variant || "names" in variant);
  return bundle
    ? new VariantKindMismatch(
        "A single product's variant takes attributeValueIds and stock, not names or slots",
      )
    : { single: vOps as ProductModel.singleVariantOperations | undefined };
}

const slotChanges = (saved: SavedSlot[], sent: ProductModel.slotWrite[]) => {
  const before = new Map(saved.map((slot) => [slot.id, slot]));
  const kept = new Set(sent.flatMap(({ id }) => id ?? []));
  return {
    deleted: saved.flatMap(({ id }) => (kept.has(id) ? [] : [id])),
    slots: sent.map(({ id, quantity, options }) => {
      const was = id ? before.get(id) : undefined;
      const held = new Map(
        was?.options.map((option) => [targetOf(option), option]),
      );
      const targets = new Set(options.map(targetOf));
      return {
        id,
        was,
        quantity,
        options: options.map((option) => ({
          option,
          was: held.get(targetOf(option)),
        })),
        deleted: [...held].flatMap(([target, option]) =>
          targets.has(target) ? [] : [option.id],
        ),
      };
    }),
  };
};
export type SlotChanges = ReturnType<typeof slotChanges>;
export type ContentChanges = ReadonlyMap<string, SlotChanges>;

export const contentChanges = (
  current: BundleVariant[],
  { update = [] }: Operations,
): ContentChanges =>
  new Map(
    update.flatMap(({ id, slots }) => {
      const variant = current.find((one) => one.id === id);
      return variant && slots
        ? [[id, slotChanges(variant.slots, slots)] as const]
        : [];
    }),
  );

export const recomposed = ({ deleted, slots }: SlotChanges) =>
  deleted.length > 0 ||
  slots.some(
    (slot) =>
      slot.quantity !== slot.was?.quantity ||
      slot.deleted.length > 0 ||
      slot.options.some(({ was }) => !was),
  );

const optionTargets = (options: (Option | HeldOption)[]) => ({
  variantIds: [
    ...new Set(
      options.flatMap((option) =>
        "variantId" in option ? [option.variantId] : [],
      ),
    ),
  ],
  inventoryIds: [
    ...new Set(
      options.flatMap((option) =>
        "inventoryId" in option ? [option.inventoryId] : [],
      ),
    ),
  ],
  collectionIds: [
    ...new Set(
      options.flatMap((option) =>
        "collectionId" in option ? [option.collectionId] : [],
      ),
    ),
  ],
});

export const sentComponents = (
  { create = [] }: Operations,
  changes: ContentChanges,
) =>
  optionTargets([
    ...create.flatMap(({ slots }) => slots.flatMap(({ options }) => options)),
    ...[...changes.values()].flatMap(({ slots }) =>
      slots.flatMap(({ options }) =>
        options.flatMap(({ option, was }) => (was ? [] : [option])),
      ),
    ),
  ]);

export const pricedIn = ({
  create = [],
  update = [],
}: Operations): PricedVariants => ({
  create: [
    ...create,
    ...[...create, ...update].flatMap(({ slots = [] }) =>
      slots.flatMap(({ options }) =>
        options.map(({ surcharges = [] }) => ({ prices: surcharges })),
      ),
    ),
  ],
  update,
});

export function componentProblems(
  variantIds: string[],
  components: Components,
) {
  const found = new Map(
    components.map((component) => [component.id, component]),
  );
  const missing = variantIds.filter((id) => !found.has(id));
  const bundles = variantIds.filter((id) => found.get(id)?.kind === "BUNDLE");
  return [
    ...(missing.length ? [new BundleComponentNotFound(missing)] : []),
    ...(bundles.length ? [new BundleInBundle(bundles)] : []),
  ];
}

const soldOnly = (surcharges: priceMap, prices: priceMap): priceMap =>
  costingMore(
    Object.fromEntries(
      Object.entries(surcharges).filter(
        ([storeId]) => prices[storeId] !== undefined,
      ),
    ),
  );

export function resultingVariants(
  current: BundleVariant[],
  { create = [], update = [], delete: deleted = [] }: Operations,
  lists: StoreLists,
) {
  const updates = new Map(update.map((op) => [op.id, op]));
  const held = (
    { surcharges = [], ...target }: Option,
    was?: SavedOption,
  ): HeldOption => ({
    ...(was ?? target),
    surcharges: sharedSurcharges(surcharges, lists),
  });
  const changes = contentChanges(current, { update });
  const kept = current
    .filter(({ id }) => !deleted.includes(id))
    .map(({ id, prices: saved, slots }) => {
      const prices = applyPriceEdits(
        saved,
        sharedEdits(updates.get(id)?.prices ?? {}, lists),
      );
      return {
        id,
        prices,
        slots:
          changes.get(id)?.slots.map((slot) => ({
            quantity: slot.quantity,
            options: slot.options.map(({ option, was }) => held(option, was)),
          })) ??
          slots.map(({ quantity, options }) => ({
            quantity,
            options: options.map((option): HeldOption => ({
              ...option,
              surcharges: soldOnly(option.surcharges, prices),
            })),
          })),
      };
    });
  return [
    ...kept,
    ...create.map(({ prices, slots }) => ({
      id: undefined,
      prices: sharedPrices(prices, lists),
      slots: slots.map(({ quantity, options }) => ({
        quantity,
        options: options.map((option) => held(option)),
      })),
    })),
  ];
}

type Resulting = ReturnType<typeof resultingVariants>;
type Contents = { slots: { options: HeldOption[] }[] }[];

export const resultingTargets = (resulting: Contents) =>
  optionTargets(
    resulting.flatMap(({ slots }) => slots.flatMap(({ options }) => options)),
  );

export function optionTwiceProblems(resulting: Resulting) {
  const twice = new Set(
    resulting.flatMap(({ slots }) =>
      slots.flatMap(({ options }) => repeated(options.map(targetOf)) ?? []),
    ),
  );
  return twice.size ? [new BundleOptionTwice([...twice])] : [];
}

const namedVariant = (id?: string) => (id ? `Variant ${id}` : "A new variant");

const unchargedOption = (
  prices: priceMap,
  { options }: Resulting[number]["slots"][number],
) => {
  const charged = options.find(
    ({ surcharges }) => Object.keys(surcharges).length,
  );
  if (!charged) {
    return;
  }
  if (!isChoiceSlot(options)) {
    return `takes surcharges on ${targetOf(charged)}, which every pack holds: put that cost in the pack price, surcharges are for a slot that lets the customer choose`;
  }
  for (const option of options) {
    const charges = Object.keys(option.surcharges);
    const missing = Object.keys(prices).filter(
      (storeId) => option.surcharges[storeId] === undefined,
    );
    const unsold = charges.filter((storeId) => prices[storeId] === undefined);
    if (charges.length && missing.length) {
      return `takes a surcharge on ${targetOf(option)} but none in ${missing.join(", ")}, which sells the pack: send one for every store that sells it, 0 where it is included`;
    }
    if (unsold.length) {
      return `takes a surcharge on ${targetOf(option)} in ${unsold.join(", ")}, which does not sell the pack: price the pack there or leave the surcharge out`;
    }
  }
};

const highestIn = (
  storeId: string,
  price: number,
  slots: Resulting[number]["slots"],
) =>
  slots.reduce(
    (sum, { quantity, options }) =>
      sum +
      quantity *
        Math.max(...options.map(({ surcharges }) => surcharges[storeId] ?? 0)),
    price,
  );

export function surchargeProblem(
  resulting: Resulting,
): InvalidBundle | undefined {
  for (const { id, prices, slots } of resulting) {
    const [uncharged] = slots.flatMap(
      (slot) => unchargedOption(prices, slot) ?? [],
    );
    if (uncharged) {
      return new InvalidBundle("variants", `${namedVariant(id)} ${uncharged}.`);
    }
    const highest = Math.max(
      0,
      ...Object.entries(prices).map(([storeId, price]) =>
        highestIn(storeId, price, slots),
      ),
    );
    if (highest > MAX_PRICE) {
      return new InvalidBundle(
        "variants",
        `${namedVariant(id)} could cost ${highest}: its price in each store plus, for each slot, its highest surcharge times its quantity stays within ${MAX_PRICE}`,
      );
    }
  }
}

export function choiceCountProblem(resulting: Resulting) {
  const crowded = resulting
    .map(({ id, slots }) => ({
      id,
      picked: slots.reduce(
        (sum, { quantity, options }) =>
          isChoiceSlot(options) ? sum + quantity : sum,
        0,
      ),
    }))
    .find(({ picked }) => picked > MAX_CHOICES);
  return (
    crowded &&
    new InvalidBundle(
      "variants",
      `${namedVariant(crowded.id)} would let the customer pick ${crowded.picked} units: the quantities of the slots with a choice add up to at most ${MAX_CHOICES}`,
    )
  );
}

export function bundleReferenceProblems(
  current: BundleVariant[],
  vOps: Operations,
  changes: ContentChanges,
) {
  const slots = [...changes.values()].flatMap((change) =>
    change.slots.flatMap(({ id, was }) => (id && !was ? [id] : [])),
  );
  const texts = (vOps.update ?? []).flatMap(({ id, names }) => {
    const variant = current.find((one) => one.id === id);
    return variant && names
      ? editProblems(
          { field: "variants", owner: `Variant ${id}`, id },
          variant.names,
          names,
        )
      : [];
  });
  return [...texts, ...(slots.length ? [new BundleSlotNotFound(slots)] : [])];
}

export function bundleShapeProblem(
  current: BundleVariant[],
  { create = [], delete: deleted = [] }: Operations = {},
) {
  if (create.length || current.some(({ id }) => !deleted.includes(id))) {
    return;
  }
  return new VariantsValidationFailed(
    "Found 1 validation error(s) across variants",
    [
      {
        code: "VARIANT_COUNT_OUT_OF_RANGE",
        message:
          "A pack must have at least 1 variant. Cannot delete all variants.",
        field: "variants",
      },
    ],
  );
}

export function bundlePublishProblem(
  variants: { prices: priceMap }[],
  hasImage: boolean,
) {
  const priced = variants.some(({ prices }) =>
    Object.values(prices).some((amount) => amount > 0),
  );
  if (!priced) {
    return new PublishPriceRequired(
      "Cannot publish: at least one variant must have a price greater than 0 in a store",
    );
  }
  return hasImage ? undefined : new PublishImageRequired();
}

const contentOf = (
  slots: { id?: string; options: HeldOption[]; quantity: number }[],
) =>
  JSON.stringify(
    slots.map(({ id, quantity, options }) => [
      id ?? null,
      quantity,
      options
        .map((option) => [
          targetOf(option),
          Object.entries(option.surcharges).toSorted(),
        ])
        .toSorted(),
    ]),
  );

const sameContent = (
  { slots }: BundleVariant,
  sent: ProductModel.slotWrite[],
  lists: StoreLists,
) =>
  contentOf(slots) ===
  contentOf(
    sent.map(({ options, ...slot }) => ({
      ...slot,
      options: options.map(({ surcharges = [], ...target }) => ({
        ...target,
        surcharges: sharedSurcharges(surcharges, lists),
      })),
    })),
  );

export const changedContents = (
  current: BundleVariant[],
  { update, ...vOps }: Operations,
  lists: StoreLists,
): Operations => ({
  ...vOps,
  update: update?.map(({ slots, ...op }) => {
    const variant = current.find(({ id }) => id === op.id);
    return slots && !(variant && sameContent(variant, slots, lists))
      ? { ...op, slots }
      : op;
  }),
});

export function hasBundleVariantChanges(
  current: BundleVariant[],
  { create = [], update = [], delete: deleted = [] }: Operations = {},
) {
  if (create.length || deleted.length) {
    return true;
  }
  return update.some((op) => {
    const variant = current.find((one) => one.id === op.id);
    if (!variant) {
      return false;
    }
    const names = op.names ?? {};
    return (
      op.slots !== undefined ||
      pricesChange(variant.prices, op.prices) ||
      variantImagesChange(variant.images, op.images) ||
      (op.sku !== undefined && op.sku !== variant.sku) ||
      Boolean(names.create?.length || names.delete?.length) ||
      (names.update ?? []).some(
        ({ locale, name }) => variant.names[locale] !== name,
      )
    );
  });
}
