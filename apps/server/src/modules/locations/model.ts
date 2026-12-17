import type { UnwrapSchema } from "elysia";

import { t, uuid } from "../shared";
import { MAX_LOCATION_NAME, MAX_LOCATIONS, MAX_STOCK_POOLS } from "./constants";

const name = t.String({ minLength: 1, maxLength: MAX_LOCATION_NAME });

export const locationParams = t.Object({ locationId: uuid });
export type locationParams = UnwrapSchema<typeof locationParams>;

export const locationResult = t.ObjectClosed({
  id: uuid,
  name,
  pools: t.Array(uuid, {
    maxItems: MAX_STOCK_POOLS,
    description: "The stock pools that sell what this location holds.",
  }),
  createdAt: t.Date(),
  updatedAt: t.Date(),
});
export type locationResult = UnwrapSchema<typeof locationResult>;

export const locationList = t.Array(locationResult, {
  maxItems: MAX_LOCATIONS,
});

export const postBody = t.ObjectClosed({ name });
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.ObjectClosed({ name: t.Optional(name) });
export type patchBody = UnwrapSchema<typeof patchBody>;

export const stockPoolParams = t.Object({ stockPoolId: uuid });
export type stockPoolParams = UnwrapSchema<typeof stockPoolParams>;

const pooled = t.Array(uuid, {
  minItems: 1,
  maxItems: MAX_LOCATIONS,
  uniqueItems: true,
  description:
    "The locations whose stock the pool sells, by priority. An order leaves from the first one that holds all of it. Otherwise checkout aims for few split lines, then few locations: step by step, it takes the locations the order already uses, then the one that fits the most whole lines when they are placed one after the other, priority deciding a tie. Another choice could sometimes fit more, so it does not guarantee the fewest. A line is split when no location still holds it whole once the other lines are served.",
});

export const stockPoolResult = t.ObjectClosed({
  id: uuid,
  name,
  locations: pooled,
  stores: t.ArrayUnbounded(uuid, {
    description: "The stores that sell from this pool.",
  }),
  createdAt: t.Date(),
  updatedAt: t.Date(),
});
export type stockPoolResult = UnwrapSchema<typeof stockPoolResult>;

export const stockPoolList = t.Array(stockPoolResult, {
  maxItems: MAX_STOCK_POOLS,
});

export const poolPostBody = t.ObjectClosed({ name, locations: pooled });
export type poolPostBody = UnwrapSchema<typeof poolPostBody>;

export const poolPatchBody = t.ObjectClosed({
  name: t.Optional(name),
  locations: t.Optional(pooled),
});
export type poolPatchBody = UnwrapSchema<typeof poolPatchBody>;
