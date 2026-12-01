import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { skip, take, uuid } from "../shared";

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

export const stockResult = t.Object(
  {
    id: uuid,
    productId: t.Nullable(uuid),
    productName: t.Nullable(t.String()),
    name: stockName,
    dimension: stockDimension,
    quantity: stockAmount,
    reserved: stockAmount,
    lowStockAt: stockAmount,
  },
  { additionalProperties: false },
);
export type stockResult = UnwrapSchema<typeof stockResult>;

export const getQuery = t.Object(
  {
    name: t.Optional(t.String({ maxLength: 100 })),
    state: t.Optional(t.Union([t.Literal("out"), t.Literal("low")])),
    owner: t.Optional(t.Union([t.Literal("shared"), t.Literal("product")])),
    sale: t.Optional(t.Union([t.Literal("selling"), t.Literal("idle")])),
    skip,
    take: take(25),
  },
  { additionalProperties: false },
);
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(
  getQuery,
  ["name", "state", "owner", "sale"],
  {
    additionalProperties: false,
  },
);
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
    sale: t.Object(
      { selling: t.Integer(), idle: t.Integer() },
      { additionalProperties: false },
    ),
    restock: t.Object(
      { out: t.Integer(), low: t.Integer() },
      { additionalProperties: false },
    ),
    reserved: t.Integer(),
    unused: t.Integer(),
    openOrders: t.Integer(),
  },
  { additionalProperties: false },
);
export type facets = UnwrapSchema<typeof facets>;

export const inventoryResult = t.Object(
  {
    ...stockResult.properties,
    productSlug: t.Nullable(t.String()),
    productImg: t.Nullable(t.String()),
    maxPerUnit: t.Nullable(stockAmount),
    state: stockState,
    selling: t.Boolean(),
    usedBy: t.Object(
      { products: t.Integer(), variants: t.Integer() },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);
export type inventoryResult = UnwrapSchema<typeof inventoryResult>;

export const productsQuery = t.Object(
  { skip, take: take(50) },
  { additionalProperties: false },
);
export type productsQuery = UnwrapSchema<typeof productsQuery>;

export const stockProduct = t.Object(
  {
    productId: uuid,
    productName: t.String(),
    productSlug: t.String(),
    productImg: t.Nullable(t.String()),
    variants: t.Integer(),
    minPerUnit: quantityPerUnit,
    maxPerUnit: quantityPerUnit,
  },
  { additionalProperties: false },
);
export type stockProduct = UnwrapSchema<typeof stockProduct>;

export const postBody = t.Object(stockFields, { additionalProperties: false });
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Union([
  t.Object(stockEdit, { additionalProperties: false, minProperties: 1 }),
  t.Object({ count: stockAmount }, { additionalProperties: false }),
]);
export type patchBody = UnwrapSchema<typeof patchBody>;
