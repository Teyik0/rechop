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
import { VariantNotAvailable } from "../orders/errors";
import { refusal, sumLines } from "../orders/helpers/cart";
import { orderService } from "../orders/service";
import { CartEmpty, CartFull } from "./errors";
import {
  checkItems,
  readCode,
  readItems,
  readPricedCart,
} from "./helpers/queries";
import type * as CartModel from "./model";

export const cartService = {
  async get(userId: string) {
    return await readPricedCart(db, userId);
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
        const set = items?.set ?? [];
        const removed = new Set(items?.remove);
        const locked = set.length
          ? await tx
              .select({ id: productVariantTable.id })
              .from(productVariantTable)
              .where(
                inArray(
                  productVariantTable.id,
                  set.map(({ variantId }) => variantId),
                ),
              )
              .orderBy(asc(productVariantTable.id))
              .for("key share")
          : [];
        const lockedIds = new Set(locked.map(({ id }) => id));
        const missing = set.find(({ variantId }) => !lockedIds.has(variantId));
        if (missing) {
          return new VariantNotAvailable(
            `Variant ${missing.variantId} is not available for purchase`,
          );
        }
        const setIds = new Set(set.map(({ variantId }) => variantId));
        const next = [
          ...(await readItems(tx, userId)).filter(
            ({ variantId }) =>
              !(removed.has(variantId) || setIds.has(variantId)),
          ),
          ...set,
        ];
        const { lines, issues } = await checkItems(tx, next);
        const issue = set
          .map(({ variantId }) => issues.get(variantId))
          .find(Boolean);
        if (issue) {
          return issue;
        }
        const refused = refusal(
          sumLines(lines.filter((line) => !issues.has(line.variantId))),
        );
        if (refused) {
          return refused;
        }
        const discount = discountCode
          ? await readDiscount(tx, {
              code: discountCode,
              userId,
              variantIds: next.map(({ variantId }) => variantId),
            })
          : undefined;
        if (discount instanceof Error) {
          return discount;
        }
        await tx.insert(cartTable).values({ userId }).onConflictDoNothing();
        if (removed.size) {
          await tx
            .delete(cartItemTable)
            .where(
              and(
                eq(cartItemTable.userId, userId),
                inArray(cartItemTable.variantId, [...removed]),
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

  async merge({ userId, items }: CartModel.mergeBody & { userId: string }) {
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
        await tx.insert(cartTable).values({ userId }).onConflictDoNothing();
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
  }: CartModel.checkoutBody & { userId: string; ip?: string | null }) {
    const items = await readItems(db, userId);
    if (!items.length) {
      return new CartEmpty();
    }
    return await orderService.createCheckout({
      userId,
      ip,
      shippingAddress,
      items: items.map(({ variantId, quantity }) => ({ variantId, quantity })),
      discountCode: await readCode(db, userId),
    });
  },
};
