import type { UnwrapSchema } from "elysia";

import { CURRENCIES } from "../price-lists/constants";
import { t } from "../shared";
import {
  MAX_CHAT_PHOTOS,
  MAX_FILE_NAME_CHARS,
  MAX_PAGE_CHARS,
  PHOTO_REF,
} from "./constants";

export const photoRef = t.String({
  pattern: PHOTO_REF.source,
  description:
    "A photo the user attached in this conversation, by its label: photo:1 for the first.",
});

export const attachedPhotos = t.Array(photoRef, {
  minItems: 1,
  maxItems: MAX_CHAT_PHOTOS,
  uniqueItems: true,
});

export const file = t.ObjectClosed({
  name: t.String({ minLength: 1, maxLength: MAX_FILE_NAME_CHARS }),
  size: t.Integer({ minimum: 1 }),
});

export const page = t.String({
  pattern: "^/[\\p{L}\\p{M}\\p{N}/._-]*$",
  maxLength: MAX_PAGE_CHARS,
});

export const interfaceLanguage = t.UnionEnum(["en", "fr"]);

export const chatLimit = t.UnionEnum(["MESSAGES", "APPROVALS", "PLATFORM"]);
export type chatLimit = UnwrapSchema<typeof chatLimit>;

export const chart = t.ObjectClosed({
  title: t.String({ minLength: 1 }),
  kind: t.Union([t.Literal("trend"), t.Literal("ranking")], {
    description:
      "trend: one value per consecutive date, oldest first. ranking: named items, in the order to show",
  }),
  unit: t.Union([t.Literal("count"), t.UnionEnum(CURRENCIES)], {
    description:
      "count, or the currency of money exactly as the API returns it, in its smallest unit: one chart never mixes currencies.",
  }),
  series: t.Array(
    t.ObjectClosed({
      name: t.String({ minLength: 1 }),
      points: t.Array(
        t.ObjectClosed({
          label: t.String({
            minLength: 1,
            description: "Unique within its series",
          }),
          value: t.Number({ minimum: 0 }),
        }),
        { minItems: 2, maxItems: 90 },
      ),
    }),
    {
      minItems: 1,
      maxItems: 4,
      description:
        "One series per compared measure of the same unit (e.g. this week and last week); points of different series line up by label",
    },
  ),
});
export type chart = UnwrapSchema<typeof chart>;
