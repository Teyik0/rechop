import { editProblems } from "../../locales/helpers/translations";
import { MAX_CHOICES } from "../../orders/constants";
import { MAX_PRICE } from "../../price-lists/constants";
import {
  applyPriceEdits,
  createdPriceMap,
  pricesChange,
} from "../../price-lists/model";
import { repeated } from "../../shared";
import {
  BundleComponentNotFound,
  BundleInBundle,
  BundleOptionNotFound,
  BundleOptionTwice,
  BundleSlotNotFound,
  InvalidBundle,
  PublishPriceRequired,
  VariantKindMismatch,
  VariantsValidationFailed,
} from "../errors";
import type { Components } from "../helpers/bundles";
import { isChoiceSlot } from "../helpers/slots";
import type * as ProductModel from "../model";
import { MAX_BUNDLE_SLOTS, MAX_SLOT_OPTIONS } from "../model";
import { unknownIds } from "./operations";

type BundleVariant = ProductModel.bundleResult["variants"][number];
type Option = ProductModel.slotOption;
type SavedOption = BundleVariant["slots"][number]["options"][number];

export const targetOf = (option: Option | SavedOption) => {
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
        (variant) =>
          "stock" in variant ||
          "attributeValueIds" in variant ||
          "bundleOnly" in variant,
      );
    return single
      ? new VariantKindMismatch(
          "A pack variant takes names and slots, not attributeValueIds, stock or bundleOnly",
        )
      : { bundle: vOps as ProductModel.bundleVariantOperations | undefined };
  }
  const bundle =
    create.some((variant) => "slots" in variant) ||
    update.some(
      (variant) =>
        "slots" in variant || "slotIds" in variant || "names" in variant,
    );
  return bundle
    ? new VariantKindMismatch(
        "A single product's variant takes attributeValueIds and stock, not names, slots or slotIds",
      )
    : { single: vOps as ProductModel.singleVariantOperations | undefined };
}

const sentSlots = ({
  create = [],
  update = [],
}: ProductModel.bundleVariantOperations) => [
  ...create.flatMap(({ slots }) => slots.map(({ options }) => options)),
  ...update.flatMap(({ slots }) => [
    ...(slots?.create ?? []).map(({ options }) => options),
    ...(slots?.update ?? []).flatMap(({ options }) =>
      options?.create ? [options.create] : [],
    ),
  ]),
];

