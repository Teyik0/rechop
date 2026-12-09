import { editProblems } from "../../locales/helpers/translations";
import {
  BundleComponentNotFound,
  BundleInBundle,
  BundleOptionNotFound,
  BundleSlotNotFound,
  InvalidBundle,
  PublishPriceRequired,
  StockNotFound,
  VariantKindMismatch,
  VariantsValidationFailed,
} from "../errors";
import type { Components } from "../helpers/bundles";
import type * as ProductModel from "../model";
import { MAX_BUNDLE_SLOTS } from "../model";
import { unknownIds } from "./operations";

type BundleVariant = ProductModel.bundleResult["variants"][number];
type Option = ProductModel.slotOption;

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

const slotOptions = ({
  create = [],
  update = [],
}: ProductModel.bundleVariantOperations) => [
  ...create.flatMap(({ slots }) => slots.flatMap(({ options }) => options)),
  ...update.flatMap(({ slots }) => [
    ...(slots?.create ?? []).flatMap(({ options }) => options),
    ...(slots?.update ?? []).flatMap(({ options }) => [
      ...(options?.create ?? []),
      ...(options?.update ?? []),
    ]),
  ]),
];

export const sentComponents = (vOps: ProductModel.bundleVariantOperations) => {
  const options: Option[] = slotOptions(vOps);
  return {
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
  };
};

export function componentProblems(
  variantIds: string[],
  components: Components,
  missingStocks: string[],
) {
  const found = new Map(
    components.map((component) => [component.id, component]),
  );
  const missing = variantIds.filter((id) => !found.has(id));
  const bundles = variantIds.filter((id) => found.get(id)?.kind === "BUNDLE");
  return [
    ...(missing.length ? [new BundleComponentNotFound(missing)] : []),
    ...(bundles.length ? [new BundleInBundle(bundles)] : []),
    ...(missingStocks.length ? [new StockNotFound(missingStocks)] : []),
  ];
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
      if (kept !== 1) {
        return new InvalidBundle(
          "variants",
          `Slot ${slotId} would have ${kept} options: a slot holds exactly one option for now`,
        );
      }
    }
  }
}

export function bundlePublishProblem(
  current: Pick<BundleVariant, "id" | "price">[],
  vOps: ProductModel.bundleVariantOperations = {},
) {
  const updates = new Map((vOps.update ?? []).map((op) => [op.id, op]));
  const prices = [
    ...current
      .filter(({ id }) => !vOps.delete?.includes(id))
      .map(({ id, price }) => updates.get(id)?.price ?? price),
    ...(vOps.create ?? []).map(({ price }) => price),
  ];
  if (!prices.some((price) => price > 0)) {
    return new PublishPriceRequired(
      "Cannot publish: at least one variant must have a price greater than 0",
    );
  }
}

const optionKey = (option: Option) =>
  "variantId" in option ? option.variantId : option.inventoryId;

const currentKey = (
  option: BundleVariant["slots"][number]["options"][number],
) => ("variantId" in option ? option.variantId : option.inventoryId);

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
      (op.price !== undefined && op.price !== variant.price) ||
      (op.sku !== undefined && op.sku !== variant.sku) ||
      (op.currency !== undefined && op.currency !== variant.currency) ||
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
            (options.update ?? []).some(({ id, ...option }) => {
              const saved = slot.options.find((one) => one.id === id);
              return (
                saved !== undefined && currentKey(saved) !== optionKey(option)
              );
            }))
        );
      })
    );
  });
}
