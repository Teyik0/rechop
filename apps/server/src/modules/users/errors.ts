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

export class SpentSortWithoutCurrency extends HTTPError.id(
  "SPENT_SORT_WITHOUT_CURRENCY",
  "Unprocessable Content",
) {
  override readonly detail =
    "Amounts in different currencies do not compare: send currency to sort by totalSpent.";
}

export class AppNotFound extends HTTPError.id("APP_NOT_FOUND", "Not Found") {
  override readonly detail = "App not found";
}
