import type { Tx } from "@rechop/server/lib/db";
import { currentTenant } from "@rechop/server/lib/db/tenant";
import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  bundleSlotOptionTable,
  cartItemSelectionTable,
  cartItemTable,
  cartTable,
  customerTable,
  discountCodeTable,
  inventoryTable,
  orderTable,
  organizationTable,
  productTranslationTable,
  productVariantTable,
  storeTable,
  withdrawalTable,
} from "../../../../drizzle/schema";
import { inDefaultLocale } from "../../locales/helpers/queries";
import { findMany, forShopper } from "../../orders/helpers/queries";

const productNameOf = (variantId: AnyPgColumn | SQL) =>
  sql<string | null>`(${new QueryBuilder()
    .select({ name: productTranslationTable.name })
    .from(productVariantTable)
    .innerJoin(
      productTranslationTable,
      and(
        eq(productTranslationTable.productId, productVariantTable.productId),
        inDefaultLocale(productTranslationTable),
      ),
    )
    .where(eq(productVariantTable.id, variantId))})`;

const chosenVariantId = sql<
  string | null
>`coalesce(${cartItemSelectionTable.variantId}, ${bundleSlotOptionTable.componentVariantId})`;

const cartsOf = async (tx: Tx, customerId: string) => {
  const carts = await tx
    .select({
      storeId: cartTable.storeId,
      storeName: storeTable.name,
      discountCode: discountCodeTable.code,
      updatedAt: cartTable.updatedAt,
    })
    .from(cartTable)
    .innerJoin(storeTable, eq(storeTable.id, cartTable.storeId))
    .leftJoin(
      discountCodeTable,
      eq(discountCodeTable.id, cartTable.discountCodeId),
    )
    .where(eq(cartTable.customerId, customerId))
    .orderBy(asc(storeTable.name), asc(cartTable.storeId));
  const items = await tx
    .select({
      id: cartItemTable.id,
      storeId: cartItemTable.storeId,
      variantId: cartItemTable.variantId,
      productName: productNameOf(cartItemTable.variantId),
      quantity: cartItemTable.quantity,
      addedBy: cartItemTable.addedBy,
      createdAt: cartItemTable.createdAt,
    })
    .from(cartItemTable)
    .where(eq(cartItemTable.customerId, customerId))
    .orderBy(asc(cartItemTable.createdAt), asc(cartItemTable.id));
  const choices = await tx
    .select({
      cartItemId: cartItemSelectionTable.cartItemId,
      variantId: chosenVariantId,
      productName: sql<
        string | null
      >`coalesce(${productNameOf(chosenVariantId)}, ${inventoryTable.name})`,
      quantity: cartItemSelectionTable.quantity,
    })
    .from(cartItemSelectionTable)
    .innerJoin(
      cartItemTable,
      eq(cartItemTable.id, cartItemSelectionTable.cartItemId),
    )
    .innerJoin(
      bundleSlotOptionTable,
      eq(bundleSlotOptionTable.id, cartItemSelectionTable.optionId),
    )
    .leftJoin(
      inventoryTable,
      eq(inventoryTable.id, bundleSlotOptionTable.inventoryId),
    )
    .where(eq(cartItemTable.customerId, customerId))
    .orderBy(
      asc(cartItemSelectionTable.slotId),
      asc(cartItemSelectionTable.optionId),
      asc(cartItemSelectionTable.variantId),
    );
  return carts.map((cart) => ({
    ...cart,
    items: items
      .filter(({ storeId }) => storeId === cart.storeId)
      .map(({ id, storeId: _storeId, ...item }) => ({
        ...item,
        choices: choices.flatMap(({ cartItemId, ...choice }) =>
          cartItemId === id ? [choice] : [],
        ),
      })),
  }));
};

const ordersOf = async (tx: Tx, customerId: string) => {
  const ids = await tx
    .select({ id: orderTable.id })
    .from(orderTable)
    .where(eq(orderTable.customerId, customerId))
    .orderBy(desc(orderTable.createdAt), desc(orderTable.id));
  const orders = await findMany(
    ids.map(({ id }) => id),
    tx,
  );
  return orders.map((order) => ({
    ...forShopper(order),
    disputed: order.disputed,
    lostAmount: order.lostAmount,
    buyer: { name: order.customer.name, email: order.customer.email },
  }));
};

export const heldByMerchant = async (tx: Tx, userId: string) => {
  const [sheet] = await tx
    .select({
      id: customerTable.id,
      name: organizationTable.name,
      customerSince: customerTable.createdAt,
    })
    .from(customerTable)
    .innerJoin(
      organizationTable,
      eq(organizationTable.id, customerTable.organizationId),
    )
    .where(
      and(
        eq(customerTable.organizationId, currentTenant),
        eq(customerTable.userId, userId),
      ),
    );
  if (!sheet) {
    return [];
  }
  const { id, ...merchant } = sheet;
  const carts = await cartsOf(tx, id);
  const orders = await ordersOf(tx, id);
  return [{ ...merchant, carts, orders }];
};

export const withdrawalsOf = async (tx: Tx, userId: string, email?: string) =>
  await tx
    .select({
      storeName: storeTable.name,
      orderNumber: withdrawalTable.orderNumber,
      name: withdrawalTable.name,
      email: withdrawalTable.email,
      items: withdrawalTable.items,
      receivedAt: withdrawalTable.receivedAt,
      handledAt: withdrawalTable.handledAt,
    })
    .from(withdrawalTable)
    .innerJoin(storeTable, eq(storeTable.id, withdrawalTable.storeId))
    .where(
      or(
        email ? eq(withdrawalTable.email, email) : undefined,
        inArray(
          withdrawalTable.orderId,
          tx
            .select({ id: orderTable.id })
            .from(orderTable)
            .innerJoin(
              customerTable,
              eq(customerTable.id, orderTable.customerId),
            )
            .where(eq(customerTable.userId, userId)),
        ),
      ),
    )
    .orderBy(asc(withdrawalTable.receivedAt), asc(withdrawalTable.id));
