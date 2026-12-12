import type { Tx } from "@rechop/server/lib/db";
import { rowColumn } from "@rechop/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  bundleVariantTranslationTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import type { textEdits, textTranslation } from "../../locales/model";
import { written } from "../../locales/model";
import { insertPrices, writePrices } from "../../price-lists/helpers/prices";
import type * as ProductModel from "../model";

export type ProductOf = Map<string, string>;

type SlotCreate = ProductModel.bundleVariantCreate["slots"][number];
type BundleVariant = ProductModel.bundleResult["variants"][number];

const optionRow = (
  slotId: string,
  { priceDelta = 0, ...option }: ProductModel.slotOption,
  productOf: ProductOf,
) => ({
  id: Bun.randomUUIDv7(),
  slotId,
  priceDelta,
  componentVariantId: "variantId" in option ? option.variantId : null,
  componentProductId:
    "variantId" in option ? (productOf.get(option.variantId) as string) : null,
  inventoryId: "inventoryId" in option ? option.inventoryId : null,
  collectionId: "collectionId" in option ? option.collectionId : null,
  picks: "collectionId" in option,
});

async function insertSlots(
  tx: Tx,
  productId: string,
  created: { variantId: string; slots: SlotCreate[]; from: number }[],
  productOf: ProductOf,
) {
  const slots = created.flatMap(({ variantId, slots: list, from }) =>
    list.map(({ quantity, options }, index) => ({
      row: {
        id: Bun.randomUUIDv7(),
        bundleVariantId: variantId,
        bundleProductId: productId,
        quantity,
        position: from + index,
      },
      options,
    })),
  );
  if (!slots.length) {
    return [];
  }
  await tx.insert(bundleSlotTable).values(slots.map(({ row }) => row));
  await tx
    .insert(bundleSlotOptionTable)
    .values(
      slots.flatMap(({ row, options }) =>
        options.map((option) => optionRow(row.id, option, productOf)),
      ),
    );
  return slots.map(({ row }) => row.id);
}

async function insertNames(
  tx: Tx,
  names: { productId: string; variantId: string; texts: textTranslation[] }[],
) {
  const rows = names.flatMap(({ productId, variantId, texts }) =>
    texts.map(({ locale, name }) => ({ variantId, productId, locale, name })),
  );
  if (rows.length) {
    await tx
      .insert(bundleVariantTranslationTable)
      .values(rows)
      .onConflictDoUpdate({
        target: [
          bundleVariantTranslationTable.variantId,
          bundleVariantTranslationTable.locale,
        ],
        set: {
          name: rowColumn("excluded", bundleVariantTranslationTable.name),
        },
      });
  }
}

export async function insertBundleVariants(
  tx: Tx,
  productId: string,
  variants: ProductModel.bundleVariantCreate[],
  productOf: ProductOf,
) {
  const rows = variants.map((variant) => ({
    ...variant,
    id: Bun.randomUUIDv7(),
    productId,
  }));
  if (!rows.length) {
    return [];
  }
  await tx
    .insert(productVariantTable)
    .values(rows.map(({ names, slots, prices, ...row }) => row));
  await insertPrices(
    tx,
    rows.map(({ id, prices }) => ({ variantId: id, prices })),
  );
  await insertNames(
    tx,
    rows.map(({ id, names }) => ({ productId, variantId: id, texts: names })),
  );
  await insertSlots(
    tx,
    productId,
    rows.map(({ id, slots }) => ({ variantId: id, slots, from: 0 })),
    productOf,
  );
  return rows.map(({ id }) => id);
}

export interface VariantRename {
  edits: textEdits;
  productId: string;
  variantId: string;
}

export async function renameBundleVariants(tx: Tx, renamed: VariantRename[]) {
  await deleteNames(tx, renamed);
  await insertNames(
    tx,
    renamed.map(({ productId, variantId, edits }) => ({
      productId,
      variantId,
      texts: written(edits),
    })),
  );
}

async function deleteNames(tx: Tx, removed: VariantRename[]) {
  const cleared = removed.flatMap(({ variantId, edits }) => {
    const locales = [
      ...(edits.delete ?? []),
      ...(edits.update ?? []).map(({ locale }) => locale),
    ];
    return locales.length ? [{ variantId, locales }] : [];
  });
  for (const { variantId, locales } of cleared) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .delete(bundleVariantTranslationTable)
      .where(
        and(
          eq(bundleVariantTranslationTable.variantId, variantId),
          inArray(bundleVariantTranslationTable.locale, locales),
        ),
      );
  }
}