const optionTargets = (options: (Option | SavedOption)[]) => ({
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

export const sentComponents = (vOps: ProductModel.bundleVariantOperations) =>
  optionTargets(sentSlots(vOps).flat());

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

export function resultingVariants(
  current: BundleVariant[],
  {
    create = [],
    update = [],
    delete: deleted = [],
  }: ProductModel.bundleVariantOperations = {},
) {
  const updates = new Map(update.map((op) => [op.id, op]));
  const kept = current
    .filter(({ id }) => !deleted.includes(id))
    .map((variant) => {
      const op = updates.get(variant.id);
      const slotOps = op?.slots ?? {};
      return {
        id: variant.id,
        prices: applyPriceEdits(variant.prices, op?.prices),
        slots: [
          ...variant.slots
            .filter(({ id }) => !slotOps.delete?.includes(id))
            .map((slot) => {
              const slotOp = slotOps.update?.find(({ id }) => id === slot.id);
              const optionOps = slotOp?.options ?? {};
              const deltas = new Map(
                (optionOps.update ?? []).map(({ id, priceDelta }) => [
                  id,
                  priceDelta,
                ]),
              );
              const options: (Option | SavedOption)[] = [
                ...slot.options
                  .filter(({ id }) => !optionOps.delete?.includes(id))
                  .map((option) => ({
                    ...option,
                    priceDelta: deltas.get(option.id) ?? option.priceDelta,
                  })),
                ...(optionOps.create ?? []),
              ];
              return { quantity: slotOp?.quantity ?? slot.quantity, options };
            }),
          ...(slotOps.create ?? []),
        ],
      };
    });
  return [
    ...kept,
    ...create.map(({ prices, slots }) => ({
      id: undefined,
      prices: createdPriceMap(prices),
      slots,
    })),
  ];
}

type Resulting = ReturnType<typeof resultingVariants>;

export const resultingTargets = (resulting: Resulting) =>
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

export function surchargeProblem(
  resulting: Resulting,
  currencies: Map<string, string>,
) {
  const mixed = resulting
    .filter(({ slots }) =>
      slots.some(({ options }) =>
        options.some(({ priceDelta = 0 }) => priceDelta > 0),
      ),
    )
    .map(({ id, prices }) => ({
      id,
      sold: [
        ...new Set(
          Object.keys(prices).flatMap((list) => currencies.get(list) ?? []),
        ),
      ].toSorted(),
    }))
    .find(({ sold }) => sold.length > 1);
  if (mixed) {
    return new InvalidBundle(
      "variants",
      `${mixed.id ? `Variant ${mixed.id}` : "A new variant"} carries a priceDelta and is priced in ${mixed.sold.join(" and ")}: a priceDelta is one amount, added in the currency of the pack's lists. Price the pack in lists of a single currency, or set its priceDelta to 0.`,
    );
  }
  const priciest = resulting
    .map(({ id, prices, slots }) => ({
      id,
      highest:
        Math.max(0, ...Object.values(prices)) +
        slots.reduce(
          (sum, { quantity, options }) =>
            sum +
            quantity *
              Math.max(...options.map(({ priceDelta = 0 }) => priceDelta)),
          0,
        ),
    }))
    .find(({ highest }) => highest > MAX_PRICE);
  return (
    priciest &&
    new InvalidBundle(
      "variants",
      `${priciest.id ? `Variant ${priciest.id}` : "A new variant"} could cost ${priciest.highest}: its price in each list plus, for each slot, its highest priceDelta times its quantity stays within ${MAX_PRICE}`,
    )
  );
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
      `${crowded.id ? `Variant ${crowded.id}` : "A new variant"} would let the customer pick ${crowded.picked} units: the quantities of the slots with a choice add up to at most ${MAX_CHOICES}`,
    )
  );
}

export function bundleReferenceProblems(
  current: BundleVariant[],
  vOps: ProductModel.bundleVariantOperations = {},
) {
  const slots: string[] = [];
  const options: string[] = [];
  const texts: ReturnType<typeof editProblems> = [];
  for (const { id, slots: slotOps, slotIds = [], names } of vOps.update ?? []) {
    const variant = current.find((one) => one.id === id);
    if (!variant) {
      continue;
    }
    const known = new Set(variant.slots.map((slot) => slot.id));
    slots.push(
      ...new Set([
        ...unknownIds(variant.slots, slotOps),
        ...slotIds.filter((slotId) => !known.has(slotId)),
      ]),
    );
    for (const { id: slotId, options: optionOps } of slotOps?.update ?? []) {
      const slot = variant.slots.find((one) => one.id === slotId);
      if (slot) {
        options.push(...unknownIds(slot.options, optionOps));
      }
    }
    if (names) {
      texts.push(
        ...editProblems(
          { field: "variants", owner: `Variant ${id}`, id },
          variant.names,
          names,
        ),
      );
    }
  }
  return [
    ...texts,
    ...(slots.length ? [new BundleSlotNotFound(slots)] : []),
    ...(options.length ? [new BundleOptionNotFound(options)] : []),
  ];
}

const keptCount = (
  current: { id: string }[],
  {
    create = [],
    delete: deleted = [],
  }: { create?: unknown[]; delete?: string[] },
) => current.filter(({ id }) => !deleted.includes(id)).length + create.length;

export function slotOrderProblem(
  current: BundleVariant[],
  vOps: ProductModel.bundleVariantOperations = {},
) {
  for (const { id, slots: slotOps, slotIds } of vOps.update ?? []) {
    const variant = current.find((one) => one.id === id);
    const unordered =
      variant && slotIds && misordered(variant, slotIds, slotOps);
    if (unordered) {
      return unordered;
    }
  }
}

