import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  bundleVariantTranslationTable,
  inventoryLevelTable,
  inventoryTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { inDefaultLocale } from "../../locales/helpers/queries";
import { RELINKED } from "../../products/constants";
import { choiceVariants } from "../../products/helpers/choice";
import { packsFrom } from "../../products/helpers/ready";
import { lockStock } from "../../products/helpers/stock";
import {
  AssemblyShort,
  PackNotAssemblable,
  PackVariantNotFound,
  ReadyShort,
} from "../errors";
import type * as InventoryModel from "../model";
import { translationOf } from "./queries";

const recipeLevel = alias(inventoryLevelTable, "recipeLevel");
const levelLeft = sql<number>`coalesce(${recipeLevel.onHand} - ${recipeLevel.reserved}, 0)`;

export async function readRecipe(
  tx: Tx,
  variantId: string,
  locationId: string,
): Promise<
  InventoryModel.assemblyResult | PackVariantNotFound | PackNotAssemblable
> {
  const [pack] = await tx
    .select({
      productId: productVariantTable.productId,
      kind: productTable.kind,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .where(eq(productVariantTable.id, variantId));
  if (pack?.kind !== "BUNDLE") {
    return new PackVariantNotFound();
  }
  if ((await choiceVariants(tx, [variantId])).length) {
    return new PackNotAssemblable(
      "This pack lets the customer choose: only a fixed pack can be assembled ahead.",
    );
  }
  const stocks = await tx
    .select({
      inventoryId: variantInventoryTable.inventoryId,
      name: inventoryTable.name,
      productName: productTranslationTable.name,
      dimension: inventoryTable.dimension,
      perPack: variantInventoryTable.quantityPerUnit,
      quantity: levelLeft.mapWith(Number),
      lowStockAt: inventoryTable.lowStockAt,
      state: sql<
        InventoryModel.inventoryResult["state"]
      >`case when ${levelLeft} < ${variantInventoryTable.quantityPerUnit} then 'out' when ${levelLeft} <= ${inventoryTable.lowStockAt} then 'low' else 'in' end`,
    })
    .from(variantInventoryTable)
    .innerJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .leftJoin(
      recipeLevel,
      and(
        eq(recipeLevel.inventoryId, inventoryTable.id),
        eq(recipeLevel.locationId, locationId),
      ),
    )
    .leftJoin(productTranslationTable, translationOf(inventoryTable.productId))
    .where(eq(variantInventoryTable.variantId, variantId))
    .orderBy(asc(inventoryTable.name), asc(inventoryTable.id));
  if (!stocks.length) {
    return new PackNotAssemblable(
      "This pack draws from no tracked stock: there is nothing to assemble it from.",
    );
  }
  const [ready] = await tx
    .select({
      inventoryId: productVariantTable.readyStockId,
      left: levelLeft.mapWith(Number),
    })
    .from(productVariantTable)
    .leftJoin(
      recipeLevel,
      and(
        eq(recipeLevel.inventoryId, productVariantTable.readyStockId),
        eq(recipeLevel.locationId, locationId),
      ),
    )
    .where(
      and(
        eq(productVariantTable.id, variantId),
        isNotNull(productVariantTable.readyStockId),
      ),
    );
  return {
    variantId,
    productId: pack.productId,
    locationId,
    readyStockId: ready?.inventoryId ?? null,
    ready: ready?.left ?? null,
    available: packsFrom(stocks) ?? 0,
    stocks,
  };
}

export function assemblyProblem(
  { available, ready, stocks }: InventoryModel.assemblyResult,
  quantity: number,
) {
  const short = stocks.filter(
    ({ quantity: left, perPack }) => left < perPack * quantity,
  );
  if (short.length) {
    return new AssemblyShort(short, available);
  }
  if ((ready ?? 0) + quantity < 0) {
    return new ReadyShort(ready ?? 0);
  }
}

export async function lockRecipe(
  tx: Tx,
  variantId: string,
  locationId: string,
) {
  const seen = await readRecipe(tx, variantId, locationId);
  if (seen instanceof Error) {
    return seen;
  }
  const locked = await lockStock(tx, [
    ...seen.stocks.map((stock) => stock.inventoryId),
    ...(seen.readyStockId ? [seen.readyStockId] : []),
  ]);
  await tx
    .select({ id: productVariantTable.id })
    .from(productVariantTable)
    .where(eq(productVariantTable.id, variantId))
    .for("update");
  const recipe = await readRecipe(tx, variantId, locationId);
  if (recipe instanceof Error) {
    return recipe;
  }
  const drawn = [
    ...recipe.stocks.map((stock) => stock.inventoryId),
    ...(recipe.readyStockId ? [recipe.readyStockId] : []),
  ];
  return drawn.every((id) => locked.has(id)) ? recipe : RELINKED;
}

export async function readyStockOf(
  tx: Tx,
  { variantId, productId, readyStockId }: InventoryModel.assemblyResult,
) {
  if (readyStockId) {
    return { id: readyStockId, created: false };
  }
  const [named] = await tx
    .select({ name: bundleVariantTranslationTable.name })
    .from(bundleVariantTranslationTable)
    .where(
      and(
        eq(bundleVariantTranslationTable.variantId, variantId),
        inDefaultLocale(bundleVariantTranslationTable),
      ),
    );
  const id = Bun.randomUUIDv7();
  await tx.insert(inventoryTable).values({
    id,
    productId,
    name: `${(named?.name ?? "pack").slice(0, 70)} ready-made ${id.slice(-6)}`,
    dimension: "COUNT",
    lowStockAt: 1,
  });
  await tx
    .update(productVariantTable)
    .set({ readyStockId: id })
    .where(eq(productVariantTable.id, variantId));
  return { id, created: true };
}
