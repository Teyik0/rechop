import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, inArray } from "drizzle-orm";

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
import { RELAY_COUNTRY } from "../../carriers/constants";
import { DiscountNotApplicable } from "../../discounts/errors";
import { giftOf, isGift } from "../../discounts/helpers/engine";
import type { Offers } from "../../discounts/helpers/redeem";
import { readOffers } from "../../discounts/helpers/redeem";
import { currentSeller } from "../../legal/helpers/seller";
import type { languageCode } from "../../locales/model";
import { PickupNotOffered, PickupTimeGone } from "../../locations/errors";
import { readPickups } from "../../locations/helpers/pickup";
import { ChoiceIncomplete, ChoiceUnavailable } from "../../orders/errors";
import type { Plan } from "../../orders/helpers/bundles";
import { bundleChildren } from "../../orders/helpers/bundles";
import type {
  CartItem,
  CartLine,
  ReadLines,
  ShippedPricing,
} from "../../orders/helpers/cart";
import {
  atLocation,
  inStock,
  quoteLines,
  readLines,
  readOffered,
  readStockAt,
  refusal,
} from "../../orders/helpers/cart";
import type { Holder } from "../../orders/helpers/holds";
import { heldBy, replaceable } from "../../orders/helpers/holds";
import { taxesOf, taxSchemeOf } from "../../orders/helpers/taxes";
import type { Totals } from "../../orders/helpers/totals";
import type * as OrderModel from "../../orders/model";
import { paysFrenchVat } from "../../orders/vat-area";
import type { StorePricing } from "../../price-lists/model";
import { InsufficientStock } from "../../products/errors";
import { coverOf } from "../../products/helpers/covers";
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

type Priced<Query> = Query extends CartQuery ? Omit<Query, "locale"> : never;

export const destinationOf = (to: Priced<CartQuery>): Destination => {
  switch (to.delivery) {
    case "PICKUP":
      return { near: to.near, pickupLocationId: to.locationId };
    case "RELAY":
      return { country: RELAY_COUNTRY, delivery: to.delivery };
    default:
      return { country: to.country, delivery: to.delivery, near: to.near };
  }
};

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

export const readHeldLines = async (
  tx: Tx,
  items: (CartItem & { selections?: OrderModel.choice[] })[],
  locale: languageCode,
  pricing: ShippedPricing,
  cart: CartKey,
) =>
  await readLines(
    tx,
    items,
    locale,
    pricing,
    await heldBy(tx, cart, pricing.stockPoolId),
  );

const readShown = (tx: Tx, variantIds: string[], locale: languageCode) =>
  tx
    .select({
      variantId: productVariantTable.id,
      slug: productTranslationTable.slug,
      image: coverOf(
        {
          productId: productVariantTable.productId,
          variantId: productVariantTable.id,
        },
        imageTable.urlThumb,
      ),
    })
    .from(productVariantTable)
    .innerJoin(
      productTranslationTable,
      and(
        eq(productTranslationTable.productId, productVariantTable.productId),
        eq(productTranslationTable.locale, locale),
      ),
    )
    .where(inArray(productVariantTable.id, variantIds));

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
    holder: cart,
  });
}