async function writeOptions(
  tx: Tx,
  slotId: string,
  {
    create = [],
    update = [],
    delete: deleted = [],
  }: ProductModel.optionOperations,
  productOf: ProductOf,
) {
  if (deleted.length) {
    await tx
      .delete(bundleSlotOptionTable)
      .where(inArray(bundleSlotOptionTable.id, deleted));
  }
  for (const { id, priceDelta } of update) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .update(bundleSlotOptionTable)
      .set({ priceDelta })
      .where(eq(bundleSlotOptionTable.id, id));
  }
  if (create.length) {
    await tx
      .insert(bundleSlotOptionTable)
      .values(create.map((option) => optionRow(slotId, option, productOf)));
  }
}

async function placeSlots(
  tx: Tx,
  variantId: string,
  placed: { id: string; position: number }[],
) {
  if (placed.every(({ position }, index) => position === index)) {
    return;
  }
  const slotOf = and(
    eq(bundleSlotTable.bundleVariantId, variantId),
    inArray(
      bundleSlotTable.id,
      placed.map(({ id }) => id),
    ),
  );
  const above = Math.max(
    placed.length,
    ...placed.map((slot) => slot.position + 1),
  );
  await tx
    .update(bundleSlotTable)
    .set({ position: sql`${bundleSlotTable.position} + ${above}::int` })
    .where(slotOf);
  await tx
    .update(bundleSlotTable)
    .set({
      position: sql`case ${sql.join(
        placed.map(
          ({ id }, index) =>
            sql`when ${bundleSlotTable.id} = ${id} then ${index}::int`,
        ),
        sql` `,
      )} end`,
    })
    .where(slotOf);
}

async function writeSlots(
  tx: Tx,
  productId: string,
  variant: BundleVariant,
  {
    create = [],
    update = [],
    delete: deleted = [],
  }: ProductModel.slotOperations,
  slotIds: string[] | undefined,
  productOf: ProductOf,
) {
  if (deleted.length) {
    await tx
      .delete(bundleSlotTable)
      .where(inArray(bundleSlotTable.id, deleted));
  }
  for (const { id, quantity, options } of update) {
    if (quantity !== undefined) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
      await tx
        .update(bundleSlotTable)
        .set({ quantity })
        .where(eq(bundleSlotTable.id, id));
    }
    if (options) {
      await writeOptions(tx, id, options, productOf);
    }
  }
  const from = Math.max(-1, ...variant.slots.map((slot) => slot.position)) + 1;
  const created = await insertSlots(
    tx,
    productId,
    [{ variantId: variant.id, slots: create, from }],
    productOf,
  );
  const kept = new Map(
    variant.slots.flatMap(({ id, position }) =>
      deleted.includes(id) ? [] : [[id, position] as const],
    ),
  );
  await placeSlots(tx, variant.id, [
    ...(slotIds ?? [...kept.keys()]).map((id) => ({
      id,
      position: kept.get(id) as number,
    })),
    ...created.map((id, index) => ({ id, position: from + index })),
  ]);
}

export async function writeBundleVariants(
  tx: Tx,
  productId: string,
  current: BundleVariant[],
  {
    create = [],
    update = [],
    delete: deleted = [],
  }: ProductModel.bundleVariantOperations,
  productOf: ProductOf,
) {
  if (deleted.length) {
    await tx
      .delete(productVariantTable)
      .where(inArray(productVariantTable.id, deleted));
  }
  const restocked: string[] = [];
  for (const { id, prices, sku, slots, slotIds } of update) {
    if (prices !== undefined || sku !== undefined) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
      await tx
        .update(productVariantTable)
        .set({ sku, updatedAt: sql`CURRENT_TIMESTAMP` })
        .where(eq(productVariantTable.id, id));
    }
    const variant = current.find((one) => one.id === id);
    if ((slots || slotIds) && variant) {
      await writeSlots(tx, productId, variant, slots ?? {}, slotIds, productOf);
    }
    if (slots) {
      restocked.push(id);
    }
  }
  await writePrices(
    tx,
    update.flatMap(({ id, prices }) =>
      prices ? [{ variantId: id, prices }] : [],
    ),
  );
  await renameBundleVariants(
    tx,
    update.flatMap(({ id, names }) =>
      names ? [{ productId, variantId: id, edits: names }] : [],
    ),
  );
  const created = await insertBundleVariants(tx, productId, create, productOf);
  return [...restocked, ...created];
}
