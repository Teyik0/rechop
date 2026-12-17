import type { Tx } from "@rechop/server/lib/db";
import { rowColumn } from "@rechop/server/lib/db";
import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  inventoryLevelTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTable,
  productVariantTable,
  stockPoolLocationTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { CatalogBusy } from "../../errors";
import { moveLevels } from "../../locations/helpers/levels";
import { MAX_RELINKS, RELINKED } from "../constants";
import { StockNotFound, StockReserved } from "../errors";
import type * as ProductModel from "../model";
import { refreshBundleStock } from "./bundle-stock";
import type { StockMove } from "./listing";
import {
  available,
  crossedConsumers,
  refreshListing,
  refreshPerUnit,
} from "./listing";
import type { StockRefs } from "./variants";
import {
  insertVariants,
  linkAttributeValues,
  linkStock,
  lockVariants,
  pendingVariants,
  reservedConflict,
  unlinkAttributeValues,
  updateVariants,
} from "./variants";

export async function settle<T>(
  attempt: () => Promise<T | typeof RELINKED>,
): Promise<T | CatalogBusy> {
  for (let tries = 0; tries < MAX_RELINKS; tries += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: an attempt starts once the previous one rolled back
    const outcome = await attempt();
    if (outcome !== RELINKED) {
      return outcome as T;
    }
  }
  return new CatalogBusy();
}

export async function updateStock(
  tx: Pick<Tx, "select" | "insert" | "update">,
  {
    id,
    name,
    adjust = 0,
    lowStockAt,
  }: NonNullable<ProductModel.inventoryOperations["update"]>[number],
  locationId: string,
): Promise<StockMove[]> {
  const [edited] =
    name === undefined && lowStockAt === undefined
      ? []
      : await tx
          .update(inventoryTable)
          .set({ name, lowStockAt })
          .where(eq(inventoryTable.id, id))
          .returning({
            lowStockBefore: rowColumn("old", inventoryTable.lowStockAt),
          });
  const moves = await moveLevels(
    tx,
    [{ inventoryId: id, locationId, onHand: adjust, reserved: 0 }],
    [id],
  );
  return moves.map((move) => ({
    ...move,
    lowStockBefore: edited?.lowStockBefore ?? move.lowStockAt,
  }));
}

export async function stockReserved(
  tx: Pick<Tx, "select">,
  inventoryIds: string[],
) {
  const unshipped = tx
    .select({ id: orderItemInventoryTable.id })
    .from(orderItemInventoryTable)
    .innerJoin(
      orderItemTable,
      eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
    )
    .innerJoin(orderTable, eq(orderTable.id, orderItemTable.orderId))
    .where(
      and(
        eq(orderItemInventoryTable.inventoryId, inventoryTable.id),
        eq(orderTable.status, "FULFILLED"),
        eq(orderTable.shippingStatus, "PENDING"),
      ),
    );
  const [reserved] = inventoryIds.length
    ? await tx
        .select({ id: inventoryTable.id })
        .from(inventoryTable)
        .where(
          and(
            inArray(inventoryTable.id, inventoryIds),
            or(gt(inventoryTable.reserved, 0), exists(unshipped)),
          ),
        )
        .limit(1)
    : [];
  return reserved && new StockReserved();
}

export async function insertInventories(
  tx: Tx,
  productId: string,
  inventories: NonNullable<ProductModel.inventoryOperations["create"]>,
  locationId: string,
): Promise<StockRefs> {
  const rows = inventories.map(({ ref, quantity, ...inventory }) => ({
    ...inventory,
    quantity,
    ref,
    id: Bun.randomUUIDv7(),
    productId,
  }));
  if (rows.length) {
    await tx
      .insert(inventoryTable)
      .values(rows.map(({ ref, quantity, ...row }) => row));
    await moveLevels(
      tx,
      rows.map(({ id, quantity }) => ({
        inventoryId: id,
        locationId,
        onHand: quantity,
        placed: true,
        reserved: 0,
      })),
    );
  }
  return new Map(rows.map(({ ref, id }) => [ref, id]));
}

async function writeInventories(
  tx: Tx,
  productId: string,
  {
    create = [],
    update = [],
    delete: deleted = [],
    release = [],
  }: ProductModel.inventoryOperations,
  bundleVariants: string[],
  locationId: string,
) {
  if (deleted.length) {
    await refreshBundleStock(tx, bundleVariants);
    await tx.delete(inventoryTable).where(inArray(inventoryTable.id, deleted));
  }
  if (release.length) {
    await tx
      .update(inventoryTable)
      .set({ productId: null })
      .where(inArray(inventoryTable.id, release));
  }
  const moves: StockMove[] = [];
  for (const stock of update) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    moves.push(...(await updateStock(tx, stock, locationId)));
  }
  return {
    moves,
    refs: await insertInventories(tx, productId, create, locationId),
  };
}

export const linkedIds = (
  variants: { stock?: ProductModel.stockLink[] | null }[],
) =>
  variants.flatMap(({ stock }) =>
    (stock ?? []).flatMap((link) =>
      "inventoryId" in link ? [link.inventoryId] : [],
    ),
  );

