import type { db, Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import {
  cartItemTable,
  cartTable,
  discountCodeTable,
  imageTable,
  productTable,
  productTranslationTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import { DiscountNotApplicable } from "../../discounts/errors";
import { readDiscount } from "../../discounts/helpers/redeem";
import type { languageCode } from "../../locales/model";
import type { CartLine } from "../../orders/helpers/cart";
import {
  checkLines,
  priceLines,
  readCart,
  readContents,
  readStock,
  refusal,
  sumLines,
} from "../../orders/helpers/cart";
import { InsufficientStock } from "../../products/errors";
import type * as CartModel from "../model";

export const liveVariants = (tx: Tx | typeof db, variantIds: string[]) =>
  tx
    .select({ id: productVariantTable.id })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .where(
      and(
        inArray(productVariantTable.id, variantIds),
        eq(productTable.status, "PUBLISHED"),
      ),
    )
    .orderBy(asc(productVariantTable.id));

export const readItems = (tx: Tx | typeof db, userId: string) =>
  tx
    .select({
      variantId: cartItemTable.variantId,
      quantity: cartItemTable.quantity,
      addedBy: cartItemTable.addedBy,
    })
    .from(cartItemTable)
    .where(eq(cartItemTable.userId, userId))
    .orderBy(asc(cartItemTable.createdAt), asc(cartItemTable.variantId));

export async function lockCart(tx: Tx, userId: string) {
  await tx.insert(cartTable).values({ userId }).onConflictDoNothing();
  await tx
    .select({ userId: cartTable.userId })
    .from(cartTable)
    .where(eq(cartTable.userId, userId))
    .for("no key update");
}

export const readCode = async (tx: Tx | typeof db, userId: string) => {
  const [cart] = await tx
    .select({ code: discountCodeTable.code })
    .from(cartTable)
    .innerJoin(
      discountCodeTable,
      eq(discountCodeTable.id, cartTable.discountCodeId),
    )
    .where(eq(cartTable.userId, userId));
  return cart?.code;
};

export async function checkItems(
  tx: Tx | typeof db,
  items: { variantId: string; quantity: number }[],
  locale: languageCode,
) {
  const variantIds = items.map(({ variantId }) => variantId);
  if (!variantIds.length) {
    return checkLines([], [], [], []);
  }
  return checkLines(
    items,
    await readCart(tx, variantIds, locale),
    await readStock(tx, variantIds),
    await readContents(tx, variantIds, locale),
  );
}

const readProducts = (
  tx: Tx | typeof db,
  productIds: string[],
  locale: languageCode,
) =>
  tx
    .select({
      id: productTranslationTable.productId,
      slug: productTranslationTable.slug,
      image: sql<string | null>`(${tx
        .select({ urlThumb: imageTable.urlThumb })
        .from(imageTable)
        .where(eq(imageTable.productId, productTranslationTable.productId))
        .orderBy(imageTable.position)
        .limit(1)})`,
    })
    .from(productTranslationTable)
    .where(
      and(
        inArray(productTranslationTable.productId, productIds),
        eq(productTranslationTable.locale, locale),
      ),
    );

const reason = (error: Error & { detail?: string }) =>
  error.detail ?? error.message;

const reasonOf = (error: (Error & { detail?: string }) | undefined) =>
  error ? reason(error) : null;

const issueOf = (issue: Error | undefined): CartModel.LineIssue | null => {
  if (!issue) {
    return null;
  }
  return issue instanceof InsufficientStock
    ? "INSUFFICIENT_STOCK"
    : "UNAVAILABLE";
};

async function quoteCode(
  tx: Tx | typeof db,
  userId: string,
  code: string,
  lines: CartLine[],
) {
  const discount = await readDiscount(tx, {
    code,
    userId,
    variantIds: lines.map(({ variantId }) => variantId),
    releasable: true,
  });
  if (discount instanceof Error) {
    return discount;
  }
  const priced = priceLines(lines, discount);
  if (priced instanceof Error) {
    return priced;
  }
  const refused = refusal(priced, discount);
  return refused instanceof DiscountNotApplicable ? refused : priced;
}

export async function readPricedCart(
  tx: Tx | typeof db,
  userId: string,
  locale: languageCode,
): Promise<CartModel.cart> {
  const code = await readCode(tx, userId);
  return await priceItems(
    tx,
    await readItems(tx, userId),
    locale,
    code ? { code, userId } : undefined,
  );
}

export async function priceItems(
  tx: Tx | typeof db,
  items: { variantId: string; quantity: number; addedBy: string | null }[],
  locale: languageCode,
  applied?: { code: string; userId: string },
): Promise<CartModel.cart> {
  const { lines, issues } = await checkItems(tx, items, locale);
  const sellable = lines.filter(({ variantId }) => !issues.has(variantId));
  const quoted =
    applied && (await quoteCode(tx, applied.userId, applied.code, sellable));
  const totals =
    quoted && !(quoted instanceof Error) ? quoted : sumLines(sellable);
  const discountOf = new Map(
    totals.lines.map(({ variantId, discountAmount }) => [
      variantId,
      discountAmount ?? 0,
    ]),
  );
  const products = lines.length
    ? await readProducts(
        tx,
        [...new Set(lines.map(({ productId }) => productId))],
        locale,
      )
    : [];
  const productOf = new Map(products.map((product) => [product.id, product]));
  const addedByOf = new Map(
    items.map(({ variantId, addedBy }) => [variantId, addedBy]),
  );
  const problem = quoted instanceof Error ? reason(quoted) : null;
  const missing =
    quoted instanceof DiscountNotApplicable ? (quoted.missing ?? null) : null;
  const [issue] = issues.values();
  const availableOf = (variantId: string) => {
    const lineIssue = issues.get(variantId);
    return lineIssue instanceof InsufficientStock
      ? (lineIssue.available ?? null)
      : null;
  };
  return {
    lines: lines.map((line) => ({
      variantId: line.variantId,
      productId: line.productId,
      productName: line.productName,
      productSlug: productOf.get(line.productId)?.slug ?? "",
      productImage: productOf.get(line.productId)?.image ?? null,
      variantName: line.variantName ?? null,
      variantSku: line.variantSku ?? null,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      totalPrice: line.totalPrice,
      discountAmount: discountOf.get(line.variantId) ?? 0,
      issue: issueOf(issues.get(line.variantId)),
      available: availableOf(line.variantId),
      addedBy: addedByOf.get(line.variantId) ?? null,
      contents: line.contents.map(
        ({
          productId,
          variantId,
          productName,
          productSlug,
          variantName,
          quantity,
        }) => ({
          productId,
          variantId,
          productName,
          productSlug,
          variantName,
          quantity,
        }),
      ),
    })),
    discount: applied ? { code: applied.code, problem, missing } : null,
    subtotalAmount: totals.subtotalAmount,
    discountAmount: totals.discountAmount,
    shippingAmount: totals.shippingAmount,
    totalAmount: totals.totalAmount,
    blockedBy: items.length
      ? (reasonOf(issue) ?? problem ?? reasonOf(refusal(totals)))
      : "The cart is empty",
  };
}
