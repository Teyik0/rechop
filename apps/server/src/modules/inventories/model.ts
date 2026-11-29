import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import {
  inventoryResult as stockResult,
  MAX_STOCK,
  stockAmount,
  stockFields,
  stockName,
  stockState,
} from "../products/model";

export const getQuery = t.Object(
  {
    name: t.Optional(t.String()),
    state: t.Optional(t.Union([t.Literal("out"), t.Literal("low")])),
    owner: t.Optional(t.Union([t.Literal("shared"), t.Literal("product")])),
    skip: t.Optional(t.Number({ default: 0, minimum: 0 })),
    take: t.Optional(t.Number({ default: 25, minimum: 1, maximum: 100 })),
  },
  { additionalProperties: false },
);
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(getQuery, ["name", "state", "owner"], {
  additionalProperties: false,
});
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.Object(
  {
    state: t.Object(
      { all: t.Integer(), out: t.Integer(), low: t.Integer() },
      { additionalProperties: false },
    ),
    owner: t.Object(
      { shared: t.Integer(), product: t.Integer() },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);
export type facets = UnwrapSchema<typeof facets>;

export const inventoryResult = t.Object(
  {
    ...stockResult.properties,
    mostUsage: t.Nullable(stockAmount),
    state: stockState,
  },
  { additionalProperties: false },
);
export type inventoryResult = UnwrapSchema<typeof inventoryResult>;

export const postBody = t.Object(stockFields, { additionalProperties: false });
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Union([
  t.Object(
    {
      name: t.Optional(stockName),
      adjust: t.Optional(
        t.Union([
          t.Integer({ minimum: -MAX_STOCK, maximum: -1 }),
          t.Integer({ minimum: 1, maximum: MAX_STOCK }),
        ]),
      ),
      lowStockAt: t.Optional(stockAmount),
    },
    { additionalProperties: false, minProperties: 1 },
  ),
  t.Object({ count: stockAmount }, { additionalProperties: false }),
]);
export type patchBody = UnwrapSchema<typeof patchBody>;
