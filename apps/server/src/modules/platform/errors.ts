import { HTTPError } from "elysia";

export class MerchantNotFound extends HTTPError.id(
  "MERCHANT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Merchant not found";
}

export class UserNotFound extends HTTPError.id("USER_NOT_FOUND", "Not Found") {
  override readonly detail = "User not found";
}

export class PlatformAdminProtected extends HTTPError.id(
  "PLATFORM_ADMIN_PROTECTED",
  "Forbidden",
) {
  override readonly detail =
    "Nobody changes an account of the Rechop team from here.";
}

export class TwoFactorNotEnabled extends HTTPError.id(
  "TWO_FACTOR_NOT_ENABLED",
  "Conflict",
) {
  override readonly detail =
    "This account has no two-factor authentication to reset.";
}
