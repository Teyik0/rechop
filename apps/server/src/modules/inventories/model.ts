import type { UnwrapSchema } from "elysia";

import { skip, t, take, uuid } from "../shared";

export const stockDimension = t.Union([
  t.Literal("COUNT"),
  t.Literal("MASS"),
  t.Literal("VOLUME"),
  t.Literal("LENGTH"),
  t.Literal("AREA"),
]);
export type stockDimension = UnwrapSchema<typeof stockDimension>;

export const STOCK_UNITS = {
  COUNT: { pcs: 1 },
  MASS: { mg: 1, g: 1000, kg: 1_000_000 },
  VOLUME: { ml: 1, cl: 10, l: 1000 },
  LENGTH: { mm: 1, cm: 10, m: 1000 },
  AREA: { "mm²": 1, "cm²": 100, "m²": 1_000_000 },
} as const satisfies Record<stockDimension, Record<string, number>>;

export const stockState = t.Union([
  t.Literal("in"),
  t.Literal("low"),
  t.Literal("out"),
]);
export type stockState = UnwrapSchema<typeof stockState>;

export const MAX_STOCK = 1_000_000_000_000;
export const stockAmount = t.Integer({ minimum: 0, maximum: MAX_STOCK });
export const quantityPerUnit = t.Integer({
  minimum: 1,
  maximum: MAX_STOCK,
  description:
    "Amount taken from the stock per unit sold, in the stock's base unit: piece, mg, ml, mm or mm²",
});
export const drawPerUnit = t.Integer({
  minimum: 1,
  description:
    "Amount drawn from the stock per unit sold, directly and through the variants a pack holds, in the stock's base unit",
});
export const stockName = t.String({ minLength: 1, maxLength: 100 });

export const stockFields = {
  name: stockName,
  dimension: stockDimension,
  quantity: stockAmount,
  lowStockAt: t.Optional(stockAmount),
};
export const stockAdjust = t.Union([
  t.Integer({ minimum: -MAX_STOCK, maximum: -1 }),
  t.Integer({ minimum: 1, maximum: MAX_STOCK }),
]);
export const stockEdit = {
  name: t.Optional(stockName),
  adjust: t.Optional(stockAdjust),
  lowStockAt: t.Optional(stockAmount),
};

export const stockResult = t.ObjectClosed({
  id: uuid,
  productId: t.Nullable(uuid),
  productName: t.Nullable(t.String()),
  name: stockName,
  dimension: stockDimension,
  quantity: stockAmount,
  reserved: stockAmount,
  lowStockAt: stockAmount,
});
export type stockResult = UnwrapSchema<typeof stockResult>;

export const getQuery = t.ObjectClosed({
  name: t.Optional(t.String({ maxLength: 100 })),
  state: t.Optional(t.Union([t.Literal("out"), t.Literal("low")])),
  owner: t.Optional(t.Union([t.Literal("shared"), t.Literal("product")])),
  sale: t.Optional(t.Union([t.Literal("selling"), t.Literal("idle")])),
  skip,
  take: take(25),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(
  getQuery,
  ["name", "state", "owner", "sale"],
  {
    additionalProperties: false,
  },
);
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.ObjectClosed({
  state: t.ObjectClosed({
    all: t.Integer(),
    out: t.Integer(),
    low: t.Integer(),
  }),
  owner: t.ObjectClosed({ shared: t.Integer(), product: t.Integer() }),
  sale: t.ObjectClosed({ selling: t.Integer(), idle: t.Integer() }),
  restock: t.ObjectClosed({ out: t.Integer(), low: t.Integer() }),
  reserved: t.Integer(),
  unused: t.Integer(),
  openOrders: t.Integer(),
});
export type facets = UnwrapSchema<typeof facets>;

export const inventoryResult = t.ObjectClosed({
  ...stockResult.properties,
  productSlug: t.Nullable(t.String()),
  productImg: t.Nullable(t.String()),
  maxPerUnit: t.Nullable(drawPerUnit),
  state: stockState,
  selling: t.Boolean(),
  usedBy: t.ObjectClosed({ products: t.Integer(), variants: t.Integer() }),
});
export type inventoryResult = UnwrapSchema<typeof inventoryResult>;

export const productsQuery = t.ObjectClosed({ skip, take: take(50) });
export type productsQuery = UnwrapSchema<typeof productsQuery>;

export const stockProduct = t.ObjectClosed({
  productId: uuid,
  productName: t.String(),
  productSlug: t.String(),
  productImg: t.Nullable(t.String()),
  variants: t.Integer(),
  minPerUnit: drawPerUnit,
  maxPerUnit: drawPerUnit,
});
export type stockProduct = UnwrapSchema<typeof stockProduct>;

export const postBody = t.ObjectClosed(stockFields);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Union([
  t.ObjectClosed(stockEdit),
  t.ObjectClosed({ count: stockAmount }),
]);
export type patchBody = UnwrapSchema<typeof patchBody>;
