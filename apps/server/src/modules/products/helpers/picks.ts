import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, exists, sql } from "drizzle-orm";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  collectionProductTable,
  inventoryTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { leftIn } from "../../locations/helpers/queries";
import { PickOptionNotFound, ProductNotFound } from "../errors";
import type * as ProductModel from "../model";
import { MAX_PICKABLE_VARIANTS } from "../model";
import { pickView } from "./bundle-view";
import { available } from "./listing";
import { pooledStock } from "./pooled";
import { componentProduct, pickableVariant } from "./queries";

interface Cursor {
  out: boolean;
  position: number;
  variantId: string;
}

const cursorOf = ({ out, position, variantId }: Cursor) =>
  `${out ? 1 : 0}.${position}.${variantId}`;

const readCursor = (cursor: string): Cursor => {
  const [out, position, variantId] = cursor.split(".");
  return {
    out: out === "1",
    position: Number(position),
    variantId: variantId as string,
  };
};

export async function pickOption(
  tx: Pick<Tx, "select">,
  {
    id,
    optionId,
    status,
  }: { id: string; optionId: string; status?: ProductModel.productStatus },
) {
  const option = tx
    .select({ id: bundleSlotOptionTable.collectionId })
    .from(bundleSlotOptionTable)
    .innerJoin(
      bundleSlotTable,
      eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
    )
    .where(
      and(
        eq(bundleSlotOptionTable.id, optionId),
        eq(bundleSlotTable.bundleProductId, productTable.id),
      ),
    );
  const [pack] = await tx
    .select({ collectionId: sql<string | null>`(${option})` })
    .from(productTable)
    .where(
      and(eq(productTable.id, id), status && eq(productTable.status, status)),
    );
  if (!pack) {
    return new ProductNotFound();
  }
  return pack.collectionId ?? new PickOptionNotFound();
}

export async function pagePicks(
  tx: Pick<Tx, "select" | "query">,
  collectionId: string,
  {
    cursor,
    take = MAX_PICKABLE_VARIANTS,
    pool,
  }: { cursor?: string; take?: number; pool?: string },
) {
  const left = pool ? leftIn(pool, inventoryTable.id) : available;
  const out = sql<boolean>`${exists(
    tx
      .select({ id: variantInventoryTable.inventoryId })
      .from(variantInventoryTable)
      .innerJoin(
        inventoryTable,
        eq(inventoryTable.id, variantInventoryTable.inventoryId),
      )
      .where(
        and(
          eq(variantInventoryTable.variantId, productVariantTable.id),
          sql`${left} < ${variantInventoryTable.quantityPerUnit}`,
        ),
      ),
  )}`;
  const after = cursor ? readCursor(cursor) : undefined;
  const rows = await tx
    .select({
      variantId: productVariantTable.id,
      out: out.as("out"),
      position: collectionProductTable.position,
    })
    .from(collectionProductTable)
    .innerJoin(
      productTable,
      and(
        eq(productTable.id, collectionProductTable.productId),
        eq(productTable.status, "PUBLISHED"),
        eq(productTable.kind, "SINGLE"),
      ),
    )
    .innerJoin(
      productVariantTable,
      eq(productVariantTable.productId, productTable.id),
    )
    .where(
      and(
        eq(collectionProductTable.collectionId, collectionId),
        after &&
          sql`(${out}, ${collectionProductTable.position}, ${productVariantTable.id}) > (${after.out}::boolean, ${after.position}::int, ${after.variantId}::uuid)`,
      ),
    )
    .orderBy(
      asc(out),
      asc(collectionProductTable.position),
      asc(productVariantTable.id),
    )
    .limit(take + 1);
  const page = rows.slice(0, take);
  const variants = await pooledStock(
    tx,
    page.length
      ? await tx.query.productVariant.findMany({
          ...pickableVariant,
          where: { id: { in: page.map((row) => row.variantId) } },
          with: {
            ...pickableVariant.with,
            product: componentProduct,
          },
        })
      : [],
    pool,
  );
  const views = new Map(
    variants.map((variant) => [variant.id, pickView(variant, variant.product)]),
  );
  const last = page.at(-1);
  return {
    picks: page.flatMap((row) => views.get(row.variantId) ?? []),
    next: rows.length > take && last ? cursorOf(last) : null,
  };
}
