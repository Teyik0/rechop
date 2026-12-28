import {
  allOrNothing,
  catchConstraints,
  SNAPSHOT,
  withTenant,
} from "@rechop/server/lib/db";

import { cartTable } from "../../../drizzle/schema";
import { AccountNameRequired } from "../customer-accounts/errors";
import type { SignedIn } from "../customer-accounts/helpers/sessions";
import { buyerOf, customerOf, sheetFor } from "../customers/helpers/sheet";
import { countAttempt, limitAttempts } from "../discounts/helpers/attempts";
import { isLiveCode, readOffers } from "../discounts/helpers/redeem";
import type { languageCode } from "../locales/model";
import { OrderNotReplaceable, ShippingAddressRequired } from "../orders/errors";
import { lastDelivery } from "../orders/helpers/delivery";
import { checkoutStart, guestOf, replaceable } from "../orders/helpers/holds";
import type * as OrderModel from "../orders/model";
import { orderService } from "../orders/service";
import { storePricing } from "../price-lists/helpers/queries";
import { shippedPricing } from "../stores/helpers/shipping";
import { CartEmpty, CartFull, NothingKept } from "./errors";
import { lockChoices, reviewChoices } from "./helpers/choices";
import { changesLines, editLines, patchedItems } from "./helpers/patch";
import type { CartQuery, Shopper } from "./helpers/queries";
import {
  destinationOf,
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
    ...to
  }: CartQuery & Shopper) {
    return await withTenant(
      organizationId,
      async (tx) =>
        await readPricedCart(
          tx,
          { storeId, customerId: await customerOf(tx, userId) },
          locale,
          destinationOf(to),
        ),
      SNAPSHOT,
    );
  },

  async quote({
    organizationId,
    storeId,
    customerId = null,
    ip,
    items,
    discountCode,
    replaces,
    locale,
    ...to
  }: CartModel.quoteBody &
    CartQuery & {
      customerId?: string | null;
      ip?: string | null;
      organizationId: string;
      storeId: string;
    }) {
    const attempt = discountCode ? await countAttempt({ ip }) : undefined;
    if (attempt instanceof Error) {
      return attempt;
    }
    const quoted = await withTenant(
      organizationId,
      async (tx) => {
        const pricing = await shippedPricing(tx, storeId, destinationOf(to));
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
        const { guestId } = customerId
          ? { guestId: undefined }
          : await guestOf(tx, { replaces, storeId });
        const cart = await priceItems(
          tx,
          items
            .filter(({ variantId }) => live.has(variantId))
            .map((item) => ({ ...item, id: null, addedBy: null })),
          locale,
          pricing,
          {
            code: discountCode,
            holder: { customerId, guestId, storeId },
          },
        );
        const known = discountCode && (await isLiveCode(tx, discountCode));
        return { cart, known };
      },
      SNAPSHOT,
    );
    if (quoted instanceof Error) {
      return quoted;
    }
    if (quoted.known) {
      await attempt?.forgive();
    }
    return quoted.cart;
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
    ...to
  }: CartModel.patchBody &
    CartQuery &
    Shopper & {
      ip?: string | null;
      addedBy: string | null;
    }) {
    if (discountCode) {
      const limited = await limitAttempts({ ip, userId });
      if (limited) {
        return limited;
      }
    }
    return await catchConstraints(
      [CartFull],
      allOrNothing(organizationId, async (tx) => {
        const opens = Boolean(discountCode) || changesLines(items);
        const customerId = await sheetFor(tx, userId, {
          opens,
          holds: discountCode === null,
        });
        const clears =
          discountCode === null &&
          customerId !== undefined &&
          (await readCode(tx, { storeId, customerId })) !== undefined;
        if (!(customerId && (opens || clears))) {
          return await readPricedCart(
            tx,
            { storeId, customerId },
            locale,
            destinationOf(to),
          );
        }
        const cart = { storeId, customerId };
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
                customerId,
                variantIds: next.map(({ variantId }) => variantId),
                releasing: replaceable({ customerId, storeId }),
              })
            : undefined;
        if (discount instanceof Error) {
          return discount;
        }
        await editLines(tx, cart, items, addedBy);
        await writeCartSelections(tx, {
          set: { cart, addedBy, combine: "add", lines: writes },
        });
        if (discountCode !== undefined) {
          await tx
            .update(cartTable)
            .set({ discountCodeId: discount?.code?.codeId ?? null })
            .where(ofCart(cartTable, cart));
        }
        return await readPricedCart(tx, cart, locale, destinationOf(to));
      }),
    );
  },

  async merge({
    organizationId,
    storeId,
    userId,
    items,
    locale,
    ...to
  }: CartModel.itemsBody & CartQuery & Shopper) {
    const merged = await catchConstraints(
      [CartFull],
      allOrNothing(organizationId, async (tx) => {
        const customerId = await sheetFor(tx, userId, {
          opens: items.length > 0,
          holds: true,
        });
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
        const skipped = [
          ...new Set(
            items.flatMap(({ variantId }, index) =>
              accepted[index] ? [] : [variantId],
            ),
          ),
        ];
        if (!kept.length) {
          return new NothingKept(skipped);
        }
        const cart = { storeId, customerId };
        if (customerId) {
          await lockCart(tx, { storeId, customerId });
          await writeCartSelections(tx, {
            set: { cart: { storeId, customerId }, combine: "max", lines: kept },
          });
        }
        const priced = await readPricedCart(
          tx,
          cart,
          locale,
          destinationOf(to),
        );
        if (priced instanceof Error) {
          return priced;
        }
        return { cart: priced, skipped };
      }),
    );
    if (!(merged instanceof NothingKept)) {
      return merged;
    }
    const cart = await this.get({
      organizationId,
      storeId,
      userId,
      locale,
      ...to,
    });
    return cart instanceof Error ? cart : { cart, skipped: merged.skipped };
  },

  async checkout({
    organizationId,
    storeId,
    userId,
    delivery: sent,
    ...order
  }: Omit<OrderModel.checkoutBody, "guest"> &
    Shopper & {
      ip?: string | null;
      locale: languageCode;
      origin: string | null;
      placedBy: string | null;
    }) {
    const held = await withTenant(
      organizationId,
      async (tx) => {
        const buyer = await buyerOf(tx, userId);
        if (!buyer) {
          return;
        }
        const cart = { storeId, customerId: buyer.customerId };
        return {
          buyer,
          items: await readItems(tx, cart),
          discountCode: await readCode(tx, cart),
          delivery: sent ?? (await lastDelivery(tx, cart)),
          start: await checkoutStart(tx, cart),
        };
      },
      SNAPSHOT,
    );
    if (!held?.items.length) {
      return new CartEmpty();
    }
    const { buyer, items, discountCode, delivery, start } = held;
    if (!delivery) {
      return new ShippingAddressRequired();
    }
    return await orderService.createCheckout({
      ...order,
      organizationId,
      storeId,
      buyer,
      userId,
      delivery,
      items: items.map(({ variantId, quantity, selections }) => ({
        variantId,
        quantity,
        ...(selections.length && { selections }),
      })),
      discountCode,
      start,
    });
  },

  async checkoutCustomer({
    organizationId,
    storeId,
    customer: { id: customerId, email, name },
    delivery: sent,
    items,
    ...order
  }: Omit<OrderModel.checkoutBody, "guest"> & {
    customer: SignedIn;
    ip?: string | null;
    locale: languageCode;
    organizationId: string;
    origin: string | null;
    storeId: string;
  }) {
    if (!items?.length) {
      return new CartEmpty();
    }
    if (!name) {
      return new AccountNameRequired();
    }
    const cart = { storeId, customerId };
    const { delivery, start } = await withTenant(
      organizationId,
      async (tx) => ({
        delivery: sent ?? (await lastDelivery(tx, cart)),
        start: await checkoutStart(tx, cart),
      }),
      SNAPSHOT,
    );
    if (!delivery) {
      return new ShippingAddressRequired();
    }
    return await orderService.createCheckout({
      ...order,
      organizationId,
      storeId,
      buyer: { customerId, email, name },
      userId: customerId,
      placedBy: null,
      delivery,
      items,
      start,
    });
  },

  async checkoutGuest({
    organizationId,
    storeId,
    delivery,
    guest: { email, name, replaces, ...wanted },
    ...order
  }: Omit<OrderModel.checkoutBody, "guest"> & {
    guest: OrderModel.guest;
    ip?: string | null;
    locale: languageCode;
    organizationId: string;
    origin: string | null;
    placedBy: string | null;
    storeId: string;
  }) {
    if (!delivery) {
      return new ShippingAddressRequired();
    }
    const held = await withTenant(
      organizationId,
      async (tx) => {
        const { guestId = Bun.randomUUIDv7(), spent } = await guestOf(tx, {
          replaces,
          storeId,
        });
        return spent
          ? new OrderNotReplaceable()
          : {
              guestId,
              start: await checkoutStart(tx, {
                customerId: null,
                guestId,
                storeId,
              }),
            };
      },
      SNAPSHOT,
    );
    if (held instanceof Error) {
      return held;
    }
    return await orderService.createCheckout({
      ...order,
      ...wanted,
      organizationId,
      storeId,
      delivery,
      buyer: {
        customerId: null,
        email: email.toLowerCase(),
        name: name.trim(),
      },
      userId: null,
      ...held,
    });
  },
};
