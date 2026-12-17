import type { Tx } from "@rechop/server/lib/db";
import { pgArray } from "@rechop/server/lib/db";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { and, eq, not, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  inventoryTable,
  priceTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { leftIn } from "../../locations/helpers/queries";
import type { StorePricing } from "../../price-lists/model";
import type { packStats } from "./choice";
import type { ChoiceFill } from "./fill";

type Among = (column: SQLWrapper) => SQL | undefined;
type Stock = Record<"id" | "onHand" | "reserved", SQLWrapper>;

export type ShelfKey = Pick<StorePricing, "priceListId" | "stockPoolId">;

export interface ShelfFills {
  fills: Map<string, Map<string, ChoiceFill>>;
  shelves: ShelfKey[];
}

export const ratioOf = (left: SQLWrapper) =>
  sql`(${left})::float8 / greatest(${inventoryTable.lowStockAt}, 1)`;

const poolId = sql<string>`shelves.pool`;
const listId = sql<string>`shelves.list`;
const shelfRows = (shelves: ShelfKey[]) =>
  sql`unnest(${pgArray(shelves.map(({ stockPoolId }) => stockPoolId))}::uuid[], ${pgArray(shelves.map(({ priceListId }) => priceListId))}::uuid[]) as shelves(pool, list)`;

const filledIn = (
  { fills }: ShelfFills,
  pick: (fill: ChoiceFill) => boolean,
) => {
  const picked = [...fills].flatMap(([pool, packs]) =>
    [...packs].flatMap(([variantId, fill]) =>
      pick(fill) ? [{ pool, variantId }] : [],
    ),
  );
  return sql`(${poolId}, ${productVariantTable.id}) in (select * from unnest(${pgArray(picked.map(({ pool }) => pool))}::uuid[], ${pgArray(picked.map(({ variantId }) => variantId))}::uuid[]))`;
};

const leftInPool = ({ id }: Stock) =>
  sql`case when ${id} is not null then ${leftIn(poolId, id)} end`;
const stockLeft = (stock: Stock) => sql`${stock.onHand} - ${stock.reserved}`;

export function variantStates(
  tx: Pick<Tx, "select">,
  among: Among,
  packs: ReturnType<typeof packStats>,
  shelved?: ShelfFills,
) {
  const left = shelved ? leftInPool : stockLeft;
  const { quantityPerUnit } = variantInventoryTable;
  const { lowStockAt } = inventoryTable;
  const choice = sql`coalesce(bool_or(${packs.choice}), false)`;
  const ready = alias(inventoryTable, "ready");
  const readyLeft = sql`max(${left(ready)})`;
  const drawnLeft = left(inventoryTable);
  const filled = shelved
    ? {
        sellable: not(filledIn(shelved, ({ sellable }) => !sellable)),
        low: filledIn(shelved, ({ low }) => low),
      }
    : {
        sellable: sql`bool_and(${packs.sellable})`,
        low: sql`bool_or(${packs.low})`,
      };
  const variants = tx
    .select({
      stockPoolId: sql<string>`${shelved ? poolId : sql`null::uuid`}`.as(
        "variantPoolId",
      ),
      priceListId: sql<string>`${shelved ? listId : sql`null::uuid`}`.as(
        "variantListId",
      ),
      variantId: productVariantTable.id,
      productId: productVariantTable.productId,
      surcharge: sql<number>`coalesce(max(${packs.surcharge}), 0)`.as(
        "surcharge",
      ),
      alone: sql<boolean>`not ${productVariantTable.bundleOnly}`.as("alone"),
      sellable:
        sql<boolean>`case when ${choice} then ${filled.sellable} else coalesce(bool_and(${drawnLeft} >= ${quantityPerUnit}), true) or coalesce(${readyLeft} >= 1, false) end`.as(
          "sellable",
        ),
      low: sql<boolean>`case when ${choice} then ${filled.low} else coalesce(bool_or(${drawnLeft} <= ${lowStockAt}) filter (where ${inventoryTable.productId} = ${productVariantTable.productId} or ${productTable.kind} = 'BUNDLE'), false) and coalesce(${readyLeft} <= max(${ready.lowStockAt}), true) end`.as(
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
    .groupBy(productVariantTable.id, ...(shelved ? [poolId, listId] : []))
    .$dynamic();
  if (shelved) {
    variants
      .innerJoin(shelfRows(shelved.shelves), sql`true`)
      .innerJoin(
        priceTable,
        and(
          eq(priceTable.variantId, productVariantTable.id),
          eq(priceTable.priceListId, listId),
        ),
      );
  }
  return variants.as("variants");
}

export const shelfState = (
  variants: ReturnType<typeof variantStates>,
  scope = sql``,
) =>
  sql`case when not bool_or(${variants.sellable}) ${scope} then 'out'
        when bool_or(not ${variants.sellable} or ${variants.low}) ${scope} then 'low'
        else 'in' end`;
