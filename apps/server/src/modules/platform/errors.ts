import { HTTPError } from "elysia";

export class MerchantNotFound extends HTTPError.id(
  "MERCHANT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Merchant not found";
}
