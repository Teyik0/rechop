import { tag } from "@spice-world/server/lib/cdn";
import type { Tx } from "@spice-world/server/lib/db";
import { rowColumn } from "@spice-world/server/lib/db";
import {
  and,
  asc,
  count,
  eq,
  exists,
  gt,
  inArray,
  lte,
  max,
  min,
  or,
  sql,
} from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  bundleItemTable,
  inventoryTable,
  productListingTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import type * as InventoryModel from "../../inventories/model";
import { LISTED } from "../constants";

export const available = sql<number>`${inventoryTable.onHand} - ${inventoryTable.reserved}`;
export const stockRatio = sql`(${available})::float8 / greatest(${inventoryTable.lowStockAt}, 1)`;

type DrawColumns = Record<
  "productId" | "variantId" | "inventoryId",
  SQLWrapper
>;

export const drawsOf = (
  tx: Pick<Tx, "select">,
  where: (draw: DrawColumns) => SQL | undefined = () => undefined,
) => {
  const { inventoryId, quantityPerUnit } = variantInventoryTable;
  const own = {
    productId: variantInventoryTable.productId,
    variantId: variantInventoryTable.variantId,
    inventoryId,
  };
  const bundled = {
    productId: bundleItemTable.productId,
    variantId: bundleItemTable.variantId,
    inventoryId,
  };
  const stock = alias(inventoryTable, "drawnStock");
  const ownedBy = (holder: SQLWrapper) =>
    sql<boolean>`${stock.productId} is not distinct from ${holder}`.as("owned");
  const linked = tx
    .select({
      ...own,
      quantityPerUnit,
      owned: ownedBy(variantInventoryTable.productId),
    })
    .from(variantInventoryTable)
    .innerJoin(stock, eq(stock.id, inventoryId))
    .where(where(own))
    .unionAll(
      tx
        .select({
          ...bundled,
          quantityPerUnit:
            sql<number>`${bundleItemTable.quantity} * ${quantityPerUnit}`.as(
              "quantityPerUnit",
            ),
          owned: ownedBy(bundleItemTable.itemProductId),
        })
        .from(bundleItemTable)
        .innerJoin(
          variantInventoryTable,
          eq(variantInventoryTable.variantId, bundleItemTable.itemId),
        )
        .innerJoin(stock, eq(stock.id, inventoryId))
        .where(where(bundled)),
    )
    .as("linked");
  return tx
    .select({
      productId: linked.productId,
      variantId: linked.variantId,
      inventoryId: linked.inventoryId,
      quantityPerUnit: sql<number>`sum(${linked.quantityPerUnit})::bigint`
        .mapWith(Number)
        .as("drawnPerUnit"),
      owned: sql<boolean>`bool_or(${linked.owned})`.as("drawnOwned"),
    })
    .from(linked)
    .groupBy(linked.productId, linked.variantId, linked.inventoryId)
    .as("draws");
};

export const bundlesOf = async (
  tx: Pick<Tx, "selectDistinct">,
  items: SQL | undefined,
) =>
  (
    await tx
      .selectDistinct({ productId: bundleItemTable.productId })
      .from(bundleItemTable)
      .where(items)
  ).map((bundle) => bundle.productId);

const excluded = (key: (typeof LISTED)[number]) =>
  rowColumn("excluded", productListingTable[key]);
const differs = (key: (typeof LISTED)[number]) =>
  sql`${rowColumn("old", productListingTable[key])} is distinct from ${rowColumn("new", productListingTable[key])}`;

