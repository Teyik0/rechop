import type { db, Tx } from "@spice-world/server/lib/db";
import { eq, inArray, sql } from "drizzle-orm";

import type { orderItemTable } from "../../../../drizzle/schema";
import {
  attributeValueTable,
  attributeValueToProductVariantTable,
  inventoryTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { InsufficientStock } from "../../products/errors";
import { available } from "../../products/helpers/listing";
import { MAX_PRICE } from "../../products/model";
import { OrderAmountTooLarge, VariantNotAvailable } from "../errors";
import type * as OrderModel from "../model";

export type CartLine = Omit<
  typeof orderItemTable.$inferInsert,
  "id" | "orderId"
> & {
  currency: (typeof productVariantTable.$inferSelect)["currency"];
  stock: { inventoryId: string; quantityPerUnit: number }[];
};

export const readCart = (tx: Tx | typeof db, variantIds: string[]) =>
  tx
    .select({
      id: productVariantTable.id,
      sku: productVariantTable.sku,
      label: sql<string | null>`${tx
        .select({
          label: sql`string_agg(${attributeValueTable.value}, ' · ' order by ${attributeValueTable.id})`,
        })
        .from(attributeValueToProductVariantTable)
        .innerJoin(
          attributeValueTable,
          eq(attributeValueTable.id, attributeValueToProductVariantTable.a),
        )
        .where(
          eq(attributeValueToProductVariantTable.b, productVariantTable.id),
        )}`,
      price: productVariantTable.price,
      currency: productVariantTable.currency,
      productId: productTable.id,
      productName: productTable.name,
      productStatus: productTable.status,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .where(inArray(productVariantTable.id, variantIds));

export const readStock = (tx: Tx | typeof db, variantIds: string[]) =>
  tx
    .select({
      variantId: variantInventoryTable.variantId,
      inventoryId: variantInventoryTable.inventoryId,
      quantityPerUnit: variantInventoryTable.quantityPerUnit,
      left: available.mapWith(Number),
    })
    .from(variantInventoryTable)
    .innerJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .where(inArray(variantInventoryTable.variantId, variantIds));

export function priceCart(
  items: OrderModel.checkoutBody["items"],
  rows: Awaited<ReturnType<typeof readCart>>,
  links: Awaited<ReturnType<typeof readStock>>,
  lockedIds?: Set<string>,
) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const stockOf = Map.groupBy(links, (link) => link.variantId);
  const demand = new Map<string, number>();
  const lines: CartLine[] = [];
  for (const { variantId, quantity } of items) {
    const variant = byId.get(variantId);
    const stock = stockOf.get(variantId) ?? [];
    if (
      variant?.productStatus !== "PUBLISHED" ||
      (lockedIds && stock.some((link) => !lockedIds.has(link.inventoryId)))
    ) {
      return new VariantNotAvailable(
        `Variant ${variantId} is not available for purchase`,
      );
    }
    for (const { inventoryId, quantityPerUnit, left } of stock) {
      const needed =
        (demand.get(inventoryId) ?? 0) + quantity * quantityPerUnit;
      if (left < needed) {
        return new InsufficientStock(
          `Insufficient stock for variant ${variantId}`,
        );
      }
      demand.set(inventoryId, needed);
    }
    lines.push({
      productId: variant.productId,
      productName: variant.productName,
      variantId,
      variantName: variant.label,
      variantSku: variant.sku,
      currency: variant.currency,
      stock: stock.map(({ inventoryId, quantityPerUnit }) => ({
        inventoryId,
        quantityPerUnit,
      })),
      unitPrice: variant.price,
      quantity,
      totalPrice: variant.price * quantity,
    });
  }
  const subtotalAmount = lines.reduce(
    (sum, { totalPrice }) => sum + totalPrice,
    0,
  );
  const shippingAmount = subtotalAmount > 5000 ? 0 : 500;
  if (subtotalAmount + shippingAmount > MAX_PRICE) {
    return new OrderAmountTooLarge();
  }
  return { lines, subtotalAmount, shippingAmount };
}
