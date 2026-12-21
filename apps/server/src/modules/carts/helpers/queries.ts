import type { Tx } from "@rechop/server/lib/db";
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
import { giftOf, isGift } from "../../discounts/helpers/engine";
import type { Offers } from "../../discounts/helpers/redeem";
import { readOffers } from "../../discounts/helpers/redeem";
import type { languageCode } from "../../locales/model";
import { ChoiceIncomplete, ChoiceUnavailable } from "../../orders/errors";
import type { Plan } from "../../orders/helpers/bundles";
import type { CartItem, ShippedPricing } from "../../orders/helpers/cart";
import {
  checkLines,
  quoteLines,
  readLines,
  readOffered,
  refusal,
} from "../../orders/helpers/cart";
import { heldBy, replaceable } from "../../orders/helpers/holds";
import type * as OrderModel from "../../orders/model";
import type { StorePricing } from "../../price-lists/model";
import { InsufficientStock } from "../../products/errors";
import type { StoreNotFound } from "../../stores/errors";
import type { Destination } from "../../stores/helpers/shipping";
import { shippedPricing } from "../../stores/helpers/shipping";
import type * as CartModel from "../model";

export const liveVariants = (tx: Tx, variantIds: string[]) =>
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

export interface CartKey {
  customerId: string;
  storeId: string;
}

export type CartQuery = CartModel.cartQuery & Pick<Destination, "near">;

export interface Shopper {
  organizationId: string;
  storeId: string;
  userId: string;
}

export const ofCart = (
  table:
    | {
        storeId: typeof cartTable.storeId;
        customerId: typeof cartTable.customerId;
      }
    | typeof cartItemTable,
  { storeId, customerId }: CartKey,
) => and(eq(table.storeId, storeId), eq(table.customerId, customerId));

export async function readItems(tx: Tx, cart: CartKey) {
  const lines = await tx
    .select({
      id: cartItemTable.id,
      variantId: cartItemTable.variantId,
      configKey: cartItemTable.configKey,
      quantity: cartItemTable.quantity,
      addedBy: cartItemTable.addedBy,
    })
    .from(cartItemTable)
    .where(ofCart(cartItemTable, cart))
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

export async function lockCart(tx: Tx, cart: CartKey) {
  await tx.insert(cartTable).values(cart).onConflictDoNothing();
  await tx
    .select({ customerId: cartTable.customerId })
    .from(cartTable)
    .where(ofCart(cartTable, cart))
    .for("no key update");
}

export const readCode = async (tx: Tx, key: CartKey) => {
  const [cart] = await tx
    .select({ code: discountCodeTable.code })
    .from(cartTable)
    .innerJoin(
      discountCodeTable,
      eq(discountCodeTable.id, cartTable.discountCodeId),
    )
    .where(ofCart(cartTable, key));
  return cart?.code;
};

export async function checkItems(
  tx: Tx,
  items: (CartItem & { selections?: OrderModel.choice[] })[],
  locale: languageCode,
  pricing: ShippedPricing,
  cart: CartKey,
) {
  const read = await readLines(
    tx,
    items,
    locale,
    pricing,
    await heldBy(tx, cart, pricing.stockPoolId),
  );
  return { ...checkLines(items, read), plans: read.plans };
}

const readProducts = (tx: Tx, productIds: string[], locale: languageCode) =>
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
  if (issue instanceof InsufficientStock) {
    return "INSUFFICIENT_STOCK";
  }
  if (issue instanceof ChoiceIncomplete) {
    return "CHOICE_INCOMPLETE";
  }
  if (issue instanceof ChoiceUnavailable) {
    return "CHOICE_UNAVAILABLE";
  }
  return "UNAVAILABLE";
};

const choicesView = (plan: Plan | undefined) =>
  (plan?.chosen ?? []).map((child) => ({
    slotId: child.slotId,
    optionId: child.optionId,
    variantId: child.collectionId ? child.variantId : null,
    quantity: child.perPack,
    name: child.productName,
    variantName: child.label,
    surcharge: child.surcharge,
  }));

