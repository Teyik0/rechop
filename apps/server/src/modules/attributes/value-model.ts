import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { textEdits, textTranslations, translated } from "../locales/model";
import { nameLowerPatternWithNumber, uuid } from "../shared";

export const postBody = t.Object(
  { translations: textTranslations(nameLowerPatternWithNumber) },
  { additionalProperties: false },
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Object(
  { translations: textEdits(nameLowerPatternWithNumber) },
  { additionalProperties: false },
);
export type patchBody = UnwrapSchema<typeof patchBody>;

export const attributeValueResult = t.Object(
  {
    id: uuid,
    attributeId: uuid,
    value: translated,
    createdAt: t.Date(),
    updatedAt: t.Date(),
  },
  { additionalProperties: false },
);
export type attributeValueResult = UnwrapSchema<typeof attributeValueResult>;
