import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

export const chart = t.Object(
  {
    title: t.String({ minLength: 1 }),
    kind: t.Union([t.Literal("trend"), t.Literal("ranking")], {
      description:
        "trend: one value per consecutive date, oldest first. ranking: named items, in the order to show",
    }),
    unit: t.Union([t.Literal("cents"), t.Literal("count")], {
      description: "cents for money exactly as the API returns it",
    }),
    points: t.Array(
      t.Object(
        { label: t.String({ minLength: 1 }), value: t.Number({ minimum: 0 }) },
        { additionalProperties: false },
      ),
      { minItems: 2, maxItems: 60 },
    ),
  },
  { additionalProperties: false },
);
export type chart = UnwrapSchema<typeof chart>;
