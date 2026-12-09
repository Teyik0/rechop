import type { db, Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray } from "drizzle-orm";

import type { orderItemTable } from "../../../../drizzle/schema";
import {
  imageTable,
  inventoryTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { DiscountNotApplicable } from "../../discounts/errors";
import type { readDiscount } from "../../discounts/helpers/redeem";
import type { languageCode } from "../../locales/model";
import { InsufficientStock } from "../../products/errors";
import { available } from "../../products/helpers/listing";
import { variantLabel } from "../../products/helpers/variants";
import { MAX_PRICE } from "../../products/model";
import { CARD_MINIMUM, FREE_SHIPPING_ABOVE, SHIPPING_COST } from "../constants";
import {
  OrderAmountTooLarge,
  VariantBundleOnly,
  VariantNotAvailable,
} from "../errors";
import type * as OrderModel from "../model";

export type CartLine = Omit<
  typeof orderItemTable.$inferInsert,
  "id" | "orderId" | "productId" | "variantId"
> & {
  productId: string;
  variantId: string;
  currency: (typeof productVariantTable.$inferSelect)["currency"];
  stock: { inventoryId: string; quantityPerUnit: number }[];
};

export const readCart = (
  tx: Tx | typeof db,
  variantIds: string[],
  locale: languageCode,
) =>
  tx
    .select({
      id: productVariantTable.id,
      sku: productVariantTable.sku,
      label: variantLabel(locale),
      price: productVariantTable.price,
      currency: productVariantTable.currency,
      productId: productTable.id,
      productName: productTranslationTable.name,
      productStatus: productTable.status,
      bundleOnly: productVariantTable.bundleOnly,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .innerJoin(
      productTranslationTable,
      and(
        eq(productTranslationTable.productId, productTable.id),
        eq(productTranslationTable.locale, locale),
      ),
    )
    .where(inArray(productVariantTable.id, variantIds));

export const readCovers = (tx: Tx | typeof db, productIds: string[]) =>
  tx
    .selectDistinctOn([imageTable.productId], {
      productId: imageTable.productId,
      url: imageTable.urlMedium,
    })
    .from(imageTable)
    .where(inArray(imageTable.productId, productIds))
    .orderBy(asc(imageTable.productId), asc(imageTable.position));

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

export type CartDiscount = Exclude<
  Awaited<ReturnType<typeof readDiscount>>,
  Error
>;

function discountLines(
  lines: CartLine[],
  { kind, value, minSubtotal, eligible }: CartDiscount,
) {
  const targeted = lines.filter(({ variantId }) =>
    eligible.includes(variantId),
  );
  const base = targeted.reduce((sum, { totalPrice }) => sum + totalPrice, 0);
  if (!targeted.length) {
    return new DiscountNotApplicable(
      "No item of the cart is eligible for this code",
      minSubtotal,
    );
  }
  if (base < minSubtotal) {
    return new DiscountNotApplicable(
      `This code needs ${minSubtotal} cents of eligible items`,
      minSubtotal - base,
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

export function checkLines(
  items: OrderModel.checkoutBody["items"],
  rows: Awaited<ReturnType<typeof readCart>>,
  links: Awaited<ReturnType<typeof readStock>>,
  lockedIds?: Set<string>,
) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const stockOf = Map.groupBy(links, (link) => link.variantId);
  const demand = new Map<string, number>();
  const lines: CartLine[] = [];
  const issues = new Map<
    string,
    VariantNotAvailable | VariantBundleOnly | InsufficientStock
  >();
  const short: { variantId: string; stock: typeof links }[] = [];
  for (const { variantId, quantity } of items) {
    const variant = byId.get(variantId);
    const stock = stockOf.get(variantId) ?? [];
    if (!variant) {
      issues.set(
        variantId,
        new VariantNotAvailable(
          `Variant ${variantId} is not available for purchase`,
        ),
      );
      continue;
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
    if (
      variant.productStatus !== "PUBLISHED" ||
      (lockedIds && stock.some((link) => !lockedIds.has(link.inventoryId)))
    ) {
      issues.set(
        variantId,
        new VariantNotAvailable(
          `Variant ${variantId} is not available for purchase`,
        ),
      );
      continue;
    }
    if (variant.bundleOnly) {
      issues.set(variantId, new VariantBundleOnly(variantId));
      continue;
    }
    const needs = stock.map(({ inventoryId, quantityPerUnit, left }) => ({
      inventoryId,
      left,
      needed: (demand.get(inventoryId) ?? 0) + quantity * quantityPerUnit,
    }));
    if (needs.some(({ left, needed }) => left < needed)) {
      short.push({ variantId, stock });
      continue;
    }
    for (const { inventoryId, needed } of needs) {
      demand.set(inventoryId, needed);
    }
  }
  for (const { variantId, stock } of short) {
    const room = Math.min(
      ...stock.map(({ inventoryId, quantityPerUnit, left }) =>
        Math.floor((left - (demand.get(inventoryId) ?? 0)) / quantityPerUnit),
      ),
    );
    issues.set(
      variantId,
      new InsufficientStock(
        `Insufficient stock for variant ${variantId}`,
        Math.max(room, 0),
      ),
    );
  }
  return { lines, issues };
}

const shipping = (amount: number) =>
  amount > FREE_SHIPPING_ABOVE ? 0 : SHIPPING_COST;

export function sumLines(lines: CartLine[], freeShipping = false) {
  const total = (key: "totalPrice" | "discountAmount") =>
    lines.reduce((sum, line) => sum + (line[key] ?? 0), 0);
  const subtotalAmount = total("totalPrice");
  const discountAmount = total("discountAmount");
  const shippingAmount = freeShipping
    ? 0
    : shipping(subtotalAmount - discountAmount);
  return {
    lines,
    subtotalAmount,
    discountAmount,
    shippingAmount,
    totalAmount: subtotalAmount - discountAmount + shippingAmount,
  };
}

export function priceLines(lines: CartLine[], discount?: CartDiscount) {
  const priced = discount ? discountLines(lines, discount) : lines;
  if (priced instanceof Error) {
    return priced;
  }
  return sumLines(priced, discount?.kind === "FREE_SHIPPING");
}

export function refusal(
  { subtotalAmount, shippingAmount, totalAmount }: ReturnType<typeof sumLines>,
  discount?: CartDiscount,
) {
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
}

export function priceCart(
  items: OrderModel.checkoutBody["items"],
  rows: Awaited<ReturnType<typeof readCart>>,
  links: Awaited<ReturnType<typeof readStock>>,
  lockedIds?: Set<string>,
  discount?: CartDiscount,
) {
  const { lines, issues } = checkLines(items, rows, links, lockedIds);
  const [issue] = issues.values();
  if (issue) {
    return issue;
  }
  const cart = priceLines(lines, discount);
  if (cart instanceof Error) {
    return cart;
  }
  return refusal(cart, discount) ?? cart;
}
