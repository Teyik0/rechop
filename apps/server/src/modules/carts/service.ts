import {
  allOrNothing,
  catchConstraints,
  SNAPSHOT,
  withTenant,
} from "@rechop/server/lib/db";

import { cartTable } from "../../../drizzle/schema";
import {
  AccountNameRequired,
  SessionRequired,
} from "../customer-accounts/errors";
import type { SignedIn } from "../customer-accounts/helpers/sessions";
import { heldAccount } from "../customers/helpers/sheet";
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
import { editLines, patchedItems, writesCart } from "./helpers/patch";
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
    customerId,
    locale,
    ...to
  }: CartQuery & Shopper) {
    return await withTenant(
      organizationId,
      async (tx) =>
        await readPricedCart(
          tx,
          { storeId, customerId },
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
    customerId,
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
      const limited = await limitAttempts({ customerId, ip });
      if (limited) {
        return limited;
      }
    }
    return await catchConstraints(
      [CartFull],
      allOrNothing(organizationId, async (tx) => {
        const cart = { storeId, customerId };
        const changed = await writesCart(tx, cart, { discountCode, items });
        if (changed instanceof Error) {
          return changed;
        }
        if (!changed) {
          return await readPricedCart(tx, cart, locale, destinationOf(to));
        }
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
    customerId,
    items,
    locale,
    ...to
  }: CartModel.itemsBody & CartQuery & Shopper) {
    const merged = await catchConstraints(
      [CartFull],
      allOrNothing(organizationId, async (tx) => {
        if (!(await heldAccount(tx, customerId))) {
          return new SessionRequired();
        }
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
        await lockCart(tx, cart);
        await writeCartSelections(tx, {
          set: { cart, combine: "max", lines: kept },
        });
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
      customerId,
      locale,
      ...to,
    });
    return cart instanceof Error ? cart : { cart, skipped: merged.skipped };
  },

  async checkoutCustomer({
    organizationId,
    storeId,
    customer: { id: customerId, email, name },
    delivery: sent,
    items: sentItems,
    discountCode: sentCode,
    ...order
  }: Omit<OrderModel.checkoutBody, "guest"> & {
    customer: SignedIn;
    ip?: string | null;
    locale: languageCode;
    organizationId: string;
    origin: string | null;
    storeId: string;
  }) {
    const cart = { storeId, customerId };
    const { delivery, saved, start } = await withTenant(
      organizationId,
      async (tx) => ({
        saved: sentItems
          ? undefined
          : {
              items: await readItems(tx, cart),
              discountCode: await readCode(tx, cart),
            },
        delivery: sent ?? (await lastDelivery(tx, cart)),
        start: await checkoutStart(tx, cart),
      }),
      SNAPSHOT,
    );
    const items =
      sentItems ??
      saved?.items.map(({ variantId, quantity, selections }) => ({
        variantId,
        quantity,
        ...(selections.length && { selections }),
      }));
    if (!items?.length) {
      return new CartEmpty();
    }
    if (!name) {
      return new AccountNameRequired();
    }
    if (!delivery) {
      return new ShippingAddressRequired();
    }
    return await orderService.createCheckout({
      ...order,
      organizationId,
      storeId,
      buyer: { customerId, email, name },
      placedBy: null,
      delivery,
      items,
      discountCode: saved ? saved.discountCode : sentCode,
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
      ...held,
    });
  },
};
