import type { Tx } from "@rechop/server/lib/db";
import type { SQL, SQLWrapper } from "drizzle-orm";
import {
  and,
  asc,
  count,
  countDistinct,
  eq,
  ilike,
  isNotNull,
  isNull,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { alias, QueryBuilder, unionAll } from "drizzle-orm/pg-core";

import {
  imageTable,
  inventoryLevelTable,
  inventoryTable,
  locationTable,
  productTranslationTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { inDefaultLocale } from "../../locales/helpers/queries";
import { available } from "../../products/helpers/listing";
import { drawsReady } from "../../products/helpers/ready";
import { likePattern } from "../../shared";
import { URGENCY } from "../constants";
import type * as InventoryModel from "../model";

export const { productId } = inventoryTable;

interface Figures {
  left: SQL<number>;
  reserved: SQL<number>;
  urgency: SQL<number>;
}

export interface StockView extends Figures {
  held?: SQL;
  join?: SQL;
  level: SQL<number>;
}

const everywhere: StockView = {
  left: available,
  level: sql`${inventoryTable.level}`,
  reserved: sql`${inventoryTable.reserved}`,
  urgency: sql`${inventoryTable.urgency}`,
};

export const levelHere = alias(inventoryLevelTable, "levelHere");
const leftHere = sql<number>`coalesce(${levelHere.onHand} - ${levelHere.reserved}, 0)`;
const urgencyHere = sql<number>`case
  when ${leftHere} < coalesce(${inventoryTable.minPerUnit}, 1) then 0
  when ${leftHere} <= ${inventoryTable.lowStockAt} or ${leftHere} < coalesce(${inventoryTable.maxPerUnit}, 0) then 1
  else 2 end`;
const ratioHere = sql<number>`${leftHere}::float8 / greatest(${inventoryTable.lowStockAt}, ${inventoryTable.maxPerUnit} - 1, 1)`;
const heldHere = isNotNull(levelHere.inventoryId);
const heldNowhere = notExists(
  new QueryBuilder()
    .select({ id: inventoryLevelTable.inventoryId })
    .from(inventoryLevelTable)
    .where(eq(inventoryLevelTable.inventoryId, inventoryTable.id)),
);

export async function viewOf(
  tx: Pick<Tx, "select">,
  locationId: string | undefined,
): Promise<StockView> {
  if (!locationId) {
    return everywhere;
  }
  const [first] = await tx
    .select({ id: locationTable.id })
    .from(locationTable)
    .orderBy(asc(locationTable.createdAt), asc(locationTable.id))
    .limit(1);
  return {
    held: first?.id === locationId ? or(heldHere, heldNowhere) : heldHere,
    join: and(
      eq(levelHere.inventoryId, inventoryTable.id),
      eq(levelHere.locationId, locationId),
    ),
    left: leftHere,
    level: ratioHere,
    reserved: sql`coalesce(${levelHere.reserved}, 0)`,
    urgency: urgencyHere,
  };
}

export const inState = (view: StockView, value: keyof typeof URGENCY) =>
  eq(view.urgency, URGENCY[value]);
export const tally = (where: SQL | undefined = sql`true`) =>
  sql<number>`(count(*) filter (where ${where ?? sql`true`}))::int`;

export const translationOf = (owner: AnyPgColumn) =>
  and(
    eq(productTranslationTable.productId, owner),
    inDefaultLocale(productTranslationTable),
  );

export const named = (name?: string) => {
  if (!name) {
    return;
  }
  const pattern = likePattern(name);
  return or(
    ilike(inventoryTable.name, pattern),
    sql`${productId} = any(array(${new QueryBuilder()
      .select({ id: productTranslationTable.productId })
      .from(productTranslationTable)
      .where(
        and(
          inDefaultLocale(productTranslationTable),
          ilike(productTranslationTable.name, pattern),
        ),
      )}))`,
  );
};
export const owned = (owner?: InventoryModel.facetsQuery["owner"]) =>
  owner && (owner === "shared" ? isNull(productId) : isNotNull(productId));
export const onSale = (sale?: InventoryModel.facetsQuery["sale"]) =>
  sale && eq(inventoryTable.selling, sale === "selling");

export const consumers = (inventoryId: SQLWrapper) =>
  unionAll(
    new QueryBuilder()
      .select({
        productId: variantInventoryTable.productId,
        variantId: variantInventoryTable.variantId,
        quantityPerUnit: variantInventoryTable.quantityPerUnit,
      })
      .from(variantInventoryTable)
      .where(eq(variantInventoryTable.inventoryId, inventoryId)),
    new QueryBuilder()
      .select({
        productId: productVariantTable.productId,
        variantId: productVariantTable.id,
        quantityPerUnit: sql<number>`1`.mapWith(Number).as("quantityPerUnit"),
      })
      .from(productVariantTable)
      .where(drawsReady(inventoryId)),
  ).as("consumers");

const drawing = consumers(inventoryTable.id);
const usedBy = new QueryBuilder()
  .select({
    products: countDistinct(drawing.productId).as("products"),
    variants: count().as("variants"),
  })
  .from(drawing)
  .as("usedBy");

export const coverOf = (owner: AnyPgColumn) =>
  new QueryBuilder()
    .select({ urlThumb: imageTable.urlThumb })
    .from(imageTable)
    .where(and(eq(imageTable.productId, owner), eq(imageTable.position, 0)))
    .limit(1)
    .as("cover");
const stockCover = coverOf(productId);

const stocks = (tx: Pick<Tx, "select">, figures: Figures) =>
  tx
    .select({
      id: inventoryTable.id,
      productId,
      productName: productTranslationTable.name,
      productSlug: productTranslationTable.slug,
      productImg: stockCover.urlThumb,
      name: inventoryTable.name,
      dimension: inventoryTable.dimension,
      quantity: figures.left.mapWith(Number),
      reserved: figures.reserved.mapWith(Number),
      lowStockAt: inventoryTable.lowStockAt,
      maxPerUnit: inventoryTable.maxPerUnit,
      state: sql<
        InventoryModel.inventoryResult["state"]
      >`case ${figures.urgency} when 0 then 'out' when 1 then 'low' else 'in' end`,
      selling: inventoryTable.selling,
      usedBy: { products: usedBy.products, variants: usedBy.variants },
    })
    .from(inventoryTable)
    .leftJoin(productTranslationTable, translationOf(productId))
    .leftJoinLateral(stockCover, sql`true`)
    .crossJoinLateral(usedBy)
    .$dynamic();

export async function listStocks(
  tx: Pick<Tx, "select">,
  view: StockView,
  {
    skip = 0,
    take = 25,
    sortBy,
    where,
  }: Pick<InventoryModel.getQuery, "skip" | "take" | "sortBy"> & {
    where?: SQL;
  },
) {
  const byLevel = sortBy === "level";
  const picked = tx
    .select({
      id: inventoryTable.id,
      left: view.left.as("left"),
      reserved: view.reserved.as("reserved"),
      urgency: view.urgency.as("urgency"),
      level: view.level.as("level"),
    })
    .from(inventoryTable)
    .$dynamic();
  const page = (view.join ? picked.leftJoin(levelHere, view.join) : picked)
    .where(and(view.held, where))
    .orderBy(
      view.urgency,
      ...(byLevel ? [view.level] : []),
      asc(inventoryTable.name),
      asc(inventoryTable.id),
    )
    .limit(take)
    .offset(skip)
    .as("page");
  return (await stocks(tx, {
    left: sql`${page.left}`,
    reserved: sql`${page.reserved}`,
    urgency: sql`${page.urgency}`,
  })
    .innerJoin(page, eq(page.id, inventoryTable.id))
    .orderBy(
      page.urgency,
      ...(byLevel ? [page.level] : []),
      asc(inventoryTable.name),
      asc(inventoryTable.id),
    )) as InventoryModel.inventoryResult[];
}

export async function find(id: string, tx: Pick<Tx, "select">) {
  const [stock] = await stocks(tx, everywhere).where(eq(inventoryTable.id, id));
  return stock as InventoryModel.inventoryResult | undefined;
}
