import { defaultKeyHasher } from "@better-auth/api-key";
import { platformDb } from "@rechop/server/lib/db";
import { API_KEY_PREFIX, auth } from "@rechop/server/plugins/auth.plugin";
import { generateRandomString } from "better-auth/crypto";
import { and, desc, eq, gt, isNull, or } from "drizzle-orm";

import {
  apikeyTable,
  organizationTable,
  userTable,
} from "../../../drizzle/schema";
import { canManageKeys } from "./access";
import { DAY } from "./constants";
import {
  ApiKeyNotFound,
  ApiKeyRoleRequired,
  OrganizationNotFound,
} from "./errors";
import type { Member, MemberRole } from "./helpers/api-keys";
import { creatorId, grantedScopes, scopesOf } from "./helpers/api-keys";
import type * as OrganizationModel from "./model";

export const organizationService = {
  async apiKeys({ organizationId, role }: MemberRole) {
    const organization = platformDb
      .select({ id: organizationTable.id, name: organizationTable.name })
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId));
    const keys = platformDb
      .select({
        id: apikeyTable.id,
        name: apikeyTable.name,
        start: apikeyTable.start,
        permissions: apikeyTable.permissions,
        creatorId: userTable.id,
        creatorName: userTable.name,
        createdAt: apikeyTable.createdAt,
        expiresAt: apikeyTable.expiresAt,
        lastRequest: apikeyTable.lastRequest,
      })
      .from(apikeyTable)
      .leftJoin(userTable, eq(userTable.id, creatorId))
      .where(eq(apikeyTable.referenceId, organizationId))
      .orderBy(desc(apikeyTable.createdAt), desc(apikeyTable.id));
    const [[found], rows] = await Promise.all([organization, keys]);
    if (!found) {
      return new OrganizationNotFound();
    }
    return {
      organization: found,
      canManage: canManageKeys(role, "create"),
      keys: rows.map(({ permissions, creatorId: id, creatorName, ...key }) => ({
        ...key,
        scopes: scopesOf(permissions),
        createdBy: id && creatorName ? { id, name: creatorName } : null,
      })),
    };
  },

  async createApiKey(
    { organizationId, role, userId }: Member,
    { name, scopes, expiresInDays }: OrganizationModel.createApiKeyBody,
  ) {
    if (!canManageKeys(role, "create")) {
      return new ApiKeyRoleRequired();
    }
    const granted = grantedScopes(scopes);
    const { id, key, expiresAt } = await auth.api.createApiKey({
      body: {
        name,
        userId,
        organizationId,
        expiresIn: expiresInDays * DAY,
        metadata: { createdBy: userId },
        permissions: {
          mcp: granted.map((scope) => scope.replace("mcp:", "")),
        },
      },
    });
    return { id, key, scopes: granted, expiresAt };
  },

  async rollApiKey({ organizationId, role }: MemberRole, id: string) {
    if (!canManageKeys(role, "update")) {
      return new ApiKeyRoleRequired();
    }
    const key = `${API_KEY_PREFIX}${generateRandomString(64, "a-z", "A-Z")}`;
    const [rolled] = await platformDb
      .update(apikeyTable)
      .set({
        key: await defaultKeyHasher(key),
        start: key.slice(0, 6),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(apikeyTable.id, id),
          eq(apikeyTable.referenceId, organizationId),
          or(
            isNull(apikeyTable.expiresAt),
            gt(apikeyTable.expiresAt, new Date()),
          ),
        ),
      )
      .returning({ id: apikeyTable.id });
    return rolled ? { id: rolled.id, key } : new ApiKeyNotFound();
  },

  async deleteApiKey({ organizationId, role }: MemberRole, id: string) {
    if (!canManageKeys(role, "delete")) {
      return new ApiKeyRoleRequired();
    }
    const [deleted] = await platformDb
      .delete(apikeyTable)
      .where(
        and(
          eq(apikeyTable.id, id),
          eq(apikeyTable.referenceId, organizationId),
        ),
      )
      .returning({ id: apikeyTable.id });
    return deleted ?? new ApiKeyNotFound();
  },
};
