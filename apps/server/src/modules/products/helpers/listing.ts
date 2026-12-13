import { tag } from "@rechop/server/lib/cdn";
import type { Tx } from "@rechop/server/lib/db";
import { anyOf, pgArray, rowColumn } from "@rechop/server/lib/db";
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
  not,
  or,
  sql,
} from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  inventoryTable,
  priceListListingTable,
  priceTable,
  productListingTable,
  productTable,
  productVariantTable,
  shelfStockTable,
  stockPoolTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import type * as InventoryModel from "../../inventories/model";
import { leftIn } from "../../locations/helpers/queries";
import { LISTED, PRICE_LISTED } from "../constants";
import {
  choiceDraws,
  crossedChoicePacks,
  lowFlipped,
  packStats,
  stockUses,
} from "./choice";
import { fillChoices } from "./fill";

export const available = sql<number>`${inventoryTable.onHand} - ${inventoryTable.reserved}`;
export const stockRatio = sql`(${available})::float8 / greatest(${inventoryTable.lowStockAt}, 1)`;

const excluded = (key: (typeof LISTED)[number]) =>
  rowColumn("excluded", productListingTable[key]);
const differs = (key: (typeof LISTED)[number]) =>
  sql`${rowColumn("old", productListingTable[key])} is distinct from ${rowColumn("new", productListingTable[key])}`;
const pricedExcluded = (key: (typeof PRICE_LISTED)[number]) =>
  rowColumn("excluded", priceListListingTable[key]);

