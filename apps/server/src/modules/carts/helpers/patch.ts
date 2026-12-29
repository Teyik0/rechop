import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";

import { cartItemTable } from "../../../../drizzle/schema";
import { SessionRequired } from "../../customer-accounts/errors";
import { heldAccount } from "../../customers/helpers/sheet";
import { patchProblem } from "../../errors";
import type { languageCode } from "../../locales/model";
import { MAX_QUANTITY } from "../../orders/constants";
import { configKey } from "../../orders/helpers/bundles";
import type { CartItem, ReadLines } from "../../orders/helpers/cart";
import { amountTooLarge, checkLines } from "../../orders/helpers/cart";
import { sumLines } from "../../orders/helpers/totals";
import { storePricing } from "../../price-lists/helpers/queries";
import {
  CartLineNotFound,
  CartVariantNotFound,
  QuantityTooLarge,
} from "../errors";
import type * as CartModel from "../model";
import { lockChoices, reviewChoices } from "./choices";
import type { CartKey, PricedItem } from "./queries";
import {
  keyed,
  lockCart,
  ofCart,
  readCode,
  readHeldLines,
  readItems,
} from "./queries";
import type { CartLineWrite } from "./selections";

export async function patchedItems(
  tx: Tx,
  cart: CartKey,
  items: CartModel.patchBody["items"],
  locale: languageCode,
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
  const heldBefore = new Map(current.map(({ id, quantity }) => [id, quantity]));
  const next: (PricedItem & { configKey: string })[] = current.flatMap(
    (line) =>
      removed.has(line.id)
        ? []
        : [{ ...line, quantity: quantityOf.get(line.id) ?? line.quantity }],
  );
  const raised = new Set(
    next.filter(
      ({ id, quantity }) => quantity > (heldBefore.get(id ?? "") ?? 0),
    ),
  );
  const writes: CartLineWrite[] = added.map((item, index) => {
    const selections = reviewed[index]?.selections ?? [];
    const key = configKey(selections);
    const held = next.find(
      (line) => line.variantId === item.variantId && line.configKey === key,
    );
    if (held) {
      held.quantity += item.quantity;
      raised.add(held);
    } else {
      const line = { ...item, id: null, configKey: key, addedBy: null };
      next.push(line);
      raised.add(line);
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
  if (!raised.size) {
    return result;
  }
  const pricing = await storePricing(tx, cart.storeId);
  if (pricing instanceof Error) {
    return pricing;
  }
  const before = keyed(
    current.flatMap((line) =>
      removed.has(line.id)
        ? []
        : [
            {
              ...line,
              quantity: Math.min(
                line.quantity,
                quantityOf.get(line.id) ?? line.quantity,
              ),
            },
          ],
    ),
  );
  const after = keyed(next).map((line, index) => ({
    ...line,
    raised: raised.has(next[index] as (typeof next)[number]),
  }));
  const read = await readHeldLines(
    tx,
    [...before, ...after.filter(({ id }) => id === null)],
    locale,
    { ...pricing, rate: null },
    cart,
  );
  const { lines, issues } = checkLines(after, read);
  return (
    shortOf(after, issues, checkLines(before, read).issues, read) ??
    amountTooLarge(
      sumLines(
        lines.filter(({ key }) => !issues.has(key)),
        0,
      ),
    ) ??
    result
  );
}

const changesLines = (items: CartModel.patchBody["items"]) =>
  Boolean(items?.add?.length || items?.set?.length || items?.remove?.length);

export async function writesCart(
  tx: Tx,
  cart: CartKey,
  { discountCode, items }: Pick<CartModel.patchBody, "discountCode" | "items">,
) {
  const changes = Boolean(discountCode) || changesLines(items);
  if (!(changes || discountCode === null)) {
    return false;
  }
  if (!(await heldAccount(tx, cart.customerId))) {
    return new SessionRequired();
  }
  return changes || (await readCode(tx, cart)) !== undefined;
}

export async function editLines(
  tx: Tx,
  cart: CartKey,
  items: CartModel.patchBody["items"],
  addedBy: string | null,
) {
  if (items?.remove?.length) {
    await tx
      .delete(cartItemTable)
      .where(
        and(
          ofCart(cartItemTable, cart),
          inArray(cartItemTable.id, items.remove),
        ),
      );
  }
  for (const { id, quantity } of items?.set ?? []) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .update(cartItemTable)
      .set({ quantity, addedBy })
      .where(and(ofCart(cartItemTable, cart), eq(cartItemTable.id, id)));
  }
}

function shortOf(
  after: (CartItem & { raised: boolean })[],
  issues: ReturnType<typeof checkLines>["issues"],
  wasShort: Map<string, Error>,
  read: ReadLines,
) {
  const own = after.find((line) => line.raised && issues.has(line.key));
  if (own) {
    return issues.get(own.key);
  }
  const kept = (line: (typeof after)[number]) =>
    !(line.raised || wasShort.has(line.key));
  const shorted = after.find((line) => kept(line) && issues.has(line.key));
  if (!shorted) {
    return;
  }
  const yielded = checkLines(
    [...after.filter(kept), ...after.filter((line) => !kept(line))],
    read,
  ).issues;
  const yielding = after.find((line) => line.raised && yielded.has(line.key));
  return (yielding && yielded.get(yielding.key)) ?? issues.get(shorted.key);
}
