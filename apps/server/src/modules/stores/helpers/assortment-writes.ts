import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";

import { productTable, storeProductTable } from "../../../../drizzle/schema";
import { lockPricedProducts } from "../../price-lists/helpers/queries";
import type { References } from "../../shared";
import { referenced } from "../../shared";
import { StoreProductUnknown } from "../errors";
import type * as StoreModel from "../model";

export async function unknownProducts(
  tx: Pick<Tx, "select">,
  references: References,
) {
  const ids = referenced(references);
  if (!ids.length) {
    return [];
  }
  const found = await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, ids));
  const known = new Set(found.map(({ id }) => id));
  const missing = ids.filter((id) => !known.has(id));
  return missing.length ? [new StoreProductUnknown(missing)] : [];
}

export async function lockAssorted(
  tx: Pick<Tx, "select">,
  { add = [], remove = [] }: References,
  priceListIds: readonly string[] = [],
) {
  const ids = referenced({ add, remove });
  const locked = await lockPricedProducts(tx, priceListIds, ids);
  const missing = ids.filter((id) => !locked.has(id));
  return missing.length ? new StoreProductUnknown(missing) : locked;
}

export async function writeAssortment(
  tx: Pick<Tx, "insert" | "delete">,
  storeId: string,
  {
    assortment,
    reset,
    add = [],
    remove = [],
  }: References & { assortment: StoreModel.assortment; reset: boolean },
) {
  const [excepted, restored] =
    assortment === "ALL" ? [remove, add] : [add, remove];
  const dropped = reset ? undefined : restored;
  const deleted =
    reset || dropped?.length
      ? await tx
          .delete(storeProductTable)
          .where(
            and(
              eq(storeProductTable.storeId, storeId),
              dropped && inArray(storeProductTable.productId, dropped),
            ),
          )
          .returning({ productId: storeProductTable.productId })
      : [];
  const inserted = excepted.length
    ? await tx
        .insert(storeProductTable)
        .values(excepted.map((productId) => ({ storeId, productId })))
        .onConflictDoNothing()
        .returning({ productId: storeProductTable.productId })
    : [];
  return deleted.length + inserted.length > 0;
}
