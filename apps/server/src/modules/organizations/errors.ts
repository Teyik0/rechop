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
  override readonly detail = "Only owners and admins manage API keys";
}

export class OrganizationNotFound extends HTTPError.id(
  "ORGANIZATION_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "The active organization no longer exists";
}
