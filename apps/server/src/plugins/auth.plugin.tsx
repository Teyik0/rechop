import { apiKey } from "@better-auth/api-key";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { getCurrentAuthEndpointContext } from "@better-auth/core/context";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { i18n, locales } from "@better-auth/i18n";
import { mcp } from "@better-auth/mcp";
import { passkey } from "@better-auth/passkey";
import { PLATFORM } from "@rechop/emails/src/_components/brand";
import ChangeEmailVerification, {
  changeEmailSubject,
} from "@rechop/emails/src/change-email-verification";
import DeleteAccount, {
  deleteAccountSubject,
} from "@rechop/emails/src/delete-account";
import MagicLink, { magicLinkSubject } from "@rechop/emails/src/magic-link";
import OneTimeCode, {
  oneTimeCodeSubject,
} from "@rechop/emails/src/one-time-code";
import PasswordReset, {
  passwordResetSubject,
} from "@rechop/emails/src/password-reset";
import ResetPassword, {
  resetPasswordSubject,
} from "@rechop/emails/src/reset-password";
import VerifyEmail, {
  verifyEmailSubject,
} from "@rechop/emails/src/verify-email";
import { EDGE_IP_HEADER, PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { brandOf, publicOrigin, sender } from "@rechop/server/lib/brand";
import { db } from "@rechop/server/lib/db";
import {
  apiUrl,
  authIssuer,
  env,
  mcpResourceUrl,
} from "@rechop/server/lib/env";
import { allowedHosts, platformOrigins } from "@rechop/server/lib/hosts";
import {
  IDENTITY_SCOPES,
  MCP_SCOPES,
  SITE_SCOPES,
} from "@rechop/server/lib/scopes";
import { fromProxy } from "@rechop/server/lib/shopper-ip";
import { OAUTH_PAGES } from "@rechop/server/oauth-pages";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { verifyBearerToken } from "better-auth/oauth2";
import {
  admin,
  emailOTP,
  haveIBeenPwned,
  jwt,
  lastLoginMethod,
  magicLink,
  oAuthProxy,
  openAPI,
  organization,
  twoFactor,
} from "better-auth/plugins";
import { and, asc, eq, getTableColumns, isNull, or, sql } from "drizzle-orm";
import type { MacroTypeLambda } from "elysia";
import { Elysia, macroType } from "elysia";
import { log as events } from "evlog";
import { Resend } from "resend";

import {
  memberTable,
  oauthClientTable,
  oauthConsentTable,
  organizationTable,
  userTable,
} from "../../drizzle/schema";
import {
  deleteAccount,
  deletionRefusal,
} from "../modules/account/helpers/deletion";
import {
  memberRoles,
  organizationAccess,
} from "../modules/organizations/access";
import {
  API_KEY_DEFAULT_DAYS,
  API_KEY_MAX_DAYS,
  CLOSED_ORGANIZATION_PATHS,
  CONFIRMED_LOGIN_METHODS,
  DAY,
  INVITATION_DAYS,
  INVITATIONS_PER_MINUTE,
  LOGIN_METHOD_COOKIE,
  ORGANIZATION_HEADER,
  SIGN_UP_WINDOW,
  SIGN_UPS_PER_WINDOW,
  WITHOUT_TWO_FACTOR,
} from "../modules/organizations/constants";
import { SiteSignInUnavailable } from "../modules/organizations/errors";
import {
  LOOPBACK,
  siteRedirect,
} from "../modules/organizations/helpers/connected-sites";
import { sendInvitation } from "../modules/organizations/helpers/invitation-email";
import {
  dropExpiredInvitation,
  opensInvitation,
} from "../modules/organizations/helpers/invitations";
import {
  dropOutdatedSession,
  dropOutdatedTrust,
  hasUnconfirmedPassword,
  keepOnlySession,
} from "../modules/organizations/helpers/sign-ins";
import { loggerPlugin } from "./logger.plugin";
import type { SiteDomain } from "./site-scopes";
import { opensDomain } from "./site-scopes";
import { socialSecondFactor } from "./social-second-factor";

const resend = new Resend(env.RESEND_API_KEY);

const calledByFront = (request: Request) =>
  fromProxy(request, env.PROXY_SECRET) &&
  !request.headers.has(PUBLIC_ORIGIN_HEADER);

export const onOrigin = (url: string, origin: string) => {
  const { pathname, search } = new URL(url);
  return `${origin}${pathname}${search}`;
};

const publicLink = async (url: string, request?: Request) => {
  const origin = await publicOrigin(request);
  return origin ? onOrigin(url, origin) : url;
};

export const API_KEY_PREFIX = "sw_";
const requiredScope = (method: string) =>
  method === "GET" || method === "HEAD" ? "mcp:read" : "mcp:write";

const SITE_SCOPE_SET = new Set<string>(SITE_SCOPES);

const grantsAdmin = (scopes: readonly string[]) =>
  scopes.some((scope) => scope.startsWith("mcp:") || SITE_SCOPE_SET.has(scope));

const organizationOfClient = async (clientId: string) => {
  const [client] = await db
    .select({ organizationId: oauthClientTable.referenceId })
    .from(oauthClientTable)
    .where(eq(oauthClientTable.clientId, clientId));
  return client?.organizationId ?? null;
};

interface TeamBody {
  invitationId?: unknown;
  proof?: unknown;
  resend?: unknown;
  role?: unknown;
}

const checkTeamCall = (
  user: Pick<UserRow, "twoFactorEnabled">,
  path: string,
  { resend: again, role }: TeamBody,
) => {
  if (!(user.twoFactorEnabled || WITHOUT_TWO_FACTOR.has(path))) {
    throw new APIError("FORBIDDEN", {
      code: "TWO_FACTOR_SETUP_REQUIRED",
      message: "Members must enable two-factor authentication.",
    });
  }
  if (
    role !== undefined &&
    !(typeof role === "string" && Object.hasOwn(memberRoles, role))
  ) {
    throw new APIError("BAD_REQUEST", {
      code: "ROLE_NOT_FOUND",
      message: "A role is owner or member.",
    });
  }
  if (again) {
    throw new APIError("BAD_REQUEST", {
      code: "RESEND_NOT_SUPPORTED",
      message: "Invite the address again: the new link replaces the old one.",
    });
  }
};

const checkAcceptance = async (
  user: Pick<UserRow, "email" | "role">,
  { invitationId, proof }: TeamBody,
) => {
  if (
    !(await opensInvitation(String(invitationId), user.email, String(proof), {
      byOwnerOnly: hasAdminRole(user),
    }))
  ) {
    throw new APIError("BAD_REQUEST", {
      code: "INVITATION_NOT_FOUND",
      message: "Open the link of the invitation email to join.",
    });
  }
};

const dropUnconfirmedSignIns = async ({ user }: { user: { id: string } }) => {
  const ctx = getCurrentAuthEndpointContext();
  const session = ctx.context.session?.session;
  const loginMethod = ctx.getCookie?.(LOGIN_METHOD_COOKIE);
  if (
    session &&
    !CONFIRMED_LOGIN_METHODS.has(loginMethod ?? "") &&
    (await hasUnconfirmedPassword(user.id))
  ) {
    await keepOnlySession(user.id, session.id);
  }
};

const refuseDeletion = async (
  user: { id: string } | undefined,
  attempt: typeof deletionRefusal,
) => {
  const refusal = user && (await attempt(user.id));
  if (refusal) {
    throw new APIError("CONFLICT", refusal);
  }
};

const signsInByEmail = (path: string, { type }: { type?: unknown }) =>
  path === "/sign-in/magic-link" ||
  path === "/sign-in/email-otp" ||
  (path === "/email-otp/send-verification-otp" && type === "sign-in");

const lastActiveOrganization = async (userId: string) => {
  const [last] = await db
    .select({ id: memberTable.organizationId })
    .from(memberTable)
    .where(eq(memberTable.userId, userId))
    .orderBy(
      sql`${memberTable.lastActiveAt} desc nulls last`,
      asc(memberTable.createdAt),
      asc(memberTable.organizationId),
    )
    .limit(1);
  return last?.id ?? null;
};

const markOrganizationUsed = async (session: object & { userId: string }) => {
  const organizationId = activeOrganizationOf(session);
  if (organizationId) {
    await db
      .update(memberTable)
      .set({ lastActiveAt: sql`now()` })
      .where(
        and(
          eq(memberTable.userId, session.userId),
          eq(memberTable.organizationId, organizationId),
        ),
      );
  }
};

const OAUTH_PATHS = "/oauth2/";
const SIGN_IN_PATHS = "/sign-in/";
const SIGN_IN_PROMPTS = new Set(["create", "login"]);

const hasExpired = (query: URLSearchParams) =>
  Number(query.get("exp")) * 1000 < Date.now();

const asksToSignIn = (query: URLSearchParams) =>
  query.has("max_age") ||
  (query.get("prompt") ?? "")
    .split(" ")
    .some((one) => SIGN_IN_PROMPTS.has(one));

const signedIn = async (ctx: Parameters<typeof getSessionFromCtx>[0]) => {
  const known = ctx.context.session;
  const session = await getSessionFromCtx(ctx, { disableCookieCache: true });
  ctx.context.session = known;
  return session !== null;
};

const dropAgentRequest = async (
  ctx: Parameters<typeof getSessionFromCtx>[0] & {
    body?: { oauth_query?: unknown };
    path: string;
  },
) => {
  if (!ctx.body?.oauth_query || ctx.path.startsWith(OAUTH_PATHS)) {
    return;
  }
  const query = new URLSearchParams(String(ctx.body.oauth_query));
  const signsInAgain =
    ctx.path.startsWith(SIGN_IN_PATHS) && asksToSignIn(query);
  if (hasExpired(query) || (!signsInAgain && (await signedIn(ctx)))) {
    ctx.body.oauth_query = undefined;
  }
};

const consentOfSite = async (
  userId: string | undefined,
  clientId: unknown,
  organizationId: string,
) => {
  if (typeof clientId !== "string") {
    return {};
  }
  const [consent] = userId
    ? await db
        .select({ id: oauthConsentTable.id })
        .from(oauthConsentTable)
        .where(
          and(
            eq(oauthConsentTable.userId, userId),
            eq(oauthConsentTable.clientId, clientId),
            eq(oauthConsentTable.referenceId, organizationId),
          ),
        )
    : [];
  const member =
    consent && userId ? await membership(userId, organizationId) : null;
  if (!(consent && member)) {
    throw new APIError("BAD_REQUEST", {
      error: "invalid_grant",
      error_description:
        "This member no longer opens this site: sign in again through Rechop.",
    });
  }
  if (!member.verified) {
    throw new APIError("BAD_REQUEST", {
      error: "invalid_grant",
      error_description: "Members must enable two-factor authentication.",
      code: "TWO_FACTOR_SETUP_REQUIRED",
    });
  }
  return { consent: consent.id };
};

const checkSiteRequest = async (query: URLSearchParams) => {
  const clientId = query.get("client_id");
  const owner = clientId && (await organizationOfClient(clientId));
  if (!owner) {
    return null;
  }
  if (!(await siteRedirect(owner, query.get("redirect_uri") ?? ""))) {
    throw new APIError("BAD_REQUEST", {
      code: "SITE_REDIRECT_NOT_ALLOWED",
      message:
        "This site's return address is no longer on a verified domain of its stores.",
    });
  }
  if (
    !(query.get("scope") ?? "")
      .split(" ")
      .some((scope) => SITE_SCOPE_SET.has(scope))
  ) {
    throw new APIError("BAD_REQUEST", {
      code: "SITE_SCOPE_REQUIRED",
      message: "A connected site asks for catalog, gallery or hours access.",
    });
  }
  return owner;
};

const checkConsent = async (
  ctx: Parameters<typeof getSessionFromCtx>[0] & {
    body?: { accept?: unknown; oauth_query?: unknown };
  },
) => {
  const session = await getSessionFromCtx<UserRow>(ctx, {
    disableCookieCache: true,
  });
  const organizationId = session && activeOrganizationOf(session.session);
  if (session && !(await isVerifiedMember(session.user.id, organizationId))) {
    throw new APIError("FORBIDDEN", {
      code: "MCP_MEMBER_REQUIRED",
      message:
        "An agent or a connected site needs a member of the organization with two-factor authentication.",
    });
  }
  const query = new URLSearchParams(String(ctx.body?.oauth_query ?? ""));
  const owner = await checkSiteRequest(query);
  if (ctx.body?.accept !== false && owner && owner !== organizationId) {
    throw new APIError("FORBIDDEN", {
      code: "SITE_OF_ANOTHER_ORGANIZATION",
      message:
        "This site is connected to another organization: choose that one to authorize it.",
    });
  }
};

const BLOCKED = "BANNED_USER";
const EMAILED_LINKS = new Set(["/magic-link/verify", "/verify-email"]);
const refuseBlocked = () => {
  const ctx = getCurrentAuthEndpointContext();
  if (EMAILED_LINKS.has(ctx.path ?? "")) {
    const { callbackURL = "/", errorCallbackURL } = ctx.query ?? {};
    const page = new URL(
      (ctx.path === "/magic-link/verify" && errorCallbackURL) ||
        OAUTH_PAGES.signin,
      new URL(callbackURL, ctx.context.baseURL),
    );
    page.searchParams.set("error", BLOCKED);
    throw new APIError("FOUND", undefined, { location: page.href });
  }
  return "This account is blocked. Contact Rechop to unblock it.";
};
const platformAdmin = admin({ bannedUserMessage: refuseBlocked });
const CLOSED_ADMIN_PATHS = Object.values(platformAdmin.endpoints).map(
  ({ path }) => path,
);
const secondFactor = twoFactor({ issuer: PLATFORM, allowPasswordless: true });

export const auth = betterAuth({
  appName: PLATFORM,
  baseURL: {
    allowedHosts,
    fallback: env.BETTER_AUTH_URL,
  },
  database: drizzleAdapter(db, { provider: "pg" }),
  disabledPaths: [
    "/token",
    "/api-key/create",
    "/api-key/update",
    "/api-key/get",
    "/api-key/list",
    "/api-key/delete",
    "/delete-user/callback",
    "/oauth-proxy-callback",
    "/oauth2/delete-consent",
    "/oauth2/update-consent",
    ...CLOSED_ADMIN_PATHS,
    ...CLOSED_ORGANIZATION_PATHS,
  ],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      await dropAgentRequest(ctx);
      if (ctx.request && ctx.path.startsWith("/organization/")) {
        const session = await getSessionFromCtx<UserRow>(ctx, {
          disableCookieCache: true,
        });
        if (!(session && isActive(session.user))) {
          throw new APIError("UNAUTHORIZED");
        }
        await (ctx.path === "/organization/accept-invitation"
          ? checkAcceptance(session.user, { ...ctx.body })
          : checkTeamCall(session.user, ctx.path, { ...ctx.body }));
        return;
      }
      if (ctx.path === "/delete-user") {
        const session = await getSessionFromCtx<UserRow>(ctx, {
          disableCookieCache: true,
        });
        await refuseDeletion(session?.user, deletionRefusal);
        return;
      }
      if (ctx.path === "/oauth2/consent") {
        await checkConsent(ctx);
        return;
      }
      if (ctx.path === "/oauth2/authorize") {
        await checkSiteRequest(
          new URLSearchParams({
            ...(ctx.method === "POST" ? ctx.body : ctx.query),
          }),
        );
        return;
      }
      if (ctx.path === "/oauth2/continue") {
        await checkSiteRequest(
          new URLSearchParams(String(ctx.body?.oauth_query ?? "")),
        );
        return;
      }
      if (
        env.NODE_ENV === "preview" ||
        !signsInByEmail(ctx.path, { ...ctx.body })
      ) {
        return;
      }
      const email = String(ctx.body?.email ?? "").toLowerCase();
      if (
        await db.$count(
          userTable,
          and(eq(userTable.email, email), eq(userTable.twoFactorEnabled, true)),
        )
      ) {
        throw new APIError("FORBIDDEN", {
          code: "TWO_FACTOR_REQUIRED",
          message:
            "This account uses two-factor authentication. Sign in with your password or a passkey.",
        });
      }
    }),
  },
  advanced: {
    database: { joins: true },
    ipAddress: { ipAddressHeaders: [EDGE_IP_HEADER] },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user, ctx) => {
          const invited =
            ctx?.path === "/sign-up/email" &&
            typeof ctx.body?.invitationId === "string" &&
            typeof ctx.body.proof === "string" &&
            (await opensInvitation(
              ctx.body.invitationId,
              user.email,
              ctx.body.proof,
            ));
          return { data: { emailVerified: invited || user.emailVerified } };
        },
      },
    },
    session: {
      create: {
        before: async (session) => ({
          data: {
            ...session,
            activeOrganizationId: await lastActiveOrganization(session.userId),
          },
        }),
        after: async (session, ctx) => {
          if (await dropOutdatedSession(session, ctx?.path)) {
            throw new APIError("UNAUTHORIZED");
          }
          await markOrganizationUsed(session);
        },
      },
      update: {
        after: markOrganizationUsed,
      },
    },
    verification: {
      create: {
        after: (verification, ctx) =>
          dropOutdatedTrust(verification, ctx?.context.newSession?.session.id),
      },
    },
  },
  session: {
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60,
    },
  },
  rateLimit: {
    enabled: true,
    window: 10, // time window in seconds
    max: 100, // max requests in the window
    customRules: {
      "/sign-in/email": {
        window: 10,
        max: 3,
      },
      "/sign-up/email": {
        window: SIGN_UP_WINDOW,
        max: SIGN_UPS_PER_WINDOW,
      },
      "/organization/invite-member": {
        window: 60,
        max: INVITATIONS_PER_MINUTE,
      },
      "/**": (request, rule) => (calledByFront(request) ? false : rule),
    },
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }, request?) => {
      const brand = brandOf(request);
      const { error } = await resend.emails.send({
        from: sender(brand.name),
        to: [user.email],
        subject: resetPasswordSubject(brand),
        react: (
          <ResetPassword
            brand={brand}
            resetLink={await publicLink(url, request)}
          />
        ),
      });
      if (error) {
        throw new Error(error.message);
      }
    },
    onPasswordReset: async ({ user }, request) => {
      const brand = brandOf(request);
      const { error } = await resend.emails.send({
        from: sender(brand.name),
        to: [user.email],
        subject: passwordResetSubject(brand),
        react: (
          <PasswordReset
            brand={brand}
            signInLink={(await publicOrigin(request)) ?? env.DASHBOARD_URL}
          />
        ),
      });
      if (error) {
        events.error({
          action: "password_reset_notice",
          userId: user.id,
          error: error.message,
        });
      }
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }, request?) => {
      if (
        user.emailVerified &&
        request &&
        new URL(request.url).pathname.endsWith("/sign-up/email")
      ) {
        return;
      }
      const brand = brandOf(request);
      const { error } = await resend.emails.send({
        from: sender(brand.name),
        to: [user.email],
        subject: verifyEmailSubject(brand),
        react: (
          <VerifyEmail
            brand={brand}
            verifyLink={await publicLink(url, request)}
          />
        ),
      });
      if (error) {
        throw new Error(error.message);
      }
    },
  },
  user: {
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "user",
        input: false,
        returned: true,
      },
    },
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation: async (
        { user, newEmail, url },
        request?,
      ) => {
        const brand = brandOf(request);
        const { error } = await resend.emails.send({
          from: sender(brand.name),
          to: [user.email],
          subject: changeEmailSubject(brand),
          react: (
            <ChangeEmailVerification
              brand={brand}
              newEmail={newEmail}
              verifyLink={await publicLink(url, request)}
            />
          ),
        });
        if (error) {
          throw new Error(error.message);
        }
      },
    },
    deleteUser: {
      enabled: true,
      sendDeleteAccountVerification: async ({ user, token }, request?) => {
        const brand = brandOf(request);
        const page = new URL(
          `/${brand.language}/account/delete?token=${token}`,
          (await publicOrigin(request)) ?? env.BETTER_AUTH_URL,
        );
        const { error } = await resend.emails.send({
          from: sender(brand.name),
          to: [user.email],
          subject: deleteAccountSubject(brand),
          react: <DeleteAccount brand={brand} confirmLink={page.href} />,
        });
        if (error) {
          throw new Error(error.message);
        }
      },
      beforeDelete: (user) => refuseDeletion(user, deleteAccount),
    },
  },
  account: {
    accountLinking: {
      allowDifferentEmails: true,
    },
  },
  socialProviders: env.GOOGLE_CLIENT_ID
    ? {
        google: {
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
        },
      }
    : {},
  plugins: [
    socialSecondFactor(secondFactor),
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: OAUTH_PAGES.signin,
      consentPage: OAUTH_PAGES.consent,
      resource: mcpResourceUrl,
      enforcePerClientResources: false,
      resourceSeedMode: "merge",
      scopes: [...IDENTITY_SCOPES, ...MCP_SCOPES, ...SITE_SCOPES],
      resources: [
        {
          identifier: apiUrl,
          name: "Rechop API",
          allowedScopes: [...IDENTITY_SCOPES, ...SITE_SCOPES],
        },
      ],
      allowInsecureRedirectUri: ({ hostname }) => LOOPBACK.has(hostname),
      clientRegistrationDefaultScopes: [
        "openid",
        "profile",
        "offline_access",
        "mcp:read",
      ],
      clientRegistrationAllowedScopes: ["mcp:write"],
      postLogin: {
        page: OAUTH_PAGES.selectOrganization,
        shouldRedirect: ({ session, scopes }) =>
          grantsAdmin(scopes) && !activeOrganizationOf(session),
        consentReferenceId: ({ session, scopes }) =>
          grantsAdmin(scopes)
            ? (activeOrganizationOf(session) ?? undefined)
            : undefined,
      },
      customAccessTokenClaims: async ({ metadata, referenceId, user }) =>
        referenceId
          ? {
              org: referenceId,
              ...(await consentOfSite(
                user?.id,
                metadata?.clientId,
                referenceId,
              )),
            }
          : {},
    }),
    cimd({
      fetchClientMetadataResource,
      metadataProfile: "mcp-2026-07-28",
    }),
    openAPI(),
    platformAdmin,
    organization({
      ac: organizationAccess,
      roles: memberRoles,
      allowUserToCreateOrganization: false,
      disableOrganizationDeletion: true,
      invitationExpiresIn: INVITATION_DAYS * DAY,
      cancelPendingInvitationsOnReInvite: true,
      organizationHooks: {
        beforeAcceptInvitation: dropUnconfirmedSignIns,
        beforeCreateInvitation: dropExpiredInvitation,
        afterCreateInvitation: async ({
          invitation: { email, id, role },
          inviter,
          organization: { id: organizationId, name },
        }) => {
          const error = await sendInvitation({
            email,
            id,
            inviter: inviter.name,
            organization: name,
            organizationId,
            role,
          });
          if (error) {
            throw new APIError("FAILED_DEPENDENCY", {
              code: "INVITATION_NOT_SENT",
              message:
                "The email could not be sent. Send the invitation again.",
            });
          }
        },
      },
    }),
    secondFactor,
    passkey(),
    apiKey({
      references: "organization",
      enableMetadata: true,
      defaultPrefix: API_KEY_PREFIX,
      requireName: true,
      keyExpiration: {
        defaultExpiresIn: API_KEY_DEFAULT_DAYS * DAY,
        minExpiresIn: 1,
        maxExpiresIn: API_KEY_MAX_DAYS,
      },
      rateLimit: { timeWindow: 60_000, maxRequests: 120 },
    }),
    haveIBeenPwned(),
    lastLoginMethod({
      cookieName: LOGIN_METHOD_COOKIE,
      customResolveMethod: ({ path }) =>
        path === "/verify-email" ? "magic-link" : null,
      storeInDatabase: true,
    }),
    emailOTP({
      disableSignUp: true,
      sendVerificationOTP: async ({ email, otp, type }, ctx) => {
        const brand = brandOf(ctx?.request);
        const { error } = await resend.emails.send({
          from: sender(brand.name),
          to: [email],
          subject: oneTimeCodeSubject(brand, otp),
          react: <OneTimeCode brand={brand} code={otp} purpose={type} />,
        });
        if (error) {
          throw new Error(error.message);
        }
      },
    }),
    magicLink({
      disableSignUp: true,
      sendMagicLink: async ({ email, url }, ctx) => {
        const brand = brandOf(ctx?.request);
        const { error } = await resend.emails.send({
          from: sender(brand.name),
          to: [email],
          subject: magicLinkSubject(brand),
          react: (
            <MagicLink
              brand={brand}
              signInLink={await publicLink(url, ctx?.request)}
            />
          ),
        });
        if (error) {
          throw new Error(error.message);
        }
      },
    }),
    oAuthProxy({ productionURL: env.BETTER_AUTH_URL }),
    i18n({
      translations: {
        en: {
          ...locales.en,
          PROVIDER_NOT_FOUND:
            "Google sign-in is not available on this site. Use your email instead.",
        },
        fr: {
          ...locales.fr,
          [BLOCKED]:
            "Ce compte est bloqué. Contactez Rechop pour le débloquer.",
          INVALID_BACKUP_CODE: "Code de secours invalide.",
          INVITATION_NOT_FOUND:
            "Ouvrez le lien reçu dans l’e-mail d’invitation pour rejoindre l’équipe.",
          INVALID_CODE: "Code invalide.",
          INVALID_OTP: "Code invalide.",
          INVALID_TWO_FACTOR_COOKIE:
            "Session de vérification expirée. Reconnectez-vous.",
          MCP_MEMBER_REQUIRED:
            "Un agent ou un site connecté demande un membre de l’organisation avec la double authentification.",
          OTP_EXPIRED: "Ce code a expiré. Demandez-en un nouveau.",
          OTP_HAS_EXPIRED: "Ce code a expiré. Demandez-en un nouveau.",
          PROVIDER_NOT_FOUND:
            "La connexion avec Google n’est pas disponible sur ce site. Utilisez votre e-mail.",
          SITE_REDIRECT_NOT_ALLOWED:
            "L’adresse de retour de ce site n’est plus sur un domaine vérifié de ses boutiques.",
          SITE_SCOPE_REQUIRED:
            "Un site connecté demande l’accès au catalogue, à la galerie ou aux horaires.",
          SITE_OF_ANOTHER_ORGANIZATION:
            "Ce site est connecté à une autre organisation : choisissez-la pour l’autoriser.",
          PASSWORD_COMPROMISED:
            "Ce mot de passe figure dans une fuite de données. Choisissez-en un autre.",
          TOO_MANY_ATTEMPTS: "Trop de tentatives. Demandez un nouveau code.",
          TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE:
            "Trop de tentatives. Demandez un nouveau code.",
          TWO_FACTOR_REQUIRED:
            "Ce compte utilise la double authentification. Connectez-vous avec votre mot de passe ou une clé d’accès.",
        },
      },
    }),
  ],
});

