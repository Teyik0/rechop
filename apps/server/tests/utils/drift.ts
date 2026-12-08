import type { SQL, SQLWrapper } from "drizzle-orm";
import { count, eq, inArray, isNull, max, min, ne, or, sql } from "drizzle-orm";

import {
  bundleItemTable,
  discountCodeTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productListingTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../drizzle/schema";
import type { TestDatabase } from "./db-manager";

interface Reader {
  db: Pick<TestDatabase["db"], "select" | "selectDistinct">;
}

const differs = (left: SQLWrapper, right: SQLWrapper) =>
  sql`${left} is distinct from ${right}`;

const drawsOf = (db: Reader["db"]) => {
  const { variantId, inventoryId, productId, quantityPerUnit } =
    variantInventoryTable;
  const linked = db
    .select({
      productId,
      variantId,
      inventoryId,
      quantityPerUnit,
      holderId: sql<string>`${productId}`.as("holderId"),
    })
    .from(variantInventoryTable)
    .unionAll(
      db
        .select({
          productId: bundleItemTable.productId,
          variantId: bundleItemTable.variantId,
          inventoryId,
          quantityPerUnit:
            sql<number>`${bundleItemTable.quantity} * ${quantityPerUnit}`.as(
              "quantityPerUnit",
            ),
          holderId: bundleItemTable.itemProductId,
        })
        .from(bundleItemTable)
        .innerJoin(
          variantInventoryTable,
          eq(variantId, bundleItemTable.itemId),
        ),
    )
    .as("linked");
  return db
    .select({
      productId: linked.productId,
      variantId: linked.variantId,
      inventoryId: linked.inventoryId,
      quantityPerUnit: sql<number>`sum(${linked.quantityPerUnit})`.as("drawn"),
      holderIds: sql<string[]>`array_agg(${linked.holderId})`.as("holderIds"),
    })
    .from(linked)
    .groupBy(linked.productId, linked.variantId, linked.inventoryId)
    .as("draws");
};

export const listingDrift = async ({ db }: Reader) => {
  const draws = drawsOf(db);
  const available = sql`${inventoryTable.onHand} - ${inventoryTable.reserved}`;
  const own = (aggregate: SQL) =>
    sql`${aggregate} filter (where ${eq(inventoryTable.productId, productTable.id)})`;
  const held = (aggregate: SQL) =>
    sql`${aggregate} filter (where ${inventoryTable.productId} = any(${draws.holderIds}))`;
  const variants = db
    .select({
      price: productVariantTable.price,
      sellable:
        sql<boolean>`coalesce(bool_and(${available} >= ${draws.quantityPerUnit}), true)`.as(
          "sellable",
        ),
      low: sql<boolean>`coalesce(${held(sql`bool_or(${available} <= ${inventoryTable.lowStockAt})`)}, false)`.as(
        "low",
      ),
    })
    .from(productVariantTable)
    .leftJoin(draws, eq(draws.variantId, productVariantTable.id))
    .leftJoin(inventoryTable, eq(inventoryTable.id, draws.inventoryId))
    .where(eq(productVariantTable.productId, productTable.id))
    .groupBy(productVariantTable.id)
    .as("v");
  const sales = db
    .select({
      state:
        sql<string>`case when not coalesce(bool_or(${variants.sellable}), false) then 'out'
        when bool_or(not ${variants.sellable} or ${variants.low}) then 'low'
        else 'in' end`.as("state"),
      priceMin: min(variants.price).as("priceMin"),
      priceMax: max(variants.price).as("priceMax"),
      variants: count(variants.price).as("variants"),
    })
    .from(variants)
    .as("s");
  const drawn = db
    .selectDistinct({ inventoryId: draws.inventoryId })
    .from(draws)
    .where(eq(draws.productId, productTable.id))
    .as("drawn");
  const single = sql`${own(sql`count(distinct ${inventoryTable.dimension})`)} = 1`;
  const stocks = db
    .select({
      stocks: count().as("stocks"),
      dimension:
        sql<string>`case when ${single} then ${own(sql`min(${inventoryTable.dimension}::text)`)} end`.as(
          "dimension",
        ),
      total:
        sql`case when ${single} then ${own(sql`sum(${available})`)} end`.as(
          "total",
        ),
      ratio: own(
        sql`min((${available})::float8 / greatest(${inventoryTable.lowStockAt}, 1))`,
      ).as("ratio"),
    })
    .from(drawn)
    .innerJoin(inventoryTable, eq(inventoryTable.id, drawn.inventoryId))
    .as("k");
  const listing = productListingTable;
  const rows = await db
    .select({ id: productTable.id })
    .from(productTable)
    .leftJoin(listing, eq(listing.productId, productTable.id))
    .crossJoinLateral(sales)
    .crossJoinLateral(stocks)
    .where(
      or(
        isNull(listing.productId),
        ne(sql`${listing.stockState}::text`, sales.state),
        differs(listing.priceMin, sales.priceMin),
        differs(listing.priceMax, sales.priceMax),
        ne(listing.variantCount, sales.variants),
        ne(listing.stockCount, stocks.stocks),
        differs(sql`${listing.stockDimension}::text`, stocks.dimension),
        differs(listing.totalStock, stocks.total),
        differs(listing.stockRatio, stocks.ratio),
      ),
    );
  return rows.map(({ id }) => id);
};

export const usageDrift = async ({ db }: Reader) => {
  const draws = drawsOf(db);
  const used = db
    .select({
      inventoryId: draws.inventoryId,
      least: min(draws.quantityPerUnit).as("least"),
      most: max(draws.quantityPerUnit).as("most"),
      selling:
        sql<boolean>`bool_or(${eq(productTable.status, "PUBLISHED")})`.as(
          "selling",
        ),
    })
    .from(draws)
    .innerJoin(productTable, eq(productTable.id, draws.productId))
    .groupBy(draws.inventoryId)
    .as("used");
  const rows = await db
    .select({ id: inventoryTable.id })
    .from(inventoryTable)
    .leftJoin(used, eq(used.inventoryId, inventoryTable.id))
    .where(
      or(
        differs(inventoryTable.minPerUnit, used.least),
        differs(inventoryTable.maxPerUnit, used.most),
        ne(inventoryTable.selling, sql`coalesce(${used.selling}, false)`),
      ),
    );
  return rows.map(({ id }) => id);
};

export const reservedDrift = async ({ db }: Reader) => {
  const held = db
    .select({
      inventoryId: orderItemInventoryTable.inventoryId,
      total:
        sql<number>`sum(${orderItemTable.quantity} * ${orderItemInventoryTable.quantityPerUnit})`.as(
          "total",
        ),
    })
    .from(orderItemInventoryTable)
    .innerJoin(
      orderItemTable,
      eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
    )
    .innerJoin(orderTable, eq(orderTable.id, orderItemTable.orderId))
    .where(inArray(orderTable.status, ["PENDING", "PAID"]))
    .groupBy(orderItemInventoryTable.inventoryId)
    .as("held");
  const rows = await db
    .select({ id: inventoryTable.id })
    .from(inventoryTable)
    .leftJoin(held, eq(held.inventoryId, inventoryTable.id))
    .where(ne(inventoryTable.reserved, sql`coalesce(${held.total}, 0)`));
  return rows.map(({ id }) => id);
};

export const discountUsedDrift = async ({ db }: Reader) => {
  const redeemed = db
    .select({ codeId: orderTable.discountCodeId, total: count().as("total") })
    .from(orderTable)
    .where(ne(orderTable.status, "CANCELLED"))
    .groupBy(orderTable.discountCodeId)
    .as("redeemed");
  const rows = await db
    .select({ id: discountCodeTable.id })
    .from(discountCodeTable)
    .leftJoin(redeemed, eq(redeemed.codeId, discountCodeTable.id))
    .where(ne(discountCodeTable.used, sql`coalesce(${redeemed.total}, 0)`));
  return rows.map(({ id }) => id);
};
