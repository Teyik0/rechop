import { HTTPError } from "elysia";

export class InventoryNotFound extends HTTPError.id(
  "INVENTORY_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Stock not found";
}