export const requestOrigin = async (request: Request) =>
  (await publicOrigin(request)) ?? new URL(request.url).origin;

const notServed = () =>
  Response.json(
    {
      status: 404,
      title: "Not Found",
      code: "ACCOUNTS_NOT_SERVED",
      detail:
        "The accounts of the dashboard are not served on this domain. A customer of a store signs in on /stores/:storeId/account.",
    },
    { status: 404, headers: { "content-type": "application/problem+json" } },
  );

const platformOrigin = async (request: Request) => {
  const origin = await publicOrigin(request);
  return origin && platformOrigins.includes(origin) ? origin : undefined;
};

const servesAccounts = async (request: Request) =>
  !request.headers.has(PUBLIC_ORIGIN_HEADER) ||
  Boolean(await platformOrigin(request));

const READS = new Set(["GET", "HEAD"]);

const isForeignWrite = ({ headers, method }: Request) => {
  const origin = headers.get("origin");
  return (
    origin !== null && !READS.has(method) && !platformOrigins.includes(origin)
  );
};

const sessionOf = async (request: Request, disableCookieCache = true) =>
  !isForeignWrite(request) && (await servesAccounts(request))
    ? await auth.api.getSession({
        headers: request.headers,
        query: { disableCookieCache },
      })
    : null;

