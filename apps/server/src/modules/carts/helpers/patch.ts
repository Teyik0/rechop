import type { Tx } from "@spice-world/server/lib/db";
import { asc, inArray } from "drizzle-orm";

import { productVariantTable } from "../../../../drizzle/schema";
import { VariantNotAvailable } from "../../orders/errors";
import { refusal, sumLines } from "../../orders/helpers/cart";
import type * as CartModel from "../model";
import { checkItems, lockCart, readItems } from "./queries";

export async function patchedItems(
  tx: Tx,
  userId: string,
  items: CartModel.patchBody["items"],
) {
  const set = items?.set ?? [];
  const removed = new Set(items?.remove);
  const locked = set.length
    ? await tx
        .select({ id: productVariantTable.id })
        .from(productVariantTable)
        .where(
          inArray(
            productVariantTable.id,
            set.map(({ variantId }) => variantId),
          ),
        )
        .orderBy(asc(productVariantTable.id))
        .for("key share")
    : [];
  const lockedIds = new Set(locked.map(({ id }) => id));
  const missing = set.find(({ variantId }) => !lockedIds.has(variantId));
  if (missing) {
    return new VariantNotAvailable(
      `Variant ${missing.variantId} is not available for purchase`,
    );
  }
  await lockCart(tx, userId);
  const setIds = new Set(set.map(({ variantId }) => variantId));
  const next = [
    ...(await readItems(tx, userId)).filter(
      ({ variantId }) => !(removed.has(variantId) || setIds.has(variantId)),
    ),
    ...set,
  ];
  if (!set.length) {
    return next;
  }
  const { lines, issues } = await checkItems(tx, next);
  const issue = set.map(({ variantId }) => issues.get(variantId)).find(Boolean);
  return (
    issue ??
    refusal(sumLines(lines.filter((line) => !issues.has(line.variantId)))) ??
    next
  );
}
