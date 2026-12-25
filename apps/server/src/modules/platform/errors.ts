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

export class PlatformAdminRequired extends HTTPError.id(
  "PLATFORM_ADMIN_REQUIRED",
  "Forbidden",
) {
  static readonly constraints = ["23514:invitation_owner_check"];
  override readonly detail = "Only the Rechop team invites from here.";
}

export class TwoFactorNotEnabled extends HTTPError.id(
  "TWO_FACTOR_NOT_ENABLED",
  "Conflict",
) {
  override readonly detail =
    "This account has no two-factor authentication to reset.";
}

export class MemberNotFound extends HTTPError.id(
  "MEMBER_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This account is not in the team";
}

export class AlreadyMember extends HTTPError.id("ALREADY_MEMBER", "Conflict") {
  override readonly detail = "This person is already in the team.";
}

export class RoleUnchanged extends HTTPError.id("ROLE_UNCHANGED", "Conflict") {
  override readonly detail = "This person already has this role.";
}

export class LastOwner extends HTTPError.id("LAST_OWNER", "Conflict") {
  static readonly constraints = ["23514:member_owner_check"];
  override readonly detail =
    "This is the only owner: another person must become an owner first.";
}
