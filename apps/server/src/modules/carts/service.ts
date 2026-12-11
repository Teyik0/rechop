import {
  catchConstraints,
  SNAPSHOT,
  withTenant,
} from "@spice-world/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";

import { cartItemTable, cartTable } from "../../../drizzle/schema";
import { limitAttempts } from "../discounts/helpers/attempts";
import { readOffers } from "../discounts/helpers/redeem";
import type * as LocaleModel from "../locales/model";
import { orderService } from "../orders/service";
import { CartEmpty, CartFull } from "./errors";
import { lockChoices, reviewChoices } from "./helpers/choices";
import { patchedItems } from "./helpers/patch";
import {
  liveVariants,
  lockCart,
  priceItems,
  readCode,
  readItems,
  readPricedCart,
} from "./helpers/queries";
import { writeCartSelections } from "./helpers/selections";
import type * as CartModel from "./model";

export const cartService = {
  async get({
    organizationId,
    userId,
    locale,
  }: LocaleModel.localeQuery & { organizationId: string; userId: string }) {
    return await withTenant(
      organizationId,
      async (tx) => await readPricedCart(tx, userId, locale),
      SNAPSHOT,
    );
  },

  async quote({
    organizationId,
    items,
    locale,
  }: CartModel.itemsBody &
    LocaleModel.localeQuery & { organizationId: string }) {
    return await withTenant(
      organizationId,
      async (tx) => {
        const live = new Set(
          (
            await liveVariants(
              tx,
              items.map(({ variantId }) => variantId),
            )
          ).map(({ id }) => id),
        );
        return await priceItems(
          tx,
          items
            .filter(({ variantId }) => live.has(variantId))
            .map((item) => ({ ...item, id: null, addedBy: null })),
          locale,
        );
      },
      SNAPSHOT,
    );
  },

  async patch({
    organizationId,
    userId,
    ip,
    addedBy,
    items,
    discountCode,
    locale,
  }: CartModel.patchBody &
    LocaleModel.localeQuery & {
      organizationId: string;
      userId: string;
      ip?: string | null;
      addedBy: string | null;
    }) {
    if (discountCode) {
      const limited = await limitAttempts(organizationId, userId, ip);
      if (limited) {
        return limited;
      }
    }
    return await catchConstraints(
      [CartFull],
      withTenant(organizationId, async (tx) => {
        const patched = await patchedItems(tx, userId, items, locale);
        if (patched instanceof Error) {
          return patched;
        }
        const { next, writes } = patched;
        const discount = discountCode
          ? await readOffers(tx, {
              code: discountCode,
              locale,
              userId,
              variantIds: next.map(({ variantId }) => variantId),
              releasable: true,
            })
          : undefined;
        if (discount instanceof Error) {
          return discount;
        }
        if (items?.remove?.length) {
          await tx
            .delete(cartItemTable)
            .where(
              and(
                eq(cartItemTable.userId, userId),
                inArray(cartItemTable.id, items.remove),
              ),
            );
        }
        for (const { id, quantity } of items?.set ?? []) {
          // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
          await tx
            .update(cartItemTable)
            .set({ quantity, addedBy })
            .where(
              and(eq(cartItemTable.userId, userId), eq(cartItemTable.id, id)),
            );
        }
        await writeCartSelections(tx, {
          set: { userId, addedBy, combine: "add", lines: writes },
        });
        if (discountCode !== undefined) {
          await tx
            .update(cartTable)
            .set({ discountCodeId: discount?.code?.codeId ?? null })
            .where(eq(cartTable.userId, userId));
        }
        return await readPricedCart(tx, userId, locale);
      }),
    );
  },

  async merge({
    organizationId,
    userId,
    items,
    locale,
  }: CartModel.itemsBody &
    LocaleModel.localeQuery & { organizationId: string; userId: string }) {
    return await catchConstraints(
      [CartFull],
      withTenant(organizationId, async (tx) => {
        const locked = await lockChoices(tx, items);
        const live = new Set(
          (
            await liveVariants(
              tx,
              items.flatMap(({ variantId }) =>
                locked.has(variantId) ? [variantId] : [],
              ),
            )
          ).map(({ id }) => id),
        );
        const reviewed = await reviewChoices(tx, items, locale, {
          held: true,
        });
        const accepted = items.map(
          ({ variantId }, index) =>
            live.has(variantId) && !reviewed[index]?.problems.length,
        );
        const kept = items.flatMap(({ variantId, quantity }, index) =>
          accepted[index]
            ? [
                {
                  variantId,
                  quantity,
                  selections: reviewed[index]?.selections ?? [],
                },
              ]
            : [],
        );
        await lockCart(tx, userId);
        await writeCartSelections(tx, {
          set: { userId, combine: "max", lines: kept },
        });
        return {
          cart: await readPricedCart(tx, userId, locale),
          skipped: [
            ...new Set(
              items.flatMap(({ variantId }, index) =>
                accepted[index] ? [] : [variantId],
              ),
            ),
          ],
        };
      }),
    );
  },

  async checkout({
    organizationId,
    userId,
    ip,
    shippingAddress,
    addressConfirmed,
    origin,
    locale,
    expectedTotal,
  }: CartModel.checkoutBody & {
    organizationId: string;
    userId: string;
    ip?: string | null;
    origin: string;
  }) {
    const { items, discountCode } = await withTenant(
      organizationId,
      async (tx) => ({
        items: await readItems(tx, userId),
        discountCode: await readCode(tx, userId),
      }),
      SNAPSHOT,
    );
    if (!items.length) {
      return new CartEmpty();
    }
    return await orderService.createCheckout({
      organizationId,
      userId,
      ip,
      shippingAddress,
      addressConfirmed,
      items: items.map(({ variantId, quantity, selections }) => ({
        variantId,
        quantity,
        ...(selections.length && { selections }),
      })),
      discountCode,
      origin,
      locale,
      expectedTotal,
    });
  },
};
