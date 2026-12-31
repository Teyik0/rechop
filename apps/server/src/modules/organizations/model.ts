import type { UnwrapSchema } from "elysia";

import { localeCode } from "../locales/model";
import { currency } from "../price-lists/model";
import { t } from "../shared";
import { MAX_STORE_NAME } from "../stores/constants";
import { handle, storeName, storeResult } from "../stores/model";
import { API_KEY_MAX_DAYS, MAX_SITE_NAME } from "./constants";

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

const CONTROLS = "\\u0000-\\u001f\\u2028\\u2029";

export const siteScope = t.Union([
  t.Literal("catalog:read"),
  t.Literal("catalog:write"),
  t.Literal("gallery:write"),
  t.Literal("hours:write"),
]);
export type siteScope = UnwrapSchema<typeof siteScope>;

export const connectSiteBody = t.ObjectClosed({
  name: t.String({
    pattern: `^[^${CONTROLS}]*[^\\s${CONTROLS}][^${CONTROLS}]*$`,
    maxLength: MAX_SITE_NAME,
    error: `Enter a name, up to ${MAX_SITE_NAME} characters.`,
  }),
  redirectUri: t.String({
    minLength: 1,
    maxLength: 2048,
    description:
      "Where Rechop sends the member back after they sign in: an https address on a site proven for one of the organization's stores, or http://localhost while developing.",
  }),
  scopes: t.Array(siteScope, {
    description:
      "What the site may do for the members who connect it. catalog:write also grants catalog:read. hours:write changes the opening hours of the locations and their exceptions, and nothing else of them.",
    minItems: 1,
    maxItems: 4,
    uniqueItems: true,
  }),
});
export type connectSiteBody = UnwrapSchema<typeof connectSiteBody>;

export const connectedSite = t.ObjectClosed({
  id: t.String(),
  clientId: t.String(),
  name: t.String(),
  redirectUri: t.String(),
  scopes: t.ArrayUnbounded(siteScope),
  createdBy: t.Nullable(t.ObjectClosed({ id: t.String(), name: t.String() })),
  createdAt: t.Date(),
  members: t.Integer({
    minimum: 0,
    description: "How many members have connected the site and not revoked it.",
  }),
});
export type connectedSite = UnwrapSchema<typeof connectedSite>;

export const siteSecret = t.ObjectClosed({
  id: t.String(),
  clientId: t.String(),
  clientSecret: t.String({
    description: "Shown once: keep it in the site's server secrets.",
  }),
});
export type siteSecret = UnwrapSchema<typeof siteSecret>;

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
  connectedSites: t.ArrayUnbounded(connectedSite),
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

const termsVersion = t.Integer({
  minimum: 1,
  description:
    "The version of Rechop's terms and data processing agreement the owner accepted, shown beside the box: 409 RECHOP_TERMS_CHANGED with the current one otherwise.",
});

export const openBody = t.ObjectClosed({
  name: storeName,
  handle,
  currency,
  locale: localeCode,
  terms: termsVersion,
});
export type openBody = UnwrapSchema<typeof openBody>;

export const opened = t.ObjectClosed({
  organizationId: t.String(),
  store: storeResult,
});
export type opened = UnwrapSchema<typeof opened>;

export const renameBody = t.ObjectClosed({
  name: t.String({
    pattern: `^[^${CONTROLS}]*[^\\s${CONTROLS}][^${CONTROLS}]*$`,
    maxLength: MAX_STORE_NAME,
    error: `Enter a name, up to ${MAX_STORE_NAME} characters.`,
  }),
});
export type renameBody = UnwrapSchema<typeof renameBody>;

export const handleParams = t.Object({ handle });

export const acceptTermsBody = t.ObjectClosed({ version: termsVersion });
export type acceptTermsBody = UnwrapSchema<typeof acceptTermsBody>;

export const termsStatus = t.ObjectClosed({
  version: t.Integer({
    minimum: 1,
    description: "The version of Rechop's terms in force.",
  }),
  accepted: t.Nullable(
    t.Integer({
      minimum: 1,
      description:
        "The latest version an owner of the organization accepted, null when none did.",
    }),
  ),
  acceptedAt: t.Nullable(
    t.Date({
      description: "When that version was accepted, null when none was.",
    }),
  ),
  owner: t.Boolean({
    description: "Whether the caller is an owner, who alone accepts them.",
  }),
});
export type termsStatus = UnwrapSchema<typeof termsStatus>;
