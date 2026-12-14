import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import { priceTable, storeTable } from "../../../../drizzle/schema";
import { PriceExists, PriceNotFound, SharedPriceConflict } from "../errors";
import type * as PriceListModel from "../model";
import { editedStores } from "../model";

export interface VariantPrices {
  prices: PriceListModel.priceEntry[];
  variantId: string;
}

export interface VariantPriceEdits {
  prices: PriceListModel.PriceEdits;
  variantId: string;
}

export interface PricedVariants {
  create?: { prices: PriceListModel.priceEntry[] }[];
  update?: { id: string; prices?: PriceListModel.PriceEdits }[];
}

export type StoreLists = ReadonlyMap<string, string>;

const variantEdits = ({
  create = [],
  update = [],
}: PricedVariants): PriceListModel.PriceEdits[] => [
  ...create.map(({ prices }) => ({ create: prices })),
  ...update.flatMap(({ prices }) => (prices ? [prices] : [])),
];

export const pricedStores = (variants: PricedVariants = {}) => [
  ...new Set(variantEdits(variants).flatMap(editedStores)),
];

const changeOf = (
  edits: PriceListModel.PriceEdits,
  storeId: string,
): string => {
  const created = edits.create?.find((price) => price.storeId === storeId);
  if (created) {
    return `create:${created.amount}`;
  }
  const updated = edits.update?.find((price) => price.storeId === storeId);
  return updated ? `update:${updated.amount}` : "delete";
};

export function sharedPriceProblems(
  variants: PricedVariants,
  lists: StoreLists,
) {
  const conflicts = new Map<string, Set<string>>();
  for (const edits of variantEdits(variants)) {
    const byList = new Map<string, { change: string; storeId: string }[]>();
    for (const storeId of editedStores(edits)) {
      const list = lists.get(storeId);
      if (list) {
        byList.set(list, [
          ...(byList.get(list) ?? []),
          { change: changeOf(edits, storeId), storeId },
        ]);
      }
    }
    for (const [list, changes] of byList) {
      if (new Set(changes.map(({ change }) => change)).size > 1) {
        const stores = conflicts.get(list) ?? new Set<string>();
        for (const { storeId } of changes) {
          stores.add(storeId);
        }
        conflicts.set(list, stores);
      }
    }
  }
  return [...conflicts.values()].map(
    (stores) => new SharedPriceConflict([...stores].toSorted()),
  );
}

export function priceEditProblems(
  variants: { id: string; prices: PriceListModel.priceMap }[],
  edits: { id: string; prices?: PriceListModel.PriceEdits }[],
) {
  const current = new Map(variants.map(({ id, prices }) => [id, prices]));
  return edits.flatMap(({ id, prices }) => {
    const saved = current.get(id);
    if (!(prices && saved)) {
      return [];
    }
    const { create = [], update = [], delete: removed = [] } = prices;
    const absent = [...update.map(({ storeId }) => storeId), ...removed].filter(
      (storeId) => saved[storeId] === undefined,
    );
    const added = create.flatMap(({ storeId }) =>
      saved[storeId] === undefined ? [] : [storeId],
    );
    return [
      ...(absent.length ? [new PriceNotFound(id, absent)] : []),
      ...(added.length ? [new PriceExists(id, added)] : []),
    ];
  });
}

const listOf = (lists: StoreLists, storeId: string) => {
  const list = lists.get(storeId);
  if (!list) {
    throw new Error(
      `Store ${storeId} is missing: lock it with lockPricedStores first`,
    );
  }
  return list;
};

async function storeLists(
  tx: Pick<Tx, "select">,
  storeIds: string[],
): Promise<StoreLists> {
  const unique = [...new Set(storeIds)];
  const stores = unique.length
    ? await tx
        .select({ id: storeTable.id, priceListId: storeTable.priceListId })
        .from(storeTable)
        .where(inArray(storeTable.id, unique))
    : [];
  return new Map(stores.map(({ id, priceListId }) => [id, priceListId]));
}

const inLists = (
  lists: StoreLists,
  variantId: string,
  prices: PriceListModel.priceEntry[],
) => [
  ...new Map(
    prices.map(({ storeId, amount }) => {
      const priceListId = listOf(lists, storeId);
      return [priceListId, { priceListId, variantId, amount }] as const;
    }),
  ).values(),
];

export async function insertPrices(
  tx: Pick<Tx, "insert" | "select">,
  rows: VariantPrices[],
) {
  const lists = await storeLists(
    tx,
    rows.flatMap(({ prices }) => prices.map(({ storeId }) => storeId)),
  );
  const values = rows.flatMap(({ variantId, prices }) =>
    inLists(lists, variantId, prices),
  );
  if (values.length) {
    await tx.insert(priceTable).values(values);
  }
}

export async function writePrices(
  tx: Pick<Tx, "insert" | "update" | "delete" | "select">,
  edits: VariantPriceEdits[],
) {
  await insertPrices(
    tx,
    edits.map(({ variantId, prices }) => ({
      variantId,
      prices: prices.create ?? [],
    })),
  );
  const lists = await storeLists(
    tx,
    edits.flatMap(({ prices }) => [
      ...(prices.update ?? []).map(({ storeId }) => storeId),
      ...(prices.delete ?? []),
    ]),
  );
  for (const { variantId, prices } of edits) {
    for (const { priceListId, amount } of inLists(
      lists,
      variantId,
      prices.update ?? [],
    )) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
      await tx
        .update(priceTable)
        .set({ amount })
        .where(
          and(
            eq(priceTable.priceListId, priceListId),
            eq(priceTable.variantId, variantId),
            sql`${priceTable.amount} is distinct from ${amount}`,
          ),
        );
    }
    if (prices.delete?.length) {
      await tx
        .delete(priceTable)
        .where(
          and(
            eq(priceTable.variantId, variantId),
            inArray(priceTable.priceListId, [
              ...new Set(
                prices.delete.map((storeId) => listOf(lists, storeId)),
              ),
            ]),
          ),
        );
    }
  }
}