function misordered(
  variant: BundleVariant,
  slotIds: string[],
  slotOps: ProductModel.slotOperations = {},
) {
  const kept = variant.slots.flatMap(({ id }) =>
    slotOps.delete?.includes(id) ? [] : [id],
  );
  const missing = kept.filter((id) => !slotIds.includes(id));
  const deleted = slotIds.filter((id) => !kept.includes(id));
  if (missing.length || deleted.length) {
    return new InvalidBundle(
      "variants",
      `Variant ${variant.id}: slotIds lists every slot it keeps after slots.delete, each once (${kept.join(", ")}).${missing.length ? ` Missing ${missing.join(", ")}.` : ""}${deleted.length ? ` Deleted in this edit: ${deleted.join(", ")}.` : ""} Slots created in the same edit go after them.`,
    );
  }
}

export function bundleShapeProblem(
  current: BundleVariant[],
  vOps: ProductModel.bundleVariantOperations = {},
) {
  if (keptCount(current, vOps) < 1) {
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
  for (const { id, slots: slotOps } of vOps.update ?? []) {
    const variant = current.find((one) => one.id === id);
    if (!(variant && slotOps)) {
      continue;
    }
    const count = keptCount(variant.slots, slotOps);
    if (count < 1 || count > MAX_BUNDLE_SLOTS) {
      return new InvalidBundle(
        "variants",
        `Variant ${id} would have ${count} slots: a pack variant has 1 to ${MAX_BUNDLE_SLOTS} slots`,
      );
    }
    for (const { id: slotId, options } of slotOps.update ?? []) {
      const slot = variant.slots.find((one) => one.id === slotId);
      const kept = slot && options ? keptCount(slot.options, options) : 1;
      if (kept < 1 || kept > MAX_SLOT_OPTIONS) {
        return new InvalidBundle(
          "variants",
          `Slot ${slotId} would have ${kept} options: a slot offers 1 to ${MAX_SLOT_OPTIONS} options`,
        );
      }
    }
  }
}

export function bundlePublishProblem(
  current: Pick<BundleVariant, "id" | "prices">[],
  vOps: ProductModel.bundleVariantOperations = {},
) {
  const updates = new Map((vOps.update ?? []).map((op) => [op.id, op]));
  const prices = [
    ...current
      .filter(({ id }) => !vOps.delete?.includes(id))
      .flatMap(({ id, prices: saved }) =>
        Object.values(applyPriceEdits(saved, updates.get(id)?.prices)),
      ),
    ...(vOps.create ?? []).flatMap((variant) =>
      variant.prices.map(({ amount }) => amount),
    ),
  ];
  if (!prices.some((price) => price > 0)) {
    return new PublishPriceRequired(
      "Cannot publish: at least one variant must have a price greater than 0 in a store",
    );
  }
}

export function hasBundleVariantChanges(
  current: BundleVariant[],
  {
    create = [],
    update = [],
    delete: deleted = [],
  }: ProductModel.bundleVariantOperations = {},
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
      pricesChange(variant.prices, op.prices) ||
      (op.sku !== undefined && op.sku !== variant.sku) ||
      Boolean(names.create?.length || names.delete?.length) ||
      (names.update ?? []).some(
        ({ locale, name }) => variant.names[locale] !== name,
      ) ||
      Boolean(op.slots?.create?.length || op.slots?.delete?.length) ||
      (op.slotIds !== undefined &&
        op.slotIds.join() !== variant.slots.map((slot) => slot.id).join()) ||
      (op.slots?.update ?? []).some((slotOp) => {
        const slot = variant.slots.find((one) => one.id === slotOp.id);
        const options = slotOp.options ?? {};
        return (
          slot !== undefined &&
          ((slotOp.quantity !== undefined &&
            slotOp.quantity !== slot.quantity) ||
            Boolean(options.create?.length || options.delete?.length) ||
            (options.update ?? []).some(({ id, priceDelta }) => {
              const saved = slot.options.find((one) => one.id === id);
              return (
                saved !== undefined &&
                priceDelta !== undefined &&
                priceDelta !== saved.priceDelta
              );
            }))
        );
      })
    );
  });
}
