import type { Tx } from "@rechop/server/lib/db";

import type * as ProductModel from "../model";
import { EMPTY_SHELF, heldBy } from "./public";
import type { StoreShelf } from "./queries";
import { find, onShelf } from "./queries";

export async function soldBy(
  tx: Pick<Tx, "$with" | "with" | "select" | "selectDistinct">,
  store: StoreShelf,
  product: ProductModel.productResult,
) {
  const rows = await onShelf(tx, store, [product.id, ...heldBy(product)]);
  const shelf = rows.find(({ id }) => id === product.id);
  const sold = new Set(
    rows.flatMap(({ id }) => (id === product.id ? [] : [id])),
  );
  return shelf || sold.size ? { shelf: shelf ?? EMPTY_SHELF, sold } : undefined;
}

export async function shownBy(tx: Tx, store: StoreShelf, productId: string) {
  const [shelf] = await onShelf(tx, store, [productId]);
  if (shelf) {
    return true;
  }
  const product = await find({ id: productId, status: "PUBLISHED" }, tx);
  return Boolean(product && (await soldBy(tx, store, product)));
}
