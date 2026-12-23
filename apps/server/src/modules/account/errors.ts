import { HTTPError } from "elysia";

export class AccountNotFound extends HTTPError.id(
  "ACCOUNT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Account not found";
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
