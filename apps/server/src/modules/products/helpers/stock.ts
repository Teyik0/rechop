import type { Tx } from "@spice-world/server/lib/db";
import { rowColumn } from "@spice-world/server/lib/db";
import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  notInArray,
  or,
  sql,
} from "drizzle-orm";

import {
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTable,
  productVariantTable,
  variantComponentTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { RELINKED } from "../constants";
import {
  ComponentNotFound,
  InvalidComponent,
  StockNotFound,
  StockReserved,
} from "../errors";
import type * as ProductModel from "../model";
import type { StockMove } from "./listing";
import {
  available,
  crossedConsumers,
  drawsOf,
  packsOf,
  refreshListing,
  refreshPerUnit,
} from "./listing";
import { renamed } from "./purge";
import type { StockRefs } from "./variants";
import {
  insertVariants,
  linkAttributeValues,
  linkComponents,
  linkStock,
  lockVariants,
  pendingVariants,
  reservedConflict,
  unlinkAttributeValues,
  updateVariants,
} from "./variants";

export async function updateStock(
  tx: Pick<Tx, "update">,
  {
    id,
    name,
    adjust = 0,
    lowStockAt,
  }: NonNullable<ProductModel.inventoryOperations["update"]>[number],
): Promise<StockMove> {
  const [moved] = await tx
    .update(inventoryTable)
    .set({
      onHand: sql`${inventoryTable.onHand} + ${adjust}`,
      name,
      lowStockAt,
    })
    .where(eq(inventoryTable.id, id))
    .returning({
      after: available.mapWith(Number),
      lowStockAt: inventoryTable.lowStockAt,
      lowStockBefore: rowColumn("old", inventoryTable.lowStockAt),
      productId: inventoryTable.productId,
    });
  const after = moved?.after ?? 0;
  return {
    id,
    before: after - adjust,
    after,
    lowStockAt: moved?.lowStockAt ?? 0,
    lowStockBefore: moved?.lowStockBefore ?? 0,
    productId: moved?.productId ?? null,
  };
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
): Promise<StockRefs> {
  const rows = inventories.map(({ ref, quantity, ...inventory }) => ({
    ...inventory,
    onHand: quantity,
    ref,
    id: Bun.randomUUIDv7(),
    productId,
  }));
  if (rows.length) {
    await tx.insert(inventoryTable).values(rows.map(({ ref, ...row }) => row));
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
) {
  if (deleted.length) {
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
    moves.push(await updateStock(tx, stock));
  }
  return { moves, refs: await insertInventories(tx, productId, create) };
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
}: ProductModel.variantOperations = {}) => linkedIds([...create, ...update]);

export const componentIds = (
  variants: { components?: { variantId: string }[] | null }[],
) =>
  variants.flatMap(({ components }) =>
    (components ?? []).map(({ variantId }) => variantId),
  );

export const heldBy = ({
  create = [],
  update = [],
}: ProductModel.variantOperations = {}) => componentIds([...create, ...update]);

const changedVariants = (
  current: ProductModel.productResult,
  key: "stock" | "components",
  vOps: ProductModel.variantOperations = {},
  requestedStatus?: ProductModel.productStatus,
) => {
  const relisted =
    requestedStatus !== undefined && requestedStatus !== current.status;
  const changed = new Set([
    ...(vOps.delete ?? []),
    ...(vOps.update ?? [])
      .filter((variant) => variant[key] !== undefined)
      .map((variant) => variant.id),
  ]);
  return current.variants.filter(
    (variant) => relisted || changed.has(variant.id),
  );
};

const heldStock = (
  current: ProductModel.productResult,
  vOps: ProductModel.variantOperations = {},
  stockOps: ProductModel.inventoryOperations = {},
  requestedStatus?: ProductModel.productStatus,
) => [
  ...changedVariants(current, "stock", vOps, requestedStatus).flatMap(
    ({ stock }) => (stock ?? []).map((link) => link.inventoryId),
  ),
  ...(stockOps.update ?? []).map((stock) => stock.id),
  ...(stockOps.delete ?? []),
  ...(stockOps.release ?? []),
];

export const stockScope = (
  current: ProductModel.productResult,
  {
    vOps,
    stockOps,
    requestedStatus,
    translations,
    categoryId,
  }: Pick<ProductModel.patchBody, "translations" | "categoryId"> & {
    requestedStatus?: ProductModel.productStatus;
    stockOps?: ProductModel.inventoryOperations;
    vOps?: ProductModel.variantOperations;
  },
) => {
  const { update = [] } = vOps ?? {};
  return {
    packsStale: Boolean(
      renamed(translations, current.translations) ||
      requestedStatus !== undefined ||
      vOps ||
      categoryId,
    ),
    deletedVariants: vOps?.delete,
    deletedStocks: stockOps?.delete,
    updated: update.map(({ id }) => id),
    held: heldStock(current, vOps, stockOps, requestedStatus),
    linked: linkedBy(vOps),
    components: [
      ...heldBy(vOps),
      ...componentIds(
        changedVariants(current, "components", vOps, requestedStatus),
      ),
    ],
    packs: update.flatMap(({ id, components }) => (components ? [id] : [])),
    restocked: update.flatMap(({ id, stock }) =>
      stock === undefined ? [] : [id],
    ),
  };
};

export async function lockConsumers(
  tx: Tx,
  productId: string,
  {
    restocked,
    updates = [],
    packsStale,
  }: {
    packsStale: boolean;
    restocked: string[];
    updates?: NonNullable<ProductModel.inventoryOperations["update"]>;
  },
) {
  const packed = await packsOf(
    tx,
    inArray(variantComponentTable.componentId, restocked),
  );
  await lockProducts(tx, [
    productId,
    ...(await adjustedConsumers(tx, updates)),
    ...packed,
  ]);
  return {
    packed,
    shown: packsStale
      ? await packsOf(
          tx,
          eq(variantComponentTable.componentProductId, productId),
        )
      : [],
  };
}

async function lockStock(tx: Tx, inventoryIds: string[], components: string[]) {
  const locked =
    inventoryIds.length || components.length
      ? await tx
          .select({ id: inventoryTable.id })
          .from(inventoryTable)
          .where(
            or(
              inArray(inventoryTable.id, inventoryIds),
              inArray(
                inventoryTable.id,
                tx
                  .select({ id: variantInventoryTable.inventoryId })
                  .from(variantInventoryTable)
                  .where(inArray(variantInventoryTable.variantId, components)),
              ),
            ),
          )
          .orderBy(asc(inventoryTable.id))
          .for("update")
      : [];
  return new Set(locked.map(({ id }) => id));
}

export async function lockProductStock(tx: Tx, productIds: string[]) {
  const draws = drawsOf(tx, ({ productId }) => inArray(productId, productIds));
  return await tx
    .select({ id: inventoryTable.id, productId: inventoryTable.productId })
    .from(inventoryTable)
    .where(
      or(
        inArray(inventoryTable.productId, productIds),
        sql`${inventoryTable.id} = any(array(${tx
          .select({ id: draws.inventoryId })
          .from(draws)}))`,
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
  const draws = drawsOf(tx, ({ productId }) => inArray(productId, productIds));
  const [relinked] = await tx
    .select({ id: draws.inventoryId })
    .from(draws)
    .where(
      notInArray(
        draws.inventoryId,
        locked.map((stock) => stock.id),
      ),
    )
    .limit(1);
  return relinked !== undefined;
}

export async function lockBulk(tx: Tx, ids: string[]) {
  const stocks = await lockProductStock(tx, ids);
  await lockVariants(tx, inArray(productVariantTable.productId, ids));
  const locked = await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, ids))
    .orderBy(productTable.id)
    .for("update");
  return (await relinkedStock(tx, ids, stocks))
    ? RELINKED
    : { stocks, found: locked.map((row) => row.id) };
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

export async function adjustedConsumers(
  tx: Tx,
  updates: NonNullable<ProductModel.inventoryOperations["update"]>,
) {
  const adjustments = new Map(
    updates.flatMap(({ id, adjust }) =>
      adjust ? [[id, adjust] as const] : [],
    ),
  );
  const current = adjustments.size
    ? await tx
        .select({ id: inventoryTable.id, before: available.mapWith(Number) })
        .from(inventoryTable)
        .where(inArray(inventoryTable.id, [...adjustments.keys()]))
    : [];
  return await crossedConsumers(
    tx,
    current.map(({ id, before }) => ({
      id,
      before,
      after: before + (adjustments.get(id) ?? 0),
    })),
  );
}

export async function stockConflict(
  tx: Tx,
  {
    held = [],
    linked,
    components = [],
    packs = [],
    deletedVariants = [],
    relabeled = [],
    updated = [],
    deletedStocks = [],
  }: {
    components?: string[];
    deletedStocks?: string[];
    deletedVariants?: string[];
    held?: string[];
    linked: string[];
    packs?: string[];
    relabeled?: string[];
    updated?: string[];
  },
) {
  const locked = await lockStock(tx, [...held, ...linked], components);
  const missing = linked.filter((inventoryId) => !locked.has(inventoryId));
  if (missing.length) {
    return new StockNotFound(missing);
  }
  const changed = [...deletedVariants, ...relabeled, ...updated, ...components];
  const variants = changed.length
    ? await lockVariants(tx, inArray(productVariantTable.id, changed))
    : [];
  const owners = new Map(variants.map(({ id, productId }) => [id, productId]));
  const unknown = components.filter((variantId) => !owners.has(variantId));
  if (unknown.length) {
    return new ComponentNotFound(unknown);
  }
  if (
    await tx.$count(
      variantInventoryTable,
      and(
        inArray(variantInventoryTable.variantId, components),
        notInArray(variantInventoryTable.inventoryId, [...locked]),
      ),
    )
  ) {
    return RELINKED;
  }
  if (
    await tx.$count(
      variantComponentTable,
      or(
        inArray(variantComponentTable.variantId, components),
        inArray(variantComponentTable.componentId, packs),
      ),
    )
  ) {
    return new InvalidComponent(
      "A pack cannot hold another pack, nor be held by one",
    );
  }
  const reserved = reservedConflict(
    await pendingVariants(tx, [...deletedVariants, ...relabeled]),
    deletedVariants,
    relabeled,
  );
  if (reserved) {
    return reserved;
  }
  return (
    (await stockReserved(tx, deletedStocks)) ?? {
      locked: [...locked],
      owners,
    }
  );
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
    owners,
    packs,
  }: {
    owners: Map<string, string>;
    packs: string[];
    relinked: { id: string; attributeValueIds?: string[] }[];
    stockOps?: ProductModel.inventoryOperations;
    touched: string[];
    unlinked: { id: string }[];
    vOps?: ProductModel.variantOperations;
  },
) {
  if (vOps.delete?.length) {
    await tx
      .delete(productVariantTable)
      .where(inArray(productVariantTable.id, vOps.delete));
  }
  const { restocked, recomposed } = await updateVariants(tx, vOps.update ?? []);
  const { moves, refs } = await writeInventories(tx, productId, stockOps);
  if (unlinked.length) {
    await unlinkAttributeValues(
      tx,
      unlinked.map((variant) => variant.id),
    );
  }
  await linkAttributeValues(tx, relinked);
  await linkStock(tx, productId, restocked, refs);
  await linkComponents(tx, productId, recomposed, owners);
  await insertVariants(tx, productId, vOps.create ?? [], refs, owners);
  await refreshPerUnit(tx, [...touched, ...refs.values()]);
  const crossed = await crossedConsumers(tx, moves);
  await refreshListing(tx, [...new Set([productId, ...crossed, ...packs])]);
  return [...crossed, ...packs];
}
