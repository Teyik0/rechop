import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import {
  and,
  asc,
  count,
  eq,
  exists,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { alias, union, unionAll } from "drizzle-orm/pg-core";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  collectionProductTable,
  collectionTable,
  inventoryTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { NO_STOCK_LIMIT } from "../constants";
import type { StockMove } from "./listing";

type Among = (column: SQLWrapper) => SQL | undefined;

const available = sql`${inventoryTable.onHand} - ${inventoryTable.reserved}`;

export const lowFlipped = ({
  before,
  after,
  lowStockAt,
  lowStockBefore = lowStockAt,
}: Pick<StockMove, "before" | "after" | "lowStockAt" | "lowStockBefore">) =>
  before <= lowStockBefore !== after <= lowStockAt;

const choiceSlot = alias(bundleSlotTable, "choiceSlot");
const choiceOption = alias(bundleSlotOptionTable, "choiceOption");

const choiceShape = sql`${count()} > 1 or bool_or(${choiceOption.collectionId} is not null)`;

const isChoice = (bundleVariantId: SQLWrapper) =>
  exists(
    db
      .select({ id: choiceSlot.id })
      .from(choiceSlot)
      .innerJoin(choiceOption, eq(choiceOption.slotId, choiceSlot.id))
      .where(eq(choiceSlot.bundleVariantId, bundleVariantId))
      .groupBy(choiceSlot.id)
      .having(choiceShape),
  );

const pickable = (collectionId: SQLWrapper) => {
  const member = alias(productTable, "pickable");
  return or(
    isNull(collectionId),
    exists(
      db
        .select({ id: member.id })
        .from(collectionProductTable)
        .innerJoin(
          member,
          and(
            eq(member.id, collectionProductTable.productId),
            eq(member.status, "PUBLISHED"),
            eq(member.kind, "SINGLE"),
          ),
        )
        .where(eq(collectionProductTable.collectionId, collectionId)),
    ),
  );
};

export function packStats(
  tx: Pick<Tx, "select">,
  among: Among,
  name = "packs",
) {
  const member = alias(productTable, "member");
  const { componentVariantId, inventoryId, collectionId } =
    bundleSlotOptionTable;
  const inPacks = and(
    eq(bundleSlotOptionTable.slotId, bundleSlotTable.id),
    among(bundleSlotTable.bundleProductId),
  );
  const slotColumns = {
    slotId: sql<string>`${bundleSlotTable.id}`.as("sourceSlotId"),
    bundleVariantId: sql<string>`${bundleSlotTable.bundleVariantId}`.as(
      "sourceBundleVariantId",
    ),
    quantity: sql<number>`${bundleSlotTable.quantity}`.as("sourceQuantity"),
  };
  const sources = union(
    tx
      .select({
        ...slotColumns,
        variantId: sql<string | null>`${componentVariantId}`.as("variantId"),
        inventoryId: sql<string | null>`${inventoryId}`.as("inventoryId"),
      })
      .from(bundleSlotTable)
      .innerJoin(bundleSlotOptionTable, inPacks)
      .where(isNull(collectionId)),
    tx
      .select({
        ...slotColumns,
        variantId: sql<string | null>`${productVariantTable.id}`.as(
          "variantId",
        ),
        inventoryId: sql<string | null>`null::uuid`.as("inventoryId"),
      })
      .from(bundleSlotTable)
      .innerJoin(bundleSlotOptionTable, inPacks)
      .innerJoin(
        collectionProductTable,
        eq(collectionProductTable.collectionId, collectionId),
      )
      .innerJoin(
        member,
        and(
          eq(member.id, collectionProductTable.productId),
          eq(member.status, "PUBLISHED"),
          eq(member.kind, "SINGLE"),
        ),
      )
      .innerJoin(
        productVariantTable,
        eq(productVariantTable.productId, member.id),
      ),
  ).as("sources");
  const stockId = sql`coalesce(${variantInventoryTable.inventoryId}, ${sources.inventoryId})`;
  const draws = tx
    .select({
      slotId: sources.slotId,
      bundleVariantId: sources.bundleVariantId,
      quantity: sources.quantity,
      source:
        sql<string>`${sources.slotId}::text || ':' || coalesce(${sources.variantId}::text, '-') || ':' || coalesce(${sources.inventoryId}::text, '-')`.as(
          "drawSource",
        ),
      stockId: sql<string | null>`${stockId}`.as("drawStockId"),
      perUnit:
        sql<number>`coalesce(${variantInventoryTable.quantityPerUnit}, 1)`.as(
          "drawPerUnit",
        ),
      left: sql<number>`${available}`.as("drawLeft"),
      low: sql<boolean>`${available} <= ${inventoryTable.lowStockAt}`.as(
        "drawLow",
      ),
    })
    .from(sources)
    .leftJoin(
      variantInventoryTable,
      eq(variantInventoryTable.variantId, sources.variantId),
    )
    .leftJoin(inventoryTable, eq(inventoryTable.id, stockId))
    .as("draws");
  const pressure = tx
    .select({
      bundleVariantId: draws.bundleVariantId,
      stockId: draws.stockId,
      contested:
        sql<boolean>`count(distinct ${draws.source}) > 1 and min(${draws.left}) < sum(${draws.quantity}::bigint * ${draws.perUnit})`.as(
          "contested",
        ),
      spread: sql<boolean>`count(distinct ${draws.slotId}) > 1`.as("spread"),
    })
    .from(draws)
    .where(sql`${draws.stockId} is not null`)
    .groupBy(draws.bundleVariantId, draws.stockId)
    .as("pressure");
  const units = sql`coalesce(min(${draws.left} / ${draws.perUnit}), ${NO_STOCK_LIMIT}::bigint)`;
  const perSource = tx
    .select({
      slotId: draws.slotId,
      quantity: draws.quantity,
      units: sql<number>`${units}`.as("units"),
      high: sql<number>`case when bool_or(${draws.low}) then 0 else ${units} end`.as(
        "high",
      ),
      kind: sql<string>`case when bool_or(${pressure.contested} and ${pressure.spread}) then 'blocked' when bool_or(${pressure.contested}) then 'shared' else 'own' end`.as(
        "sourceKind",
      ),
    })
    .from(draws)
    .leftJoin(
      pressure,
      and(
        eq(pressure.bundleVariantId, draws.bundleVariantId),
        eq(pressure.stockId, draws.stockId),
      ),
    )
    .groupBy(draws.slotId, draws.quantity, draws.source)
    .as("perSource");
  const counted = (column: SQLWrapper) =>
    sql`coalesce(sum(least(${column}, ${perSource.quantity})) filter (where ${perSource.kind} = 'own'), 0) + coalesce(max(${column}) filter (where ${perSource.kind} = 'shared'), 0)`;
  const perSlot = tx
    .select({
      slotId: perSource.slotId,
      units: sql`${counted(perSource.units)}`.as("slotUnits"),
      high: sql`${counted(perSource.high)}`.as("slotHigh"),
    })
    .from(perSource)
    .groupBy(perSource.slotId)
    .as("perSlot");
  const shapes = tx
    .select({
      id: bundleSlotTable.id,
      variantId: bundleSlotTable.bundleVariantId,
      quantity: bundleSlotTable.quantity,
      choice: sql`count(*) > 1 or bool_or(${collectionId} is not null)`.as(
        "slotChoice",
      ),
      surcharge:
        sql`${bundleSlotTable.quantity} * coalesce(min(case when ${pickable(collectionId)} then ${bundleSlotOptionTable.priceDelta} end), min(${bundleSlotOptionTable.priceDelta}))`.as(
          "slotSurcharge",
        ),
    })
    .from(bundleSlotTable)
    .innerJoin(bundleSlotOptionTable, inPacks)
    .groupBy(bundleSlotTable.id)
    .as("shapes");
  return tx
    .select({
      variantId: shapes.variantId,
      choice: sql<boolean>`bool_or(${shapes.choice})`.as(`${name}Choice`),
      sellable:
        sql<boolean>`bool_and(coalesce(${perSlot.units}, 0) >= ${shapes.quantity})`.as(
          `${name}Sellable`,
        ),
      low: sql<boolean>`bool_or(coalesce(${perSlot.high}, 0) < ${shapes.quantity})`.as(
        `${name}Low`,
      ),
      surcharge: sql<number>`sum(${shapes.surcharge})::int`.as(
        `${name}Surcharge`,
      ),
    })
    .from(shapes)
    .leftJoin(perSlot, eq(perSlot.slotId, shapes.id))
    .groupBy(shapes.variantId)
    .as(name);
}

export async function choiceVariants(
  tx: Pick<Tx, "selectDistinct">,
  bundleVariantIds: string[],
) {
  if (!bundleVariantIds.length) {
    return [];
  }
  const rows = await tx
    .selectDistinct({ id: choiceSlot.bundleVariantId })
    .from(choiceSlot)
    .innerJoin(choiceOption, eq(choiceOption.slotId, choiceSlot.id))
    .where(inArray(choiceSlot.bundleVariantId, bundleVariantIds))
    .groupBy(choiceSlot.id)
    .having(choiceShape);
  return rows.map((row) => row.id);
}

export async function collectionPacks(
  tx: Pick<Tx, "selectDistinct">,
  {
    productIds = [],
    collectionIds = [],
  }: { productIds?: string[]; collectionIds?: string[] },
) {
  if (!(productIds.length || collectionIds.length)) {
    return [];
  }
  const { collectionId } = bundleSlotOptionTable;
  const rows = await tx
    .selectDistinct({ id: bundleSlotTable.bundleProductId })
    .from(bundleSlotOptionTable)
    .innerJoin(
      bundleSlotTable,
      eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
    )
    .where(
      or(
        collectionIds.length ? inArray(collectionId, collectionIds) : undefined,
        productIds.length
          ? sql`${collectionId} = any(array(${tx
              .selectDistinct({ id: collectionProductTable.collectionId })
              .from(collectionProductTable)
              .where(inArray(collectionProductTable.productId, productIds))}))`
          : undefined,
      ),
    )
    .orderBy(asc(bundleSlotTable.bundleProductId));
  return rows.map((row) => row.id);
}

export const newPacks = (found: string[], locked: string[]) =>
  found.some((id) => !locked.includes(id));

export async function lockCollections(
  tx: Pick<Tx, "select">,
  collectionIds: string[],
  mode: "share" | "update",
) {
  if (collectionIds.length) {
    await tx
      .select({ id: collectionTable.id })
      .from(collectionTable)
      .where(inArray(collectionTable.id, collectionIds))
      .orderBy(asc(collectionTable.id))
      .for(mode);
  }
}

export async function membersOf(
  tx: Pick<Tx, "selectDistinct">,
  collectionIds: string[],
) {
  if (!collectionIds.length) {
    return [];
  }
  const rows = await tx
    .selectDistinct({ id: collectionProductTable.productId })
    .from(collectionProductTable)
    .where(inArray(collectionProductTable.collectionId, collectionIds))
    .orderBy(asc(collectionProductTable.productId));
  return rows.map((row) => row.id);
}

export async function stockOfProducts(
  tx: Pick<Tx, "selectDistinct">,
  productIds: string[],
) {
  if (!productIds.length) {
    return [];
  }
  const rows = await tx
    .selectDistinct({ id: variantInventoryTable.inventoryId })
    .from(variantInventoryTable)
    .where(inArray(variantInventoryTable.productId, productIds));
  return rows.map((row) => row.id);
}

type Move = Pick<StockMove, "id" | "before" | "after"> &
  Partial<Pick<StockMove, "lowStockAt" | "lowStockBefore">>;

export async function crossedChoicePacks(
  tx: Pick<Tx, "selectDistinct">,
  moves: Move[],
) {
  const changed = moves.flatMap(({ lowStockAt, ...move }) => {
    const flipped =
      lowStockAt !== undefined && lowFlipped({ ...move, lowStockAt });
    return flipped || move.before !== move.after ? [{ ...move, flipped }] : [];
  });
  if (!changed.length) {
    return { refresh: [], purge: [] };
  }
  const ids = changed.map(({ id }) => id);
  const { slotId, componentVariantId, inventoryId, collectionId } =
    bundleSlotOptionTable;
  const slotOf = eq(bundleSlotTable.id, slotId);
  const drawn = (
    stock: SQLWrapper,
    perUnit: SQLWrapper,
    source: SQLWrapper,
  ) => ({
    packId: bundleSlotTable.bundleProductId,
    bundleVariantId: bundleSlotTable.bundleVariantId,
    slotId: bundleSlotTable.id,
    quantity: bundleSlotTable.quantity,
    source: sql<string>`${source}`.as("source"),
    stockId: sql<string>`${stock}`.as("stockId"),
    perUnit: sql<number>`${perUnit}`.mapWith(Number).as("perUnit"),
  });
  const rows = await unionAll(
    tx
      .selectDistinct(drawn(inventoryId, sql`1`, inventoryId))
      .from(bundleSlotOptionTable)
      .innerJoin(bundleSlotTable, slotOf)
      .where(
        and(
          inArray(inventoryId, ids),
          isChoice(bundleSlotTable.bundleVariantId),
        ),
      ),
    tx
      .selectDistinct(
        drawn(
          variantInventoryTable.inventoryId,
          variantInventoryTable.quantityPerUnit,
          variantInventoryTable.variantId,
        ),
      )
      .from(variantInventoryTable)
      .innerJoin(
        bundleSlotOptionTable,
        eq(componentVariantId, variantInventoryTable.variantId),
      )
      .innerJoin(bundleSlotTable, slotOf)
      .where(
        and(
          inArray(variantInventoryTable.inventoryId, ids),
          isChoice(bundleSlotTable.bundleVariantId),
        ),
      ),
    tx
      .selectDistinct(
        drawn(
          variantInventoryTable.inventoryId,
          variantInventoryTable.quantityPerUnit,
          variantInventoryTable.variantId,
        ),
      )
      .from(variantInventoryTable)
      .innerJoin(
        collectionProductTable,
        eq(collectionProductTable.productId, variantInventoryTable.productId),
      )
      .innerJoin(
        bundleSlotOptionTable,
        eq(collectionId, collectionProductTable.collectionId),
      )
      .innerJoin(bundleSlotTable, slotOf)
      .where(inArray(variantInventoryTable.inventoryId, ids)),
  );
  const demand = new Map<string, number>();
  for (const row of rows) {
    const key = `${row.bundleVariantId}/${row.stockId}`;
    demand.set(key, (demand.get(key) ?? 0) + row.quantity * row.perUnit);
  }
  const moveOf = new Map(changed.map((move) => [move.id, move]));
  const refresh = new Set<string>();
  const purge = new Set<string>();
  for (const row of rows) {
    const move = moveOf.get(row.stockId);
    if (!move) {
      continue;
    }
    const least = Math.min(move.before, move.after);
    const most = Math.max(move.before, move.after);
    if (
      move.flipped ||
      least < (demand.get(`${row.bundleVariantId}/${row.stockId}`) ?? 0)
    ) {
      refresh.add(row.packId);
    }
    if (move.flipped || (row.perUnit > least && row.perUnit <= most)) {
      purge.add(row.packId);
    }
  }
  return { refresh: [...refresh], purge: [...purge] };
}