export async function refreshListing(
  tx: Pick<
    Tx,
    "$with" | "with" | "select" | "selectDistinct" | "insert" | "delete"
  >,
  productIds?: string[],
) {
  if (productIds?.length === 0) {
    return [];
  }
  const among = (column: SQLWrapper) => productIds && anyOf(column, productIds);
  const locked = await tx
    .select({ kind: productTable.kind })
    .from(productTable)
    .where(among(productTable.id))
    .orderBy(asc(productTable.id))
    .for("no key update");
  const { quantityPerUnit } = variantInventoryTable;
  const { lowStockAt, dimension } = inventoryTable;
  const draws = locked.some(({ kind }) => kind === "BUNDLE")
    ? await choiceDraws(tx, among)
    : [];
  const packs = packStats(tx, among, fillChoices(draws));
  const choice = sql`coalesce(bool_or(${packs.choice}), false)`;
  const ready = alias(inventoryTable, "ready");
  const readyLeft = sql`max(${ready.onHand} - ${ready.reserved})`;
  const variants = tx
    .select({
      variantId: productVariantTable.id,
      productId: productVariantTable.productId,
      surcharge: sql<number>`coalesce(max(${packs.surcharge}), 0)`.as(
        "surcharge",
      ),
      alone: sql<boolean>`not ${productVariantTable.bundleOnly}`.as("alone"),
      sellable:
        sql<boolean>`case when ${choice} then bool_and(${packs.sellable}) else coalesce(bool_and(${available} >= ${quantityPerUnit}), true) or coalesce(${readyLeft} >= 1, false) end`.as(
          "sellable",
        ),
      low: sql<boolean>`case when ${choice} then bool_or(${packs.low}) else coalesce(bool_or(${available} <= ${lowStockAt}) filter (where ${inventoryTable.productId} = ${productVariantTable.productId} or ${productTable.kind} = 'BUNDLE'), false) and coalesce(${readyLeft} <= max(${ready.lowStockAt}), true) end`.as(
        "low",
      ),
    })
    .from(productVariantTable)
    .innerJoin(
      productTable,
      and(
        eq(productTable.id, productVariantTable.productId),
        among(productTable.id),
      ),
    )
    .leftJoin(
      variantInventoryTable,
      and(
        eq(variantInventoryTable.variantId, productVariantTable.id),
        among(variantInventoryTable.productId),
      ),
    )
    .leftJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .leftJoin(packs, eq(packs.variantId, productVariantTable.id))
    .leftJoin(ready, eq(ready.id, productVariantTable.readyStockId))
    .where(among(productVariantTable.productId))
    .groupBy(productVariantTable.id)
    .as("variants");
  const alone = sql`filter (where ${variants.alone})`;
  const state = (scope = sql``) =>
    sql`case when not bool_or(${variants.sellable}) ${scope} then 'out'
        when bool_or(not ${variants.sellable} or ${variants.low}) ${scope} then 'low'
        else 'in' end`;
  const offers = tx
    .select({
      priceListId: sql<string>`${priceTable.priceListId}`.as(
        "offerPriceListId",
      ),
      productId: sql<string>`${variants.productId}`.as("offerProductId"),
      organizationId: sql<string>`min(${priceTable.organizationId})`.as(
        "offerOrganizationId",
      ),
      variantCount: sql<number>`count(*) ${alone}`.as("offerVariantCount"),
      priceMin:
        sql<number>`min(${priceTable.amount} + ${variants.surcharge}) ${alone}`.as(
          "offerPriceMin",
        ),
      priceMax:
        sql<number>`max(${priceTable.amount} + ${variants.surcharge}) ${alone}`.as(
          "offerPriceMax",
        ),
    })
    .from(variants)
    .innerJoin(priceTable, eq(priceTable.variantId, variants.variantId))
    .groupBy(priceTable.priceListId, variants.productId)
    .having(sql`count(*) ${alone} > 0`)
    .as("offers");
  const offered = await tx
    .insert(priceListListingTable)
    .select(
      tx
        .select({
          priceListId: sql`${offers.priceListId}`.as("priceListId"),
          productId: sql`${offers.productId}`.as("productId"),
          organizationId: sql`${offers.organizationId}`.as("organizationId"),
          variantCount: sql`${offers.variantCount}`.as("variantCount"),
          priceMin: sql`${offers.priceMin}`.as("priceMin"),
          priceMax: sql`${offers.priceMax}`.as("priceMax"),
        })
        .from(offers),
    )
    .onConflictDoUpdate({
      target: [
        priceListListingTable.priceListId,
        priceListListingTable.productId,
      ],
      set: Object.fromEntries(
        PRICE_LISTED.map((key) => [key, pricedExcluded(key)]),
      ),
      setWhere: sql`(${sql.join(
        PRICE_LISTED.map((key) => priceListListingTable[key]),
        sql`, `,
      )}) is distinct from (${sql.join(PRICE_LISTED.map(pricedExcluded), sql`, `)})`,
    })
    .returning({ productId: priceListListingTable.productId });
  const unsold = await tx
    .delete(priceListListingTable)
    .where(
      and(
        among(priceListListingTable.productId),
        not(
          exists(
            tx
              .select({ id: priceTable.variantId })
              .from(priceTable)
              .innerJoin(
                productVariantTable,
                eq(productVariantTable.id, priceTable.variantId),
              )
              .where(
                and(
                  eq(priceTable.priceListId, priceListListingTable.priceListId),
                  eq(
                    productVariantTable.productId,
                    priceListListingTable.productId,
                  ),
                  not(productVariantTable.bundleOnly),
                ),
              ),
          ),
        ),
      ),
    )
    .returning({ productId: priceListListingTable.productId });
  const stocked = await refreshShelfStock(tx, {
    among,
    packs,
    packed: locked.some(({ kind }) => kind === "BUNDLE"),
    state,
  });
  const sales = tx
    .select({
      productId: variants.productId,
      stockState:
        sql<InventoryModel.stockState>`(case when bool_or(${variants.alone}) then ${state(alone)} else ${state()} end)::"StockState"`.as(
          "salesStockState",
        ),
      variantCount: sql<number>`count(*) ${alone}`.as("salesVariantCount"),
    })
    .from(variants)
    .groupBy(variants.productId)
    .as("sales");
  const drawn = tx
    .selectDistinct({
      productId: variantInventoryTable.productId,
      inventoryId: variantInventoryTable.inventoryId,
    })
    .from(variantInventoryTable)
    .where(among(variantInventoryTable.productId))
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
      shown: sql<boolean>`${differs("stockState")}`,
    });
  return [
    ...new Set([
      ...offered.map(({ productId }) => productId),
      ...unsold.map(({ productId }) => productId),
      ...stocked,
      ...listed.flatMap(({ productId, shown }) => (shown ? [productId] : [])),
    ]),
  ];
}

const shelfExcluded = rowColumn("excluded", shelfStockTable.stockState);

