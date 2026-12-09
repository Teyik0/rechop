import type { db, Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { patchProblem } from "../../errors";
import { RELINKED } from "../constants";
import { ProductInBundle } from "../errors";
import type * as ProductModel from "../model";
import { refreshListing, refreshPerUnit } from "./listing";
import {
  adjustedConsumers,
  lockProducts,
  lockStock,
  stockConflict,
} from "./stock";

export const blockingPacks = (
  from: ProductModel.productStatus,
  to: ProductModel.productStatus | undefined,
): ProductModel.productStatus[] => {
  if (to === undefined || to === from) {
    return [];
  }
  if (to === "ARCHIVED") {
    return ["DRAFT", "PUBLISHED"];
  }
  return from === "PUBLISHED" ? ["PUBLISHED"] : [];
};

export const inBundleProblem = (
  bundleIds: string[],
  to: ProductModel.productStatus | undefined,
) =>
  new ProductInBundle(
    bundleIds,
    to === "ARCHIVED"
      ? undefined
      : `Published packs ${bundleIds.join(", ")} hold a variant of this product: unpublish them or remove the variant from their slots first.`,
  );

export async function refreshBundleStock(
  tx: Tx,
  bundleVariantIds: string[],
): Promise<string[]> {
  if (!bundleVariantIds.length) {
    return [];
  }
  const removed = await tx
    .delete(variantInventoryTable)
    .where(inArray(variantInventoryTable.variantId, bundleVariantIds))
    .returning({ inventoryId: variantInventoryTable.inventoryId });
  const drawn = tx
    .select({
      variantId: sql<string>`${bundleSlotTable.bundleVariantId}`.as(
        "variantId",
      ),
      productId: sql<string>`${bundleSlotTable.bundleProductId}`.as(
        "productId",
      ),
      inventoryId:
        sql<string>`coalesce(${variantInventoryTable.inventoryId}, ${bundleSlotOptionTable.inventoryId})`.as(
          "inventoryId",
        ),
      quantityPerUnit:
        sql<number>`${bundleSlotTable.quantity}::bigint * coalesce(${variantInventoryTable.quantityPerUnit}, 1)`.as(
          "quantityPerUnit",
        ),
    })
    .from(bundleSlotTable)
    .innerJoin(
      bundleSlotOptionTable,
      eq(bundleSlotOptionTable.slotId, bundleSlotTable.id),
    )
    .leftJoin(
      variantInventoryTable,
      eq(
        variantInventoryTable.variantId,
        bundleSlotOptionTable.componentVariantId,
      ),
    )
    .where(inArray(bundleSlotTable.bundleVariantId, bundleVariantIds))
    .as("drawn");
  const added = await tx
    .insert(variantInventoryTable)
    .select(
      tx
        .select({
          variantId: drawn.variantId,
          inventoryId: drawn.inventoryId,
          productId: drawn.productId,
          quantityPerUnit: sql<number>`sum(${drawn.quantityPerUnit})`.as(
            "quantityPerUnit",
          ),
        })
        .from(drawn)
        .where(isNotNull(drawn.inventoryId))
        .groupBy(drawn.variantId, drawn.inventoryId, drawn.productId),
    )
    .returning({ inventoryId: variantInventoryTable.inventoryId });
  await refreshPerUnit(tx, [
    ...new Set([...removed, ...added].map((row) => row.inventoryId)),
  ]);
  const owners = await tx
    .selectDistinct({ productId: productVariantTable.productId })
    .from(productVariantTable)
    .where(inArray(productVariantTable.id, bundleVariantIds));
  return await refreshListing(
    tx,
    owners.map((owner) => owner.productId),
  );
}

export async function bundlesOf(
  tx: Pick<Tx, "selectDistinct">,
  variantIds: string[],
  where = sql`true`,
) {
  if (!variantIds.length) {
    return [];
  }
  return await tx
    .selectDistinct({
      variantId: bundleSlotTable.bundleVariantId,
      productId: bundleSlotTable.bundleProductId,
    })
    .from(bundleSlotOptionTable)
    .innerJoin(
      bundleSlotTable,
      eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
    )
    .innerJoin(
      productTable,
      eq(productTable.id, bundleSlotTable.bundleProductId),
    )
    .where(
      and(inArray(bundleSlotOptionTable.componentVariantId, variantIds), where),
    )
    .orderBy(bundleSlotTable.bundleVariantId);
}

export async function drawnBy(
  tx: Pick<Tx, "selectDistinct">,
  variantIds: string[],
) {
  if (!variantIds.length) {
    return [];
  }
  const rows = await tx
    .selectDistinct({ inventoryId: variantInventoryTable.inventoryId })
    .from(variantInventoryTable)
    .where(inArray(variantInventoryTable.variantId, variantIds));
  return rows.map((row) => row.inventoryId);
}

export const readComponents = async (
  tx: Tx | typeof db,
  variantIds: string[],
) =>
  variantIds.length
    ? await tx
        .select({
          id: productVariantTable.id,
          productId: productVariantTable.productId,
          kind: productTable.kind,
          status: productTable.status,
        })
        .from(productVariantTable)
        .innerJoin(
          productTable,
          eq(productTable.id, productVariantTable.productId),
        )
        .where(inArray(productVariantTable.id, variantIds))
    : [];

export type Components = Awaited<ReturnType<typeof readComponents>>;

export async function lockBundleWrite(
  tx: Tx,
  {
    bundleVariantIds,
    componentVariantIds,
    inventoryIds,
    productIds,
  }: {
    bundleVariantIds: string[];
    componentVariantIds: string[];
    inventoryIds: string[];
    productIds: string[];
  },
) {
  const locked = await lockStock(tx, [
    ...(await drawnBy(tx, [...bundleVariantIds, ...componentVariantIds])),
    ...inventoryIds,
  ]);
  const variantIds = [
    ...new Set([...bundleVariantIds, ...componentVariantIds]),
  ];
  if (variantIds.length) {
    await tx
      .select({ id: productVariantTable.id })
      .from(productVariantTable)
      .where(inArray(productVariantTable.id, variantIds))
      .orderBy(asc(productVariantTable.id))
      .for("no key update");
  }
  const drawn = await drawnBy(tx, componentVariantIds);
  if (drawn.some((inventoryId) => !locked.has(inventoryId))) {
    return RELINKED;
  }
  await lockProducts(tx, productIds);
  return locked;
}

const bundleProduct = alias(productTable, "bundleProduct");

export async function bundleLinks(
  tx: Pick<Tx, "selectDistinct">,
  productIds: string[],
) {
  return await tx
    .selectDistinct({
      bundleId: bundleSlotTable.bundleProductId,
      bundleStatus: bundleProduct.status,
      productId: productTable.id,
      productStatus: productTable.status,
    })
    .from(bundleSlotTable)
    .innerJoin(
      bundleSlotOptionTable,
      eq(bundleSlotOptionTable.slotId, bundleSlotTable.id),
    )
    .innerJoin(
      bundleProduct,
      eq(bundleProduct.id, bundleSlotTable.bundleProductId),
    )
    .innerJoin(
      productTable,
      eq(productTable.id, bundleSlotOptionTable.componentProductId),
    )
    .where(
      or(
        inArray(bundleSlotTable.bundleProductId, productIds),
        inArray(bundleSlotOptionTable.componentProductId, productIds),
      ),
    );
}

export type BundleLink = Awaited<ReturnType<typeof bundleLinks>>[number];

export const linkedProducts = (links: BundleLink[]) => [
  ...new Set(links.flatMap(({ bundleId, productId }) => [bundleId, productId])),
];

export async function lockSinglePatch(
  tx: Tx,
  {
    productId,
    variantIds,
    restocked,
    blocking,
    to,
    stockUpdates,
    held = [],
    updated = [],
    ...refs
  }: Parameters<typeof stockConflict>[1] & {
    blocking: ProductModel.productStatus[];
    productId: string;
    restocked: string[];
    stockUpdates: Parameters<typeof adjustedConsumers>[1];
    to: ProductModel.productStatus | undefined;
    variantIds: string[];
  },
) {
  const bundles = await bundlesOf(tx, restocked);
  const bundleVariants = bundles.map((bundle) => bundle.variantId);
  const drawn = await drawnBy(tx, bundleVariants);
  const conflict = await stockConflict(tx, {
    ...refs,
    held: [...held, ...drawn],
    updated: [...updated, ...bundleVariants],
  });
  if (conflict) {
    return patchProblem([conflict]);
  }
  const settled = await bundlesOf(tx, restocked);
  if (settled.some(({ variantId }) => !bundleVariants.includes(variantId))) {
    return RELINKED;
  }
  const locked = new Set([...held, ...drawn, ...refs.linked]);
  const redrawn = await drawnBy(tx, bundleVariants);
  if (redrawn.some((inventoryId) => !locked.has(inventoryId))) {
    return RELINKED;
  }
  await lockProducts(tx, [
    productId,
    ...(await adjustedConsumers(tx, stockUpdates)),
    ...bundles.map((bundle) => bundle.productId),
  ]);
  const live = blocking.length
    ? await bundlesOf(tx, variantIds, inArray(productTable.status, blocking))
    : [];
  if (live.length) {
    return inBundleProblem(
      [...new Set(live.map((bundle) => bundle.productId))],
      to,
    );
  }
  return bundleVariants;
}

export async function stockInBundle(
  tx: Pick<Tx, "select">,
  inventoryId: string,
) {
  const [held] = await tx
    .select({ id: bundleSlotOptionTable.id })
    .from(bundleSlotOptionTable)
    .where(eq(bundleSlotOptionTable.inventoryId, inventoryId))
    .limit(1);
  return held !== undefined;
}
