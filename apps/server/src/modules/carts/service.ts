import { catchConstraints, SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";

import { cartItemTable, cartTable } from "../../../drizzle/schema";
import { limitAttempts } from "../discounts/helpers/attempts";
import { readOffers } from "../discounts/helpers/redeem";
import type { languageCode } from "../locales/model";
import { ShippingAddressRequired } from "../orders/errors";
import { replaceable } from "../orders/helpers/holds";
import { lastAddress } from "../orders/helpers/queries";
import type * as OrderModel from "../orders/model";
import { orderService } from "../orders/service";
import { storePricing } from "../price-lists/helpers/queries";
import { shippedPricing } from "../stores/helpers/shipping";
import { CartEmpty, CartFull } from "./errors";
import { lockChoices, reviewChoices } from "./helpers/choices";
import { patchedItems } from "./helpers/patch";
import type { CartKey, CartQuery } from "./helpers/queries";
import {
  liveVariants,
  lockCart,
  ofCart,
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
    storeId,
    userId,
    locale,
    country,
    near,
  }: CartQuery & CartKey & { organizationId: string }) {
    return await withTenant(
      organizationId,
      async (tx) =>
        await readPricedCart(tx, { storeId, userId }, locale, {
          country,
          near,
        }),
      SNAPSHOT,
    );
  },

  async quote({
    organizationId,
    storeId,
    items,
    locale,
    country,
    near,
  }: CartModel.itemsBody &
    CartQuery & { organizationId: string; storeId: string }) {
    return await withTenant(
      organizationId,
      async (tx) => {
        const pricing = await shippedPricing(tx, storeId, { country, near });
        if (pricing instanceof Error) {
          return pricing;
        }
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
          pricing,
        );
      },
      SNAPSHOT,
    );
  },

  async patch({
    organizationId,
    storeId,
    userId,
    ip,
    addedBy,
    items,
    discountCode,
    locale,
    country,
    near,
  }: CartModel.patchBody &
    CartQuery &
    CartKey & {
      organizationId: string;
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
      withTenant(organizationId, async (tx) => {
        const cart = { storeId, userId };
        const patched = await patchedItems(tx, cart, items, locale);
        if (patched instanceof Error) {
          return patched;
        }
        const { next, writes } = patched;
        const store = discountCode
          ? await storePricing(tx, storeId)
          : undefined;
        if (store instanceof Error) {
          return store;
        }
        const discount =
          discountCode && store
            ? await readOffers(tx, {
                code: discountCode,
                locale,
                store,
                userId,
                variantIds: next.map(({ variantId }) => variantId),
                releasing: replaceable(userId),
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
                ofCart(cartItemTable, cart),
                inArray(cartItemTable.id, items.remove),
              ),
            );
        }
        for (const { id, quantity } of items?.set ?? []) {
          // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
          await tx
            .update(cartItemTable)
            .set({ quantity, addedBy })
            .where(and(ofCart(cartItemTable, cart), eq(cartItemTable.id, id)));
        }
        await writeCartSelections(tx, {
          set: { cart, addedBy, combine: "add", lines: writes },
        });
        if (discountCode !== undefined) {
          await tx
            .update(cartTable)
            .set({ discountCodeId: discount?.code?.codeId ?? null })
            .where(ofCart(cartTable, cart));
        }
        return await readPricedCart(tx, cart, locale, { country, near });
      }),
    );
  },

  async merge({
    organizationId,
    storeId,
    userId,
    items,
    locale,
    country,
    near,
  }: CartModel.itemsBody & CartQuery & CartKey & { organizationId: string }) {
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
        const cart = { storeId, userId };
        await lockCart(tx, cart);
        await writeCartSelections(tx, {
          set: { cart, combine: "max", lines: kept },
        });
        const merged = await readPricedCart(tx, cart, locale, {
          country,
          near,
        });
        if (merged instanceof Error) {
          return merged;
        }
        return {
          cart: merged,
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
    storeId,
    userId,
    shippingAddress,
    ...order
  }: OrderModel.checkoutBody &
    CartKey & {
      email: string;
      ip?: string | null;
      locale: languageCode;
      organizationId: string;
      origin: string;
    }) {
    const { items, discountCode, address } = await withTenant(
      organizationId,
      async (tx) => ({
        items: await readItems(tx, { storeId, userId }),
        discountCode: await readCode(tx, { storeId, userId }),
        address:
          shippingAddress ?? (await lastAddress(tx, { storeId, userId })),
      }),
      SNAPSHOT,
    );
    if (!items.length) {
      return new CartEmpty();
    }
    if (!address) {
      return new ShippingAddressRequired();
    }
    return await orderService.createCheckout({
      ...order,
      organizationId,
      storeId,
      userId,
      shippingAddress: address,
      items: items.map(({ variantId, quantity, selections }) => ({
        variantId,
        quantity,
        ...(selections.length && { selections }),
      })),
      discountCode,
    });
  },
};