export const authHandler = async (request: Request) => {
  if (!request.headers.has(PUBLIC_ORIGIN_HEADER)) {
    return auth.handler(request);
  }
  const origin = await platformOrigin(request);
  if (!origin) {
    return notServed();
  }
  const proxied = new Request(onOrigin(request.url, origin), request);
  proxied.headers.set("host", new URL(origin).host);
  return auth.handler(proxied);
};

export type User = typeof auth.$Infer.Session.user;

type UserRow = typeof userTable.$inferSelect;

interface Ban {
  banExpires?: Date | null;
  banned?: boolean | null;
}

export const isActive = (user: Ban) =>
  !(user.banned && (!user.banExpires || user.banExpires > new Date()));

export const hasAdminRole = ({ role }: Pick<User, "role">) =>
  (role ?? "").split(",").includes("admin");

const isPlatformAdmin = (user: Ban & Pick<User, "role" | "twoFactorEnabled">) =>
  isActive(user) && user.twoFactorEnabled === true && hasAdminRole(user);

export const activeOrganizationOf = (session: object) =>
  "activeOrganizationId" in session &&
  typeof session.activeOrganizationId === "string"
    ? session.activeOrganizationId
    : null;

const membership = async (userId: string, organizationId: string | null) => {
  if (!organizationId) {
    return null;
  }
  const [account] = await db
    .select({
      banExpires: userTable.banExpires,
      banned: userTable.banned,
      role: memberTable.role,
      twoFactorEnabled: userTable.twoFactorEnabled,
    })
    .from(memberTable)
    .innerJoin(userTable, eq(userTable.id, memberTable.userId))
    .where(
      and(
        eq(memberTable.userId, userId),
        eq(memberTable.organizationId, organizationId),
      ),
    );
  if (!(account && isActive(account))) {
    return null;
  }
  return { role: account.role, verified: account.twoFactorEnabled };
};

