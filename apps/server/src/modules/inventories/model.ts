import type { UnwrapSchema } from "elysia";

import { skip, t, take, uuid, UUID_PATTERN } from "../shared";
import { MAX_ASSEMBLY } from "./constants";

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
export const stockAdjust = t.Union(
  [
    t.Integer({ minimum: -MAX_STOCK, maximum: -1 }),
    t.Integer({ minimum: 1, maximum: MAX_STOCK }),
  ],
  {
    error: `Adjust by a whole number from -${MAX_STOCK} to ${MAX_STOCK}, other than 0.`,
  },
);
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
  locationId: t.Optional(
    t.String({
      format: "uuid",
      pattern: UUID_PATTERN,
      description:
        "Only the stocks created at this location or that it has held, with what it holds of each: quantity, reserved and state are those of the location. The first location also lists the stocks that belong to no location.",
    }),
  ),
  sortBy: t.Optional(
    t.Union([t.Literal("name"), t.Literal("level")], {
      description:
        "Both list the stocks that are out first, then the low ones. name, the default, orders each group by name. level orders it by what is left compared with the alert level, or with the most one item takes when that is more: the closest to running out first.",
    }),
  ),
  skip,
  take: take(25),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(
  getQuery,
  ["name", "state", "owner", "sale", "locationId"],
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
  maxPerUnit: t.Nullable(stockAmount),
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
  minPerUnit: quantityPerUnit,
  maxPerUnit: quantityPerUnit,
});
export type stockProduct = UnwrapSchema<typeof stockProduct>;

export const locationId = t.Optional(
  t.String({
    format: "uuid",
    pattern: UUID_PATTERN,
    description:
      "The stock location the quantity is at. Defaults to the organization's first location (list_locations).",
  }),
);

export const postBody = t.ObjectClosed({ ...stockFields, locationId });
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Union([
  t.ObjectClosed({ ...stockEdit, locationId }),
  t.ObjectClosed({ count: stockAmount, locationId }),
]);
export type patchBody = UnwrapSchema<typeof patchBody>;

export const assemblyParams = t.Object({ variantId: uuid });
export const assemblyQuery = t.ObjectClosed({ locationId });
export type assemblyQuery = UnwrapSchema<typeof assemblyQuery>;
export type assemblyParams = UnwrapSchema<typeof assemblyParams>;

export const assemblyStock = t.ObjectClosed({
  inventoryId: uuid,
  name: stockName,
  productName: t.Nullable(t.String()),
  dimension: stockDimension,
  perPack: quantityPerUnit,
  quantity: t.Integer({
    minimum: 0,
    description:
      "What the location still has of this stock: on hand there minus reserved there.",
  }),
  lowStockAt: stockAmount,
  state: stockState,
});
export type assemblyStock = UnwrapSchema<typeof assemblyStock>;

export const assemblyResult = t.ObjectClosed({
  variantId: uuid,
  productId: uuid,
  locationId: t.String({
    format: "uuid",
    description:
      "The location these quantities are at: packs are assembled from the stock of one location, into that location.",
  }),
  readyStockId: t.Nullable(uuid, {
    description:
      "The pack's own stock of ready-made packs, created by the first assembly.",
  }),
  ready: t.Nullable(t.Integer({ minimum: 0 }), {
    description:
      "Ready-made packs not yet sold, or null before the first assembly.",
  }),
  available: t.Integer({
    minimum: 0,
    description: "How many more packs the item stocks can make now.",
  }),
  stocks: t.ArrayUnbounded(assemblyStock, {
    description:
      "What one pack takes from each stock, in the stock's base unit.",
  }),
});
export type assemblyResult = UnwrapSchema<typeof assemblyResult>;

export const assembleBody = t.ObjectClosed({
  quantity: t.Union(
    [
      t.Integer({ minimum: 1, maximum: MAX_ASSEMBLY }),
      t.Integer({ minimum: -MAX_ASSEMBLY, maximum: -1 }),
    ],
    {
      description:
        "Packs to assemble, or a negative number to take that many ready-made packs apart.",
    },
  ),
  locationId,
});
export type assembleBody = UnwrapSchema<typeof assembleBody>;

export const stockLevel = t.ObjectClosed({
  locationId: uuid,
  locationName: t.String(),
  onHand: stockAmount,
  reserved: stockAmount,
  quantity: t.Integer({
    minimum: 0,
    description: "What this location can still sell: on hand minus reserved.",
  }),
});
export type stockLevel = UnwrapSchema<typeof stockLevel>;

export const transferBody = t.ObjectClosed({
  from: uuid,
  to: uuid,
  quantity: t.Integer({ minimum: 1, maximum: MAX_STOCK }),
});
export type transferBody = UnwrapSchema<typeof transferBody>;