interface Applied {
  code?: string;
  holder: Holder;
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
    customerId: applied?.holder.customerId,
    guest: applied?.holder.customerId === null,
    variantIds: [...new Set(items.map(({ variantId }) => variantId))],
    releasing: applied && replaceable(applied.holder),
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

const closedRefusal = ({ times }: { times: Date[] }) =>
  times.length ? undefined : new PickupTimeGone(times);

async function readDelivery(
  tx: Tx,
  items: CartItem[],
  offers: Offers,
  locale: languageCode,
  { pickupLocationId, ...pricing }: ShippedPricing,
  applied?: Applied,
) {
  const held =
    applied && items.length
      ? await heldBy(tx, applied.holder, pricing.stockPoolId)
      : [];
  const read = await readOffered(tx, items, offers, locale, pricing, held);
  const places = await readPickups(tx, pricing.id);
  const stock = await readStockAt(
    tx,
    read,
    places.map(({ id }) => id),
    held,
  );
  const pickups = places.map((place) => ({
    ...place,
    available: inStock(items, atLocation(read, stock, place.id)),
  }));
  const seller = await currentSeller(tx);
  const offered = pickups.filter(
    ({ address }) => (seller?.vatExempt ?? true) || paysFrenchVat(address),
  );
  const settled = pickupLocationId || pricing.delivery || !offered.length;
  const relayed = pricing.relayAmount !== null;
  const unshipped =
    (relayed || !settled) &&
    (await readScheme(tx, pricing, null)).untaxed !== undefined;
  const untaxed = !settled && unshipped;
  const shipsNowhere =
    untaxed || !(pricing.rate || pricing.country || pricing.delivery);
  const usual = shipsNowhere
    ? (offered.find(({ available, times }) => available && times.length) ??
      offered[0])
    : undefined;
  const chosen = pickupLocationId
    ? pickups.find(({ id }) => id === pickupLocationId)
    : usual;
  return {
    pickups: offered,
    pickup: chosen ?? null,
    shipping: untaxed ? null : pricing.rate,
    shipped: relayed && !unshipped ? read : undefined,
    read: chosen ? atLocation(read, stock, chosen.id) : read,
    refused: chosen
      ? closedRefusal(chosen)
      : pickupLocationId && new PickupNotOffered(pickupLocationId),
  };
}

async function readScheme(
  tx: Tx,
  { country, id, rate }: ShippedPricing,
  pickup: CartModel.cart["pickup"],
) {
  const seller = await currentSeller(tx);
  if (!seller) {
    return {};
  }
  const scheme = await taxSchemeOf(
    tx,
    id,
    seller,
    pickup
      ? { ...pickup.address, pickupId: pickup.id }
      : { country: rate?.country ?? country ?? "FR" },
  );
  return scheme instanceof Error ? { untaxed: scheme } : { scheme };
}

const cartTaxes = (
  { lines, shippingAmount }: Totals<CartLine>,
  { linksOf, plans }: ReadLines,
) =>
  taxesOf(
    lines.flatMap((line) => {
      const plan = plans.get(line.key);
      return plan ? [line, ...bundleChildren(line, plan, linksOf)] : [line];
    }),
    shippingAmount,
  );

const methodOf = (
  asked: ShippedPricing["delivery"],
  pickup: unknown,
  relayed: unknown,
) => {
  if (pickup) {
    return "PICKUP";
  }
  return asked === "RELAY" && relayed ? "RELAY" : "HOME";
};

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
  const { pickup, pickups, read, refused, shipped, shipping } =
    await readDelivery(tx, items, offers, locale, pricing, applied);
  const { plans } = read;
  const {
    lines,
    issues,
    issue,
    cart: totals,
    code,
  } = quoteLines(items, read, offers);
  const { scheme, untaxed } = await readScheme(tx, pricing, pickup);
  const blocking = codeError ?? code?.problem;
  const outranked = code && !(code.applied || code.problem);
  const discountOf = new Map(
    totals.lines.map(({ key, discountAmount }) => [key, discountAmount ?? 0]),
  );
  const shown = [
    ...lines.filter(({ key }) => !isGift(key)),
    ...totals.lines.filter(({ key }) => isGift(key)),
  ];
  const variants = shown.length
    ? await readShown(
        tx,
        [...new Set(shown.map(({ variantId }) => variantId))],
        locale,
      )
    : [];
  const variantOf = new Map(
    variants.map((variant) => [variant.variantId, variant]),
  );
  const itemOf = new Map(items.map((item) => [item.key, item]));
  const kept = code?.unused
    ? "Collecting the order is already free: this code is not used"
    : outranked && "A better promotion applies instead of this code";
  const problem = blocking ? reason(blocking) : kept || null;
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
  const relayed = shipped
    ? quoteLines(items, { ...shipped, delivery: "RELAY" }, offers).cart
    : null;
  return {
    lines: shown.map((line) => ({
      id: itemOf.get(line.key)?.id ?? null,
      variantId: line.variantId,
      giftOf: giftOf(line.key),
      selections: choicesView(plans.get(line.key)),
      contents: contentsView(plans.get(line.key)),
      productId: line.productId,
      productName: line.productName,
      productSlug: variantOf.get(line.variantId)?.slug ?? null,
      productImage: variantOf.get(line.variantId)?.image ?? null,
      variantName: line.variantName ?? null,
      variantSku: line.variantSku ?? null,
      unitPrice: line.unitPrice,
      quantity: line.quantity,
      totalPrice: line.totalPrice,
      discountAmount: discountOf.get(line.key) ?? 0,
      perishable: line.perishable ?? false,
      issue: issueOf(issues.get(line.key)),
      available: availableOf(line.key),
      addedBy: itemOf.get(line.key)?.addedBy ?? null,
    })),
    discount: applied?.code ? { code: applied.code, problem, missing } : null,
    promotions: totals.promotions,
    currency: pricing.currency,
    subtotalAmount: totals.subtotalAmount,
    discountAmount: totals.discountAmount,
    shipping,
    shippingAmount: totals.shippingAmount,
    deliveryMethod: methodOf(pricing.delivery, pickup, relayed),
    relay: relayed && { amount: relayed.shippingAmount },
    pickupLocations: pickups,
    pickup,
    taxScheme: scheme ?? null,
    taxes: scheme === "DOMESTIC" ? cartTaxes(totals, read) : [],
    totalAmount: totals.totalAmount,
    blockedBy: items.length
      ? (reasonOf(refused || undefined) ??
        reasonOf(issue) ??
        reasonOf(untaxed) ??
        reasonOf(refusal(totals, read, blocking)))
      : "The cart is empty",
  };
}
