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
