import { HTTPError } from "elysia";

export class CartFull extends HTTPError.id("CART_FULL", "Conflict") {
  static readonly constraints = ["23514:CartItem_limit_check"];
  override readonly detail = "A cart holds at most 100 lines";
}

export class QuantityTooLarge extends HTTPError.id(
  "QUANTITY_TOO_LARGE",
  "Unprocessable Content",
) {}

export class CartEmpty extends HTTPError.id("CART_EMPTY", "Conflict") {
  override readonly detail = "The cart is empty";
}
