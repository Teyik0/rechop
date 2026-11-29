import type { Purge } from "@spice-world/server/lib/cdn";
import { purgeOnSuccess } from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import { status } from "elysia";

import {
  inventoryTable,
  orderTable,
  productTable,
} from "../../../drizzle/schema";
import {
  InsufficientStock,
  StockInUse,
  StockLimitExceeded,
  StockNameTaken,
  StockOwnedByProduct,
  StockReserved,
} from "../products/errors";
import { available, refreshMoved, updateStock } from "../products/service";
import type { uuidGuard } from "../shared";
import { InventoryNotFound } from "./errors";
import type * as InventoryModel from "./model";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const { productId, urgency } = inventoryTable;
const URGENCY = { out: 0, low: 1 } as const;
const state = sql<
  InventoryModel.inventoryResult["state"]
>`case ${urgency} when 0 then 'out' when 1 then 'low' else 'in' end`;
const inState = (value: keyof typeof URGENCY) =>
  sql`${urgency} = ${URGENCY[value]}`;
const tally = (where: SQL | undefined = sql`true`) =>
  sql<number>`(count(*) filter (where ${where ?? sql`true`}))::int`;

const named = (name?: string) => {
  if (!name) {
    return;
  }
  const pattern = `%${name.replace(/[\\%_]/gu, "\\$&")}%`;
  return or(
    ilike(inventoryTable.name, pattern),
    ilike(productTable.name, pattern),
  );
};
const owned = (owner?: InventoryModel.facetsQuery["owner"]) =>
  owner && (owner === "shared" ? isNull(productId) : isNotNull(productId));

const stocks = (tx: Tx | typeof db = db) =>
  tx
    .select({
      id: inventoryTable.id,
      productId,
      productName: productTable.name,
      name: inventoryTable.name,
      dimension: inventoryTable.dimension,
      quantity: available.mapWith(Number),
      reserved: inventoryTable.reserved,
      lowStockAt: inventoryTable.lowStockAt,
      mostUsage: inventoryTable.mostUsage,
      state,
    })
    .from(inventoryTable)
    .leftJoin(productTable, eq(productTable.id, productId))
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

async function countStock(tx: Tx, id: string, count: number, before: number) {
  const [counted] = await tx
    .update(inventoryTable)
    .set({ onHand: count })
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
  }: InventoryModel.getQuery) {
    return (await stocks()
      .where(and(named(name), wanted && inState(wanted), owned(owner)))
      .orderBy(urgency, asc(inventoryTable.name), asc(inventoryTable.id))
      .limit(take ?? 25)
      .offset(skip ?? 0)) as InventoryModel.inventoryResult[];
  },

  async facets({ name, state: wanted, owner }: InventoryModel.facetsQuery) {
    const byOwner = owned(owner);
    const byState = wanted && inState(wanted);
    const [[facets], openOrders] = await Promise.all([
      db
        .select({
          all: tally(byOwner),
          out: tally(and(byOwner, inState("out"))),
          low: tally(and(byOwner, inState("low"))),
          shared: tally(and(byState, isNull(productId))),
          product: tally(and(byState, isNotNull(productId))),
          reserved: tally(and(byOwner, gt(inventoryTable.reserved, 0))),
          unused: tally(
            and(byOwner, isNull(productId), isNull(inventoryTable.leastUsage)),
          ),
        })
        .from(inventoryTable)
        .leftJoin(productTable, eq(productTable.id, productId))
        .where(named(name)),
      db.$count(orderTable, inArray(orderTable.status, ["PENDING", "PAID"])),
    ]);
    return {
      state: {
        all: facets?.all ?? 0,
        out: facets?.out ?? 0,
        low: facets?.low ?? 0,
      },
      owner: { shared: facets?.shared ?? 0, product: facets?.product ?? 0 },
      reserved: facets?.reserved ?? 0,
      unused: facets?.unused ?? 0,
      openOrders,
    };
  },

  async getById({ id }: uuidGuard) {
    return (await find(id)) ?? new InventoryNotFound();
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
        if (locked.productId && ("name" in body || "lowStockAt" in body)) {
          return new StockOwnedByProduct();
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
        if (locked.reserved) {
          return new StockReserved();
        }
        await tx.delete(inventoryTable).where(eq(inventoryTable.id, id));
        return status("OK");
      }),
    );
  },
};
