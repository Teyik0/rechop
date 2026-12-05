import { catchConstraints, db, rowColumn } from "@spice-world/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  cartItemTable,
  cartTable,
  productVariantTable,
} from "../../../drizzle/schema";
import { limitAttempts } from "../discounts/helpers/attempts";
import { readDiscount } from "../discounts/helpers/redeem";
import { availableLocale } from "../locales/helpers/queries";
import type * as LocaleModel from "../locales/model";
import { orderService } from "../orders/service";
import { CartEmpty, CartFull } from "./errors";
import { patchedItems } from "./helpers/patch";
import {
  liveVariants,
  lockCart,
  priceItems,
  readCode,
  readItems,
  readPricedCart,
} from "./helpers/queries";
import type * as CartModel from "./model";

export const cartService = {
  async get({ userId, locale }: LocaleModel.localeQuery & { userId: string }) {
    return (
      (await availableLocale(locale)) ??
      (await readPricedCart(db, userId, locale))
    );
  },

  async quote({
    items,
    locale,
  }: CartModel.itemsBody & LocaleModel.localeQuery) {
    const unavailable = await availableLocale(locale);
    if (unavailable) {
      return unavailable;
    }
    const live = new Set(
      (
        await liveVariants(
          db,
          items.map(({ variantId }) => variantId),
        )
      ).map(({ id }) => id),
    );
    return await priceItems(
      db,
      items
        .filter(({ variantId }) => live.has(variantId))
        .map((item) => ({ ...item, addedBy: null })),
      locale,
    );
  },

  async patch({
    userId,
    ip,
    addedBy,
    items,
    discountCode,
    locale,
  }: CartModel.patchBody &
    LocaleModel.localeQuery & {
      userId: string;
      ip?: string | null;
      addedBy: string | null;
    }) {
    const unavailable = await availableLocale(locale);
    if (unavailable) {
      return unavailable;
    }
    if (discountCode) {
      const limited = await limitAttempts(userId, ip);
      if (limited) {
        return limited;
      }
    }
    return await catchConstraints(
      [CartFull],
      db.transaction(async (tx) => {
        const patched = await patchedItems(tx, userId, items, locale);
        if (patched instanceof Error) {
          return patched;
        }
        const { next, set } = patched;
        const discount = discountCode
          ? await readDiscount(tx, {
              code: discountCode,
              userId,
              variantIds: next.map(({ variantId }) => variantId),
              releasable: true,
            })
          : undefined;
        if (discount instanceof Error) {
          return discount;
        }
        if (items?.remove) {
          await tx
            .delete(cartItemTable)
            .where(
              and(
                eq(cartItemTable.userId, userId),
                inArray(cartItemTable.variantId, items.remove),
              ),
            );
        }
        if (set.length) {
          await tx
            .insert(cartItemTable)
            .values(set.map((line) => ({ ...line, userId, addedBy })))
            .onConflictDoUpdate({
              target: [cartItemTable.userId, cartItemTable.variantId],
              set: {
                quantity: rowColumn("excluded", cartItemTable.quantity),
                addedBy: rowColumn("excluded", cartItemTable.addedBy),
              },
            });
        }
        if (discountCode !== undefined) {
          await tx
            .update(cartTable)
            .set({ discountCodeId: discount?.codeId ?? null })
            .where(eq(cartTable.userId, userId));
        }
        return await readPricedCart(tx, userId, locale);
      }),
    );
  },

  async merge({
    userId,
    items,
    locale,
  }: CartModel.itemsBody & LocaleModel.localeQuery & { userId: string }) {
    const unavailable = await availableLocale(locale);
    if (unavailable) {
      return unavailable;
    }
    return await catchConstraints(
      [CartFull],
      db.transaction(async (tx) => {
        const live = await liveVariants(
          tx,
          items.map(({ variantId }) => variantId),
        ).for("key share", { of: productVariantTable });
        const liveIds = new Set(live.map(({ id }) => id));
        const kept = items.filter(({ variantId }) => liveIds.has(variantId));
        await lockCart(tx, userId);
        if (kept.length) {
          await tx
            .insert(cartItemTable)
            .values(kept.map((item) => ({ ...item, userId })))
            .onConflictDoUpdate({
              target: [cartItemTable.userId, cartItemTable.variantId],
              set: {
                quantity: sql`greatest(${cartItemTable.quantity}, ${rowColumn("excluded", cartItemTable.quantity)})`,
              },
            });
        }
        return {
          cart: await readPricedCart(tx, userId, locale),
          skipped: items
            .filter(({ variantId }) => !liveIds.has(variantId))
            .map(({ variantId }) => variantId),
        };
      }),
    );
  },

  async checkout({
    userId,
    ip,
    shippingAddress,
    addressConfirmed,
    origin,
    locale,
  }: CartModel.checkoutBody & {
    userId: string;
    ip?: string | null;
    origin: string;
  }) {
    const { items, discountCode } = await db.transaction(
      async (tx) => ({
        items: await readItems(tx, userId),
        discountCode: await readCode(tx, userId),
      }),
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
    if (!items.length) {
      return new CartEmpty();
    }
    return await orderService.createCheckout({
      userId,
      ip,
      shippingAddress,
      addressConfirmed,
      items: items.map(({ variantId, quantity }) => ({ variantId, quantity })),
      discountCode,
      origin,
      locale,
    });
  },
};
