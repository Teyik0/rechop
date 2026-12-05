import { catchConstraints, db, rowColumn } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import {
  cartItemTable,
  cartTable,
  productTable,
  productVariantTable,
} from "../../../drizzle/schema";
import { limitAttempts } from "../discounts/helpers/attempts";
import { readDiscount } from "../discounts/helpers/redeem";
import { orderService } from "../orders/service";
import { CartEmpty, CartFull } from "./errors";
import { patchedItems } from "./helpers/patch";
import {
  lockCart,
  priceItems,
  readCode,
  readItems,
  readPricedCart,
} from "./helpers/queries";
import type * as CartModel from "./model";

export const cartService = {
  async get(userId: string) {
    return await readPricedCart(db, userId);
  },

  async quote({ items }: CartModel.itemsBody) {
    return await priceItems(
      db,
      items.map((item) => ({ ...item, addedBy: null })),
    );
  },

  async patch({
    userId,
    ip,
    addedBy,
    items,
    discountCode,
  }: CartModel.patchBody & {
    userId: string;
    ip?: string | null;
    addedBy: string | null;
  }) {
    if (discountCode) {
      const limited = await limitAttempts(userId, ip);
      if (limited) {
        return limited;
      }
    }
    return await catchConstraints(
      [CartFull],
      db.transaction(async (tx) => {
        const next = await patchedItems(tx, userId, items);
        if (next instanceof Error) {
          return next;
        }
        const set = items?.set ?? [];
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
        return await readPricedCart(tx, userId);
      }),
    );
  },

  async merge({ userId, items }: CartModel.itemsBody & { userId: string }) {
    return await catchConstraints(
      [CartFull],
      db.transaction(async (tx) => {
        const live = await tx
          .select({ id: productVariantTable.id })
          .from(productVariantTable)
          .innerJoin(
            productTable,
            eq(productTable.id, productVariantTable.productId),
          )
          .where(
            and(
              inArray(
                productVariantTable.id,
                items.map(({ variantId }) => variantId),
              ),
              eq(productTable.status, "PUBLISHED"),
            ),
          )
          .orderBy(asc(productVariantTable.id))
          .for("key share", { of: productVariantTable });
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
          cart: await readPricedCart(tx, userId),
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
    origin,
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
      items: items.map(({ variantId, quantity }) => ({ variantId, quantity })),
      discountCode,
      origin,
    });
  },
};
