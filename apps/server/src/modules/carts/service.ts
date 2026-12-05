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

  async setItem({
    userId,
    variantId,
    quantity,
    addedBy,
  }: CartModel.itemParams &
    CartModel.setItemBody & { userId: string; addedBy: string | null }) {
    return await catchConstraints(
      [CartFull],
      db.transaction(async (tx) => {
        const [variant] = await tx
          .select({ id: productVariantTable.id })
          .from(productVariantTable)
          .where(eq(productVariantTable.id, variantId))
          .for("key share");
        if (!variant) {
          return new VariantNotAvailable(
            `Variant ${variantId} is not available for purchase`,
          );
        }
        const items = await readItems(tx, userId);
        const { lines, issues } = await checkItems(tx, [
          ...items.filter((item) => item.variantId !== variantId),
          { variantId, quantity },
        ]);
        const issue = issues.get(variantId);
        if (issue) {
          return issue;
        }
        const refused = refusal(
          sumLines(lines.filter((line) => !issues.has(line.variantId))),
        );
        if (refused) {
          return refused;
        }
        await tx.insert(cartTable).values({ userId }).onConflictDoNothing();
        await tx
          .insert(cartItemTable)
          .values({ userId, variantId, quantity, addedBy })
          .onConflictDoUpdate({
            target: [cartItemTable.userId, cartItemTable.variantId],
            set: { quantity, addedBy },
          });
        return await readPricedCart(tx, userId);
      }),
    );
  },

  async removeItem({
    userId,
    variantId,
  }: CartModel.itemParams & { userId: string }) {
    await db
      .delete(cartItemTable)
      .where(
        and(
          eq(cartItemTable.userId, userId),
          eq(cartItemTable.variantId, variantId),
        ),
      );
    return await readPricedCart(db, userId);
  },

  async setDiscount({
    userId,
    ip,
    code,
  }: CartModel.discountBody & { userId: string; ip?: string | null }) {
    const limited = await limitAttempts(userId, ip);
    if (limited) {
      return limited;
    }
    const items = await readItems(db, userId);
    const discount = await readDiscount(db, {
      code,
      userId,
      variantIds: items.map(({ variantId }) => variantId),
    });
    if (discount instanceof Error) {
      return discount;
    }
    await db
      .insert(cartTable)
      .values({ userId, discountCodeId: discount.codeId })
      .onConflictDoUpdate({
        target: cartTable.userId,
        set: { discountCodeId: discount.codeId },
      });
    return await readPricedCart(db, userId);
  },

  async removeDiscount(userId: string) {
    await db
      .update(cartTable)
      .set({ discountCodeId: null })
      .where(eq(cartTable.userId, userId));
    return await readPricedCart(db, userId);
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
