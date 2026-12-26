import { amount } from "@rechop/server/modules/price-lists/model";
import { t, uuid } from "@rechop/server/modules/shared";
import { MAX_STORES } from "@rechop/server/modules/stores/constants";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import type { UnwrapSchema } from "elysia";

import type { Prices } from "../../../../../lib/prices";

type Store = StoreModel.storeListItem;

const closed = { additionalProperties: false };

const relayForm = t.Object(
  {
    prices: t.Array(
      t.Object({ storeId: uuid, amount: t.Nullable(amount) }, closed),
      { minItems: 1, maxItems: MAX_STORES },
    ),
  },
  closed,
);
type RelayForm = UnwrapSchema<typeof relayForm>;

export const relayFormTool = {
  name: "fill_relay_prices_form",
  starter: {
    label: "Set my relay point prices",
    prompt: "Set the price to a relay point: ",
  },
  description:
    "Fill the relay prices open in the dashboard: what a customer pays to have an order shipped to a Mondial Relay or Chronopost point in France, one price per store for both networks. The form is open now, so every change of a relay price goes through this tool, for one store or for all of them, never through update_store. It does not save: the user reviews and saves it. prices takes only the stores to change, by the ids of list_stores, with amount in the smallest unit of the store's currency (3.90 is 390): 0 is free, null stops offering relay points. Never invent a price. A store needs a rate to France first (Add Countries, or update_store). The two keys of the Boxtal account are not in this form: an owner types them in the Boxtal dialog, never here.",
  schema: relayForm,
};

export const franceRate = ({ shipping }: Pick<Store, "shipping">) =>
  shipping.find(({ country }) => country === "FR");

export const relayPrices = (stores: Pick<Store, "id" | "shipping">[]): Prices =>
  Object.fromEntries(
    stores.flatMap((store) => {
      const price = franceRate(store)?.relayAmount ?? null;
      return price === null ? [] : [[store.id, price]];
    }),
  );

export function relayFilled(
  { prices = [] }: Partial<RelayForm>,
  current: Prices,
  stores: Pick<Store, "id" | "name" | "shipping">[],
) {
  const next = new Map(Object.entries(current));
  for (const { storeId, amount: price } of prices) {
    const store = stores.find(({ id }) => id === storeId);
    if (!store) {
      throw new Error(`No store ${storeId}: take one from list_stores.`);
    }
    if (!franceRate(store)) {
      throw new Error(
        `${store.name} does not ship to France: it needs a rate to France first.`,
      );
    }
    if (price === null) {
      next.delete(storeId);
    } else {
      next.set(storeId, price);
    }
  }
  return { prices: Object.fromEntries(next) };
}
