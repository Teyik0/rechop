import { InvalidStock } from "../errors";
import type * as ProductModel from "../model";
import { hasUnknownIds } from "./operations";

interface Current {
  id: string;
  inventories: { id: string; name: string; productId: string | null }[];
  variants: { id: string; stock: { inventoryId: string }[] | null }[];
}

const linkedAfter = (
  { variants }: Current,
  {
    create = [],
    update = [],
    delete: deleted = [],
  }: ProductModel.variantOperations,
) => {
  const restocked = new Map(update.map((op) => [op.id, op.stock]));
  return new Set(
    [
      ...variants
        .filter(({ id }) => !deleted.includes(id))
        .map(({ id, stock }) =>
          restocked.get(id) === undefined ? stock : restocked.get(id),
        ),
      ...create.map(({ stock }) => stock),
    ].flatMap((stock) =>
      (stock ?? []).flatMap((link) =>
        "inventoryId" in link ? [link.inventoryId] : [],
      ),
    ),
  );
};

const ownedBy = (current: Current) =>
  current.inventories.filter(({ productId }) => productId === current.id);

export function validateStockIds(
  current: Current,
  {
    update,
    delete: deleted = [],
    release = [],
  }: ProductModel.inventoryOperations,
) {
  if (
    hasUnknownIds(ownedBy(current), {
      update,
      delete: [...deleted, ...release],
    })
  ) {
    return new InvalidStock(
      "inventories",
      "Stocks to update, delete or release must belong to this product",
    );
  }
}

export function validateStock(
  current: Current,
  stockOps: ProductModel.inventoryOperations = {},
  vOps: ProductModel.variantOperations = {},
) {
  const linked = linkedAfter(current, vOps);
  const deleted = stockOps.delete?.find((id) => linked.has(id));
  if (deleted) {
    return new InvalidStock(
      "inventories.delete",
      `Stock ${deleted} is still linked to a variant: unlink it before deleting it`,
    );
  }
  const unused = ownedBy(current).find(
    ({ id }) =>
      !(
        linked.has(id) ||
        stockOps.delete?.includes(id) ||
        stockOps.release?.includes(id)
      ),
  );
  if (unused) {
    return new InvalidStock(
      "inventories",
      `Stock "${unused.name}" would no longer be used by any variant: link, delete or release it`,
    );
  }
}
