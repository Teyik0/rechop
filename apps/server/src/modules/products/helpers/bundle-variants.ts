import type { Tx } from "@rechop/server/lib/db";
import { rowColumn } from "@rechop/server/lib/db";
import { and, eq, exists, inArray, notExists, sql } from "drizzle-orm";

import {
  bundleOptionPriceTable,
  bundleSlotOptionTable,
  bundleSlotTable,
  bundleVariantTranslationTable,
  priceTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import type { textEdits, textTranslation } from "../../locales/model";
import { written } from "../../locales/model";
import {
  insertPrices,
  insertSurcharges,
  sharedSurcharges,
  storeLists,
  writePrices,
} from "../../price-lists/helpers/prices";
import type * as ProductModel from "../model";
import type { ContentChanges, SlotChanges } from "../validators/bundles";
import { recomposed } from "../validators/bundles";
import { linkImages, relinkImages } from "./images";

export type ProductOf = Map<string, string>;

type BundleVariant = ProductModel.bundleResult["variants"][number];
type SavedOption = BundleVariant["slots"][number]["options"][number];

interface NewOption {
  option: ProductModel.slotOption;
  slotId: string;
}

async function insertOptions(
  tx: Tx,
  created: NewOption[],
  productOf: ProductOf,
) {
  const rows = created.map(({ slotId, option }) => ({
    id: Bun.randomUUIDv7(),
    slotId,
    componentVariantId: "variantId" in option ? option.variantId : null,
    componentProductId:
      "variantId" in option
        ? (productOf.get(option.variantId) as string)
        : null,
    inventoryId: "inventoryId" in option ? option.inventoryId : null,
    collectionId: "collectionId" in option ? option.collectionId : null,
    picks: "collectionId" in option,
    surcharges: option.surcharges,
  }));
  if (rows.length) {
    await tx
      .insert(bundleSlotOptionTable)
      .values(rows.map(({ surcharges, ...row }) => row));
    await insertSurcharges(
      tx,
      rows.map(({ id, surcharges }) => ({ optionId: id, surcharges })),
    );
  }
}

async function insertSlots(
  tx: Tx,
  productId: string,
  created: {
    options: ProductModel.slotOption[];
    position: number;
    quantity: number;
    variantId: string;
  }[],
  productOf: ProductOf,
) {
  const slots = created.map(({ options, variantId, ...slot }) => ({
    row: {
      ...slot,
      id: Bun.randomUUIDv7(),
      bundleVariantId: variantId,
      bundleProductId: productId,
    },
    options,
  }));
  if (slots.length) {
    await tx.insert(bundleSlotTable).values(slots.map(({ row }) => row));
    await insertOptions(
      tx,
      slots.flatMap(({ row, options }) =>
        options.map((option) => ({ slotId: row.id, option })),
      ),
      productOf,
    );
  }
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
  imageRefs: Map<string, string>,
) {
  const rows = variants.map((variant) => ({
    ...variant,
    id: Bun.randomUUIDv7(),
  }));
  if (!rows.length) {
    return [];
  }
  await tx
    .insert(productVariantTable)
    .values(rows.map(({ id, sku }) => ({ id, productId, sku })));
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
    rows.flatMap(({ id, slots }) =>
      slots.map((slot, position) => ({ ...slot, variantId: id, position })),
    ),
    productOf,
  );
  await linkImages(tx, productId, rows, imageRefs);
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

async function placeSlots(
  tx: Tx,
  placed: { from: number; id: string; to: number }[],
) {
  const moved = placed.filter(({ from, to }) => from !== to);
  if (!moved.length) {
    return;
  }
  const among = inArray(
    bundleSlotTable.id,
    moved.map(({ id }) => id),
  );
  const above = Math.max(...placed.flatMap(({ from, to }) => [from, to])) + 1;
  await tx
    .update(bundleSlotTable)
    .set({ position: sql`${bundleSlotTable.position} + ${above}::int` })
    .where(among);
  await tx
    .update(bundleSlotTable)
    .set({
      position: sql`case ${sql.join(
        moved.map(
          ({ id, to }) =>
            sql`when ${bundleSlotTable.id} = ${id} then ${to}::int`,
        ),
        sql` `,
      )} end`,
    })
    .where(among);
}

async function rechargeOptions(
  tx: Tx,
  kept: { option: ProductModel.slotOption; was: SavedOption }[],
) {
  const lists = await storeLists(tx);
  const changed = kept.filter(
    ({ option: { surcharges = [] }, was }) =>
      !Bun.deepEquals(sharedSurcharges(surcharges, lists), was.surcharges),
  );
  if (changed.length) {
    await tx.delete(bundleOptionPriceTable).where(
      inArray(
        bundleOptionPriceTable.optionId,
        changed.map(({ was }) => was.id),
      ),
    );
    await insertSurcharges(
      tx,
      changed.map(({ was, option }) => ({
        optionId: was.id,
        surcharges: option.surcharges,
      })),
    );
  }
}

async function writeSlots(
  tx: Tx,
  productId: string,
  variant: BundleVariant,
  { deleted, slots }: SlotChanges,
  productOf: ProductOf,
) {
  if (deleted.length) {
    await tx
      .delete(bundleSlotTable)
      .where(inArray(bundleSlotTable.id, deleted));
  }
  const dropped = slots.flatMap((slot) => slot.deleted);
  if (dropped.length) {
    await tx
      .delete(bundleSlotOptionTable)
      .where(inArray(bundleSlotOptionTable.id, dropped));
  }
  for (const { quantity, was } of slots) {
    if (was && was.quantity !== quantity) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
      await tx
        .update(bundleSlotTable)
        .set({ quantity })
        .where(eq(bundleSlotTable.id, was.id));
    }
  }
  await placeSlots(
    tx,
    slots.flatMap(({ was }, to) =>
      was ? [{ id: was.id, from: variant.slots.indexOf(was), to }] : [],
    ),
  );
  await insertSlots(
    tx,
    productId,
    slots.flatMap(({ was, quantity, options }, position) =>
      was
        ? []
        : [
            {
              variantId: variant.id,
              quantity,
              position,
              options: options.map(({ option }) => option),
            },
          ],
    ),
    productOf,
  );
  const held = slots.flatMap(({ was: slot, options }) =>
    slot ? options.map((one) => ({ ...one, slotId: slot.id })) : [],
  );
  await rechargeOptions(
    tx,
    held.flatMap(({ option, was }) => (was ? [{ was, option }] : [])),
  );
  await insertOptions(
    tx,
    held.filter(({ was }) => !was),
    productOf,
  );
}