export const isVerifiedMember = async (
  userId: string,
  organizationId: string | null,
) => (await membership(userId, organizationId))?.verified === true;

export interface Delegation {
  agent: { id: string; via: "api-key" | "chat" | "mcp" | "site" };
  apiKeyScopes?: ReadonlySet<string>;
  organizationId?: string;
  user: User;
}

export const delegatedUsers = new WeakMap<Request, Delegation>();

const apiKeyDelegation = async (
  key: string | null,
): Promise<Delegation | null> => {
  if (!key) {
    return null;
  }
  const { key: verified } = await auth.api.verifyApiKey({ body: { key } });
  const creatorId: unknown = verified?.metadata?.createdBy;
  if (!(verified && typeof creatorId === "string")) {
    return null;
  }
  const [user] = await db
    .select()
    .from(userTable)
    .where(eq(userTable.id, creatorId));
  return user && (await isVerifiedMember(user.id, verified.referenceId))
    ? {
        agent: { id: verified.id, via: "api-key" },
        apiKeyScopes: new Set(
          (verified.permissions?.mcp ?? []).map((action) => `mcp:${action}`),
        ),
        organizationId: verified.referenceId,
        user,
      }
    : null;
};

const SITE_TOKEN = /^Bearer (?<token>[\w-]+\.[\w-]+\.[\w-]+)$/u;
const siteIssuer = authIssuer(apiUrl);
const SITE_KEYS = {};