export async function refreshListing(
  tx: Pick<Tx, "select" | "selectDistinct" | "insert">,
  productIds?: string[],
) {
  if (productIds?.length === 0) {
    return [];
  }
  const among = (column: SQLWrapper) =>
    productIds && sql`${column} = any(${`{${productIds.join(",")}}`}::uuid[])`;
  await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(among(productTable.id))
    .orderBy(asc(productTable.id))
    .for("no key update");
  const draws = drawsOf(tx, ({ productId }) => among(productId));
  const { lowStockAt, dimension } = inventoryTable;
  const variants = tx
    .select({
      productId: productVariantTable.productId,
      price: productVariantTable.price,
      sellable:
        sql<boolean>`coalesce(bool_and(${available} >= ${draws.quantityPerUnit}), true)`.as(
          "sellable",
        ),
      low: sql<boolean>`coalesce(bool_or(${available} <= ${lowStockAt}) filter (where ${draws.owned}), false)`.as(
        "low",
      ),
    })
    .from(productVariantTable)
    .leftJoin(draws, eq(draws.variantId, productVariantTable.id))
    .leftJoin(inventoryTable, eq(inventoryTable.id, draws.inventoryId))
    .where(among(productVariantTable.productId))
    .groupBy(productVariantTable.id)
    .as("variants");
  const sales = tx
    .select({
      productId: variants.productId,
      stockState:
        sql<InventoryModel.stockState>`(case when not bool_or(${variants.sellable}) then 'out'
        when bool_or(not ${variants.sellable} or ${variants.low}) then 'low'
        else 'in' end)::"StockState"`.as("salesStockState"),
      priceMin: sql<number>`min(${variants.price})`.as("salesPriceMin"),
      priceMax: sql<number>`max(${variants.price})`.as("salesPriceMax"),
      variantCount: count().as("salesVariantCount"),
    })
    .from(variants)
    .groupBy(variants.productId)
    .as("sales");
  const drawn = tx
    .selectDistinct({
      productId: draws.productId,
      inventoryId: draws.inventoryId,
    })
    .from(draws)
    .as("drawn");
  const own = sql`filter (where ${inventoryTable.productId} = ${drawn.productId})`;
  const single = sql`count(distinct ${dimension}) ${own} = 1`;
  const stocks = tx
    .select({
      productId: drawn.productId,
      stockCount: count().as("stocksCount"),
      stockDimension:
        sql<InventoryModel.stockDimension | null>`case when ${single} then min(${dimension}) ${own} end`.as(
          "stocksDimension",
        ),
      totalStock:
        sql`case when ${single} then (sum(${available}) ${own})::bigint end`.as(
          "stocksTotal",
        ),
      stockRatio: sql`min(${stockRatio}) ${own}`.as("stocksRatio"),
    })
    .from(drawn)
    .innerJoin(inventoryTable, eq(inventoryTable.id, drawn.inventoryId))
    .groupBy(drawn.productId)
    .as("stocks");
  const listed = await tx
    .insert(productListingTable)
    .select(
      tx
        .select({
          productId: productTable.id,
          stockState: sql`coalesce(${sales.stockState}, 'out')`.as(
            "stockState",
          ),
          stockDimension: sql`${stocks.stockDimension}`.as("stockDimension"),
          totalStock: sql`${stocks.totalStock}`.as("totalStock"),
          stockCount: sql`coalesce(${stocks.stockCount}, 0)`.as("stockCount"),
          variantCount: sql`coalesce(${sales.variantCount}, 0)`.as(
            "variantCount",
          ),
          priceMin: sql`${sales.priceMin}`.as("priceMin"),
          priceMax: sql`${sales.priceMax}`.as("priceMax"),
          stockRatio: sql`${stocks.stockRatio}`.as("stockRatio"),
        })
        .from(productTable)
        .leftJoin(sales, eq(sales.productId, productTable.id))
        .leftJoin(stocks, eq(stocks.productId, productTable.id))
        .where(among(productTable.id)),
    )
    .onConflictDoUpdate({
      target: productListingTable.productId,
      set: Object.fromEntries(LISTED.map((key) => [key, excluded(key)])),
      setWhere: sql`(${sql.join(
        LISTED.map((key) => productListingTable[key]),
        sql`, `,
      )}) is distinct from (${sql.join(LISTED.map(excluded), sql`, `)})`,
    })
    .returning({
      productId: productListingTable.productId,
      shown: sql<boolean>`${sql.join(
        (["stockState", "priceMin", "priceMax"] as const).map(differs),
        sql` or `,
      )}`,
    });
  return listed.flatMap(({ productId, shown }) => (shown ? [productId] : []));
}

