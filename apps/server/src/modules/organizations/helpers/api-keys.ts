import { sql } from "drizzle-orm";

import type { memberRole } from "../../../../drizzle/schema";
import { apikeyTable } from "../../../../drizzle/schema";
import type * as OrganizationModel from "../model";

export interface MemberRole {
  organizationId: string;
  role: (typeof memberRole.enumValues)[number];
}

export interface Member extends MemberRole {
  userId: string;
}

export const creatorId = sql<string>`(${apikeyTable.metadata}::jsonb ->> 'createdBy')`;

export const grantedScopes = (
  scopes: OrganizationModel.apiKeyScope[],
): OrganizationModel.apiKeyScope[] =>
  scopes.includes("mcp:write") ? ["mcp:read", "mcp:write"] : ["mcp:read"];

export const scopesOf = (
  permissions: string | null,
): OrganizationModel.apiKeyScope[] => {
  const actions: unknown = permissions
    ? (JSON.parse(permissions) as { mcp?: unknown }).mcp
    : [];
  return grantedScopes(
    Array.isArray(actions) && actions.includes("write")
      ? ["mcp:write"]
      : ["mcp:read"],
  );
};
