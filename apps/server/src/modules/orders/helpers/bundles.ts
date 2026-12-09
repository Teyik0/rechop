import type { Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray } from "drizzle-orm";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  inventoryTable,
  productTranslationTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { variantLabel } from "../../products/helpers/variants";
import type { CartLine } from "./cart";
import { readStock } from "./cart";

export const readBundles = (
  tx: Tx,
  variantIds: string[],
  locale: languageCode,
) =>
  tx
    .select({
      bundleVariantId: bundleSlotTable.bundleVariantId,
      quantity: bundleSlotTable.quantity,
      variantId: bundleSlotOptionTable.componentVariantId,
      productId: bundleSlotOptionTable.componentProductId,
      inventoryId: bundleSlotOptionTable.inventoryId,
      inventoryName: inventoryTable.name,
      price: productVariantTable.price,
      sku: productVariantTable.sku,
      label: variantLabel(locale),
      productName: productTranslationTable.name,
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
      productTranslationTable,
      and(
        eq(
          productTranslationTable.productId,
          bundleSlotOptionTable.componentProductId,
        ),
        eq(productTranslationTable.locale, locale),
      ),
    )
    .leftJoin(
      inventoryTable,
      eq(inventoryTable.id, bundleSlotOptionTable.inventoryId),
    )
    .where(inArray(bundleSlotTable.bundleVariantId, variantIds))
    .orderBy(
      asc(bundleSlotTable.bundleVariantId),
      asc(bundleSlotTable.position),
    );

type Content = Awaited<ReturnType<typeof readBundles>>[number];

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
  "currency" | "discountAmount" | "productId" | "variantId"
> & {
  allocatedAmount: number;
  discountAmount: number;
  productId: string | null;
  variantId: string | null;
};

const childOf = (
  parent: CartLine,
  content: Content,
  links: Awaited<ReturnType<typeof readStock>>,
): Omit<ChildLine, "allocatedAmount" | "discountAmount"> => {
  const quantity = parent.quantity * content.quantity;
  if (content.variantId) {
    const unitPrice = content.price ?? 0;
    return {
      productId: content.productId,
      productName: content.productName ?? "",
      variantId: content.variantId,
      variantName: content.label,
      variantSku: content.sku,
      unitPrice,
      quantity,
      totalPrice: unitPrice * quantity,
      stock: links.flatMap(({ variantId, inventoryId, quantityPerUnit }) =>
        variantId === content.variantId
          ? [{ inventoryId, quantityPerUnit }]
          : [],
      ),
    };
  }
  return {
    productId: null,
    productName: content.inventoryName ?? "",
    variantId: null,
    variantName: null,
    variantSku: null,
    unitPrice: 0,
    quantity,
    totalPrice: 0,
    stock: content.inventoryId
      ? [{ inventoryId: content.inventoryId, quantityPerUnit: 1 }]
      : [],
  };
};

export async function bundleContents(
  tx: Tx,
  lines: CartLine[],
  locale: languageCode,
) {
  const contents = await readBundles(
    tx,
    lines.map((line) => line.variantId),
    locale,
  );
  const links = await readStock(tx, [
    ...new Set(contents.flatMap(({ variantId }) => variantId ?? [])),
  ]);
  const byBundle = Map.groupBy(contents, (content) => content.bundleVariantId);
  return new Map(
    lines.flatMap((line) => {
      const held = byBundle.get(line.variantId);
      if (!held) {
        return [];
      }
      const children = held.map((content) => childOf(line, content, links));
      const shares = allocate(
        line.totalPrice,
        children.map(({ totalPrice }) => totalPrice),
      );
      const discounts = allocate(line.discountAmount ?? 0, shares);
      return [
        [
          line.variantId,
          children.map((child, index): ChildLine => ({
            ...child,
            allocatedAmount: shares[index] ?? 0,
            discountAmount: discounts[index] ?? 0,
          })),
        ] as const,
      ];
    }),
  );
}