const isInvalidToken = (error: unknown) =>
  error instanceof Error && "statusCode" in error && error.statusCode === 401;

const siteClaims = async (token: string) => {
  try {
    return await verifyBearerToken(token, {
      jwksFetch: () => auth.api.getJwks(),
      jwksCacheKey: SITE_KEYS,
      verifyOptions: {
        issuer: siteIssuer,
        audience: apiUrl,
        requiredClaims: ["azp", "sub", "org", "consent"],
      },
    });
  } catch (error) {
    if (isInvalidToken(error)) {
      return null;
    }
    const unavailable = new SiteSignInUnavailable();
    unavailable.cause = error;
    throw unavailable;
  }
};

const siteDelegation = async (request: Request): Promise<Delegation | null> => {
  const token = SITE_TOKEN.exec(request.headers.get("authorization") ?? "")
    ?.groups?.token;
  if (!token) {
    return null;
  }
  const claims = await siteClaims(token);
  const scopes = String(claims?.scope ?? "")
    .split(" ")
    .filter((scope) => SITE_SCOPE_SET.has(scope));
  if (!(claims && typeof claims.org === "string" && scopes.length)) {
    return null;
  }
  const clientId = String(claims.azp);
  const [user] = await db
    .select(getTableColumns(userTable))
    .from(userTable)
    .innerJoin(
      oauthConsentTable,
      and(
        eq(oauthConsentTable.userId, userTable.id),
        eq(oauthConsentTable.clientId, clientId),
        eq(oauthConsentTable.referenceId, claims.org),
        eq(oauthConsentTable.id, String(claims.consent)),
      ),
    )
    .innerJoin(
      oauthClientTable,
      and(
        eq(oauthClientTable.clientId, clientId),
        eq(oauthClientTable.referenceId, claims.org),
        or(
          isNull(oauthClientTable.disabled),
          eq(oauthClientTable.disabled, false),
        ),
      ),
    )
    .where(eq(userTable.id, String(claims.sub)))
    .limit(1);
  return user
    ? {
        agent: { id: clientId, via: "site" },
        apiKeyScopes: new Set(scopes),
        organizationId: claims.org,
        user,
      }
    : null;
};

