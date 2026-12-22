import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { alias, union } from "drizzle-orm/pg-core";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  collectionProductTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { patchProblem } from "../../errors";
import { stockLocation } from "../../locations/helpers/queries";
import type { PricedVariants } from "../../price-lists/helpers/prices";
import { lockPricedStores } from "../../price-lists/helpers/queries";
import type { References } from "../../shared";
import { RELINKED } from "../constants";
import { ProductInBundle } from "../errors";
import type * as ProductModel from "../model";
import {
  lockCollections,
  membersOf,
  offersMoved,
  stockOfProducts,
} from "./choice";
import { drawsReady, readyStockId } from "./ready";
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

export async function drawnBy(tx: Pick<Tx, "select">, variantIds: string[]) {
  if (!variantIds.length) {
    return [];
  }
  const rows = await union(
    tx
      .select({ inventoryId: variantInventoryTable.inventoryId })
      .from(variantInventoryTable)
      .where(inArray(variantInventoryTable.variantId, variantIds)),
    tx
      .select({ inventoryId: readyStockId })
      .from(productVariantTable)
      .where(and(inArray(productVariantTable.id, variantIds), drawsReady())),
  );
  return rows.map((row) => row.inventoryId);
}

export const readComponents = async (tx: Tx, variantIds: string[]) =>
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
    collectionIds,
    editedCollectionIds = [],
    productIds,
  }: {
    bundleVariantIds: string[];
    collectionIds: string[];
    componentVariantIds: string[];
    editedCollectionIds?: string[];
    inventoryIds: string[];
    productIds: string[];
  },
) {
  const members = await membersOf(tx, collectionIds);
  const locked = await lockStock(tx, [
    ...(await drawnBy(tx, [...bundleVariantIds, ...componentVariantIds])),
    ...(await stockOfProducts(tx, members)),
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
  const drawn = await drawnBy(tx, variantIds);
  if (drawn.some((inventoryId) => !locked.has(inventoryId))) {
    return RELINKED;
  }
  await lockProducts(tx, [...productIds, ...members]);
  await lockCollections(
    tx,
    [...new Set([...collectionIds, ...editedCollectionIds])],
    editedCollectionIds.length ? "update" : "share",
  );
  const settled = await membersOf(tx, collectionIds);
  const restocked = await stockOfProducts(tx, settled);
  if (
    settled.join() !== members.join() ||
    restocked.some((inventoryId) => !locked.has(inventoryId))
  ) {
    return RELINKED;
  }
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

const heldBy = (tx: Pick<Tx, "selectDistinct">) =>
  tx
    .selectDistinct({
      productId: bundleSlotOptionTable.componentProductId,
      collectionId: bundleSlotOptionTable.collectionId,
      packId: productTable.id,
      status: productTable.status,
    })
    .from(bundleSlotOptionTable)
    .innerJoin(
      bundleSlotTable,
      eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
    )
    .innerJoin(
      productTable,
      eq(productTable.id, bundleSlotTable.bundleProductId),
    );

export async function packedProducts(
  tx: Pick<Tx, "selectDistinct">,
  products: { collections?: References; id: string }[],
  next = new Map<string, ProductModel.productStatus>(),
) {
  const { componentProductId, collectionId } = bundleSlotOptionTable;
  const ids = products.map(({ id }) => id);
  const members = await tx
    .selectDistinct({
      id: collectionProductTable.productId,
      collectionId: collectionProductTable.collectionId,
    })
    .from(collectionProductTable)
    .where(inArray(collectionProductTable.productId, ids));
  const collectionIds = [
    ...members.map((member) => member.collectionId),
    ...products.flatMap(({ collections }) => collections?.add ?? []),
  ];
  const holdings = await heldBy(tx).where(
    or(inArray(componentProductId, ids), inArray(collectionId, collectionIds)),
  );
  const live = holdings.filter(
    ({ packId, status }) => (next.get(packId) ?? status) !== "ARCHIVED",
  );
  const held = new Set(live.map(({ productId }) => productId));
  const offers = new Set(live.map((holding) => holding.collectionId));
  return new Set(
    products.flatMap(({ id, collections: { add = [], remove = [] } = {} }) =>
      held.has(id) ||
      add.some((one) => offers.has(one)) ||
      members.some(
        (one) =>
          one.id === id &&
          offers.has(one.collectionId) &&
          !remove.includes(one.collectionId),
      )
        ? [id]
        : [],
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
    packs,
    collectionIds,
    prices,
    heldStores,
    locationId,
    ...refs
  }: Parameters<typeof stockConflict>[1] & {
    blocking: ProductModel.productStatus[];
    collectionIds: string[];
    heldStores: string[];
    locationId: string | undefined;
    packs: string[] | false;
    prices: PricedVariants | undefined;
    productId: string;
    restocked: string[];
    stockUpdates: Parameters<typeof adjustedConsumers>[1];
    to: ProductModel.productStatus | undefined;
    variantIds: string[];
  },
) {
  const unpriced = await lockPricedStores(tx, prices, heldStores);
  if (unpriced instanceof Error) {
    return unpriced;
  }
  const location = await stockLocation(tx, locationId);
  if (location instanceof Error) {
    return patchProblem([location]);
  }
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
    ...(packs || []),
    ...(await adjustedConsumers(tx, stockUpdates, location)),
    ...bundles.map((bundle) => bundle.productId),
  ]);
  if (
    packs &&
    (await offersMoved(tx, { productIds: [productId], collectionIds }, packs))
  ) {
    return RELINKED;
  }
  const live = blocking.length
    ? await bundlesOf(tx, variantIds, inArray(productTable.status, blocking))
    : [];
  if (live.length) {
    return inBundleProblem(
      [...new Set(live.map((bundle) => bundle.productId))],
      to,
    );
  }
  return { bundleVariants, locationId: location };
}

export async function packsHoldingStock(
  tx: Pick<Tx, "selectDistinct">,
  inventoryIds: string[],
) {
  if (!inventoryIds.length) {
    return [];
  }
  const rows = await tx
    .selectDistinct({ productId: bundleSlotTable.bundleProductId })
    .from(bundleSlotOptionTable)
    .innerJoin(
      bundleSlotTable,
      eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
    )
    .where(inArray(bundleSlotOptionTable.inventoryId, inventoryIds));
  return rows.map((row) => row.productId);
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
