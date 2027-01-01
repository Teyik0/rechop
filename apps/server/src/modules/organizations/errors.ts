import { HTTPError } from "elysia";

export class ApiKeyNotFound extends HTTPError.id(
  "API_KEY_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "API key not found";
}

export class ApiKeyRoleRequired extends HTTPError.id(
  "API_KEY_ROLE_REQUIRED",
  "Forbidden",
) {
  static readonly constraints = ["23514:access_member_check"];
  override readonly detail = "Only owners manage API keys";
}

export class OrganizationOwnerRequired extends HTTPError.id(
  "ORGANIZATION_OWNER_REQUIRED",
  "Forbidden",
) {
  override readonly detail = "Only owners rename the organization";
}

export class InvitationNotFound extends HTTPError.id(
  "INVITATION_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This invitation no longer works";
}

export class AlreadyMerchant extends HTTPError.id(
  "ALREADY_MERCHANT",
  "Conflict",
) {
  override readonly detail =
    "This account already belongs to a team: one per account";
}

export class SignInConfirmationRequired extends HTTPError.id(
  "SIGN_IN_CONFIRMATION_REQUIRED",
  "Forbidden",
) {
  override readonly detail =
    "Sign in with your password or a passkey before opening a store";
}

export class SiteRoleRequired extends HTTPError.id(
  "SITE_ROLE_REQUIRED",
  "Forbidden",
) {
  override readonly detail = "Only owners connect a site";
}

export class ConnectedSiteNotFound extends HTTPError.id(
  "CONNECTED_SITE_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This connected site does not exist";
}

export class SiteRedirectNotAllowed extends HTTPError.id(
  "SITE_REDIRECT_NOT_ALLOWED",
  "Unprocessable Content",
) {
  override readonly detail =
    "The return address must be https on a site proven for one of your stores, or http://localhost";
}

export class TooManySites extends HTTPError.id("TOO_MANY_SITES", "Conflict") {
  override readonly detail = "An organization connects 10 sites at most";
}

export class SiteSignInUnavailable extends HTTPError.id(
  "SITE_SIGN_IN_UNAVAILABLE",
  "Service Unavailable",
) {
  override readonly detail =
    "The sign-in of this connected site could not be checked: try again in a moment.";
}

export class RechopTermsChanged extends HTTPError.id(
  "RECHOP_TERMS_CHANGED",
  "Conflict",
) {
  readonly version: number;

  constructor(version: number) {
    super(
      "These are not Rechop's terms in force: read the current ones, then accept their version.",
    );
    this.version = version;
  }

  override extension() {
    return { version: this.version };
  }
}

export class TermsOwnerRequired extends HTTPError.id(
  "TERMS_OWNER_REQUIRED",
  "Forbidden",
) {
  override readonly detail = "Only owners accept Rechop's terms";
}