const organizationOf = async (
  request: Request,
  { session, user }: { session: object; user: User },
) => {
  const slug = request.headers.get(ORGANIZATION_HEADER);
  if (slug === null) {
    return activeOrganizationOf(session);
  }
  const [named] = await db
    .select({ id: organizationTable.id })
    .from(organizationTable)
    .innerJoin(
      memberTable,
      eq(memberTable.organizationId, organizationTable.id),
    )
    .where(
      and(eq(organizationTable.slug, slug), eq(memberTable.userId, user.id)),
    );
  return named?.id ?? null;
};

const verifiedOrganization = async (
  request: Request,
  session: { session: object; user: User } | null,
) => {
  const organizationId = session && (await organizationOf(request, session));
  return session && (await isVerifiedMember(session.user.id, organizationId))
    ? organizationId
    : null;
};

type MemberEntry = true | "session" | SiteDomain | readonly SiteDomain[];

const domainsOf = (entry: MemberEntry): readonly SiteDomain[] =>
  entry === true || entry === "session" ? [] : [entry].flat();

const memberActor = async (
  request: Request,
  entry: MemberEntry,
): Promise<
  Partial<Omit<Delegation, "organizationId">> & {
    organizationId: string | null;
  }
> => {
  const delegation =
    entry === "session"
      ? null
      : (delegatedUsers.get(request) ??
        ((await servesAccounts(request))
          ? ((await apiKeyDelegation(request.headers.get("x-api-key"))) ??
            (await siteDelegation(request)))
          : null));
  if (delegation) {
    return { ...delegation, organizationId: delegation.organizationId ?? null };
  }
  const session = await sessionOf(request);
  return {
    organizationId: session && (await organizationOf(request, session)),
    user: session?.user,
  };
};