export const linkedBy = ({
  create = [],
  update = [],
}: ProductModel.singleVariantOperations = {}) =>
  linkedIds([...create, ...update]);

export const editedVariants = (
  current: ProductModel.singleResult,
  vOps: ProductModel.singleVariantOperations = {},
  categoryChanged = false,
) => {
  const updates = vOps.update ?? [];
  const relinked = updates.filter(({ attributeValueIds }) => attributeValueIds);
  return {
    relinked,
    unlinked: categoryChanged ? current.variants : relinked,
    changed: updates.map((variant) => variant.id),
    restocked: updates.flatMap(({ id, stock }) =>
      stock === undefined ? [] : [id],
    ),
  };
};

export const heldStock = (
  current: ProductModel.singleResult,
  vOps: ProductModel.singleVariantOperations = {},
  stockOps: ProductModel.inventoryOperations = {},
  requestedStatus?: ProductModel.productStatus,
) => {
  const relisted =
    requestedStatus !== undefined && requestedStatus !== current.status;
  const restocked = new Set([
    ...(vOps.delete ?? []),
    ...(vOps.update ?? [])
      .filter(({ stock }) => stock !== undefined)
      .map((variant) => variant.id),
  ]);
  return [
    ...current.variants
      .filter((variant) => relisted || restocked.has(variant.id))
      .flatMap(({ stock }) => (stock ?? []).map((link) => link.inventoryId)),
    ...(stockOps.update ?? []).map((stock) => stock.id),
    ...(stockOps.delete ?? []),
    ...(stockOps.release ?? []),
  ];
};

export const picksMoved = (
  current: ProductModel.singleResult,
  {
    requestedStatus,
    vOps = {},
    stockOps = {},
    collections,
    shown,
  }: {
    collections?: unknown;
    requestedStatus?: ProductModel.productStatus;
    shown: boolean;
    stockOps?: ProductModel.inventoryOperations;
    vOps?: ProductModel.singleVariantOperations;
  },
) =>
  shown ||
  (requestedStatus !== undefined && requestedStatus !== current.status) ||
  collections !== undefined ||
  Boolean(vOps.create?.length || vOps.delete?.length || vOps.update?.length) ||
  Boolean(
    stockOps.delete?.length ||
    stockOps.release?.length ||
    (stockOps.update ?? []).some(
      ({ adjust, lowStockAt }) => adjust || lowStockAt !== undefined,
    ),
  );

export async function lockStock(tx: Tx, inventoryIds: string[]) {
  const locked = inventoryIds.length
    ? await tx
        .select({ id: inventoryTable.id })
        .from(inventoryTable)
        .where(inArray(inventoryTable.id, inventoryIds))
        .orderBy(asc(inventoryTable.id))
        .for("update")
    : [];
  return new Set(locked.map(({ id }) => id));
}

const usedStock = (tx: Pick<Tx, "select">, productIds: string[]) =>
  union(
    tx
      .select({ id: variantInventoryTable.inventoryId })
      .from(variantInventoryTable)
      .where(inArray(variantInventoryTable.productId, productIds)),
    tx
      .select({
        id: sql<string>`${bundleSlotOptionTable.inventoryId}`.as("id"),
      })
      .from(bundleSlotOptionTable)
      .innerJoin(
        bundleSlotTable,
        eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
      )
      .where(
        and(
          inArray(bundleSlotTable.bundleProductId, productIds),
          isNotNull(bundleSlotOptionTable.inventoryId),
        ),
      ),
  );

export async function lockProductStock(tx: Tx, productIds: string[]) {
  return await tx
    .select({ id: inventoryTable.id, productId: inventoryTable.productId })
    .from(inventoryTable)
    .where(
      or(
        inArray(inventoryTable.productId, productIds),
        sql`${inventoryTable.id} = any(array(${usedStock(tx, productIds)}))`,
      ),
    )
    .orderBy(asc(inventoryTable.id))
    .for("update");
}

export async function relinkedStock(
  tx: Tx,
  productIds: string[],
  locked: { id: string }[],
) {
  const used = usedStock(tx, productIds).as("used");
  const [relinked] = await tx
    .select({ id: used.id })
    .from(used)
    .where(
      notInArray(
        used.id,
        locked.map((stock) => stock.id),
      ),
    )
    .limit(1);
  return relinked !== undefined;
}

export async function lockBulk(tx: Tx, ids: string[], related: string[]) {
  const stocks = await lockProductStock(tx, ids);
  const locked = await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, [...new Set([...ids, ...related])]))
    .orderBy(productTable.id)
    .for("no key update");
  return (await relinkedStock(tx, ids, stocks))
    ? RELINKED
    : {
        stocks,
        found: locked.flatMap((row) => (ids.includes(row.id) ? [row.id] : [])),
      };
}

export async function lockProducts(
  tx: Pick<Tx, "select">,
  productIds: string[],
) {
  await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, productIds))
    .orderBy(asc(productTable.id))
    .for("no key update");
}

