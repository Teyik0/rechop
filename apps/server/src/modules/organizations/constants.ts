export const DAY = 24 * 60 * 60;

export const ORGANIZATION_HEADER = "x-organization";

export const RESERVED_SLUGS = {
  account: true,
  api: true,
  consent: true,
  en: true,
  "forgot-password": true,
  fr: true,
  invitation: true,
  mcp: true,
  oauth: true,
  platform: true,
  public: true,
  "reset-password": true,
  "select-organization": true,
  signin: true,
  signup: true,
  "two-factor": true,
  welcome: true,
} as const;

export const API_KEY_DEFAULT_DAYS = 30;
export const API_KEY_MAX_DAYS = 90;

export const MAX_SITE_NAME = 64;
export const MAX_CONNECTED_SITES = 10;
export const SITE_CLIENT_PREFIX = "rco_";
export const SITE_SECRET_PREFIX = "rca_";
export const SITE_IDENTITY_SCOPES = ["openid", "offline_access"];

export const INVITATION_DAYS = 7;
export const INVITATIONS_PER_MINUTE = 10;
export const INVITATION_PATH = "/invitation";

export const SIGN_UP_WINDOW = 10 * 60;
export const SIGN_UPS_PER_WINDOW = 3;

export const LOGIN_METHOD_COOKIE = "better-auth.last_used_login_method";
export const CONFIRMED_LOGIN_METHODS = new Set(["email", "passkey"]);

export const CLOSED_ORGANIZATION_PATHS = [
  "/organization/check-slug",
  "/organization/create",
  "/organization/delete",
  "/organization/get-active-member",
  "/organization/get-active-member-role",
  "/organization/get-full-organization",
  "/organization/get-invitation",
  "/organization/get-organization",
  "/organization/has-permission",
  "/organization/list-invitations",
  "/organization/list-members",
  "/organization/list-user-invitations",
  "/organization/reject-invitation",
  "/organization/update",
];

export const WITHOUT_TWO_FACTOR = new Set([
  "/organization/leave",
  "/organization/list",
  "/organization/set-active",
]);

export const RECHOP_TERMS_VERSION = 1;
