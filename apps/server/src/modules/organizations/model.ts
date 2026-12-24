import type { UnwrapSchema } from "elysia";

import { localeCode } from "../locales/model";
import { currency } from "../price-lists/model";
import { t } from "../shared";
import { MAX_STORE_NAME } from "../stores/constants";
import { handle, storeName, storeResult } from "../stores/model";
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

export const memberRole = t.Union([t.Literal("owner"), t.Literal("member")]);
export type memberRole = UnwrapSchema<typeof memberRole>;

export const teamMember = t.ObjectClosed({
  id: t.String(),
  userId: t.String(),
  name: t.String(),
  email: t.String(),
  image: t.Nullable(t.String()),
  role: memberRole,
  twoFactorEnabled: t.Boolean(),
  lastActiveAt: t.Nullable(t.Date()),
});
export type teamMember = UnwrapSchema<typeof teamMember>;

export const teamInvitation = t.ObjectClosed({
  id: t.String(),
  email: t.String(),
  role: memberRole,
  expiresAt: t.Date(),
});
export type teamInvitation = UnwrapSchema<typeof teamInvitation>;

export const team = t.ObjectClosed({
  me: t.ObjectClosed({ id: t.String(), role: memberRole }),
  members: t.ArrayUnbounded(teamMember),
  invitations: t.ArrayUnbounded(teamInvitation),
  apiKeys: t.ArrayUnbounded(apiKeyItem),
});
export type team = UnwrapSchema<typeof team>;

export const invitationQuery = t.ObjectClosed({
  proof: t.String({ minLength: 1, maxLength: 100 }),
});

export const invitation = t.ObjectClosed({
  id: t.String(),
  email: t.String(),
  role: memberRole,
  organization: t.String(),
  inviter: t.String(),
  expiresAt: t.Date(),
  hasAccount: t.Boolean(),
});
export type invitation = UnwrapSchema<typeof invitation>;

export const openBody = t.ObjectClosed({
  name: storeName,
  handle,
  currency,
  locale: localeCode,
});
export type openBody = UnwrapSchema<typeof openBody>;

export const opened = t.ObjectClosed({
  organizationId: t.String(),
  store: storeResult,
});
export type opened = UnwrapSchema<typeof opened>;

const CONTROLS = "\\u0000-\\u001f\\u2028\\u2029";

export const renameBody = t.ObjectClosed({
  name: t.String({
    pattern: `^[^${CONTROLS}]*[^\\s${CONTROLS}][^${CONTROLS}]*$`,
    maxLength: MAX_STORE_NAME,
    error: `Enter a name, up to ${MAX_STORE_NAME} characters.`,
  }),
});
export type renameBody = UnwrapSchema<typeof renameBody>;

export const handleParams = t.Object({ handle });