async function leftPerPool(tx: Tx, ids: string[], locationId: string) {
  const { stockPoolId } = stockPoolLocationTable;
  const at = await tx
    .select({ id: stockPoolId })
    .from(stockPoolLocationTable)
    .where(eq(stockPoolLocationTable.locationId, locationId));
  const held = await tx
    .select({
      id: inventoryLevelTable.inventoryId,
      pool: stockPoolId,
      left: sql<number>`sum(${inventoryLevelTable.onHand} - ${inventoryLevelTable.reserved})`.mapWith(
        Number,
      ),
    })
    .from(inventoryLevelTable)
    .innerJoin(
      stockPoolLocationTable,
      eq(stockPoolLocationTable.locationId, inventoryLevelTable.locationId),
    )
    .where(inArray(inventoryLevelTable.inventoryId, ids))
    .groupBy(inventoryLevelTable.inventoryId, stockPoolId);
  const moved = new Set(at.map(({ id }) => id));
  return (id: string) => {
    const lefts = new Map([...moved].map((pool) => [pool, 0]));
    for (const row of held) {
      if (row.id === id) {
        lefts.set(row.pool, row.left);
      }
    }
    return [...lefts].map(([pool, left]) => ({
      before: left,
      moved: moved.has(pool),
    }));
  };
}

export async function adjustedConsumers(
  tx: Tx,
  updates: NonNullable<ProductModel.inventoryOperations["update"]>,
  locationId: string,
) {
  const adjustments = new Map(
    updates.flatMap((update) =>
      update.adjust || update.lowStockAt !== undefined
        ? [[update.id, update] as const]
        : [],
    ),
  );
  if (!adjustments.size) {
    return [];
  }
  const current = await tx
    .select({
      id: inventoryTable.id,
      before: available.mapWith(Number),
      lowStockBefore: inventoryTable.lowStockAt,
    })
    .from(inventoryTable)
    .where(inArray(inventoryTable.id, [...adjustments.keys()]));
  const perPool = await leftPerPool(tx, [...adjustments.keys()], locationId);
  const { refresh } = await crossedConsumers(
    tx,
    current.flatMap(({ id, before: total, lowStockBefore }) => {
      const { adjust = 0, lowStockAt = lowStockBefore } =
        adjustments.get(id) ?? {};
      return [{ before: total, moved: true }, ...perPool(id)].map(
        ({ before, moved }) => ({
          id,
          before,
          after: moved ? before + adjust : before,
          lowStockAt,
          lowStockBefore,
        }),
      );
    }),
  );
  return refresh;
}

export async function stockConflict(
  tx: Tx,
  {
    held = [],
    linked,
    deletedVariants = [],
    relabeled = [],
    updated = [],
    deletedStocks = [],
  }: {
    deletedStocks?: string[];
    deletedVariants?: string[];
    held?: string[];
    linked: string[];
    relabeled?: string[];
    updated?: string[];
  },
) {
  const locked = await lockStock(tx, [...held, ...linked]);
  const missing = linked.filter((inventoryId) => !locked.has(inventoryId));
  if (missing.length) {
    return new StockNotFound(missing);
  }
  const changedVariants = [...deletedVariants, ...relabeled, ...updated];
  if (changedVariants.length) {
    await lockVariants(tx, inArray(productVariantTable.id, changedVariants));
  }
  const reserved = reservedConflict(
    await pendingVariants(tx, [...deletedVariants, ...relabeled]),
    deletedVariants,
    relabeled,
  );
  if (reserved) {
    return reserved;
  }
  return await stockReserved(tx, deletedStocks);
}

export async function writeStock(
  tx: Tx,
  productId: string,
  {
    vOps = {},
    stockOps = {},
    unlinked,
    relinked,
    touched,
    locationId,
    bundleVariants = [],
  }: {
    bundleVariants?: string[];
    locationId: string;
    relinked: { id: string; attributeValueIds?: string[] }[];
    stockOps?: ProductModel.inventoryOperations;
    touched: string[];
    unlinked: { id: string }[];
    vOps?: ProductModel.singleVariantOperations;
  },
) {
  if (vOps.delete?.length) {
    await tx
      .delete(productVariantTable)
      .where(inArray(productVariantTable.id, vOps.delete));
  }
  const restocked = await updateVariants(tx, vOps.update ?? []);
  const { moves, refs } = await writeInventories(
    tx,
    productId,
    stockOps,
    bundleVariants,
    locationId,
  );
  if (unlinked.length) {
    await unlinkAttributeValues(
      tx,
      unlinked.map((variant) => variant.id),
    );
  }
  await linkAttributeValues(tx, relinked);
  await linkStock(tx, productId, restocked, refs);
  await insertVariants(tx, productId, vOps.create ?? [], refs);
  const shown = await refreshBundleStock(tx, bundleVariants);
  await refreshPerUnit(tx, [...touched, ...refs.values()]);
  const crossed = await crossedConsumers(tx, moves);
  const listed = await refreshListing(tx, [
    ...new Set([productId, ...crossed.refresh]),
  ]);
  return [...crossed.purge, ...listed, ...shown];
}
