import type { Purge } from "@spice-world/server/lib/cdn";
import { purgeOnSuccess, tag } from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import type { Mutation } from "@spice-world/server/lib/sync";
import {
  and,
  asc,
  count,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  max,
  min,
  sql,
} from "drizzle-orm";
import { status } from "elysia";

import {
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTranslationTable,
  variantInventoryTable,
} from "../../../drizzle/schema";
import {
  InsufficientStock,
  StockInBundle,
  StockInUse,
  StockLimitExceeded,
  StockNameTaken,
  StockOwnedByProduct,
} from "../products/errors";
import { packsHoldingStock, stockInBundle } from "../products/helpers/bundles";
import { refreshMoved } from "../products/helpers/listing";
import { stockReserved, updateStock } from "../products/helpers/stock";
import type { uuidGuard } from "../shared";
import { InventoryNotFound } from "./errors";
import {
  coverOf,
  find,
  inState,
  named,
  onSale,
  owned,
  productId,
  stocks,
  tally,
  translationOf,
  urgency,
} from "./helpers/queries";
import { countStock, lockInventory } from "./helpers/stock";
import type * as InventoryModel from "./model";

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
    const consumers = db
      .select({
        productId: variantInventoryTable.productId,
        variants: count().as("variants"),
        minPerUnit: min(variantInventoryTable.quantityPerUnit).as("minPerUnit"),
        maxPerUnit: max(variantInventoryTable.quantityPerUnit).as("maxPerUnit"),
      })
      .from(variantInventoryTable)
      .where(eq(variantInventoryTable.inventoryId, id))
      .groupBy(variantInventoryTable.productId)
      .as("consumers");
    const cover = coverOf(consumers.productId);
    const [found, products] = await Promise.all([
      db.$count(inventoryTable, eq(inventoryTable.id, id)),
      db
        .select({
          productId: consumers.productId,
          productName: productTranslationTable.name,
          productSlug: productTranslationTable.slug,
          productImg: cover.urlThumb,
          variants: consumers.variants,
          minPerUnit: consumers.minPerUnit,
          maxPerUnit: consumers.maxPerUnit,
        })
        .from(consumers)
        .innerJoin(productTranslationTable, translationOf(consumers.productId))
        .leftJoinLateral(cover, sql`true`)
        .orderBy(asc(productTranslationTable.name), asc(consumers.productId))
        .limit(take ?? 50)
        .offset(skip ?? 0),
    ]);
    return found
      ? (products as InventoryModel.stockProduct[])
      : new InventoryNotFound();
  },

  async post(
    mutation: Mutation,
    { quantity, ...stock }: InventoryModel.postBody,
  ) {
    const id = Bun.randomUUIDv7();
    return await catchConstraints(
      [StockNameTaken],
      mutation(async (tx) => {
        await tx
          .insert(inventoryTable)
          .values({ ...stock, onHand: quantity, id });
        return status(
          "Created",
          (await find(id, tx)) as InventoryModel.inventoryResult,
        );
      }),
    );
  },

  async patch(
    mutation: Mutation,
    { id, ...body }: InventoryModel.patchBody & uuidGuard,
  ) {
    if (!Object.keys(body).length) {
      return (await find(id)) ?? new InventoryNotFound();
    }
    let moved: Purge = {};
    const outcome = await catchConstraints(
      [StockNameTaken, InsufficientStock, StockLimitExceeded],
      mutation(async (tx) => {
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
        const { stale } = await refreshMoved(tx, [move]);
        const renamed = "name" in body && body.name !== locked.name;
        const packs = renamed ? await packsHoldingStock(tx, [id]) : [];
        moved = { stale: [...stale, ...packs.map(tag.product)] };
        return (await find(id, tx)) as InventoryModel.inventoryResult;
      }),
    );
    return purgeOnSuccess(outcome, moved);
  },
  async delete(mutation: Mutation, { id }: uuidGuard) {
    return await catchConstraints(
      [StockInBundle, StockInUse],
      mutation(async (tx) => {
        const locked = await lockInventory(tx, id);
        if (locked instanceof Error) {
          return locked;
        }
        if (locked.productId) {
          return new StockOwnedByProduct();
        }
        if (await stockInBundle(tx, id)) {
          return new StockInBundle();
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
