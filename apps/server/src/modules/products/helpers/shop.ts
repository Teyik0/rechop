import type { Tx } from "@rechop/server/lib/db";

import type * as ProductModel from "../model";
import { EMPTY_SHELF, heldBy } from "./public";
import type { StoreShelf } from "./queries";
import { onShelf } from "./queries";
import { shelfStates } from "./shelf";

export async function soldBy(
  tx: Pick<Tx, "$with" | "with" | "select" | "selectDistinct">,
  store: StoreShelf,
  product: ProductModel.productResult,
) {
  const rows = await onShelf(tx, store, [product.id, ...heldBy(product)]);
  const own = rows.filter(({ id }) => id === product.id);
  const states = await shelfStates(tx, store, own);
  const [shelf] = own.map(({ kind: _kind, ...row }) => ({
    ...row,
    stockState: states.get(row.id) ?? ("out" as const),
  }));
  const sold = new Set(
    rows.flatMap(({ id }) => (id === product.id ? [] : [id])),
  );
  return shelf || sold.size ? { shelf: shelf ?? EMPTY_SHELF, sold } : undefined;
}