export async function refreshPerUnit(
  tx: Pick<Tx, "select" | "update">,
  inventoryIds?: string[],
) {
  if (inventoryIds?.length === 0) {
    return;
  }
  const draws = drawsOf(
    tx,
    ({ inventoryId }) => inventoryIds && inArray(inventoryId, inventoryIds),
  );
  const drawn = (aggregate: typeof min) =>
    sql`${tx
      .select({ value: aggregate(draws.quantityPerUnit) })
      .from(draws)
      .where(eq(draws.inventoryId, inventoryTable.id))}`;
  const selling = exists(
    tx
      .select({ id: draws.variantId })
      .from(draws)
      .innerJoin(productTable, eq(productTable.id, draws.productId))
      .where(
        and(
          eq(draws.inventoryId, inventoryTable.id),
          eq(productTable.status, "PUBLISHED"),
        ),
      ),
  );
  await tx
    .update(inventoryTable)
    .set({ minPerUnit: drawn(min), maxPerUnit: drawn(max), selling })
    .where(inventoryIds && inArray(inventoryTable.id, inventoryIds));
}

export interface StockMove {
  after: number;
  before: number;
  id: string;
  lowStockAt: number;
  lowStockBefore?: number;
  productId: string | null;
}

export const crossedConsumers = async (
  tx: Pick<Tx, "select" | "selectDistinct">,
  moves: Pick<StockMove, "id" | "before" | "after">[],
) => {
  const moved = moves.filter(({ before, after }) => before !== after);
  if (!moved.length) {
    return [];
  }
  const draws = drawsOf(tx, ({ inventoryId }) =>
    inArray(
      inventoryId,
      moved.map(({ id }) => id),
    ),
  );
  const consumers = await tx
    .selectDistinct({ productId: draws.productId })
    .from(draws)
    .where(
      or(
        ...moved.map(({ id, before, after }) =>
          and(
            eq(draws.inventoryId, id),
            gt(draws.quantityPerUnit, Math.min(before, after)),
            lte(draws.quantityPerUnit, Math.max(before, after)),
          ),
        ),
      ),
    );
  return consumers.map((consumer) => consumer.productId);
};

export const lowCrossed = (moves: StockMove[]) =>
  moves.flatMap(
    ({ id, before, after, lowStockAt, lowStockBefore = lowStockAt }) =>
      before <= lowStockBefore === after <= lowStockAt ? [] : [id],
  );

export const lowReaders = async (
  tx: Pick<Tx, "select" | "selectDistinct">,
  inventoryIds: string[],
) => {
  if (!inventoryIds.length) {
    return [];
  }
  const draws = drawsOf(tx, ({ inventoryId }) =>
    inArray(inventoryId, inventoryIds),
  );
  const readers = await tx
    .selectDistinct({ productId: draws.productId })
    .from(draws)
    .where(sql`${draws.owned}`);
  return readers.map((reader) => reader.productId);
};

export async function refreshMoved(
  tx: Pick<Tx, "select" | "selectDistinct" | "insert">,
  moves: StockMove[],
) {
  const crossed = await crossedConsumers(tx, moves);
  const lowered = await lowReaders(tx, lowCrossed(moves));
  const owners = moves.flatMap(({ productId }) => productId ?? []);
  const shown = await refreshListing(tx, [
    ...new Set([...owners, ...crossed, ...lowered]),
  ]);
  return {
    stale: [
      ...(shown.length ? [tag.products] : []),
      ...new Set([...crossed, ...lowered, ...shown].map(tag.product)),
    ],
  };
}
