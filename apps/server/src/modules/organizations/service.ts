import { defaultKeyHasher } from "@better-auth/api-key";
import { catchConstraints, db, storeHandleFree } from "@rechop/server/lib/db";
import { setTenant } from "@rechop/server/lib/db/tenant";
import { API_KEY_PREFIX, auth } from "@rechop/server/plugins/auth.plugin";
import { generateRandomString } from "better-auth/crypto";
import { and, asc, desc, eq, gt, isNull, or } from "drizzle-orm";
import { status } from "elysia";

import {
  apikeyTable,
  invitationTable,
  memberTable,
  organizationTable,
  userTable,
} from "../../../drizzle/schema";
import { fillShelves } from "../products/helpers/shelf-fill";
import { PREVIEW_MARK, RESERVED_HANDLES } from "../stores/constants";
import { StoreHandleReserved, StoreHandleTaken } from "../stores/errors";
import { createStore } from "../stores/helpers/create";
import { DAY } from "./constants";
import {
  AlreadyMerchant,
  ApiKeyNotFound,
  ApiKeyRoleRequired,
  InvitationNotFound,
  OrganizationOwnerRequired,
  SignInConfirmationRequired,
} from "./errors";
import type { Member, MemberRole } from "./helpers/api-keys";
import { creatorId, grantedScopes, scopesOf } from "./helpers/api-keys";
import { provesInvitation } from "./helpers/invitations";
import {
  addFirstLocale,
  addOrganization,
  belongsToTeam,
  confirmedSignIn,
} from "./helpers/open";
import { sendWelcome } from "./helpers/welcome-email";
import type * as OrganizationModel from "./model";

export const organizationService = {
  async open({
    request,
    user,
    name,
    handle,
    currency,
    locale,
  }: OrganizationModel.openBody & {
    request: Request;
    user: { id: string; email: string };
  }) {
    const session = await auth.api.getSession({
      headers: request.headers,
      query: { disableCookieCache: true },
    });
    if (!(session && (await confirmedSignIn(request, user.id)))) {
      return new SignInConfirmationRequired();
    }
    const opened = await catchConstraints(
      [StoreHandleTaken, StoreHandleReserved],
      db.transaction(async (tx) => {
        if (await belongsToTeam(tx, user.id)) {
          return new AlreadyMerchant();
        }
        const organizationId = await addOrganization(tx, {
          name,
          userId: user.id,
          sessionId: session.session.id,
        });
        await setTenant(tx, organizationId);
        await addFirstLocale(tx, locale);
        const store = await createStore(tx, organizationId, {
          name,
          handle,
          currency,
          locales: [locale],
          defaultLocale: locale,
        });
        if (store instanceof Error) {
          throw store;
        }
        return { organizationId, store };
      }),
    );
    if (opened instanceof Error) {
      return opened;
    }
    await fillShelves(opened.organizationId);
    await sendWelcome(user.email, name);
    return status("Created", opened);
  },

  async rename(
    { organizationId, role }: MemberRole,
    { name }: OrganizationModel.renameBody,
  ) {
    if (role !== "owner") {
      return new OrganizationOwnerRequired();
    }
    const renamed = { name: name.trim() };
    await db
      .update(organizationTable)
      .set(renamed)
      .where(eq(organizationTable.id, organizationId));
    return renamed;
  },

  async handle(handle: string) {
    if (
      (RESERVED_HANDLES as readonly string[]).includes(handle) ||
      handle.includes(PREVIEW_MARK)
    ) {
      return new StoreHandleReserved();
    }
    return (await storeHandleFree(handle))
      ? { handle }
      : new StoreHandleTaken();
  },

  async team({ organizationId, role, userId }: Member) {
    const members = db
      .select({
        id: memberTable.id,
        userId: userTable.id,
        name: userTable.name,
        email: userTable.email,
        image: userTable.image,
        role: memberTable.role,
        twoFactorEnabled: userTable.twoFactorEnabled,
        lastActiveAt: memberTable.lastActiveAt,
      })
      .from(memberTable)
      .innerJoin(userTable, eq(userTable.id, memberTable.userId))
      .where(eq(memberTable.organizationId, organizationId))
      .orderBy(
        asc(memberTable.role),
        asc(memberTable.createdAt),
        asc(memberTable.id),
      );
    const pendingInvitations = db
      .select({
        id: invitationTable.id,
        email: invitationTable.email,
        role: invitationTable.role,
        expiresAt: invitationTable.expiresAt,
      })
      .from(invitationTable)
      .where(
        and(
          eq(invitationTable.organizationId, organizationId),
          eq(invitationTable.status, "pending"),
        ),
      )
      .orderBy(desc(invitationTable.createdAt), desc(invitationTable.id));
    const keys = db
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
    const [people, pending, rows] = await Promise.all([
      members,
      role === "owner" ? pendingInvitations : [],
      keys,
    ]);
    return {
      me: { id: userId, role },
      members: people.map((member) => ({
        ...member,
        twoFactorEnabled: member.twoFactorEnabled === true,
      })),
      invitations: pending,
      apiKeys: rows.map(
        ({ permissions, creatorId: id, creatorName, ...key }) => ({
          ...key,
          scopes: scopesOf(permissions),
          createdBy: id && creatorName ? { id, name: creatorName } : null,
        }),
      ),
    };
  },

  async invitation(id: string, proof: string) {
    const [found] = await db
      .select({
        id: invitationTable.id,
        email: invitationTable.email,
        role: invitationTable.role,
        organization: organizationTable.name,
        inviter: userTable.name,
        expiresAt: invitationTable.expiresAt,
      })
      .from(invitationTable)
      .innerJoin(
        organizationTable,
        eq(organizationTable.id, invitationTable.organizationId),
      )
      .innerJoin(userTable, eq(userTable.id, invitationTable.inviterId))
      .where(
        and(eq(invitationTable.id, id), eq(invitationTable.status, "pending")),
      );
    if (!(found && provesInvitation(id, found.email, proof))) {
      return new InvitationNotFound();
    }
    const { email } = found;
    const accounts = await db.$count(userTable, eq(userTable.email, email));
    return { ...found, hasAccount: accounts > 0 };
  },

  async createApiKey(
    { organizationId, role, userId }: Member,
    { name, scopes, expiresInDays }: OrganizationModel.createApiKeyBody,
  ) {
    if (role !== "owner") {
      return new ApiKeyRoleRequired();
    }
    const granted = grantedScopes(scopes);
    const created = await catchConstraints(
      [ApiKeyRoleRequired],
      auth.api.createApiKey({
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
      }),
    );
    if (created instanceof ApiKeyRoleRequired) {
      return created;
    }
    const { id, key, expiresAt } = created;
    return { id, key, scopes: granted, expiresAt };
  },

  async rollApiKey({ organizationId, role }: MemberRole, id: string) {
    if (role !== "owner") {
      return new ApiKeyRoleRequired();
    }
    const key = `${API_KEY_PREFIX}${generateRandomString(64, "a-z", "A-Z")}`;
    const [rolled] = await db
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
    if (role !== "owner") {
      return new ApiKeyRoleRequired();
    }
    const [deleted] = await db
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
