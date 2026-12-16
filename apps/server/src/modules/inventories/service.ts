import type { Purge } from "@rechop/server/lib/cdn";
import { purgeOnSuccess, tag } from "@rechop/server/lib/cdn";
import { catchConstraints, withTenant } from "@rechop/server/lib/db";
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
  not,
  sql,
} from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { status } from "elysia";

import {
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTranslationTable,
} from "../../../drizzle/schema";
import { RELINKED } from "../products/constants";
import {
  InsufficientStock,
  StockInBundle,
  StockInUse,
  StockLimitExceeded,
  StockNameTaken,
  StockOwnedByProduct,
} from "../products/errors";
import { packsHoldingStock, stockInBundle } from "../products/helpers/bundles";
import { refreshMoved, refreshPerUnit } from "../products/helpers/listing";
import type { StockMove } from "../products/helpers/listing";
import { isReadyStock } from "../products/helpers/ready";
import { settle, stockReserved, updateStock } from "../products/helpers/stock";
import type { uuidGuard } from "../shared";
import { AssemblyShort, InventoryNotFound, ReadyShort } from "./errors";
import {
  lockRecipe,
  readRecipe,
  readyStockOf,
  shortStocks,
} from "./helpers/assembly";
import {
  consumers as consumersOf,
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
    organizationId,
  }: InventoryModel.getQuery & { organizationId: string }) {
    return (await withTenant(organizationId, (tx) =>
      stocks(tx)
        .where(
          and(
            named(name),
            wanted && inState(wanted),
            owned(owner),
            onSale(sale),
          ),
        )
        .orderBy(urgency, asc(inventoryTable.name), asc(inventoryTable.id))
        .limit(take ?? 25)
        .offset(skip ?? 0),
    )) as InventoryModel.inventoryResult[];
  },

  async facets({
    name,
    state: wanted,
    owner,
    sale,
    organizationId,
  }: InventoryModel.facetsQuery & { organizationId: string }) {
    const byOwner = owned(owner);
    const byState = wanted && inState(wanted);
    const bySale = onSale(sale);
    const listed = and(byOwner, bySale);
    const toRestock = and(
      listed,
      onSale("selling"),
      not(isReadyStock(inventoryTable.id)),
    );
    const drawsListed = exists(
      new QueryBuilder()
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
    const [[facets], openOrders] = await withTenant(organizationId, (tx) =>
      Promise.all([
        tx
          .select({
            all: tally(listed),
            out: tally(and(listed, inState("out"))),
            low: tally(and(listed, inState("low"))),
            shared: tally(and(byState, bySale, isNull(productId))),
            product: tally(and(byState, bySale, isNotNull(productId))),
            selling: tally(and(byState, byOwner, onSale("selling"))),
            idle: tally(and(byState, byOwner, onSale("idle"))),
            restockOut: tally(and(toRestock, inState("out"))),
            restockLow: tally(and(toRestock, inState("low"))),
            reserved: tally(and(listed, gt(inventoryTable.reserved, 0))),
            unused: tally(
              and(listed, isNull(productId), isNull(inventoryTable.minPerUnit)),
            ),
          })
          .from(inventoryTable)
          .where(named(name)),
        tx.$count(
          orderTable,
          and(inArray(orderTable.status, ["PENDING", "PAID"]), drawsListed),
        ),
      ]),
    );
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

  async getById({
    id,
    organizationId,
  }: uuidGuard & { organizationId: string }) {
    return (
      (await withTenant(organizationId, (tx) => find(id, tx))) ??
      new InventoryNotFound()
    );
  },

  async products({
    id,
    skip,
    take,
    organizationId,
  }: InventoryModel.productsQuery & uuidGuard & { organizationId: string }) {
    const drawing = consumersOf(sql`${id}::uuid`);
    const consumers = new QueryBuilder()
      .select({
        productId: drawing.productId,
        variants: count().as("variants"),
        minPerUnit: min(drawing.quantityPerUnit).as("minPerUnit"),
        maxPerUnit: max(drawing.quantityPerUnit).as("maxPerUnit"),
      })
      .from(drawing)
      .groupBy(drawing.productId)
      .as("byProduct");
    const cover = coverOf(consumers.productId);
    const [found, products] = await withTenant(organizationId, (tx) =>
      Promise.all([
        tx.$count(inventoryTable, eq(inventoryTable.id, id)),
        tx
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
          .innerJoin(
            productTranslationTable,
            translationOf(consumers.productId),
          )
          .leftJoinLateral(cover, sql`true`)
          .orderBy(asc(productTranslationTable.name), asc(consumers.productId))
          .limit(take ?? 50)
          .offset(skip ?? 0),
      ]),
    );
    return found
      ? (products as InventoryModel.stockProduct[])
      : new InventoryNotFound();
  },

  async post({
    quantity,
    organizationId,
    ...stock
  }: InventoryModel.postBody & { organizationId: string }) {
    const id = Bun.randomUUIDv7();
    const created = await catchConstraints(
      [StockNameTaken],
      withTenant(organizationId, async (tx) => {
        await tx
          .insert(inventoryTable)
          .values({ ...stock, onHand: quantity, id });
        return (await find(id, tx)) as InventoryModel.inventoryResult;
      }),
    );
    if (created instanceof Error) {
      return created;
    }
    return status("Created", created);
  },

  async patch({
    id,
    organizationId,
    ...body
  }: InventoryModel.patchBody & uuidGuard & { organizationId: string }) {
    if (!Object.keys(body).length) {
      return (
        (await withTenant(organizationId, (tx) => find(id, tx))) ??
        new InventoryNotFound()
      );
    }
    let moved: Purge = {};
    const outcome = await catchConstraints(
      [StockNameTaken, InsufficientStock, StockLimitExceeded],
      withTenant(organizationId, async (tx) => {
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
        const { stale } = await refreshMoved(tx, [move], organizationId);
        const renamed = "name" in body && body.name !== locked.name;
        const packs = renamed ? await packsHoldingStock(tx, [id]) : [];
        moved = { stale: [...stale, ...packs.map(tag.product)] };
        return (await find(id, tx)) as InventoryModel.inventoryResult;
      }),
    );
    return purgeOnSuccess(organizationId, outcome, moved);
  },

  async recipe({
    variantId,
    organizationId,
  }: InventoryModel.assemblyParams & { organizationId: string }) {
    return await withTenant(organizationId, (tx) => readRecipe(tx, variantId));
  },

  async assemble({
    variantId,
    quantity,
    organizationId,
  }: InventoryModel.assemblyParams &
    InventoryModel.assembleBody & { organizationId: string }) {
    let moved: Purge = {};
    const outcome = await settle(() =>
      catchConstraints(
        [StockLimitExceeded, StockNameTaken],
        withTenant(organizationId, async (tx) => {
          const recipe = await lockRecipe(tx, variantId);
          if (recipe === RELINKED || recipe instanceof Error) {
            return recipe;
          }
          const short = shortStocks(recipe, quantity);
          if (short.length) {
            return new AssemblyShort(short, recipe.available);
          }
          const ready = await readyStockOf(tx, recipe);
          const moves: StockMove[] = [];
          for (const { inventoryId: id, perPack } of recipe.stocks) {
            const adjust = -perPack * quantity;
            // biome-ignore lint/performance/noAwaitInLoops: one transaction runs one statement at a time
            moves.push(await updateStock(tx, { id, adjust }));
          }
          moves.push(await updateStock(tx, { id: ready.id, adjust: quantity }));
          if (ready.created) {
            await refreshPerUnit(tx, [ready.id]);
          }
          moved = await refreshMoved(tx, moves, organizationId);
          return (await find(ready.id, tx)) as InventoryModel.inventoryResult;
        }),
      ),
    );
    return purgeOnSuccess(organizationId, outcome, moved);
  },

  async disassemble({
    variantId,
    quantity,
    organizationId,
  }: InventoryModel.assemblyParams &
    InventoryModel.assembleBody & { organizationId: string }) {
    let moved: Purge = {};
    const outcome = await settle(() =>
      catchConstraints(
        [StockLimitExceeded],
        withTenant(organizationId, async (tx) => {
          const recipe = await lockRecipe(tx, variantId);
          if (recipe === RELINKED || recipe instanceof Error) {
            return recipe;
          }
          if (!recipe.readyStockId || (recipe.ready ?? 0) < quantity) {
            return new ReadyShort(recipe.ready ?? 0);
          }
          const moves = [
            await updateStock(tx, {
              id: recipe.readyStockId,
              adjust: -quantity,
            }),
          ];
          for (const { inventoryId: id, perPack } of recipe.stocks) {
            const adjust = perPack * quantity;
            // biome-ignore lint/performance/noAwaitInLoops: one transaction runs one statement at a time
            moves.push(await updateStock(tx, { id, adjust }));
          }
          moved = await refreshMoved(tx, moves, organizationId);
          return (await find(
            recipe.readyStockId,
            tx,
          )) as InventoryModel.inventoryResult;
        }),
      ),
    );
    return purgeOnSuccess(organizationId, outcome, moved);
  },

  async delete({ id, organizationId }: uuidGuard & { organizationId: string }) {
    return await catchConstraints(
      [StockInBundle, StockInUse],
      withTenant(organizationId, async (tx) => {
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
