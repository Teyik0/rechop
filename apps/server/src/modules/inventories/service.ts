import type { Purge } from "@spice-world/server/lib/cdn";
import { purgeOnSuccess } from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  count,
  countDistinct,
  eq,
  exists,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  max,
  min,
  or,
  sql,
} from "drizzle-orm";
import { status } from "elysia";

import {
  imageTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTable,
  variantInventoryTable,
} from "../../../drizzle/schema";
import {
  InsufficientStock,
  StockInUse,
  StockLimitExceeded,
  StockNameTaken,
  StockOwnedByProduct,
} from "../products/errors";
import {
  available,
  refreshMoved,
  stockReserved,
  updateStock,
} from "../products/service";
import type { uuidGuard } from "../shared";
import { likePattern } from "../shared";
import { InventoryNotFound } from "./errors";
import type * as InventoryModel from "./model";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const { productId, urgency } = inventoryTable;
const URGENCY = { out: 0, low: 1 } as const;
const state = sql<
  InventoryModel.inventoryResult["state"]
>`case ${urgency} when 0 then 'out' when 1 then 'low' else 'in' end`;
const inState = (value: keyof typeof URGENCY) => eq(urgency, URGENCY[value]);
const tally = (where: SQL | undefined = sql`true`) =>
  sql<number>`(count(*) filter (where ${where ?? sql`true`}))::int`;

const named = (name?: string) => {
  if (!name) {
    return;
  }
  const pattern = likePattern(name);
  return or(
    ilike(inventoryTable.name, pattern),
    sql`${productId} = any(array(${db
      .select({ id: productTable.id })
      .from(productTable)
      .where(ilike(productTable.name, pattern))}))`,
  );
};
const owned = (owner?: InventoryModel.facetsQuery["owner"]) =>
  owner && (owner === "shared" ? isNull(productId) : isNotNull(productId));
const onSale = (sale?: InventoryModel.facetsQuery["sale"]) =>
  sale && eq(inventoryTable.selling, sale === "selling");

const usedBy = db
  .select({
    products: countDistinct(variantInventoryTable.productId).as("products"),
    variants: count().as("variants"),
  })
  .from(variantInventoryTable)
  .where(eq(variantInventoryTable.inventoryId, inventoryTable.id))
  .as("usedBy");

const cover = db
  .select({ urlThumb: imageTable.urlThumb })
  .from(imageTable)
  .where(
    and(eq(imageTable.productId, productTable.id), eq(imageTable.position, 0)),
  )
  .limit(1)
  .as("cover");

const stocks = (tx: Tx | typeof db = db) =>
  tx
    .select({
      id: inventoryTable.id,
      productId,
      productName: productTable.name,
      productSlug: productTable.slug,
      productImg: cover.urlThumb,
      name: inventoryTable.name,
      dimension: inventoryTable.dimension,
      quantity: available.mapWith(Number),
      reserved: inventoryTable.reserved,
      lowStockAt: inventoryTable.lowStockAt,
      maxPerUnit: inventoryTable.maxPerUnit,
      state,
      selling: inventoryTable.selling,
      usedBy: { products: usedBy.products, variants: usedBy.variants },
    })
    .from(inventoryTable)
    .leftJoin(productTable, eq(productTable.id, productId))
    .leftJoinLateral(cover, sql`true`)
    .crossJoinLateral(usedBy)
    .$dynamic();

async function find(id: string, tx: Tx | typeof db = db) {
  const [stock] = await stocks(tx).where(eq(inventoryTable.id, id));
  return stock as InventoryModel.inventoryResult | undefined;
}

async function lockInventory(tx: Tx, id: string) {
  const [locked] = await tx
    .select({
      productId,
      reserved: inventoryTable.reserved,
      available: available.mapWith(Number),
    })
    .from(inventoryTable)
    .where(eq(inventoryTable.id, id))
    .for("update");
  return locked ?? new InventoryNotFound();
}

async function countStock(tx: Tx, id: string, onHand: number, before: number) {
  const [counted] = await tx
    .update(inventoryTable)
    .set({ onHand })
    .where(eq(inventoryTable.id, id))
    .returning({
      after: available.mapWith(Number),
      lowStockAt: inventoryTable.lowStockAt,
      productId,
    });
  return {
    id,
    before,
    after: counted?.after ?? before,
    lowStockAt: counted?.lowStockAt ?? 0,
    productId: counted?.productId ?? null,
  };
}

