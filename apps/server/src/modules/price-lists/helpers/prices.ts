import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import { priceTable } from "../../../../drizzle/schema";
import { PriceExists, PriceNotFound } from "../errors";
import type * as PriceListModel from "../model";

export interface VariantPrices {
  prices: PriceListModel.priceEntry[];
  variantId: string;
}

export interface VariantPriceEdits {
  prices: PriceListModel.PriceEdits;
  variantId: string;
}

export const pricedLists = ({
  create: created = [],
  update: edited = [],
}: {
  create?: { prices: PriceListModel.priceEntry[] }[];
  update?: { prices?: PriceListModel.PriceEdits }[];
} = {}) => [
  ...created.flatMap(({ prices }) => prices.map((price) => price.priceListId)),
  ...edited.flatMap(({ prices }) =>
    prices
      ? [...(prices.create ?? []), ...(prices.update ?? [])].map(
          (price) => price.priceListId,
        )
      : [],
  ),
];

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
    const absent = [
      ...update.map(({ priceListId }) => priceListId),
      ...removed,
    ].filter((priceListId) => saved[priceListId] === undefined);
    const added = create.flatMap(({ priceListId }) =>
      saved[priceListId] === undefined ? [] : [priceListId],
    );
    return [
      ...(absent.length ? [new PriceNotFound(id, absent)] : []),
      ...(added.length ? [new PriceExists(id, added)] : []),
    ];
  });
}

export async function insertPrices(
  tx: Pick<Tx, "insert">,
  rows: VariantPrices[],
) {
  const values = rows.flatMap(({ variantId, prices }) =>
    prices.map(({ priceListId, amount }) => ({
      priceListId,
      variantId,
      amount,
    })),
  );
  if (values.length) {
    await tx.insert(priceTable).values(values);
  }
}

export async function writePrices(
  tx: Pick<Tx, "insert" | "update" | "delete">,
  edits: VariantPriceEdits[],
) {
  await insertPrices(
    tx,
    edits.map(({ variantId, prices }) => ({
      variantId,
      prices: prices.create ?? [],
    })),
  );
  for (const { variantId, prices } of edits) {
    for (const { priceListId, amount } of prices.update ?? []) {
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
            inArray(priceTable.priceListId, prices.delete),
          ),
        );
    }
  }
}
