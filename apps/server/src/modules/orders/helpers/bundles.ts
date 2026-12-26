import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  bundleOptionPriceTable,
  bundleSlotOptionTable,
  bundleSlotTable,
  collectionProductTable,
  fulfillmentTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  priceTable,
  productTable,
  productTranslationTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { DEFAULT_TAX_RATE } from "../../products/constants";
import { isChoiceSlot } from "../../products/helpers/slots";
import { variantLabel } from "../../products/helpers/variants";
import type { taxRate } from "../../products/model";
import type { taxScheme } from "../model";
import type { CartLine } from "./cart";
import type { splitParcels } from "./split";

const componentTranslation = alias(
  productTranslationTable,
  "componentTranslation",
);

const listPrice = (priceListId: string | null) =>
  priceListId
    ? and(
        eq(priceTable.variantId, productVariantTable.id),
        eq(priceTable.priceListId, priceListId),
      )
    : sql`false`;

const readSlots = (
  tx: Tx,
  bundleVariantIds: string[],
  locale: languageCode,
  priceListId: string | null,
) =>
  tx
    .select({
      bundleVariantId: bundleSlotTable.bundleVariantId,
      slotId: bundleSlotTable.id,
      slotQuantity: bundleSlotTable.quantity,
      optionId: bundleSlotOptionTable.id,
      picks: bundleSlotOptionTable.picks,
      collectionId: bundleSlotOptionTable.collectionId,
      surcharge:
        sql<number>`coalesce(${bundleOptionPriceTable.amount}, 0)`.mapWith(
          Number,
        ),
      variantId: bundleSlotOptionTable.componentVariantId,
      productId: bundleSlotOptionTable.componentProductId,
      inventoryId: bundleSlotOptionTable.inventoryId,
      inventoryName: inventoryTable.name,
      price: priceTable.amount,
      sku: productVariantTable.sku,
      label: variantLabel(locale),
      productName: componentTranslation.name,
      taxRate: productTable.taxRate,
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
      productTable,
      eq(productTable.id, bundleSlotOptionTable.componentProductId),
    )
    .leftJoin(priceTable, listPrice(priceListId))
    .leftJoin(
      bundleOptionPriceTable,
      priceListId
        ? and(
            eq(bundleOptionPriceTable.optionId, bundleSlotOptionTable.id),
            eq(bundleOptionPriceTable.priceListId, priceListId),
          )
        : sql`false`,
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

const readPicks = (
  tx: Tx,
  variantIds: string[],
  locale: languageCode,
  priceListId: string | null,
) =>
  tx
    .select({
      variantId: productVariantTable.id,
      productId: productVariantTable.productId,
      kind: productTable.kind,
      status: productTable.status,
      price: priceTable.amount,
      sku: productVariantTable.sku,
      label: variantLabel(locale),
      productName: productTranslationTable.name,
      taxRate: productTable.taxRate,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .leftJoin(priceTable, listPrice(priceListId))
    .leftJoin(
      productTranslationTable,
      and(
        eq(productTranslationTable.productId, productTable.id),
        eq(productTranslationTable.locale, locale),
      ),
    )
    .where(inArray(productVariantTable.id, variantIds));

const readMemberships = (tx: Tx, productIds: string[]) =>
  tx
    .select({
      collectionId: collectionProductTable.collectionId,
      productId: collectionProductTable.productId,
    })
    .from(collectionProductTable)
    .where(inArray(collectionProductTable.productId, productIds));

type SlotRow = Awaited<ReturnType<typeof readSlots>>[number];
type PickRow = Awaited<ReturnType<typeof readPicks>>[number] & {
  collections: Set<string>;
};

export interface Child {
  collectionId: string | null;
  inventoryId: string | null;
  label: string | null;
  optionId: string;
  perPack: number;
  price: number | null;
  productId: string | null;
  productName: string;
  sku: string | null;
  slotId: string;
  surcharge: number;
  taxRate: taxRate | null;
  variantId: string | null;
}

export interface ChoiceProblems {
  ineligible: string[];
  mismatched: string[];
  missing: string[];
  unfilled: string[];
  unknown: string[];
  unpublished: string[];
}

export interface Plan {
  children: Child[];
  choice: boolean;
  chosen: Child[];
  problem: "incomplete" | "unavailable" | null;
  problems: ChoiceProblems;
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
  price: pick ? pick.price : option.price,
  taxRate: pick ? pick.taxRate : option.taxRate,
  surcharge: option.surcharge,
  perPack,
});

const problemOf = ({ unpublished, ...broken }: ChoiceProblems) => {
  if (Object.values(broken).some((ids) => ids.length)) {
    return "incomplete";
  }
  return unpublished.length ? "unavailable" : null;
};

function planOf(
  options: SlotRow[],
  selections: Chosen[],
  picks: Map<string, PickRow>,
  held: boolean,
): Plan {
  const slots = [...Map.groupBy(options, (option) => option.slotId).values()];
  const choosable = new Map(
    slots
      .filter((slot) => held || isChoiceSlot(slot))
      .flat()
      .map((option) => [option.optionId, option]),
  );
  const problems: ChoiceProblems = {
    ineligible: [],
    mismatched: [],
    missing: [],
    unfilled: [],
    unknown: [],
    unpublished: [],
  };
  const chosen = selections.flatMap(({ optionId, variantId, quantity }) => {
    const option = choosable.get(optionId);
    if (!option) {
      problems.unknown.push(optionId);
      return [];
    }
    if (!option.picks) {
      if (variantId) {
        problems.ineligible.push(variantId);
        return [];
      }
      return [childOf(option, quantity)];
    }
    if (!variantId) {
      problems.missing.push(optionId);
      return [];
    }
    const pick = picks.get(variantId);
    if (!(
      pick?.kind === "SINGLE" &&
      pick.collections.has(option.collectionId as string)
    )) {
      problems.ineligible.push(variantId);
      return [];
    }
    if (pick.status !== "PUBLISHED") {
      problems.unpublished.push(variantId);
    }
    return [childOf(option, quantity, pick)];
  });
  const children = slots.flatMap((slot) => {
    const [first] = slot as [SlotRow, ...SlotRow[]];
    const sent = selections.filter(
      ({ optionId }) => choosable.get(optionId)?.slotId === first.slotId,
    );
    if (!(sent.length || isChoiceSlot(slot))) {
      return [childOf(first, first.slotQuantity)];
    }
    if (!sent.length) {
      problems.unfilled.push(first.slotId);
    } else if (
      sent.reduce((sum, { quantity }) => sum + quantity, 0) !==
      first.slotQuantity
    ) {
      problems.mismatched.push(first.slotId);
    }
    return chosen.filter((child) => child.slotId === first.slotId);
  });
  return {
    children,
    chosen,
    choice: slots.some(isChoiceSlot),
    problems,
    problem: problemOf(problems),
    surcharge: children.reduce(
      (sum, child) => sum + child.surcharge * child.perPack,
      0,
    ),
  };
}

export const pickedVariants = (items: { selections?: Chosen[] }[]) => [
  ...new Set(
    items.flatMap(({ selections = [] }) =>
      selections.flatMap(({ variantId }) => variantId ?? []),
    ),
  ),
];

export async function readPlans(
  tx: Tx,
  items: { key: string; selections?: Chosen[]; variantId: string }[],
  locale: languageCode,
  {
    held = true,
    priceListId,
  }: {
    held?: boolean;
    priceListId: string | null;
  },
) {
  const slots = items.length
    ? await readSlots(
        tx,
        [...new Set(items.map(({ variantId }) => variantId))],
        locale,
        priceListId,
      )
    : [];
  const packs = Map.groupBy(slots, (row) => row.bundleVariantId);
  const pickedIds = pickedVariants(items);
  const picked = pickedIds.length
    ? await readPicks(tx, pickedIds, locale, priceListId)
    : [];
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
        ? [[key, planOf(options, selections, picks, held)] as const]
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

export async function lockPicked(
  tx: Tx,
  productIds: string[],
  { memberships }: { memberships: boolean },
) {
  if (!productIds.length) {
    return;
  }
  await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, productIds))
    .orderBy(asc(productTable.id))
    .for("key share");
  if (memberships) {
    await tx
      .select({ productId: collectionProductTable.productId })
      .from(collectionProductTable)
      .where(inArray(collectionProductTable.productId, productIds))
      .orderBy(
        asc(collectionProductTable.collectionId),
        asc(collectionProductTable.productId),
      )
      .for("key share");
  }
}

export const pickedProducts = (plans: Plans) => [
  ...new Set(
    [...plans.values()].flatMap(({ chosen }) =>
      chosen.flatMap(({ collectionId, productId }) =>
        collectionId && productId ? [productId] : [],
      ),
    ),
  ),
];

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

export function weightsOf(
  children: Pick<Child, "inventoryId" | "perPack" | "price">[],
) {
  const priced = children.flatMap(({ price, perPack }) =>
    price === null ? [] : [{ value: price * perPack, perPack }],
  );
  const units = priced.reduce((sum, { perPack }) => sum + perPack, 0);
  const value = priced.reduce((sum, part) => sum + part.value, 0);
  return children.map(({ inventoryId, price, perPack }) => {
    if (inventoryId) {
      return 0;
    }
    if (!value) {
      return perPack;
    }
    return perPack * (price === null ? value : price * units);
  });
}

interface Taken {
  inventoryId: string;
  quantity: number;
  units: number;
}

export type ChildLine = Omit<
  CartLine,
  | "configKey"
  | "currency"
  | "discountAmount"
  | "key"
  | "productId"
  | "ready"
  | "stock"
  | "variantId"
> & {
  allocatedAmount: number;
  discountAmount: number;
  productId: string | null;
  stock: Taken[];
  taxRate: taxRate | null;
  untracked: number;
  variantId: string | null;
};

export type StockLinks = Map<
  string,
  { inventoryId: string; quantityPerUnit: number }[]
>;

const stockOf = (child: Child, links: StockLinks) =>
  child.variantId
    ? (links.get(child.variantId) ?? [])
    : [{ inventoryId: child.inventoryId as string, quantityPerUnit: 1 }];

export const chosenStock = (plan: Plan | undefined, links: StockLinks) =>
  new Set(
    (plan?.chosen ?? []).flatMap((child) =>
      stockOf(child, links).map(({ inventoryId }) => inventoryId),
    ),
  );

export function packStock(plan: Plan, links: StockLinks) {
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

const parentStock = (line: CartLine, packed: boolean): Taken[] => {
  if (!packed) {
    return line.stock.map(({ inventoryId, quantityPerUnit }) => ({
      inventoryId,
      quantity: quantityPerUnit * line.quantity,
      units: line.quantity,
    }));
  }
  return line.ready?.quantity
    ? [
        {
          inventoryId: line.ready.inventoryId,
          quantity: line.ready.quantity,
          units: line.ready.quantity,
        },
      ]
    : [];
};

export function bundleChildren(line: CartLine, plan: Plan, links: StockLinks) {
  const assembled = line.quantity - (line.ready?.quantity ?? 0);
  const rates = plan.children.flatMap(({ taxRate: rate }) => rate ?? []);
  const packagingRate = rates.toSorted((a, b) => b - a)[0] ?? DEFAULT_TAX_RATE;
  const children = plan.children.map((child) => {
    const quantity = line.quantity * child.perPack;
    const drawn = stockOf(child, links);
    return {
      productId: child.productId,
      productName: child.productName,
      variantId: child.variantId,
      variantName: child.label,
      variantSku: child.sku,
      unitPrice: child.price ?? 0,
      quantity,
      totalPrice: (child.price ?? 0) * quantity,
      taxRate: line.taxRate === null ? (child.taxRate ?? packagingRate) : null,
      untracked: drawn.length ? 0 : child.perPack * assembled,
      stock: assembled
        ? drawn.map(({ inventoryId, quantityPerUnit }) => ({
            inventoryId,
            quantity: quantityPerUnit * child.perPack * assembled,
            units: child.perPack * assembled,
          }))
        : [],
    };
  });
  const surcharges = plan.children.map(
    (child) => child.surcharge * line.quantity * child.perPack,
  );
  const base = allocate(
    line.totalPrice - surcharges.reduce((sum, part) => sum + part, 0),
    weightsOf(plan.children),
  );
  const shares = base.map((share, index) => share + (surcharges[index] ?? 0));
  const discounts = allocate(line.discountAmount ?? 0, shares);
  return children.map((child, index): ChildLine => ({
    ...child,
    allocatedAmount: shares[index] ?? 0,
    discountAmount: discounts[index] ?? 0,
  }));
}

export function orderRows(
  cartLines: CartLine[],
  plans: Plans,
  links: StockLinks,
  {
    orderId,
    newId,
    taxScheme: scheme,
  }: { orderId: string; newId: () => string; taxScheme: taxScheme },
) {
  const lines = cartLines.map((line) => ({
    ...line,
    ...(scheme !== "DOMESTIC" && { taxRate: 0 as const }),
    id: newId(),
    orderId,
  }));
  const children = lines.flatMap((parent) => {
    const plan = plans.get(parent.key);
    return plan
      ? bundleChildren(parent, plan, links).map((child) => ({
          ...child,
          id: newId(),
          orderId,
          parentId: parent.id,
        }))
      : [];
  });
  const rows = [
    ...lines.map((line) => {
      const packed = plans.has(line.key);
      const stock = parentStock(line, packed);
      return {
        id: line.id,
        parentId: line.id,
        stock,
        untracked: packed || stock.length ? 0 : line.quantity,
      };
    }),
    ...children,
  ];
  const taken = rows.flatMap(({ id: orderItemId, parentId: lineId, stock }) =>
    stock.map((link) => ({ ...link, id: newId(), lineId, orderItemId })),
  );
  return {
    items: lines.map(({ stock, currency, key, ready, ...line }) => line),
    children: children.map(({ stock, untracked, ...child }) => child),
    stock: taken,
    untracked: rows.flatMap(({ id: orderItemId, untracked }) =>
      untracked ? [{ id: newId(), orderItemId, quantity: untracked }] : [],
    ),
  };
}

export async function insertOrderRows(
  tx: Tx,
  {
    items,
    children,
    fulfillments,
    stock,
  }: Pick<ReturnType<typeof orderRows>, "children" | "items"> &
    ReturnType<typeof splitParcels>,
) {
  await tx.insert(orderItemTable).values(items);
  if (children.length) {
    await tx.insert(orderItemTable).values(children);
  }
  await tx.insert(fulfillmentTable).values(fulfillments);
  await tx.insert(orderItemInventoryTable).values(stock);
}

export const configKey = (
  choices: {
    optionId: string;
    quantity: number;
    slotId: string;
    variantId: string | null;
  }[],
) =>
  choices.length
    ? new Bun.CryptoHasher("sha256")
        .update(
          choices
            .map(
              ({ slotId, optionId, variantId, quantity }) =>
                `${slotId}:${optionId}:${variantId ?? "-"}:${quantity}`,
            )
            .toSorted()
            .join(","),
        )
        .digest("hex")
    : "";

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
