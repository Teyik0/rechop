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
