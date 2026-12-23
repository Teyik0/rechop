import type { Tx } from "@rechop/server/lib/db";
import { currentTenant } from "@rechop/server/lib/db/tenant";
import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  cartItemSelectionTable,
  cartItemTable,
  cartTable,
  customerTable,
  discountCodeTable,
  orderTable,
  organizationTable,
  productTranslationTable,
  productVariantTable,
  storeTable,
} from "../../../../drizzle/schema";
import { inDefaultLocale } from "../../locales/helpers/queries";
import { findMany, forShopper } from "../../orders/helpers/queries";

const productNameOf = (variantId: AnyPgColumn) =>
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
      variantId: sql<string>`${cartItemSelectionTable.variantId}`,
      productName: productNameOf(cartItemSelectionTable.variantId),
      quantity: cartItemSelectionTable.quantity,
    })
    .from(cartItemSelectionTable)
    .innerJoin(
      cartItemTable,
      eq(cartItemTable.id, cartItemSelectionTable.cartItemId),
    )
    .where(
      and(
        eq(cartItemTable.customerId, customerId),
        isNotNull(cartItemSelectionTable.variantId),
      ),
    )
    .orderBy(asc(cartItemSelectionTable.slotId));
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
