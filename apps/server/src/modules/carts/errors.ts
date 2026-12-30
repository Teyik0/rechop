import { HTTPError } from "elysia";

export class CartEmpty extends HTTPError.id("CART_EMPTY", "Conflict") {
  override readonly detail =
    "Send the items to order: the server keeps no cart of the account";
}
