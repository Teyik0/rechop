import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";

import { AccountNameRequired } from "../customer-accounts/errors";
import type { SignedIn } from "../customer-accounts/helpers/sessions";
import { countAttempt } from "../discounts/helpers/attempts";
import { isLiveCode } from "../discounts/helpers/redeem";
import type { languageCode } from "../locales/model";
import { OrderNotReplaceable, ShippingAddressRequired } from "../orders/errors";
import { lastDelivery } from "../orders/helpers/delivery";
import { checkoutStart, guestOf } from "../orders/helpers/holds";
import type * as OrderModel from "../orders/model";
import { orderService } from "../orders/service";
import { shippedPricing } from "../stores/helpers/shipping";
import { CartEmpty } from "./errors";
import type { CartQuery } from "./helpers/queries";
import { destinationOf, liveVariants, priceItems } from "./helpers/queries";
import type * as CartModel from "./model";

export const cartService = {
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
          items.filter(({ variantId }) => live.has(variantId)),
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

  async checkoutCustomer({
    organizationId,
    storeId,
    customer: { id: customerId, email, name },
    delivery: sent,
    items,
    discountCode,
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
    const holder = { storeId, customerId };
    const { delivery, start } = await withTenant(
      organizationId,
      async (tx) => ({
        delivery: sent ?? (await lastDelivery(tx, holder)),
        start: await checkoutStart(tx, holder),
      }),
      SNAPSHOT,
    );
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
      discountCode,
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
