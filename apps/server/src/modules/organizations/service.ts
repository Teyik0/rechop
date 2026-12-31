import { defaultKeyHasher } from "@better-auth/api-key";
import { languageOf, PLATFORM } from "@rechop/emails/src/_components/brand";
import {
  catchConstraints,
  db,
  storeHandleFree,
  withTenant,
} from "@rechop/server/lib/db";
import { setTenant } from "@rechop/server/lib/db/tenant";
import { API_KEY_PREFIX, auth } from "@rechop/server/plugins/auth.plugin";
import { generateRandomString } from "better-auth/crypto";
import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import { status } from "elysia";

import {
  apikeyTable,
  invitationTable,
  memberTable,
  oauthClientTable,
  organizationTable,
  userTable,
} from "../../../drizzle/schema";
import { fillShelves } from "../products/helpers/shelf-fill";
import { PREVIEW_MARK, RESERVED_HANDLES } from "../stores/constants";
import { StoreHandleReserved, StoreHandleTaken } from "../stores/errors";
import { createStore } from "../stores/helpers/create";
import { DAY, MAX_CONNECTED_SITES, RECHOP_TERMS_VERSION } from "./constants";
import {
  AlreadyMerchant,
  ApiKeyNotFound,
  ApiKeyRoleRequired,
  ConnectedSiteNotFound,
  InvitationNotFound,
  OrganizationOwnerRequired,
  RechopTermsChanged,
  SignInConfirmationRequired,
  SiteRedirectNotAllowed,
  SiteRoleRequired,
  TermsOwnerRequired,
  TooManySites,
} from "./errors";
import type { Member, MemberRole } from "./helpers/api-keys";
import { creatorId, grantedScopes, scopesOf } from "./helpers/api-keys";
import {
  clientScopes,
  connectedSitesOf,
  newClientId,
  newSecret,
  siteRedirect,
} from "./helpers/connected-sites";
import { dashboardOf } from "./helpers/dashboard";
import { pendingInvitations, provesInvitation } from "./helpers/invitations";
import { teamMembers } from "./helpers/members";
import {
  addFirstLocale,
  addOrganization,
  belongsToTeam,
  confirmedSignIn,
} from "./helpers/open";
import { isOwner, latestAcceptance, recordAcceptance } from "./helpers/terms";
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
    terms,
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
    if (terms !== RECHOP_TERMS_VERSION) {
      return new RechopTermsChanged(RECHOP_TERMS_VERSION);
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
        await recordAcceptance(tx, user.id, terms);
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
    const page = await dashboardOf(opened.organizationId);
    await sendWelcome(user.email, page(""), name, languageOf(locale));
    return status("Created", opened);
  },

  async terms({ organizationId, role }: MemberRole) {
    const accepted = await withTenant(organizationId, latestAcceptance);
    return {
      version: RECHOP_TERMS_VERSION,
      accepted: accepted?.version ?? null,
      acceptedAt: accepted?.acceptedAt ?? null,
      owner: role === "owner",
    };
  },

  async acceptTerms(
    { organizationId, role, userId }: Member,
    { version }: OrganizationModel.acceptTermsBody,
  ) {
    if (role !== "owner") {
      return new TermsOwnerRequired();
    }
    if (version !== RECHOP_TERMS_VERSION) {
      return new RechopTermsChanged(RECHOP_TERMS_VERSION);
    }
    const accepted = await withTenant(organizationId, async (tx) => {
      if (!(await isOwner(tx, organizationId, userId))) {
        return new TermsOwnerRequired();
      }
      await recordAcceptance(tx, userId, version);
    });
    if (accepted instanceof Error) {
      return accepted;
    }
    return await organizationService.terms({ organizationId, role });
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
    const [people, pending, rows, sites] = await Promise.all([
      teamMembers(organizationId),
      role === "owner" ? pendingInvitations(organizationId) : [],
      keys,
      connectedSitesOf(organizationId),
    ]);
    return {
      me: { id: userId, role },
      members: people,
      invitations: pending,
      apiKeys: rows.map(
        ({ permissions, creatorId: id, creatorName, ...key }) => ({
          ...key,
          scopes: scopesOf(permissions),
          createdBy: id && creatorName ? { id, name: creatorName } : null,
        }),
      ),
      connectedSites: sites,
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
        fromPlatform: invitationTable.fromPlatform,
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
    const { fromPlatform, inviter, ...sent } = found;
    const accounts = await db.$count(
      userTable,
      eq(userTable.email, sent.email),
    );
    return {
      ...sent,
      inviter: fromPlatform ? PLATFORM : inviter,
      hasAccount: accounts > 0,
    };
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

  async connectSite(
    { organizationId, role, userId }: Member,
    { name, redirectUri, scopes }: OrganizationModel.connectSiteBody,
  ) {
    if (role !== "owner") {
      return new SiteRoleRequired();
    }
    const redirect = await siteRedirect(organizationId, redirectUri);
    if (!redirect) {
      return new SiteRedirectNotAllowed();
    }
    const id = crypto.randomUUID();
    const clientId = newClientId();
    const { secret, stored } = await newSecret();
    const refused = await db.transaction(async (tx) => {
      await tx
        .select({ id: organizationTable.id })
        .from(organizationTable)
        .where(eq(organizationTable.id, organizationId))
        .for("no key update");
      const [me] = await tx
        .select({ role: memberTable.role })
        .from(memberTable)
        .where(
          and(
            eq(memberTable.organizationId, organizationId),
            eq(memberTable.userId, userId),
          ),
        );
      if (me?.role !== "owner") {
        return new SiteRoleRequired();
      }
      const sites = await tx.$count(
        oauthClientTable,
        eq(oauthClientTable.referenceId, organizationId),
      );
      if (sites >= MAX_CONNECTED_SITES) {
        return new TooManySites();
      }
      const now = new Date();
      await tx.insert(oauthClientTable).values({
        id,
        clientId,
        clientSecret: stored,
        name: name.trim(),
        redirectUris: [redirect],
        scopes: clientScopes(scopes),
        referenceId: organizationId,
        metadata: { createdBy: userId, clientId },
        tokenEndpointAuthMethod: "client_secret_basic",
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        requirePKCE: true,
        applicationType: "web",
        disabled: false,
        skipConsent: false,
        createdAt: now,
        updatedAt: now,
      });
      return null;
    });
    return refused ?? { id, clientId, clientSecret: secret };
  },

  async newSiteSecret({ organizationId, role }: MemberRole, id: string) {
    if (role !== "owner") {
      return new SiteRoleRequired();
    }
    const { secret, stored } = await newSecret();
    const [site] = await db
      .update(oauthClientTable)
      .set({ clientSecret: stored, updatedAt: new Date() })
      .where(
        and(
          eq(oauthClientTable.id, id),
          eq(oauthClientTable.referenceId, organizationId),
        ),
      )
      .returning({
        id: oauthClientTable.id,
        clientId: oauthClientTable.clientId,
      });
    return site
      ? { ...site, clientSecret: secret }
      : new ConnectedSiteNotFound();
  },

  async disconnectSite({ organizationId, role }: MemberRole, id: string) {
    if (role !== "owner") {
      return new SiteRoleRequired();
    }
    const [deleted] = await db
      .delete(oauthClientTable)
      .where(
        and(
          eq(oauthClientTable.id, id),
          eq(oauthClientTable.referenceId, organizationId),
        ),
      )
      .returning({ id: oauthClientTable.id });
    return deleted ?? new ConnectedSiteNotFound();
  },
};