export const inventoryService = {
  async get({
    skip,
    take,
    name,
    state: wanted,
    owner,
    sale,
  }: InventoryModel.getQuery) {
    return (await stocks()
      .where(
        and(named(name), wanted && inState(wanted), owned(owner), onSale(sale)),
      )
      .orderBy(urgency, asc(inventoryTable.name), asc(inventoryTable.id))
      .limit(take ?? 25)
      .offset(skip ?? 0)) as InventoryModel.inventoryResult[];
  },

  async facets({
    name,
    state: wanted,
    owner,
    sale,
  }: InventoryModel.facetsQuery) {
    const byOwner = owned(owner);
    const byState = wanted && inState(wanted);
    const bySale = onSale(sale);
    const listed = and(byOwner, bySale);
    const selling = and(listed, onSale("selling"));
    const drawsListed = exists(
      db
        .select({ id: orderItemTable.id })
        .from(orderItemTable)
        .innerJoin(
          orderItemInventoryTable,
          eq(orderItemInventoryTable.orderItemId, orderItemTable.id),
        )
        .innerJoin(
          inventoryTable,
          eq(inventoryTable.id, orderItemInventoryTable.inventoryId),
        )
        .where(
          and(eq(orderItemTable.orderId, orderTable.id), named(name), listed),
        ),
    );
    const [[facets], openOrders] = await Promise.all([
      db
        .select({
          all: tally(listed),
          out: tally(and(listed, inState("out"))),
          low: tally(and(listed, inState("low"))),
          shared: tally(and(byState, bySale, isNull(productId))),
          product: tally(and(byState, bySale, isNotNull(productId))),
          selling: tally(and(byState, byOwner, onSale("selling"))),
          idle: tally(and(byState, byOwner, onSale("idle"))),
          restockOut: tally(and(selling, inState("out"))),
          restockLow: tally(and(selling, inState("low"))),
          reserved: tally(and(listed, gt(inventoryTable.reserved, 0))),
          unused: tally(
            and(listed, isNull(productId), isNull(inventoryTable.minPerUnit)),
          ),
        })
        .from(inventoryTable)
        .leftJoin(productTable, eq(productTable.id, productId))
        .where(named(name)),
      db.$count(
        orderTable,
        and(inArray(orderTable.status, ["PENDING", "PAID"]), drawsListed),
      ),
    ]);
    return {
      state: {
        all: facets?.all ?? 0,
        out: facets?.out ?? 0,
        low: facets?.low ?? 0,
      },
      owner: { shared: facets?.shared ?? 0, product: facets?.product ?? 0 },
      sale: { selling: facets?.selling ?? 0, idle: facets?.idle ?? 0 },
      restock: { out: facets?.restockOut ?? 0, low: facets?.restockLow ?? 0 },
      reserved: facets?.reserved ?? 0,
      unused: facets?.unused ?? 0,
      openOrders,
    };
  },

  async getById({ id }: uuidGuard) {
    return (await find(id)) ?? new InventoryNotFound();
  },

  async products({ id, skip, take }: InventoryModel.productsQuery & uuidGuard) {
    const [found, products] = await Promise.all([
      db.$count(inventoryTable, eq(inventoryTable.id, id)),
      db
        .select({
          productId: productTable.id,
          productName: productTable.name,
          productSlug: productTable.slug,
          productImg: max(cover.urlThumb),
          variants: count(),
          minPerUnit: min(variantInventoryTable.quantityPerUnit),
          maxPerUnit: max(variantInventoryTable.quantityPerUnit),
        })
        .from(variantInventoryTable)
        .innerJoin(
          productTable,
          eq(productTable.id, variantInventoryTable.productId),
        )
        .leftJoinLateral(cover, sql`true`)
        .where(eq(variantInventoryTable.inventoryId, id))
        .groupBy(productTable.id)
        .orderBy(asc(productTable.name), asc(productTable.id))
        .limit(take ?? 50)
        .offset(skip ?? 0),
    ]);
    return found
      ? (products as InventoryModel.stockProduct[])
      : new InventoryNotFound();
  },

  async post({ quantity, ...stock }: InventoryModel.postBody) {
    const id = Bun.randomUUIDv7();
    const created = await catchConstraints(
      [StockNameTaken],
      db.insert(inventoryTable).values({ ...stock, onHand: quantity, id }),
    );
    if (created instanceof Error) {
      return created;
    }
    return status(
      "Created",
      (await find(id)) as InventoryModel.inventoryResult,
    );
  },

  async patch({ id, ...body }: InventoryModel.patchBody & uuidGuard) {
    let moved: Purge = {};
    const outcome = await catchConstraints(
      [StockNameTaken, InsufficientStock, StockLimitExceeded],
      db.transaction(async (tx) => {
        const locked = await lockInventory(tx, id);
        if (locked instanceof Error) {
          return locked;
        }
        if ("count" in body && body.count < locked.reserved) {
          return new InsufficientStock(
            "Fewer counted than the pending and paid orders still to ship",
          );
        }
        const move =
          "count" in body
            ? await countStock(tx, id, body.count, locked.available)
            : await updateStock(tx, { id, ...body });
        moved = await refreshMoved(tx, [move]);
        return (await find(id, tx)) as InventoryModel.inventoryResult;
      }),
    );
    return purgeOnSuccess(outcome, moved);
  },
  async delete({ id }: uuidGuard) {
    return await catchConstraints(
      [StockInUse],
      db.transaction(async (tx) => {
        const locked = await lockInventory(tx, id);
        if (locked instanceof Error) {
          return locked;
        }
        if (locked.productId) {
          return new StockOwnedByProduct();
        }
        const held = await stockReserved(tx, [id]);
        if (held) {
          return held;
        }
        await tx.delete(inventoryTable).where(eq(inventoryTable.id, id));
        return status("OK");
      }),
    );
  },
};
