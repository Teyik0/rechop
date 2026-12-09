import type { Tx } from "@spice-world/server/lib/db";
import { rowColumn } from "@spice-world/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  bundleVariantTranslationTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import type { textEdits, textTranslation } from "../../locales/model";
import type * as ProductModel from "../model";

export type ProductOf = Map<string, string>;

type SlotCreate = ProductModel.bundleVariantCreate["slots"][number];
type BundleVariant = ProductModel.bundleResult["variants"][number];

const optionRow = (
  slotId: string,
  option: ProductModel.slotOption,
  productOf: ProductOf,
) => ({
  id: Bun.randomUUIDv7(),
  slotId,
  ...("variantId" in option
    ? {
        componentVariantId: option.variantId,
        componentProductId: productOf.get(option.variantId) as string,
        inventoryId: null,
      }
    : {
        componentVariantId: null,
        componentProductId: null,
        inventoryId: option.inventoryId,
      }),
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
    return;
  }
  await tx.insert(bundleSlotTable).values(slots.map(({ row }) => row));
  await tx
    .insert(bundleSlotOptionTable)
    .values(
      slots.flatMap(({ row, options }) =>
        options.map((option) => optionRow(row.id, option, productOf)),
      ),
    );
}

async function insertNames(
  tx: Tx,
  productId: string,
  names: { variantId: string; texts: textTranslation[] }[],
) {
  const rows = names.flatMap(({ variantId, texts }) =>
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
    .values(rows.map(({ names, slots, ...row }) => row));
  await insertNames(
    tx,
    productId,
    rows.map(({ id, names }) => ({ variantId: id, texts: names })),
  );
  await insertSlots(
    tx,
    productId,
    rows.map(({ id, slots }) => ({ variantId: id, slots, from: 0 })),
    productOf,
  );
  return rows.map(({ id }) => id);
}

async function deleteNames(
  tx: Tx,
  removed: { variantId: string; edits: textEdits }[],
) {
  const deleted = removed.filter(({ edits }) => edits.delete?.length);
  if (!deleted.length) {
    return;
  }
  for (const { variantId, edits } of deleted) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .delete(bundleVariantTranslationTable)
      .where(
        and(
          eq(bundleVariantTranslationTable.variantId, variantId),
          inArray(bundleVariantTranslationTable.locale, edits.delete ?? []),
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
  for (const { id, ...option } of update) {
    const { componentVariantId, componentProductId, inventoryId } = optionRow(
      slotId,
      option,
      productOf,
    );
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .update(bundleSlotOptionTable)
      .set({ componentVariantId, componentProductId, inventoryId })
      .where(eq(bundleSlotOptionTable.id, id));
  }
  if (create.length) {
    await tx
      .insert(bundleSlotOptionTable)
      .values(create.map((option) => optionRow(slotId, option, productOf)));
  }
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
  await insertSlots(
    tx,
    productId,
    [
      {
        variantId: variant.id,
        slots: create,
        from: Math.max(-1, ...variant.slots.map((slot) => slot.position)) + 1,
      },
    ],
    productOf,
  );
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
  for (const { id, price, sku, currency, slots } of update) {
    if (price !== undefined || sku !== undefined || currency !== undefined) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
      await tx
        .update(productVariantTable)
        .set({ price, sku, currency, updatedAt: sql`CURRENT_TIMESTAMP` })
        .where(eq(productVariantTable.id, id));
    }
    const variant = current.find((one) => one.id === id);
    if (slots && variant) {
      await writeSlots(tx, productId, variant, slots, productOf);
      restocked.push(id);
    }
  }
  const renamed = update.flatMap(({ id, names }) =>
    names ? [{ variantId: id, edits: names }] : [],
  );
  await deleteNames(tx, renamed);
  await insertNames(
    tx,
    productId,
    renamed.map(({ variantId, edits }) => ({
      variantId,
      texts: [...(edits.create ?? []), ...(edits.update ?? [])],
    })),
  );
  const created = await insertBundleVariants(tx, productId, create, productOf);
  return [...restocked, ...created];
}
