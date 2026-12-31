import { defaultKeyHasher } from "@better-auth/api-key";
import { db, withTenant } from "@rechop/server/lib/db";
import { SITE_SCOPES } from "@rechop/server/lib/scopes";
import { generateRandomString } from "better-auth/crypto";
import { and, countDistinct, eq, isNotNull, sql } from "drizzle-orm";

import {
  oauthClientTable,
  oauthConsentTable,
  storeSiteTable,
  userTable,
} from "../../../../drizzle/schema";
import {
  SITE_CLIENT_PREFIX,
  SITE_IDENTITY_SCOPES,
  SITE_SECRET_PREFIX,
} from "../constants";
import type * as OrganizationModel from "../model";

export const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const SITE_SCOPE_SET = new Set<string>(SITE_SCOPES);

export const siteCreator = sql<string>`(${oauthClientTable.metadata} ->> 'createdBy')`;

export const isSiteScope = (
  scope: string,
): scope is OrganizationModel.siteScope => SITE_SCOPE_SET.has(scope);

export const grantedSiteScopes = (
  scopes: OrganizationModel.siteScope[],
): OrganizationModel.siteScope[] =>
  [
    ...new Set<OrganizationModel.siteScope>(
      scopes.flatMap((scope) =>
        scope === "catalog:write" ? ["catalog:read", scope] : [scope],
      ),
    ),
  ].sort();

export const clientScopes = (scopes: OrganizationModel.siteScope[]) => [
  ...SITE_IDENTITY_SCOPES,
  ...grantedSiteScopes(scopes),
];

export const siteRedirect = async (organizationId: string, address: string) => {
  const url = URL.parse(address);
  if (!url || url.username || url.password || url.hash) {
    return;
  }
  if (url.protocol === "http:" && LOOPBACK.has(url.hostname)) {
    return url.href;
  }
  if (url.protocol !== "https:" || url.port) {
    return;
  }
  const proven = await withTenant(organizationId, (tx) =>
    tx.$count(
      storeSiteTable,
      and(
        eq(storeSiteTable.organizationId, organizationId),
        eq(storeSiteTable.host, url.hostname),
        isNotNull(storeSiteTable.verifiedAt),
      ),
    ),
  );
  return proven > 0 ? url.href : undefined;
};

export const newSecret = async () => {
  const secret = `${SITE_SECRET_PREFIX}${generateRandomString(48, "a-z", "A-Z", "0-9")}`;
  return { secret, stored: await defaultKeyHasher(secret) };
};

export const newClientId = () =>
  `${SITE_CLIENT_PREFIX}${generateRandomString(24, "a-z", "A-Z", "0-9")}`;

export const connectedSitesOf = async (
  organizationId: string,
): Promise<OrganizationModel.connectedSite[]> => {
  const rows = await db
    .select({
      id: oauthClientTable.id,
      clientId: oauthClientTable.clientId,
      name: oauthClientTable.name,
      redirectUris: oauthClientTable.redirectUris,
      scopes: oauthClientTable.scopes,
      createdAt: oauthClientTable.createdAt,
      creatorId: userTable.id,
      creatorName: userTable.name,
      members: countDistinct(oauthConsentTable.userId),
    })
    .from(oauthClientTable)
    .leftJoin(userTable, eq(userTable.id, siteCreator))
    .leftJoin(
      oauthConsentTable,
      and(
        eq(oauthConsentTable.clientId, oauthClientTable.clientId),
        eq(oauthConsentTable.referenceId, organizationId),
      ),
    )
    .where(eq(oauthClientTable.referenceId, organizationId))
    .groupBy(oauthClientTable.id, userTable.id)
    .orderBy(sql`${oauthClientTable.createdAt} desc`, oauthClientTable.id);
  return rows.map(
    ({
      creatorId,
      creatorName,
      createdAt,
      name,
      redirectUris,
      scopes,
      ...site
    }) => ({
      ...site,
      name: name ?? "",
      redirectUri: redirectUris[0] ?? "",
      scopes: (scopes ?? []).filter(isSiteScope),
      createdAt: createdAt ?? new Date(0),
      createdBy:
        creatorId && creatorName ? { id: creatorId, name: creatorName } : null,
    }),
  );
};