async function refreshShelfStock(
  tx: Pick<
    Tx,
    "$with" | "with" | "select" | "selectDistinct" | "insert" | "delete"
  >,
  {
    among,
    packs,
    packed,
    state,
  }: {
    among: (column: SQLWrapper) => SQL | undefined;
    packed: boolean;
    packs: ReturnType<typeof packStats>;
    state: (scope?: SQL) => SQL;
  },
) {
  const pools = packed
    ? await tx
        .select({
          id: stockPoolTable.id,
          organizationId: stockPoolTable.organizationId,
        })
        .from(stockPoolTable)
    : [];
  const unsellable: [string, string][] = [];
  const lowPacks: [string, string][] = [];
  for (const pool of pools) {
    // biome-ignore lint/performance/noAwaitInLoops: one transaction runs one statement at a time
    const fills = fillChoices(await choiceDraws(tx, among, pool));
    for (const [variantId, fill] of fills) {
      if (!fill.sellable) {
        unsellable.push([pool.id, variantId]);
      }
      if (fill.low) {
        lowPacks.push([pool.id, variantId]);
      }
    }
  }
  const flagged = (pairs: [string, string][]) =>
    pairs.length
      ? sql`(${stockPoolTable.id}, ${productVariantTable.id}) in (select * from unnest(${pgArray(pairs.map(([poolId]) => poolId))}::uuid[], ${pgArray(pairs.map(([, variantId]) => variantId))}::uuid[]))`
      : sql`false`;
  const { quantityPerUnit } = variantInventoryTable;
  const ready = alias(inventoryTable, "poolReady");
  const left = leftIn(stockPoolTable.id, inventoryTable.id);
  const readyLeft = sql`max(case when ${ready.id} is not null then ${leftIn(stockPoolTable.id, ready.id)} end)`;
  const choice = sql`coalesce(bool_or(${packs.choice}), false)`;
  const variants = tx
    .select({
      stockPoolId: sql<string>`${stockPoolTable.id}`.as("pooledPoolId"),
      variantId: sql<string>`${productVariantTable.id}`.as("pooledVariantId"),
      productId: sql<string>`${productVariantTable.productId}`.as(
        "pooledProductId",
      ),
      alone: sql<boolean>`not ${productVariantTable.bundleOnly}`.as(
        "pooledAlone",
      ),
      sellable:
        sql<boolean>`case when ${choice} then not ${flagged(unsellable)} else coalesce(bool_and(${left} >= ${quantityPerUnit}), true) or coalesce(${readyLeft} >= 1, false) end`.as(
          "sellable",
        ),
      low: sql<boolean>`case when ${choice} then ${flagged(lowPacks)} else coalesce(bool_or(${left} <= ${inventoryTable.lowStockAt}) filter (where ${inventoryTable.productId} = ${productVariantTable.productId} or ${productTable.kind} = 'BUNDLE'), false) and coalesce(${readyLeft} <= max(${ready.lowStockAt}), true) end`.as(
        "low",
      ),
    })
    .from(productVariantTable)
    .innerJoin(
      productTable,
      and(
        eq(productTable.id, productVariantTable.productId),
        among(productTable.id),
      ),
    )
    .innerJoin(
      stockPoolTable,
      eq(stockPoolTable.organizationId, productTable.organizationId),
    )
    .leftJoin(
      variantInventoryTable,
      and(
        eq(variantInventoryTable.variantId, productVariantTable.id),
        among(variantInventoryTable.productId),
      ),
    )
    .leftJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .leftJoin(packs, eq(packs.variantId, productVariantTable.id))
    .leftJoin(ready, eq(ready.id, productVariantTable.readyStockId))
    .where(among(productVariantTable.productId))
    .groupBy(productVariantTable.id, stockPoolTable.id)
    .as("variants");
  const alone = sql`filter (where ${variants.alone})`;
  const shelf = (name: string) =>
    tx
      .select({
        priceListId: sql<string>`${priceTable.priceListId}`.as("priceListId"),
        stockPoolId: sql<string>`${variants.stockPoolId}`.as("stockPoolId"),
        productId: sql<string>`${variants.productId}`.as("productId"),
        organizationId: sql<string>`min(${priceTable.organizationId})`.as(
          "organizationId",
        ),
        stockState:
          sql<InventoryModel.stockState>`(${state(alone)})::"StockState"`.as(
            "stockState",
          ),
      })
      .from(variants)
      .innerJoin(priceTable, eq(priceTable.variantId, variants.variantId))
      .groupBy(priceTable.priceListId, variants.stockPoolId, variants.productId)
      .having(sql`count(*) ${alone} > 0 and (${state(alone)}) <> 'out'`)
      .as(name);
  const stocked = await tx
    .insert(shelfStockTable)
    .select(tx.select().from(shelf("shelf")))
    .onConflictDoUpdate({
      target: [
        shelfStockTable.priceListId,
        shelfStockTable.stockPoolId,
        shelfStockTable.productId,
      ],
      set: { stockState: shelfExcluded },
      setWhere: sql`${shelfStockTable.stockState} is distinct from ${shelfExcluded}`,
    })
    .returning({ productId: shelfStockTable.productId });
  const kept = shelf("kept");
  const emptied = await tx
    .delete(shelfStockTable)
    .where(
      and(
        among(shelfStockTable.productId),
        not(
          exists(
            tx
              .select({ productId: kept.productId })
              .from(kept)
              .where(
                and(
                  eq(kept.priceListId, shelfStockTable.priceListId),
                  eq(kept.stockPoolId, shelfStockTable.stockPoolId),
                  eq(kept.productId, shelfStockTable.productId),
                ),
              ),
          ),
        ),
      ),
    )
    .returning({ productId: shelfStockTable.productId });
  return [...stocked, ...emptied].map(({ productId }) => productId);
}