const contentsView = (plan: Plan | undefined) =>
  (plan?.children ?? []).map((child) => ({
    optionId: child.optionId,
    variantId: child.variantId ?? null,
    name: child.productName,
    variantName: child.label,
    quantity: child.perPack,
    chosen: plan?.chosen.includes(child) ?? false,
  }));

export async function readPricedCart(
  tx: Tx,
  { storeId, customerId }: Partial<CartKey> & Pick<CartKey, "storeId">,
  locale: languageCode,
  destination: Destination,
): Promise<CartModel.cart | StoreNotFound> {
  const pricing = await shippedPricing(tx, storeId, {
    ...destination,
    customerId,
  });
  if (pricing instanceof Error) {
    return pricing;
  }
  if (!customerId) {
    return await priceItems(tx, [], locale, pricing);
  }
  const cart = { storeId, customerId };
  const code = await readCode(tx, cart);
  return await priceItems(tx, await readItems(tx, cart), locale, pricing, {
    code,
    cart,
  });
}

interface Applied {
  cart: CartKey;
  code?: string;
}

async function readCartOffers(
  tx: Tx,
  items: CartItem[],
  locale: languageCode,
  store: StorePricing,
  applied?: Applied,
) {
  const query = {
    locale,
    store,
    customerId: applied?.cart.customerId,
    variantIds: [...new Set(items.map(({ variantId }) => variantId))],
    releasing: applied && replaceable(applied.cart.customerId),
  };
  const offers = await readOffers(tx, { ...query, code: applied?.code });
  if (!(offers instanceof Error)) {
    return { offers, codeError: undefined };
  }
  return {
    offers: (await readOffers(tx, query)) as Offers,
    codeError: offers,
  };
}

export async function priceItems(
  tx: Tx,
  held: PricedItem[],
  locale: languageCode,
  pricing: ShippedPricing,
  applied?: Applied,
): Promise<CartModel.cart> {
  const items = keyed(held);
  const { offers, codeError } = await readCartOffers(
    tx,
    items,
    locale,
    pricing,
    applied,
  );
  const read = await readOffered(
    tx,
    items,
    offers,
    locale,
    pricing,
    applied && items.length
      ? await heldBy(tx, applied.cart, pricing.stockPoolId)
      : undefined,
  );
  const { plans } = read;
  const {
    lines,
    issues,
    issue,
    cart: totals,
    code,
  } = quoteLines(items, read, offers);
  const blocking = codeError ?? code?.problem;
  const outranked = code && !(code.applied || code.problem);
  const discountOf = new Map(
    totals.lines.map(({ key, discountAmount }) => [key, discountAmount ?? 0]),
  );
  const shown = [
    ...lines.filter(({ key }) => !isGift(key)),
    ...totals.lines.filter(({ key }) => isGift(key)),
  ];
  const products = shown.length
    ? await readProducts(
        tx,
        [...new Set(shown.map(({ productId }) => productId))],
        locale,
      )
    : [];
  const productOf = new Map(products.map((product) => [product.id, product]));
  const itemOf = new Map(items.map((item) => [item.key, item]));
  const problem = blocking
    ? reason(blocking)
    : (outranked && "A better promotion applies instead of this code") || null;
  const missing =
    blocking instanceof DiscountNotApplicable
      ? (blocking.missing ?? null)
      : null;
  const availableOf = (key: string) => {
    const lineIssue = issues.get(key);
    return lineIssue instanceof InsufficientStock
      ? (lineIssue.available ?? null)
      : null;
  };
  return {
    lines: shown.map((line) => ({
      id: itemOf.get(line.key)?.id ?? null,
      variantId: line.variantId,
      giftOf: giftOf(line.key),
      selections: choicesView(plans.get(line.key)),
      contents: contentsView(plans.get(line.key)),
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
    discount: applied?.code ? { code: applied.code, problem, missing } : null,
    promotions: totals.promotions,
    currency: pricing.currency,
    subtotalAmount: totals.subtotalAmount,
    discountAmount: totals.discountAmount,
    shipping: pricing.rate,
    shippingAmount: totals.shippingAmount,
    totalAmount: totals.totalAmount,
    blockedBy: items.length
      ? (reasonOf(issue) ?? reasonOf(refusal(totals, pricing, blocking)))
      : "The cart is empty",
  };
}
