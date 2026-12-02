import { HTTPError } from "elysia";

export class UserNotFound extends HTTPError.id("USER_NOT_FOUND", "Not Found") {
  override readonly detail = "User not found";
}

export class SessionNotFound extends HTTPError.id(
  "SESSION_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Session not found";
}

export class AppNotFound extends HTTPError.id("APP_NOT_FOUND", "Not Found") {
  override readonly detail = "App not found";
}

export class ApiKeyNotFound extends HTTPError.id(
  "API_KEY_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "API key not found";
}
