import type { Tx } from "@spice-world/server/lib/db";
import { asc, inArray } from "drizzle-orm";

import { productVariantTable } from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { MAX_QUANTITY } from "../../orders/constants";
import { VariantNotAvailable } from "../../orders/errors";
import { refusal, sumLines } from "../../orders/helpers/cart";
import { QuantityTooLarge } from "../errors";
import type * as CartModel from "../model";
import { checkItems, lockCart, readItems } from "./queries";

export async function patchedItems(
  tx: Tx,
  userId: string,
  items: CartModel.patchBody["items"],
  locale: languageCode,
) {
  const changed = [...(items?.add ?? []), ...(items?.set ?? [])];
  const removed = new Set(items?.remove);
  const locked = changed.length
    ? await tx
        .select({ id: productVariantTable.id })
        .from(productVariantTable)
        .where(
          inArray(
            productVariantTable.id,
            changed.map(({ variantId }) => variantId),
          ),
        )
        .orderBy(asc(productVariantTable.id))
        .for("key share")
    : [];
  const lockedIds = new Set(locked.map(({ id }) => id));
  const missing = changed.find(({ variantId }) => !lockedIds.has(variantId));
  if (missing) {
    return new VariantNotAvailable(
      `Variant ${missing.variantId} is not available for purchase`,
    );
  }
  await lockCart(tx, userId);
  const current = await readItems(tx, userId);
  const held = new Map(
    current.map(({ variantId, quantity }) => [variantId, quantity]),
  );
  const added = (items?.add ?? []).map(({ variantId, quantity }) => ({
    variantId,
    quantity: (held.get(variantId) ?? 0) + quantity,
  }));
  const tooLarge = added.find(({ quantity }) => quantity > MAX_QUANTITY);
  if (tooLarge) {
    return new QuantityTooLarge(
      `Variant ${tooLarge.variantId} would exceed ${MAX_QUANTITY} units in the cart`,
    );
  }
  const set = [...added, ...(items?.set ?? [])];
  const setIds = new Set(set.map(({ variantId }) => variantId));
  const next = [
    ...current.filter(
      ({ variantId }) => !(removed.has(variantId) || setIds.has(variantId)),
    ),
    ...set,
  ];
  if (!set.length) {
    return { next, set };
  }
  const { lines, issues } = await checkItems(tx, next, locale);
  const issue = set.map(({ variantId }) => issues.get(variantId)).find(Boolean);
  return (
    issue ??
    refusal(sumLines(lines.filter((line) => !issues.has(line.variantId)))) ?? {
      next,
      set,
    }
  );
}
