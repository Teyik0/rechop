import type { db, Tx } from "@spice-world/server/lib/db";
import { eq, inArray } from "drizzle-orm";

import type { orderItemTable } from "../../../../drizzle/schema";
import {
  inventoryTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { DiscountNotApplicable } from "../../discounts/errors";
import type { readDiscount } from "../../discounts/helpers/redeem";
import { InsufficientStock } from "../../products/errors";
import { available } from "../../products/helpers/listing";
import { variantLabel } from "../../products/helpers/variants";
import { MAX_PRICE } from "../../products/model";
import { CARD_MINIMUM } from "../constants";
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
      label: variantLabel,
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

type CartDiscount = Exclude<Awaited<ReturnType<typeof readDiscount>>, Error>;

function discountLines(
  lines: CartLine[],
  { kind, value, minSubtotal, eligible }: CartDiscount,
) {
  const targeted = lines.filter(({ variantId }) =>
    eligible.includes(variantId as string),
  );
  const base = targeted.reduce((sum, { totalPrice }) => sum + totalPrice, 0);
  if (!targeted.length) {
    return new DiscountNotApplicable(
      "No item of the cart is eligible for this code",
    );
  }
  if (base < minSubtotal) {
    return new DiscountNotApplicable(
      `This code needs ${minSubtotal} cents of eligible items`,
    );
  }
  const off =
    kind === "PERCENT"
      ? Math.floor((base * (value ?? 0)) / 100)
      : Math.min(kind === "AMOUNT" ? (value ?? 0) : 0, base);
  const upTo = (subtotal: number) =>
    base ? Number((BigInt(off) * BigInt(subtotal)) / BigInt(base)) : 0;
  let before = 0;
  return lines.map((line) => {
    if (!targeted.includes(line)) {
      return line;
    }
    const start = upTo(before);
    before += line.totalPrice;
    return { ...line, discountAmount: upTo(before) - start };
  });
}

export function priceCart(
  items: OrderModel.checkoutBody["items"],
  rows: Awaited<ReturnType<typeof readCart>>,
  links: Awaited<ReturnType<typeof readStock>>,
  lockedIds?: Set<string>,
  discount?: CartDiscount,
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
      discountAmount: 0,
    });
  }
  const priced = discount ? discountLines(lines, discount) : lines;
  if (priced instanceof Error) {
    return priced;
  }
  const total = (key: "totalPrice" | "discountAmount") =>
    priced.reduce((sum, line) => sum + (line[key] ?? 0), 0);
  const subtotalAmount = total("totalPrice");
  const discountAmount = total("discountAmount");
  const shipping = (amount: number) => (amount > 5000 ? 0 : 500);
  const shippingAmount =
    discount?.kind === "FREE_SHIPPING"
      ? 0
      : shipping(subtotalAmount - discountAmount);
  const totalAmount = subtotalAmount - discountAmount + shippingAmount;
  if (subtotalAmount + shippingAmount > MAX_PRICE) {
    return new OrderAmountTooLarge();
  }
  if (discount && totalAmount >= subtotalAmount + shipping(subtotalAmount)) {
    return new DiscountNotApplicable("This code takes nothing off this cart");
  }
  if (discount && totalAmount > 0 && totalAmount < CARD_MINIMUM) {
    return new DiscountNotApplicable(
      "This code brings the total under the 0.50 card payment minimum",
    );
  }
  return {
    lines: priced,
    subtotalAmount,
    discountAmount,
    shippingAmount,
    totalAmount,
  };
}
