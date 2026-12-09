import type { db, Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import {
  cartItemSelectionTable,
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
import {
  ChoiceIncomplete,
  ChoiceUnavailable,
  VariantBundleOnly,
} from "../../orders/errors";
import type { Plan } from "../../orders/helpers/bundles";
import type { CartItem, CartLine } from "../../orders/helpers/cart";
import {
  checkLines,
  priceLines,
  readLines,
  refusal,
  sumLines,
} from "../../orders/helpers/cart";
import type * as OrderModel from "../../orders/model";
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

export async function readItems(tx: Tx | typeof db, userId: string) {
  const lines = await tx
    .select({
      id: cartItemTable.id,
      variantId: cartItemTable.variantId,
      configKey: cartItemTable.configKey,
      quantity: cartItemTable.quantity,
      addedBy: cartItemTable.addedBy,
    })
    .from(cartItemTable)
    .where(eq(cartItemTable.userId, userId))
    .orderBy(asc(cartItemTable.createdAt), asc(cartItemTable.id));
  const chosen = lines.some(({ configKey }) => configKey)
    ? await tx
        .select({
          cartItemId: cartItemSelectionTable.cartItemId,
          optionId: cartItemSelectionTable.optionId,
          variantId: cartItemSelectionTable.variantId,
          quantity: cartItemSelectionTable.quantity,
        })
        .from(cartItemSelectionTable)
        .where(
          inArray(
            cartItemSelectionTable.cartItemId,
            lines.map(({ id }) => id),
          ),
        )
        .orderBy(
          asc(cartItemSelectionTable.cartItemId),
          asc(cartItemSelectionTable.optionId),
          asc(cartItemSelectionTable.variantId),
        )
    : [];
  const byLine = Map.groupBy(chosen, ({ cartItemId }) => cartItemId);
  return lines.map((line) => ({
    ...line,
    selections: (byLine.get(line.id) ?? []).map(
      ({ optionId, variantId, quantity }) => ({
        optionId,
        quantity,
        ...(variantId && { variantId }),
      }),
    ),
  }));
}

export interface PricedItem {
  addedBy: string | null;
  id: string | null;
  quantity: number;
  selections?: OrderModel.choice[];
  variantId: string;
}

export const keyed = (items: PricedItem[]) =>
  items.map((item, index) => ({ ...item, key: item.id ?? String(index) }));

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
  items: (CartItem & { selections?: OrderModel.choice[] })[],
  locale: languageCode,
) {
  const read = await readLines(tx, items, locale);
  return { ...checkLines(items, read), plans: read.plans };
}

const readProducts = (
  tx: Tx | typeof db,
  productIds: string[],
  locale: languageCode,
) =>
  tx
    .select({
      id: productTranslationTable.productId,
      slug: sql<
        string | null
      >`case when ${productTable.kind} = 'SINGLE' then ${productTranslationTable.slug} end`,
      image: sql<string | null>`(${tx
        .select({ urlThumb: imageTable.urlThumb })
        .from(imageTable)
        .where(eq(imageTable.productId, productTranslationTable.productId))
        .orderBy(imageTable.position)
        .limit(1)})`,
    })
    .from(productTranslationTable)
    .innerJoin(
      productTable,
      eq(productTable.id, productTranslationTable.productId),
    )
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
  if (issue instanceof InsufficientStock) {
    return "INSUFFICIENT_STOCK";
  }
  if (issue instanceof ChoiceIncomplete) {
    return "CHOICE_INCOMPLETE";
  }
  if (issue instanceof ChoiceUnavailable) {
    return "CHOICE_UNAVAILABLE";
  }
  return issue instanceof VariantBundleOnly ? "BUNDLE_ONLY" : "UNAVAILABLE";
};

const choicesView = (plan: Plan | undefined) =>
  (plan?.chosen ?? []).map((child) => ({
    slotId: child.slotId,
    optionId: child.optionId,
    variantId: child.collectionId ? child.variantId : null,
    quantity: child.perPack,
    name: child.productName,
    variantName: child.label,
    priceDelta: child.priceDelta,
  }));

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
  held: PricedItem[],
  locale: languageCode,
  applied?: { code: string; userId: string },
): Promise<CartModel.cart> {
  const items = keyed(held);
  const { lines, issues, plans } = await checkItems(tx, items, locale);
  const sellable = lines.filter(({ key }) => !issues.has(key));
  const quoted =
    applied && (await quoteCode(tx, applied.userId, applied.code, sellable));
  const totals =
    quoted && !(quoted instanceof Error) ? quoted : sumLines(sellable);
  const discountOf = new Map(
    totals.lines.map(({ key, discountAmount }) => [key, discountAmount ?? 0]),
  );
  const products = lines.length
    ? await readProducts(
        tx,
        [...new Set(lines.map(({ productId }) => productId))],
        locale,
      )
    : [];
  const productOf = new Map(products.map((product) => [product.id, product]));
  const itemOf = new Map(items.map((item) => [item.key, item]));
  const problem = quoted instanceof Error ? reason(quoted) : null;
  const missing =
    quoted instanceof DiscountNotApplicable ? (quoted.missing ?? null) : null;
  const [issue] = issues.values();
  const availableOf = (key: string) => {
    const lineIssue = issues.get(key);
    return lineIssue instanceof InsufficientStock
      ? (lineIssue.available ?? null)
      : null;
  };
  return {
    lines: lines.map((line) => ({
      id: itemOf.get(line.key)?.id ?? null,
      variantId: line.variantId,
      selections: choicesView(plans.get(line.key)),
      productId: line.productId,
      productName: line.productName,
      productSlug: productOf.get(line.productId)?.slug ?? null,
      productImage: productOf.get(line.productId)?.image ?? null,
      variantName: line.variantName ?? null,
      variantSku: line.variantSku ?? null,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      totalPrice: line.totalPrice,
      discountAmount: discountOf.get(line.key) ?? 0,
      issue: issueOf(issues.get(line.key)),
      available: availableOf(line.key),
      addedBy: itemOf.get(line.key)?.addedBy ?? null,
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
