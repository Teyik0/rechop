import { HTTPError } from "elysia";

import { unresolved } from "../errors";
import { PACK_CONFLICTS } from "../products/constants";

export class CollectionNotFound extends HTTPError.id(
  "COLLECTION_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Collection not found";
}

export class CollectionHandleTaken extends HTTPError.id(
  "COLLECTION_HANDLE_ALREADY_EXISTS",
  "Conflict",
) {
  static readonly constraints = ["23505:Collection_organizationId_handle_key"];
  override readonly detail = "A collection with this handle already exists";
}

export class CollectionProductNotFound extends unresolved(
  "COLLECTION_PRODUCT_NOT_FOUND",
) {
  static readonly constraints = [
    "23503:CollectionProduct_productId_Product_id_fkey",
  ];

  constructor(ids?: string[], field = "productIds") {
    super(
      field,
      ids
        ? `There is no product ${ids.join(", ")}. Use product ids from list_products.`
        : "One or more products do not exist. Use product ids from list_products.",
      { ids },
    );
  }
}

export class CollectionFull extends HTTPError.id(
  "COLLECTION_FULL",
  "Conflict",
) {
  static readonly constraints = ["23514:CollectionProduct_limit_check"];
  override readonly detail = "A collection holds at most 100 products";
}

export class CollectionInBundle extends HTTPError.id(
  PACK_CONFLICTS.collectionInPack,
  "Conflict",
) {
  static readonly constraints = ["23001:BundleSlotOption_collectionId_fkey"];
  override readonly detail =
    "A pack slot offers this collection: remove it from the pack before deleting the collection";
}
