import type { db, Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  collectionProductTable,
  inventoryTable,
  productTable,
  productTranslationTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { variantLabel } from "../../products/helpers/variants";
import type { CartLine } from "./cart";

const componentTranslation = alias(
  productTranslationTable,
  "componentTranslation",
);

export const readSlots = (
  tx: Tx | typeof db,
  bundleVariantIds: string[],
  locale: languageCode,
) =>
  tx
    .select({
      bundleVariantId: bundleSlotTable.bundleVariantId,
      slotId: bundleSlotTable.id,
      slotQuantity: bundleSlotTable.quantity,
      optionId: bundleSlotOptionTable.id,
      picks: bundleSlotOptionTable.picks,
      collectionId: bundleSlotOptionTable.collectionId,
      priceDelta: bundleSlotOptionTable.priceDelta,
      variantId: bundleSlotOptionTable.componentVariantId,
      productId: bundleSlotOptionTable.componentProductId,
      inventoryId: bundleSlotOptionTable.inventoryId,
      inventoryName: inventoryTable.name,
      price: productVariantTable.price,
      sku: productVariantTable.sku,
      label: variantLabel(locale),
      productName: componentTranslation.name,
    })
    .from(bundleSlotTable)
    .innerJoin(
      bundleSlotOptionTable,
      eq(bundleSlotOptionTable.slotId, bundleSlotTable.id),
    )
    .leftJoin(
      productVariantTable,
      eq(productVariantTable.id, bundleSlotOptionTable.componentVariantId),
    )
    .leftJoin(
      componentTranslation,
      and(
        eq(
          componentTranslation.productId,
          bundleSlotOptionTable.componentProductId,
        ),
        eq(componentTranslation.locale, locale),
      ),
    )
    .leftJoin(
      inventoryTable,
      eq(inventoryTable.id, bundleSlotOptionTable.inventoryId),
    )
    .where(inArray(bundleSlotTable.bundleVariantId, bundleVariantIds))
    .orderBy(
      asc(bundleSlotTable.bundleVariantId),
      asc(bundleSlotTable.position),
      asc(bundleSlotOptionTable.id),
    );

export const readPicks = (
  tx: Tx | typeof db,
  variantIds: string[],
  locale: languageCode,
) =>
  tx
    .select({
      variantId: productVariantTable.id,
      productId: productVariantTable.productId,
      kind: productTable.kind,
      status: productTable.status,
      price: productVariantTable.price,
      sku: productVariantTable.sku,
      label: variantLabel(locale),
      productName: productTranslationTable.name,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .leftJoin(
      productTranslationTable,
      and(
        eq(productTranslationTable.productId, productTable.id),
        eq(productTranslationTable.locale, locale),
      ),
    )
    .where(inArray(productVariantTable.id, variantIds));

export const readMemberships = (tx: Tx | typeof db, productIds: string[]) =>
  tx
    .select({
      collectionId: collectionProductTable.collectionId,
      productId: collectionProductTable.productId,
    })
    .from(collectionProductTable)
    .where(inArray(collectionProductTable.productId, productIds));

export type SlotRow = Awaited<ReturnType<typeof readSlots>>[number];
type PickRow = Awaited<ReturnType<typeof readPicks>>[number];

export interface Child {
  collectionId: string | null;
  inventoryId: string | null;
  label: string | null;
  optionId: string;
  perPack: number;
  price: number;
  priceDelta: number;
  productId: string | null;
  productName: string;
  sku: string | null;
  slotId: string;
  variantId: string | null;
}

export interface Plan {
  children: Child[];
  chosen: Child[];
  problem: "incomplete" | "unavailable" | null;
  surcharge: number;
}

export interface Chosen {
  optionId: string;
  quantity: number;
  variantId?: string | null;
}

const childOf = (option: SlotRow, perPack: number, pick?: PickRow): Child => ({
  slotId: option.slotId,
  optionId: option.optionId,
  collectionId: option.collectionId,
  variantId: pick?.variantId ?? option.variantId,
  productId: pick?.productId ?? option.productId,
  inventoryId: option.inventoryId,
  productName:
    pick?.productName ?? option.productName ?? option.inventoryName ?? "",
  label: pick ? pick.label : option.label,
  sku: pick ? pick.sku : option.sku,
  price: pick?.price ?? option.price ?? 0,
  priceDelta: option.priceDelta,
  perPack,
});

function planOf(
  options: SlotRow[],
  selections: Chosen[],
  picks: Map<string, PickRow & { collections: Set<string> }>,
): Plan {
  if (!options.length) {
    return {
      children: [],
      chosen: [],
      surcharge: 0,
      problem: selections.length ? "incomplete" : null,
    };
  }
  const byId = new Map(options.map((option) => [option.optionId, option]));
  let unavailable = false;
  const chosen = selections.flatMap(({ optionId, variantId, quantity }) => {
    const option = byId.get(optionId);
    if (!option || option.picks !== Boolean(variantId)) {
      return [];
    }
    if (!option.picks) {
      return [childOf(option, quantity)];
    }
    const pick = picks.get(variantId as string);
    if (!(
      pick &&
      pick.kind === "SINGLE" &&
      pick.collections.has(option.collectionId as string)
    )) {
      return [];
    }
    unavailable ||= pick.status !== "PUBLISHED";
    return [childOf(option, quantity, pick)];
  });
  const slots = Map.groupBy(options, (option) => option.slotId);
  let incomplete = false;
  const children = [...slots.values()].flatMap((slot) => {
    const [first] = slot as [SlotRow, ...SlotRow[]];
    const mine = chosen.filter((child) => child.slotId === first.slotId);
    if (mine.length) {
      incomplete ||=
        mine.reduce((sum, child) => sum + child.perPack, 0) !==
        first.slotQuantity;
      return mine;
    }
    if (slot.length === 1 && !first.picks) {
      return [childOf(first, first.slotQuantity)];
    }
    incomplete = true;
    return [];
  });
  let problem: Plan["problem"] = null;
  if (incomplete) {
    problem = "incomplete";
  } else if (unavailable) {
    problem = "unavailable";
  }
  return {
    children,
    chosen,
    problem,
    surcharge: children.reduce(
      (sum, child) => sum + child.priceDelta * child.perPack,
      0,
    ),
  };
}

export async function readPlans(
  tx: Tx | typeof db,
  items: { key: string; selections?: Chosen[]; variantId: string }[],
  locale: languageCode,
) {
  const slots = items.length
    ? await readSlots(
        tx,
        [...new Set(items.map(({ variantId }) => variantId))],
        locale,
      )
    : [];
  const packs = Map.groupBy(slots, (row) => row.bundleVariantId);
  const pickedIds = [
    ...new Set(
      items.flatMap(({ selections = [] }) =>
        selections.flatMap(({ variantId }) => variantId ?? []),
      ),
    ),
  ];
  const picked = pickedIds.length ? await readPicks(tx, pickedIds, locale) : [];
  const memberships = picked.length
    ? await readMemberships(
        tx,
        picked.map(({ productId }) => productId),
      )
    : [];
  const picks = new Map(
    picked.map((pick) => [
      pick.variantId,
      {
        ...pick,
        collections: new Set(
          memberships.flatMap(({ collectionId, productId }) =>
            productId === pick.productId ? [collectionId] : [],
          ),
        ),
      },
    ]),
  );
  return new Map(
    items.flatMap(({ key, variantId, selections = [] }) => {
      const options = packs.get(variantId) ?? [];
      return options.length || selections.length
        ? [[key, planOf(options, selections, picks)] as const]
        : [];
    }),
  );
}

export type Plans = Awaited<ReturnType<typeof readPlans>>;

export const planVariants = (plans: Plans) => [
  ...new Set(
    [...plans.values()].flatMap(({ children }) =>
      children.flatMap(({ variantId }) => variantId ?? []),
    ),
  ),
];

export async function lockPicks(tx: Tx, plans: Plans) {
  const pairs = [
    ...new Map(
      [...plans.values()].flatMap(({ chosen }) =>
        chosen.flatMap(({ collectionId, productId }) =>
          collectionId && productId
            ? [
                [
                  `${collectionId}:${productId}`,
                  { collectionId, productId },
                ] as const,
              ]
            : [],
        ),
      ),
    ).values(),
  ];
  if (pairs.length) {
    await tx
      .select({ id: productTable.id })
      .from(productTable)
      .where(
        inArray(productTable.id, [
          ...new Set(pairs.map(({ productId }) => productId)),
        ]),
      )
      .orderBy(asc(productTable.id))
      .for("key share");
    await tx
      .select({ productId: collectionProductTable.productId })
      .from(collectionProductTable)
      .where(
        or(
          ...pairs.map(({ collectionId, productId }) =>
            and(
              eq(collectionProductTable.collectionId, collectionId),
              eq(collectionProductTable.productId, productId),
            ),
          ),
        ),
      )
      .orderBy(
        asc(collectionProductTable.collectionId),
        asc(collectionProductTable.productId),
      )
      .for("key share");
  }
}

export function allocate(total: number, weights: number[]) {
  const counted = weights.some((weight) => weight > 0)
    ? weights.map(BigInt)
    : weights.map(() => 1n);
  const sum = counted.reduce((all, weight) => all + weight, 0n);
  if (!sum) {
    return [];
  }
  const exact = counted.map((weight) => BigInt(total) * weight);
  const shares = exact.map((part) => part / sum);
  const left = total - Number(shares.reduce((all, share) => all + share, 0n));
  const order = exact
    .map((part, index) => ({ index, remainder: part % sum }))
    .toSorted((a, b) =>
      a.remainder === b.remainder
        ? a.index - b.index
        : Number(b.remainder - a.remainder),
    );
  for (const { index } of order.slice(0, left)) {
    shares[index] = (shares[index] as bigint) + 1n;
  }
  return shares.map(Number);
}

export type ChildLine = Omit<
  CartLine,
  | "configKey"
  | "currency"
  | "discountAmount"
  | "key"
  | "productId"
  | "variantId"
> & {
  allocatedAmount: number;
  discountAmount: number;
  productId: string | null;
  variantId: string | null;
};

const stockOf = (
  child: Child,
  links: { inventoryId: string; quantityPerUnit: number; variantId: string }[],
) =>
  child.variantId
    ? links.flatMap(({ variantId, inventoryId, quantityPerUnit }) =>
        variantId === child.variantId ? [{ inventoryId, quantityPerUnit }] : [],
      )
    : [{ inventoryId: child.inventoryId as string, quantityPerUnit: 1 }];

export const chosenStock = (
  plan: Plan | undefined,
  links: Parameters<typeof stockOf>[1],
) =>
  new Set(
    (plan?.chosen ?? []).flatMap((child) =>
      stockOf(child, links).map(({ inventoryId }) => inventoryId),
    ),
  );

export function packStock(plan: Plan, links: Parameters<typeof stockOf>[1]) {
  const perPack = new Map<string, number>();
  for (const child of plan.children) {
    for (const { inventoryId, quantityPerUnit } of stockOf(child, links)) {
      perPack.set(
        inventoryId,
        (perPack.get(inventoryId) ?? 0) + quantityPerUnit * child.perPack,
      );
    }
  }
  return [...perPack].map(([inventoryId, quantityPerUnit]) => ({
    inventoryId,
    quantityPerUnit,
  }));
}

export function bundleChildren(
  line: CartLine,
  plan: Plan,
  links: Parameters<typeof stockOf>[1],
) {
  const children = plan.children.map((child) => {
    const quantity = line.quantity * child.perPack;
    return {
      productId: child.productId,
      productName: child.productName,
      variantId: child.variantId,
      variantName: child.label,
      variantSku: child.sku,
      unitPrice: child.price,
      quantity,
      totalPrice: child.price * quantity,
      stock: stockOf(child, links),
    };
  });
  const surcharges = plan.children.map(
    (child) => child.priceDelta * line.quantity * child.perPack,
  );
  const base = allocate(
    line.totalPrice - surcharges.reduce((sum, part) => sum + part, 0),
    children.map(({ totalPrice }) => totalPrice),
  );
  const shares = base.map((share, index) => share + (surcharges[index] ?? 0));
  const discounts = allocate(line.discountAmount ?? 0, shares);
  return children.map((child, index): ChildLine => ({
    ...child,
    allocatedAmount: shares[index] ?? 0,
    discountAmount: discounts[index] ?? 0,
  }));
}

export const configKey = (
  choices: {
    optionId: string;
    quantity: number;
    slotId: string;
    variantId: string | null;
  }[],
) =>
  choices
    .map(
      ({ slotId, optionId, variantId, quantity }) =>
        `${slotId}:${optionId}:${variantId ?? "-"}:${quantity}`,
    )
    .toSorted()
    .join(",");

export const chosenKey = (plan: Plan | undefined) =>
  plan
    ? configKey(
        plan.chosen.map((child) => ({
          ...child,
          variantId: child.collectionId ? child.variantId : null,
          quantity: child.perPack,
        })),
      )
    : "";
