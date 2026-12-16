import type { Tx } from "@rechop/server/lib/db";
import { anyOf } from "@rechop/server/lib/db";
import {
  and,
  asc,
  count,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { alias, QueryBuilder, union, unionAll } from "drizzle-orm/pg-core";

import {
  bundleOptionPriceTable,
  bundleSlotOptionTable,
  bundleSlotTable,
  collectionProductTable,
  collectionTable,
  inventoryTable,
  priceTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { leftIn } from "../../locations/helpers/queries";
import type { ChoiceDraw, ChoiceFill } from "./fill";
import type { StockMove } from "./listing";
import { drawsReady, readyStockId } from "./ready";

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

const choiceShape = (option: { collectionId: SQLWrapper }) =>
  sql`${count()} > 1 or bool_or(${option.collectionId} is not null)`;

const isChoice = (bundleVariantId: SQLWrapper) =>
  exists(
    new QueryBuilder()
      .select({ id: choiceSlot.id })
      .from(choiceSlot)
      .innerJoin(choiceOption, eq(choiceOption.slotId, choiceSlot.id))
      .where(eq(choiceSlot.bundleVariantId, bundleVariantId))
      .groupBy(choiceSlot.id)
      .having(choiceShape(choiceOption)),
  );

const pickable = (collectionId: SQLWrapper) => {
  const member = alias(productTable, "pickable");
  return or(
    isNull(collectionId),
    exists(
      new QueryBuilder()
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

export interface DrawPool {
  id: string;
}

function drawsOf(tx: Pick<Tx, "select">, among: Among, pool?: DrawPool) {
  const left = pool ? leftIn(pool.id, inventoryTable.id) : available;
  const member = alias(productTable, "member");
  const { componentVariantId, inventoryId, collectionId } =
    bundleSlotOptionTable;
  const inPacks = and(
    eq(bundleSlotOptionTable.slotId, bundleSlotTable.id),
    among(bundleSlotTable.bundleProductId),
    isChoice(bundleSlotTable.bundleVariantId),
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
  return tx
    .select({
      slotId: sources.slotId,
      bundleVariantId: sources.bundleVariantId,
      quantity: sources.quantity,
      source:
        sql<string>`coalesce(${sources.variantId}, ${sources.inventoryId})::text`.as(
          "drawSource",
        ),
      stockId: sql<string | null>`${stockId}`.as("drawStockId"),
      perUnit:
        sql<number>`coalesce(${variantInventoryTable.quantityPerUnit}, 1)`.as(
          "drawPerUnit",
        ),
      left: sql<number | null>`${left}`.as("drawLeft"),
      low: sql<boolean | null>`${left} <= ${inventoryTable.lowStockAt}`.as(
        "drawLow",
      ),
    })
    .from(sources)
    .leftJoin(
      variantInventoryTable,
      eq(variantInventoryTable.variantId, sources.variantId),
    )
    .leftJoin(inventoryTable, eq(inventoryTable.id, stockId));
}

export async function choiceDraws(
  tx: Pick<Tx, "$with" | "with" | "select" | "selectDistinct">,
  among: Among,
  pool?: DrawPool,
): Promise<ChoiceDraw[]> {
  const draws = tx.$with("draws").as(drawsOf(tx, among, pool));
  const demand = tx.$with("demand").as(
    tx
      .select({
        bundleVariantId: draws.bundleVariantId,
        stockId: sql<string>`${draws.stockId}`.as("demandStockId"),
        tight:
          sql<boolean>`min(${draws.left}) < sum(${draws.quantity}::bigint * ${draws.perUnit})`.as(
            "tight",
          ),
      })
      .from(draws)
      .where(sql`${draws.stockId} is not null`)
      .groupBy(draws.bundleVariantId, draws.stockId),
  );
  const settled = tx
    .select({ slotId: draws.slotId })
    .from(draws)
    .leftJoin(
      demand,
      and(
        eq(demand.bundleVariantId, draws.bundleVariantId),
        eq(demand.stockId, draws.stockId),
      ),
    )
    .groupBy(draws.slotId, draws.source)
    .having(
      sql`not bool_or(coalesce(${demand.tight}, false) or coalesce(${draws.low}, false))`,
    );
  const pressured = tx
    .selectDistinct({ id: bundleSlotTable.bundleVariantId })
    .from(bundleSlotTable)
    .where(
      and(
        among(bundleSlotTable.bundleProductId),
        isChoice(bundleSlotTable.bundleVariantId),
        sql`${bundleSlotTable.id} not in (${settled})`,
      ),
    );
  const rows = await tx
    .with(draws, demand)
    .select({
      bundleVariantId: bundleSlotTable.bundleVariantId,
      slotId: bundleSlotTable.id,
      quantity: bundleSlotTable.quantity,
      source: draws.source,
      stockId: draws.stockId,
      perUnit: sql<number | null>`${draws.perUnit}`.mapWith(Number),
      left: sql<number | null>`${draws.left}`.mapWith(Number),
      low: draws.low,
    })
    .from(bundleSlotTable)
    .leftJoin(draws, eq(draws.slotId, bundleSlotTable.id))
    .where(inArray(bundleSlotTable.bundleVariantId, pressured));
  return rows;
}

export function packStats(
  tx: Pick<Tx, "select">,
  among: Among,
  fills: Map<string, ChoiceFill>,
  name = "packs",
) {
  const inPacks = and(
    eq(bundleSlotOptionTable.slotId, bundleSlotTable.id),
    among(bundleSlotTable.bundleProductId),
  );
  const shapes = tx
    .select({
      id: bundleSlotTable.id,
      variantId: bundleSlotTable.bundleVariantId,
      choice: choiceShape(bundleSlotOptionTable).as("slotChoice"),
    })
    .from(bundleSlotTable)
    .innerJoin(bundleSlotOptionTable, inPacks)
    .groupBy(bundleSlotTable.id)
    .as("shapes");
  const listed = (pick: (fill: ChoiceFill) => boolean) =>
    anyOf(
      shapes.variantId,
      [...fills].flatMap(([id, fill]) => (pick(fill) ? [id] : [])),
    );
  return tx
    .select({
      variantId: shapes.variantId,
      choice: sql<boolean>`bool_or(${shapes.choice})`.as(`${name}Choice`),
      sellable: sql<boolean>`not (${listed((fill) => !fill.sellable)})`.as(
        `${name}Sellable`,
      ),
      low: sql<boolean>`${listed((fill) => fill.low)}`.as(`${name}Low`),
    })
    .from(shapes)
    .groupBy(shapes.variantId)
    .as(name);
}

export function leastSurcharges(tx: Pick<Tx, "select">, among: Among) {
  const { collectionId, id } = bundleSlotOptionTable;
  const charged = sql`coalesce(${bundleOptionPriceTable.amount}, 0)`;
  const charges = tx
    .select({
      variantId: bundleSlotTable.bundleVariantId,
      priceListId: priceTable.priceListId,
      least:
        sql<number>`${bundleSlotTable.quantity} * coalesce(min(case when ${pickable(collectionId)} then ${charged} end), min(${charged}))`.as(
          "slotLeast",
        ),
    })
    .from(bundleSlotTable)
    .innerJoin(
      bundleSlotOptionTable,
      and(
        eq(bundleSlotOptionTable.slotId, bundleSlotTable.id),
        among(bundleSlotTable.bundleProductId),
      ),
    )
    .innerJoin(
      priceTable,
      eq(priceTable.variantId, bundleSlotTable.bundleVariantId),
    )
    .leftJoin(
      bundleOptionPriceTable,
      and(
        eq(bundleOptionPriceTable.optionId, id),
        eq(bundleOptionPriceTable.priceListId, priceTable.priceListId),
      ),
    )
    .groupBy(bundleSlotTable.id, priceTable.priceListId)
    .as("charges");
  return tx
    .select({
      variantId: sql<string>`${charges.variantId}`.as("chargedVariantId"),
      priceListId: sql<string>`${charges.priceListId}`.as("chargedListId"),
      least: sql<number>`sum(${charges.least})::int`.as("least"),
    })
    .from(charges)
    .groupBy(charges.variantId, charges.priceListId)
    .as("surcharges");
}

export function stockUses(tx: Pick<Tx, "select">, inventoryIds?: string[]) {
  const sibling = alias(bundleSlotOptionTable, "sibling");
  const { quantityPerUnit } = variantInventoryTable;
  return unionAll(
    tx
      .select({
        inventoryId: sql<string>`${variantInventoryTable.inventoryId}`.as(
          "inventoryId",
        ),
        least: sql<number>`${quantityPerUnit}`.as("least"),
        most: sql<number>`${quantityPerUnit}`.as("most"),
        productId: sql<string>`${variantInventoryTable.productId}`.as(
          "productId",
        ),
      })
      .from(variantInventoryTable)
      .where(
        inventoryIds &&
          inArray(variantInventoryTable.inventoryId, inventoryIds),
      ),
    tx
      .select({
        inventoryId: sql<string>`${bundleSlotOptionTable.inventoryId}`.as(
          "inventoryId",
        ),
        least: sql<number>`case when ${exists(
          tx
            .select({ id: sibling.id })
            .from(sibling)
            .where(
              and(
                eq(sibling.slotId, bundleSlotOptionTable.slotId),
                sql`${sibling.id} <> ${bundleSlotOptionTable.id}`,
              ),
            ),
        )} then 1 else ${bundleSlotTable.quantity}::bigint end`.as("least"),
        most: sql<number>`${bundleSlotTable.quantity}::bigint`.as("most"),
        productId: sql<string>`${bundleSlotTable.bundleProductId}`.as(
          "productId",
        ),
      })
      .from(bundleSlotOptionTable)
      .innerJoin(
        bundleSlotTable,
        eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
      )
      .where(
        and(
          inventoryIds
            ? inArray(bundleSlotOptionTable.inventoryId, inventoryIds)
            : isNotNull(bundleSlotOptionTable.inventoryId),
          isChoice(bundleSlotTable.bundleVariantId),
        ),
      ),
    tx
      .select({
        inventoryId: readyStockId,
        least: sql<number>`1::bigint`.as("least"),
        most: sql<number>`1::bigint`.as("most"),
        productId: sql<string>`${productVariantTable.productId}`.as(
          "productId",
        ),
      })
      .from(productVariantTable)
      .where(drawsReady(inventoryIds)),
  ).as("uses");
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
    .having(choiceShape(choiceOption));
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

export async function offeredBy(
  tx: Pick<Tx, "selectDistinct">,
  packIds: string[],
) {
  if (!packIds.length) {
    return [];
  }
  const rows = await tx
    .selectDistinct({ id: bundleSlotOptionTable.collectionId })
    .from(bundleSlotOptionTable)
    .innerJoin(
      bundleSlotTable,
      eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
    )
    .where(
      and(
        inArray(bundleSlotTable.bundleProductId, packIds),
        isNotNull(bundleSlotOptionTable.collectionId),
      ),
    );
  return rows.flatMap((row) => row.id ?? []);
}

type PackScope = Parameters<typeof collectionPacks>[1];

export async function offersMoved(
  tx: Pick<Tx, "select" | "selectDistinct">,
  scope: PackScope,
  packs: string[],
) {
  await lockCollections(tx, scope.collectionIds ?? [], "update");
  const found = await collectionPacks(tx, scope);
  return found.some((id) => !packs.includes(id));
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
  const ids = [...new Set(changed.map(({ id }) => id))];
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
  const movesOf = Map.groupBy(changed, (move) => move.id);
  const refresh = new Set<string>();
  const purge = new Set<string>();
  for (const row of rows) {
    const needed = demand.get(`${row.bundleVariantId}/${row.stockId}`) ?? 0;
    for (const move of movesOf.get(row.stockId) ?? []) {
      const least = Math.min(move.before, move.after);
      const most = Math.max(move.before, move.after);
      const tight = least < needed;
      if (move.flipped || tight) {
        refresh.add(row.packId);
      }
      if (
        move.flipped ||
        tight ||
        (row.perUnit > least && row.perUnit <= most)
      ) {
        purge.add(row.packId);
      }
    }
  }
  return { refresh: [...refresh], purge: [...purge] };
}
