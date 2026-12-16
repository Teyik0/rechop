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
  inventoryLevelTable,
  inventoryTable,
  locationTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTranslationTable,
} from "../../../drizzle/schema";
import { LocationUnknown, SameLocation } from "../locations/errors";
import { moveLevels } from "../locations/helpers/levels";
import { lockLocations, stockLocation } from "../locations/helpers/queries";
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
  levelHere,
  listStocks,
  named,
  onSale,
  owned,
  productId,
  tally,
  translationOf,
  viewOf,
} from "./helpers/queries";
import { countStock, levelAt, lockInventory } from "./helpers/stock";
import type * as InventoryModel from "./model";

export const inventoryService = {
  async get({
    skip,
    take,
    name,
    state: wanted,
    owner,
    sale,
    locationId,
    organizationId,
  }: InventoryModel.getQuery & { organizationId: string }) {
    return await withTenant(organizationId, async (tx) => {
      const view = await viewOf(tx, locationId);
      return await listStocks(tx, view, {
        skip: skip ?? 0,
        take: take ?? 25,
        where: and(
          named(name),
          wanted && inState(view, wanted),
          owned(owner),
          onSale(sale),
        ),
      });
    });
  },

  async facets({
    name,
    state: wanted,
    owner,
    sale,
    locationId,
    organizationId,
  }: InventoryModel.facetsQuery & { organizationId: string }) {
    const byOwner = owned(owner);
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
          and(
            eq(orderItemTable.orderId, orderTable.id),
            locationId
              ? eq(orderItemInventoryTable.locationId, locationId)
              : undefined,
            named(name),
            listed,
          ),
        ),
    );
    const [[facets], openOrders] = await withTenant(
      organizationId,
      async (tx) => {
        const view = await viewOf(tx, locationId);
        const byState = wanted && inState(view, wanted);
        const counted = tx
          .select({
            all: tally(listed),
            out: tally(and(listed, inState(view, "out"))),
            low: tally(and(listed, inState(view, "low"))),
            shared: tally(and(byState, bySale, isNull(productId))),
            product: tally(and(byState, bySale, isNotNull(productId))),
            selling: tally(and(byState, byOwner, onSale("selling"))),
            idle: tally(and(byState, byOwner, onSale("idle"))),
            restockOut: tally(and(toRestock, inState(view, "out"))),
            restockLow: tally(and(toRestock, inState(view, "low"))),
            reserved: tally(and(listed, gt(view.reserved, 0))),
            unused: tally(
              and(listed, isNull(productId), isNull(inventoryTable.minPerUnit)),
            ),
          })
          .from(inventoryTable)
          .$dynamic();
        return await Promise.all([
          (view.join ? counted.leftJoin(levelHere, view.join) : counted).where(
            and(view.held, named(name)),
          ),
          tx.$count(
            orderTable,
            and(inArray(orderTable.status, ["PENDING", "PAID"]), drawsListed),
          ),
        ]);
      },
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
    locationId,
    organizationId,
    ...stock
  }: InventoryModel.postBody & { organizationId: string }) {
    const id = Bun.randomUUIDv7();
    const created = await catchConstraints(
      [StockNameTaken],
      withTenant(organizationId, async (tx) => {
        const location = await stockLocation(tx, locationId);
        if (location instanceof Error) {
          return location;
        }
        await tx.insert(inventoryTable).values({ ...stock, id });
        await moveLevels(tx, [
          {
            inventoryId: id,
            locationId: location,
            onHand: quantity,
            placed: true,
            reserved: 0,
          },
        ]);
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
    locationId,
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
        const location = await stockLocation(tx, locationId);
        if (location instanceof Error) {
          return location;
        }
        const locked = await lockInventory(tx, id);
        if (locked instanceof Error) {
          return locked;
        }
        const moves =
          "count" in body
            ? await countStock(tx, id, location, body.count)
            : await updateStock(tx, { id, ...body }, location);
        if (moves instanceof Error) {
          return moves;
        }
        const { stale } = await refreshMoved(tx, moves, organizationId);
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
    locationId,
    organizationId,
  }: InventoryModel.assemblyParams &
    InventoryModel.assemblyQuery & { organizationId: string }) {
    return await withTenant(organizationId, async (tx) => {
      const location = await stockLocation(tx, locationId);
      return location instanceof Error
        ? location
        : await readRecipe(tx, variantId, location);
    });
  },

  async assemble({
    variantId,
    quantity,
    locationId,
    organizationId,
  }: InventoryModel.assemblyParams &
    InventoryModel.assembleBody & { organizationId: string }) {
    let moved: Purge = {};
    const outcome = await settle(() =>
      catchConstraints(
        [StockLimitExceeded, StockNameTaken],
        withTenant(organizationId, async (tx) => {
          const location = await stockLocation(tx, locationId);
          if (location instanceof Error) {
            return location;
          }
          const recipe = await lockRecipe(tx, variantId, location);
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
            moves.push(...(await updateStock(tx, { id, adjust }, location)));
          }
          moves.push(
            ...(await updateStock(
              tx,
              { id: ready.id, adjust: quantity },
              location,
            )),
          );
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
    locationId,
    organizationId,
  }: InventoryModel.assemblyParams &
    InventoryModel.assembleBody & { organizationId: string }) {
    let moved: Purge = {};
    const outcome = await settle(() =>
      catchConstraints(
        [StockLimitExceeded],
        withTenant(organizationId, async (tx) => {
          const location = await stockLocation(tx, locationId);
          if (location instanceof Error) {
            return location;
          }
          const recipe = await lockRecipe(tx, variantId, location);
          if (recipe === RELINKED || recipe instanceof Error) {
            return recipe;
          }
          if (!recipe.readyStockId || (recipe.ready ?? 0) < quantity) {
            return new ReadyShort(recipe.ready ?? 0);
          }
          const moves = await updateStock(
            tx,
            { id: recipe.readyStockId, adjust: -quantity },
            location,
          );
          for (const { inventoryId: id, perPack } of recipe.stocks) {
            const adjust = perPack * quantity;
            // biome-ignore lint/performance/noAwaitInLoops: one transaction runs one statement at a time
            moves.push(...(await updateStock(tx, { id, adjust }, location)));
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

  async levels({ id, organizationId }: uuidGuard & { organizationId: string }) {
    return await withTenant(organizationId, async (tx) => {
      const [found, levels] = [
        await tx.$count(inventoryTable, eq(inventoryTable.id, id)),
        await tx
          .select({
            locationId: locationTable.id,
            locationName: locationTable.name,
            onHand:
              sql<number>`coalesce(${inventoryLevelTable.onHand}, 0)`.mapWith(
                Number,
              ),
            reserved:
              sql<number>`coalesce(${inventoryLevelTable.reserved}, 0)`.mapWith(
                Number,
              ),
            quantity:
              sql<number>`coalesce(${inventoryLevelTable.onHand} - ${inventoryLevelTable.reserved}, 0)`.mapWith(
                Number,
              ),
          })
          .from(locationTable)
          .leftJoin(
            inventoryLevelTable,
            and(
              eq(inventoryLevelTable.locationId, locationTable.id),
              eq(inventoryLevelTable.inventoryId, id),
            ),
          )
          .orderBy(asc(locationTable.createdAt), asc(locationTable.id)),
      ];
      return found
        ? (levels satisfies InventoryModel.stockLevel[])
        : new InventoryNotFound();
    });
  },

  async transfer({
    id,
    from,
    to,
    quantity,
    organizationId,
  }: InventoryModel.transferBody & uuidGuard & { organizationId: string }) {
    if (from === to) {
      return new SameLocation();
    }
    let moved: Purge = {};
    const outcome = await withTenant(organizationId, async (tx) => {
      const known = await lockLocations(tx, [from, to]);
      const [unknown] = (["from", "to"] as const).filter(
        (field) => !known.has({ from, to }[field]),
      );
      if (unknown) {
        return new LocationUnknown(unknown, [{ from, to }[unknown]]);
      }
      const locked = await lockInventory(tx, id);
      if (locked instanceof Error) {
        return locked;
      }
      const held = await levelAt(tx, id, from);
      const left = held.onHand - held.reserved;
      if (left < quantity) {
        return new InsufficientStock(
          "The location holds less than this, once its open orders are set aside",
          left,
        );
      }
      const moves = await moveLevels(tx, [
        { inventoryId: id, locationId: from, onHand: -quantity, reserved: 0 },
        { inventoryId: id, locationId: to, onHand: quantity, reserved: 0 },
      ]);
      moved = await refreshMoved(tx, moves, organizationId);
      return (await find(id, tx)) as InventoryModel.inventoryResult;
    });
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
