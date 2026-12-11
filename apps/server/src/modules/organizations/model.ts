import type { UnwrapSchema } from "elysia";

import { t } from "../shared";
import { API_KEY_MAX_DAYS } from "./constants";

export const apiKeyScope = t.Union([
  t.Literal("mcp:read"),
  t.Literal("mcp:write"),
]);
export type apiKeyScope = UnwrapSchema<typeof apiKeyScope>;

export const createApiKeyBody = t.ObjectClosed({
  name: t.String({ minLength: 1, maxLength: 32 }),
  scopes: t.Array(apiKeyScope, {
    description: "mcp:write also grants mcp:read.",
    minItems: 1,
    maxItems: 2,
    uniqueItems: true,
  }),
  expiresInDays: t.Integer({ minimum: 1, maximum: API_KEY_MAX_DAYS }),
});
export type createApiKeyBody = UnwrapSchema<typeof createApiKeyBody>;

export const createdApiKey = t.ObjectClosed({
  id: t.String(),
  key: t.String(),
  scopes: t.ArrayUnbounded(apiKeyScope),
  expiresAt: t.Nullable(t.Date()),
});
export type createdApiKey = UnwrapSchema<typeof createdApiKey>;

export const apiKeyItem = t.ObjectClosed({
  id: t.String(),
  name: t.Nullable(t.String()),
  start: t.Nullable(t.String()),
  scopes: t.ArrayUnbounded(apiKeyScope),
  createdBy: t.Nullable(t.ObjectClosed({ id: t.String(), name: t.String() })),
  createdAt: t.Date(),
  expiresAt: t.Nullable(t.Date()),
  lastRequest: t.Nullable(t.Date()),
});
export type apiKeyItem = UnwrapSchema<typeof apiKeyItem>;

export const apiKeyList = t.ObjectClosed({
  organization: t.ObjectClosed({ id: t.String(), name: t.String() }),
  canManage: t.Boolean(),
  keys: t.ArrayUnbounded(apiKeyItem),
});
export type apiKeyList = UnwrapSchema<typeof apiKeyList>;
