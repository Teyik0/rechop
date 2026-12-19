import type { Tx } from "@rechop/server/lib/db";

import { patchProblem } from "../../errors";
import type { languageCode } from "../../locales/model";
import { MAX_QUANTITY } from "../../orders/constants";
import { configKey } from "../../orders/helpers/bundles";
import { amountTooLarge } from "../../orders/helpers/cart";
import { sumLines } from "../../orders/helpers/totals";
import type { Destination } from "../../stores/helpers/shipping";
import { shippedPricing } from "../../stores/helpers/shipping";
import {
  CartLineNotFound,
  CartVariantNotFound,
  QuantityTooLarge,
} from "../errors";
import type * as CartModel from "../model";
import { lockChoices, reviewChoices } from "./choices";
import type { CartKey, PricedItem } from "./queries";
import { checkItems, keyed, lockCart, readItems } from "./queries";
import type { CartLineWrite } from "./selections";

export async function patchedItems(
  tx: Tx,
  cart: CartKey,
  items: CartModel.patchBody["items"],
  locale: languageCode,
  destination: Destination,
) {
  const added = items?.add ?? [];
  const set = items?.set ?? [];
  const removed = new Set(items?.remove);
  const locked = await lockChoices(tx, added);
  const reviewed = await reviewChoices(tx, added, locale);
  await lockCart(tx, cart);
  const current = await readItems(tx, cart);
  const unknown = [...set.map(({ id }) => id), ...removed].filter(
    (id) => !current.some((line) => line.id === id),
  );
  const gone = [
    ...new Set(
      added.flatMap(({ variantId }) =>
        locked.has(variantId) ? [] : variantId,
      ),
    ),
  ];
  const rejected = patchProblem([
    ...(unknown.length ? [new CartLineNotFound("items", unknown)] : []),
    ...(gone.length ? [new CartVariantNotFound(gone)] : []),
    ...reviewed.flatMap(({ problems }) => problems),
  ]);
  if (rejected) {
    return rejected;
  }
  const quantityOf = new Map(set.map(({ id, quantity }) => [id, quantity]));
  const next: (PricedItem & { configKey: string })[] = current.flatMap(
    (line) =>
      removed.has(line.id)
        ? []
        : [{ ...line, quantity: quantityOf.get(line.id) ?? line.quantity }],
  );
  const touched = new Set(next.filter(({ id }) => quantityOf.has(id ?? "")));
  const writes: CartLineWrite[] = added.map((item, index) => {
    const selections = reviewed[index]?.selections ?? [];
    const key = configKey(selections);
    const held = next.find(
      (line) => line.variantId === item.variantId && line.configKey === key,
    );
    if (held) {
      held.quantity += item.quantity;
      touched.add(held);
    } else {
      const line = { ...item, id: null, configKey: key, addedBy: null };
      next.push(line);
      touched.add(line);
    }
    return { variantId: item.variantId, quantity: item.quantity, selections };
  });
  const tooLarge = next.find(({ quantity }) => quantity > MAX_QUANTITY);
  if (tooLarge) {
    return new QuantityTooLarge(
      `Variant ${tooLarge.variantId} would exceed ${MAX_QUANTITY} units in the cart`,
    );
  }
  const result = { next, writes };
  if (!touched.size) {
    return result;
  }
  const pricing = await shippedPricing(tx, cart.storeId, destination);
  if (pricing instanceof Error) {
    return pricing;
  }
  const priced = keyed(next);
  const { lines, issues } = await checkItems(tx, priced, locale, pricing, cart);
  const issue = priced
    .filter((_, index) => touched.has(next[index] as (typeof next)[number]))
    .map(({ key }) => issues.get(key))
    .find(Boolean);
  return (
    issue ??
    amountTooLarge(
      sumLines(
        lines.filter(({ key }) => !issues.has(key)),
        pricing.rate?.amount ?? 0,
      ),
    ) ??
    result
  );
}