export async function refreshPerUnit(
  tx: Pick<Tx, "select" | "update">,
  inventoryIds?: string[],
) {
  if (inventoryIds?.length === 0) {
    return;
  }
  const stock = alias(inventoryTable, "stock");
  const uses = stockUses(tx, inventoryIds);
  const drawn = tx
    .select({
      id: stock.id,
      least: min(uses.least).as("drawnLeast"),
      most: max(uses.most).as("drawnMost"),
      selling:
        sql<boolean>`coalesce(bool_or(${eq(productTable.status, "PUBLISHED")}), false)`.as(
          "drawnSelling",
        ),
    })
    .from(stock)
    .leftJoin(uses, eq(uses.inventoryId, stock.id))
    .leftJoin(productTable, eq(productTable.id, uses.productId))
    .where(inventoryIds && inArray(stock.id, inventoryIds))
    .groupBy(stock.id)
    .as("drawn");
  await tx
    .update(inventoryTable)
    .set({
      minPerUnit: sql`${drawn.least}`,
      maxPerUnit: sql`${drawn.most}`,
      selling: sql`${drawn.selling}`,
    })
    .from(drawn)
    .where(eq(inventoryTable.id, drawn.id));
}

export interface StockMove {
  after: number;
  before: number;
  id: string;
  lowStockAt: number;
  lowStockBefore?: number;
  productId: string | null;
  scope?: string;
}

export const crossedConsumers = async (
  tx: Pick<Tx, "selectDistinct">,
  moves: (Pick<StockMove, "id" | "before" | "after"> &
    Partial<Pick<StockMove, "lowStockAt" | "lowStockBefore">>)[],
) => {
  const { inventoryId, quantityPerUnit, productId } = variantInventoryTable;
  const crossing = moves
    .filter(({ before, after }) => before !== after)
    .map(({ id, before, after }) =>
      and(
        eq(inventoryId, id),
        gt(quantityPerUnit, Math.min(before, after)),
        lte(quantityPerUnit, Math.max(before, after)),
      ),
    );
  const lowered = moves.flatMap(({ lowStockAt, ...move }) =>
    lowStockAt !== undefined && lowFlipped({ ...move, lowStockAt })
      ? [move.id]
      : [],
  );
  const choices = await crossedChoicePacks(tx, moves);
  const emptied = moves.flatMap(({ id, before, after }) =>
    Math.min(before, after) < 1 && Math.max(before, after) >= 1 ? [id] : [],
  );
  const ready = emptied.length
    ? await tx
        .selectDistinct({ productId: productVariantTable.productId })
        .from(productVariantTable)
        .where(inArray(productVariantTable.readyStockId, emptied))
    : [];
  const rows =
    crossing.length || lowered.length
      ? await tx
          .selectDistinct({ productId })
          .from(variantInventoryTable)
          .innerJoin(productTable, eq(productTable.id, productId))
          .where(
            or(
              ...crossing,
              lowered.length
                ? and(
                    inArray(inventoryId, lowered),
                    eq(productTable.kind, "BUNDLE"),
                  )
                : undefined,
            ),
          )
      : [];
  const consumers = [...rows, ...ready].map((row) => row.productId);
  return {
    refresh: [...new Set([...consumers, ...choices.refresh])],
    purge: [...new Set([...consumers, ...choices.purge])],
  };
};

export async function crossedLayers(
  tx: Pick<Tx, "selectDistinct">,
  moves: (Parameters<typeof crossedConsumers>[1][number] &
    Pick<StockMove, "scope">)[],
) {
  const crossed = { refresh: [] as string[], purge: [] as string[] };
  for (const layer of Map.groupBy(moves, ({ scope }) => scope).values()) {
    // biome-ignore lint/performance/noAwaitInLoops: one transaction runs one statement at a time
    const { refresh, purge } = await crossedConsumers(tx, layer);
    crossed.refresh.push(...refresh);
    crossed.purge.push(...purge);
  }
  return {
    refresh: [...new Set(crossed.refresh)],
    purge: [...new Set(crossed.purge)],
  };
}

export async function refreshMoved(
  tx: Pick<
    Tx,
    | "$with"
    | "with"
    | "select"
    | "selectDistinct"
    | "insert"
    | "delete"
    | "execute"
  >,
  moves: StockMove[],
  organizationId: string,
) {
  const crossed = await crossedLayers(tx, moves);
  const owners = moves.flatMap(({ productId }) => productId ?? []);
  const shown = await refreshListing(tx, [
    ...new Set([...owners, ...crossed.refresh]),
  ]);
  const lowered = moves.flatMap((move) =>
    move.productId && lowFlipped(move) ? [move.productId] : [],
  );
  return {
    stale: [
      ...(shown.length ? [tag.products(organizationId)] : []),
      ...new Set([...crossed.purge, ...lowered, ...shown].map(tag.product)),
    ],
  };
}