export interface AccessContext extends MacroTypeLambda {
  output: this["input"] extends "login"
    ? { organizationId: string | null; user: User }
    : { organizationId: string | null; user: User | null };
}

export const betterAuthPlugin = new Elysia({
  normalize: false,
  name: "better-auth",
  tags: ["Auth"],
})
  .use(loggerPlugin)
  .macro({
    access: (level: "guest" | "login" | "optional") => ({
      $type: macroType<AccessContext>(),
      async derive({ log, request, problem, set }) {
        const delegation = delegatedUsers.get(request);
        const session = delegation
          ? null
          : await sessionOf(request, level !== "optional");
        const user = delegation?.user ?? session?.user ?? null;
        log.set({
          user: user ? { id: user.id, role: user.role } : { role: "anonymous" },
          agent: delegation?.agent,
        });

        if (!user && level === "login") {
          return problem("Unauthorized");
        }

        const organizationId = delegation
          ? (delegation.organizationId ?? null)
          : await verifiedOrganization(request, session);
        if (organizationId) {
          set.headers["cache-control"] = "private, no-store";
        }
        return { organizationId, user };
      },
    }),
    platform: (_: true) => ({
      async derive({ log, request, problem, set }) {
        set.headers["cache-control"] = "private, no-store";
        const session = delegatedUsers.has(request)
          ? null
          : await sessionOf(request);
        if (!session) {
          return problem("Unauthorized");
        }
        const { user } = session;
        log.set({ user: { id: user.id, role: user.role } });
        if (!isPlatformAdmin(user)) {
          return problem("Forbidden", {
            code: "PLATFORM_ADMIN_REQUIRED",
            detail:
              "Only the Rechop team opens this, with two-factor authentication.",
          });
        }
        return { user };
      },
    }),
    member: (entry: MemberEntry) => ({
      ...(domainsOf(entry).length > 0 && {
        detail: { "x-site-domains": domainsOf(entry) },
      }),
      async derive({ body, log, request, problem, set }) {
        const { agent, apiKeyScopes, organizationId, user } = await memberActor(
          request,
          entry,
        );
        if (!user) {
          return problem("Unauthorized", {
            code: "SIGN_IN_REQUIRED",
            detail: "Sign in as a member of the organization.",
          });
        }
        log.set({
          user: { id: user.id, role: user.role },
          organizationId,
          agent,
        });

        if (
          !(organizationId || request.headers.has(ORGANIZATION_HEADER)) &&
          (await db.$count(memberTable, eq(memberTable.userId, user.id))) > 0
        ) {
          return problem("Forbidden", {
            code: "ACTIVE_ORGANIZATION_REQUIRED",
            detail: "Select an organization before using the dashboard.",
          });
        }

        const status = await membership(user.id, organizationId);
        if (!(organizationId && status)) {
          return problem("Forbidden", {
            code: "MEMBER_REQUIRED",
            detail: "This account is not a member of the active organization.",
          });
        }

        if (!status.verified) {
          return problem("Forbidden", {
            code: "TWO_FACTOR_SETUP_REQUIRED",
            detail: "Members must enable two-factor authentication.",
          });
        }

        const scope = requiredScope(request.method);
        if (
          apiKeyScopes &&
          !apiKeyScopes.has(scope) &&
          !opensDomain(apiKeyScopes, domainsOf(entry), request.method, body)
        ) {
          return problem("Forbidden", {
            code: "INSUFFICIENT_SCOPE",
            detail:
              agent?.via === "site"
                ? "This connected site has no access to this route."
                : `This API key lacks the ${scope} scope.`,
          });
        }

        set.headers["cache-control"] = "private, no-store";
        return {
          organizationId,
          role: status.role,
          user,
          viaSite: agent?.via === "site",
        };
      },
    }),
  });
