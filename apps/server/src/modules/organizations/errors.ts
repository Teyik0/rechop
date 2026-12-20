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

export class InvitationNotFound extends HTTPError.id(
  "INVITATION_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This invitation no longer works";
}