async function dropSurcharges(tx: Tx, unpriced: string[]) {
  if (!unpriced.length) {
    return;
  }
  const slotOf = tx
    .select({ id: bundleSlotOptionTable.id })
    .from(bundleSlotOptionTable)
    .innerJoin(
      bundleSlotTable,
      eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
    )
    .where(
      and(
        inArray(bundleSlotTable.bundleVariantId, unpriced),
        notExists(
          tx
            .select({ variantId: priceTable.variantId })
            .from(priceTable)
            .where(
              and(
                eq(priceTable.variantId, bundleSlotTable.bundleVariantId),
                eq(priceTable.priceListId, bundleOptionPriceTable.priceListId),
              ),
            ),
        ),
        eq(bundleSlotOptionTable.id, bundleOptionPriceTable.optionId),
      ),
    );
  await tx.delete(bundleOptionPriceTable).where(exists(slotOf));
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
  changes: ContentChanges,
  productOf: ProductOf,
  imageRefs: Map<string, string>,
) {
  if (deleted.length) {
    await tx
      .delete(productVariantTable)
      .where(inArray(productVariantTable.id, deleted));
  }
  for (const { id, prices, sku } of update) {
    if (prices !== undefined || sku !== undefined) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
      await tx
        .update(productVariantTable)
        .set({ sku, updatedAt: sql`CURRENT_TIMESTAMP` })
        .where(eq(productVariantTable.id, id));
    }
  }
  for (const variant of current) {
    const change = changes.get(variant.id);
    if (change) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
      await writeSlots(tx, productId, variant, change, productOf);
    }
  }
  await writePrices(
    tx,
    update.flatMap(({ id, prices }) =>
      prices ? [{ variantId: id, prices }] : [],
    ),
  );
  await dropSurcharges(
    tx,
    update.flatMap(({ id, prices }) => (prices?.delete?.length ? [id] : [])),
  );
  await renameBundleVariants(
    tx,
    update.flatMap(({ id, names }) =>
      names ? [{ productId, variantId: id, edits: names }] : [],
    ),
  );
  await relinkImages(tx, productId, current, imageRefs, update);
  const created = await insertBundleVariants(
    tx,
    productId,
    create,
    productOf,
    imageRefs,
  );
  return [
    ...[...changes].flatMap(([id, change]) => (recomposed(change) ? [id] : [])),
    ...created,
  ];
}
