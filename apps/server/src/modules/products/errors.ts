import { HTTPError } from "elysia";

import { unresolved } from "../errors";
import { PLANS } from "../subscriptions/constants";
import { PACK_CONFLICTS } from "./constants";
import type * as ProductModel from "./model";

export class ProductNotFound extends HTTPError.id(
  "PRODUCT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Product not found";
}

export class ListingStoreNotFound extends unresolved("STORE_NOT_FOUND") {
  constructor(id: string) {
    super("storeId", "No store of this organization has this id.", {
      ids: [id],
    });
  }
}

export class PriceSortWithoutStore extends HTTPError.id(
  "PRICE_SORT_WITHOUT_STORE",
  "Unprocessable Content",
) {
  override readonly detail =
    "Prices depend on the store: send storeId to sort by priceMin or priceMax.";
}

export class AssortmentWithoutStore extends HTTPError.id(
  "ASSORTMENT_WITHOUT_STORE",
  "Unprocessable Content",
) {
  override readonly detail =
    "An assortment belongs to a store: send storeId to keep the products it carries or leaves out.";
}

export class PickOptionNotFound extends HTTPError.id(
  "OPTION_NOT_FOUND",
  "Not Found",
) {
  override readonly detail =
    "This pack has no collection option with this id. Use an option id from get_product.";
}

export class ProductLimit extends HTTPError.id("PRODUCT_LIMIT", "Conflict") {
  static readonly constraints = ["23514:Product_limit_check"];
  override readonly detail = `Free includes ${PLANS.FREE.products} products, and packs, drafts and archived products count too: delete one, or have an owner take Pro or Max on Settings > Organization, without a limit. The products already there keep selling.`;
}

export class ProductNameTaken extends HTTPError.id(
  "PRODUCT_NAME_ALREADY_EXISTS",
  "Conflict",
) {
  static readonly constraints = [
    "23505:ProductTranslation_organizationId_locale_name_key",
    "23505:ProductTranslation_organizationId_locale_slug_key",
  ];
  override readonly detail =
    "Another product already has this name, or one that gives the same web address: spaces, apostrophes, dots and hyphens all count as one hyphen in it";
}

export class VariantSkuTaken extends HTTPError.id(
  "VARIANT_SKU_ALREADY_EXISTS",
  "Conflict",
) {
  static readonly constraints = ["23505:ProductVariant_organizationId_sku_key"];
  override readonly detail = "A variant with this SKU already exists";
}

export class ProductCategoryNotFound extends unresolved(
  "PRODUCT_CATEGORY_NOT_FOUND",
) {
  static readonly constraints = ["23503:Product_categoryId_fkey"];

  constructor(ids?: string[]) {
    super(
      "categoryId",
      ids
        ? `There is no category ${ids.join(", ")}. Use a category id from list_categories.`
        : "The selected category does not exist. Use a category id from list_categories.",
      { ids },
    );
  }
}

export class ProductCollectionNotFound extends unresolved(
  "PRODUCT_COLLECTION_NOT_FOUND",
) {
  static readonly constraints = [
    "23503:CollectionProduct_collectionId_Collection_id_fkey",
  ];

  constructor(ids?: string[], field = "collections") {
    super(
      field,
      ids
        ? `There is no collection ${ids.join(", ")}. Use collection ids from list_collections.`
        : "One or more collections do not exist. Use collection ids from list_collections.",
      { ids },
    );
  }
}

export class VariantAttributeValueNotFound extends unresolved(
  "VARIANT_ATTRIBUTE_VALUE_NOT_FOUND",
) {
  static readonly constraints = [
    "23503:_AttributeValueToProductVariant_A_fkey",
  ];

  constructor() {
    super(
      "variants",
      "One or more attribute values do not exist. Use value ids from the product's category.",
    );
  }
}

export class InsufficientStock extends HTTPError.id(
  "INSUFFICIENT_STOCK",
  "Conflict",
) {
  static readonly constraints = [
    "23514:Inventory_onHand_check",
    "23514:Inventory_reserved_check",
    "23514:InventoryLevel_onHand_check",
    "23514:InventoryLevel_reserved_check",
  ];
  readonly available?: number;

  constructor(
    detail = "The adjustment would take the stock below what orders reserve",
    available?: number,
  ) {
    super(detail);
    this.available = available;
  }

  override extension() {
    return this.available === undefined ? {} : { available: this.available };
  }
}

export class StockLimitExceeded extends HTTPError.id(
  "STOCK_LIMIT_EXCEEDED",
  "Conflict",
) {
  static readonly constraints = [
    "23514:Inventory_onHand_max_check",
    "23514:InventoryLevel_onHand_max_check",
  ];
  override readonly detail =
    "The adjustment would take the stock above 10^12 base units";
}

export class StockReserved extends HTTPError.id("STOCK_RESERVED", "Conflict") {
  override readonly detail =
    "Orders not yet shipped reserve this stock: it can be deleted once they are shipped or cancelled";
}

export class StockOwnedByProduct extends HTTPError.id(
  "STOCK_OWNED_BY_PRODUCT",
  "Conflict",
) {
  override readonly detail =
    "This stock belongs to a product: change it from that product";
}

export class StockNotFound extends unresolved("STOCK_NOT_FOUND") {
  constructor(ids: string[]) {
    super(
      "variants",
      `There is no stock ${ids.join(", ")} to link a variant to. Use inventory ids from list_inventories.`,
      { ids },
    );
  }
}

export class ReadyStockInBundle extends unresolved("READY_STOCK_LINKED") {
  constructor(ids: string[]) {
    super(
      "variants",
      `Stock ${ids.join(", ")} holds ready-made packs: only its own pack variant sells from it, so no slot or variant can link to it.`,
      { ids },
    );
  }
}

export class ProductStockNotFound extends unresolved(
  "PRODUCT_STOCK_NOT_FOUND",
) {
  constructor(ids: string[]) {
    super(
      "inventories",
      `This product owns no stock ${ids.join(", ")} to update, delete or release. Use the ids of its own stocks from get_product.`,
      { ids },
    );
  }
}

export class ProductVariantNotFound extends unresolved(
  "PRODUCT_VARIANT_NOT_FOUND",
) {
  constructor(ids: string[]) {
    super(
      "variants",
      `This product has no variant ${ids.join(", ")} to update or delete. Use variant ids from get_product.`,
      { ids },
    );
  }
}

export class ProductImageNotFound extends unresolved(
  "PRODUCT_IMAGE_NOT_FOUND",
) {
  constructor(ids: string[]) {
    super(
      "images",
      `This product has no image ${ids.join(", ")} to update or delete. Use image ids from get_product.`,
      { ids },
    );
  }
}

export class VariantImageNotFound extends unresolved(
  "VARIANT_IMAGE_NOT_FOUND",
) {
  constructor(variantId: string, ids: string[]) {
    super(
      "variants",
      `Variant ${variantId} does not show image ${ids.join(", ")}, so it cannot be moved or taken off it. Send it under create to show it.`,
      { ids: [variantId, ...ids] },
    );
  }
}

export class VariantImageUnknown extends unresolved("VARIANT_IMAGE_UNKNOWN") {
  constructor(ids: string[]) {
    super(
      "variants",
      `This product has no image ${ids.join(", ")} for a variant to show. Use image ids from get_product, or a ref declared in images.create.`,
      { ids },
    );
  }
}

export class VariantImageExists extends HTTPError.id(
  "VARIANT_IMAGE_EXISTS",
  "Conflict",
) {
  readonly ids: string[];

  constructor(variantId: string, ids: string[]) {
    super(
      `Variant ${variantId} already shows image ${ids.join(", ")}. Send it under update to move it.`,
    );
    this.ids = [variantId, ...ids];
  }

  override extension() {
    return { field: "variants", ids: this.ids };
  }
}

export class ProductImageInUse extends HTTPError.id(
  "PRODUCT_IMAGE_IN_USE",
  "Conflict",
) {
  readonly ids: string[];

  constructor(variants: { id?: string; label: string }[], imageIds: string[]) {
    super(
      `Variants ${variants.map(({ label }) => label).join(", ")} show image ${imageIds.join(", ")}: take it off them in this same request, under images.delete of each variant, to delete it from the product.`,
    );
    this.ids = variants.flatMap(({ id }) => id ?? []);
  }

  override extension() {
    return { field: "images", ids: this.ids };
  }
}

export class StockInUse extends HTTPError.id("STOCK_IN_USE", "Conflict") {
  static readonly constraints = ["23503:VariantInventory_inventoryId_fkey"];
  override readonly detail =
    "Variants draw from this stock: unlink them before deleting it";
}

export class ProductStockShared extends HTTPError.id(
  "PRODUCT_STOCK_SHARED",
  "Conflict",
) {
  static readonly constraints = StockInUse.constraints;
  override readonly detail =
    "Another product draws from a stock this product owns: release it (inventories.release) before deleting this product";
}

export class StockNameTaken extends HTTPError.id(
  "STOCK_NAME_ALREADY_EXISTS",
  "Conflict",
) {
  static readonly constraints = [
    "23505:Inventory_organizationId_productId_name_key",
  ];
  override readonly detail = "A stock with this name already exists";
}

export class VariantReserved extends HTTPError.id(
  "VARIANT_RESERVED",
  "Conflict",
) {}

export class PackReadyLeft extends HTTPError.id("PACK_READY_LEFT", "Conflict") {
  constructor(variantId: string, ready: number) {
    super(
      `${ready} ready-made packs of variant ${variantId} are in stock: sell them or set their stock to 0 before changing what the variant holds or deleting it`,
    );
  }
}

export class ProductReserved extends HTTPError.id(
  "PRODUCT_RESERVED",
  "Conflict",
) {
  override readonly detail =
    "Pending orders reserve this product: it can be deleted once they are paid or cancelled";
}

export class PublishPriceRequired extends HTTPError.id(
  "PUBLISH_PRICE_REQUIRED",
  "Bad Request",
) {}

export class PublishImageRequired extends HTTPError.id(
  "PUBLISH_IMAGE_REQUIRED",
  "Bad Request",
) {
  readonly field = "images";

  constructor(label = "") {
    super(
      `${label}Cannot publish: a published product needs at least one image. Add one first, or keep the product as a draft.`,
    );
  }

  override extension() {
    return { field: this.field };
  }
}

export class PublishVariantsIndistinct extends HTTPError.id(
  "PUBLISH_VARIANTS_INDISTINCT",
  "Bad Request",
) {}

export class InvalidStock extends HTTPError.id("INVALID_STOCK", "Bad Request") {
  readonly field: string;

  constructor(field: string, detail: string) {
    super(detail);
    this.field = field;
  }

  override extension() {
    return { field: this.field };
  }
}

export class InvalidImagePositions extends HTTPError.id(
  "INVALID_IMAGE_POSITIONS",
  "Unprocessable Content",
) {
  readonly field: string;

  constructor(count: number, variantId?: string) {
    super(
      `${variantId ? `Variant ${variantId}: image` : "Image"} positions must be 0 to ${count - 1}, each used once. Explicitly move the other images when adding, removing or reordering one.`,
    );
    this.field = variantId ? "variants" : "images";
  }

  override extension() {
    return { field: this.field };
  }
}

export class VariantsValidationFailed extends HTTPError.id(
  "VARIANTS_VALIDATION_FAILED",
  "Bad Request",
) {
  readonly field = "variants";
  readonly subErrors: ProductModel.subError[];

  constructor(detail: string, subErrors: ProductModel.subError[]) {
    super(detail);
    this.subErrors = subErrors;
  }

  override extension() {
    return { field: this.field, details: { subErrors: this.subErrors } };
  }
}

export class BulkProductsRejected extends HTTPError.id(
  "BULK_PRODUCTS_REJECTED",
  "Unprocessable Content",
) {
  readonly products: ProductModel.bulkProblem[];

  constructor(products: ProductModel.bulkProblem[]) {
    super(
      `Nothing was saved: ${products.length} ${products.length === 1 ? "product has" : "products have"} a problem. Fix each one listed in details.products, then send the whole batch again.`,
    );
    this.products = products;
  }

  override extension() {
    return { details: { products: this.products } };
  }
}

export class VariantKindMismatch extends HTTPError.id(
  "VARIANT_KIND_MISMATCH",
  "Bad Request",
) {
  readonly field = "variants";
}

export class TaxRateRequired extends HTTPError.id(
  "TAX_RATE_REQUIRED",
  "Unprocessable Content",
) {
  constructor(id: string) {
    super(
      `Product ${id} is not a pack: give it one VAT rate. Only a pack can follow the rates of its contents (null).`,
    );
  }
}

export class InvalidBundle extends HTTPError.id(
  "INVALID_BUNDLE",
  "Bad Request",
) {
  readonly field: string;

  constructor(field: string, detail: string) {
    super(detail);
    this.field = field;
  }

  override extension() {
    return { field: this.field };
  }
}

export class BundleComponentNotFound extends unresolved(
  "BUNDLE_COMPONENT_NOT_FOUND",
) {
  constructor(ids: string[]) {
    super(
      "variants",
      `There is no variant ${ids.join(", ")} to put in a pack slot. Use variant ids from get_product.`,
      { ids },
    );
  }
}

export class BundleInBundle extends unresolved("BUNDLE_IN_BUNDLE") {
  constructor(ids: string[]) {
    super(
      "variants",
      `Variant ${ids.join(", ")} belongs to a pack: a pack slot holds a variant of a single product or a stock, never another pack.`,
      { ids },
    );
  }
}

export class BundleSlotNotFound extends unresolved("BUNDLE_SLOT_NOT_FOUND") {
  constructor(ids: string[]) {
    super(
      "variants",
      `This pack variant has no slot ${ids.join(", ")} to keep. Use slot ids from get_product.`,
      { ids },
    );
  }
}

export class BundleOptionTwice extends unresolved("BUNDLE_OPTION_DUPLICATE") {
  static readonly constraints = ["23505:BundleSlotOption_key"];

  constructor(ids?: string[]) {
    super(
      "variants",
      ids
        ? `A slot would offer ${ids.join(", ")} twice: a slot offers each variant, stock or collection once.`
        : "A slot would offer the same variant, stock or collection twice: a slot offers each once.",
      { ids },
    );
  }
}

export class BundleCollectionNotFound extends unresolved(
  "BUNDLE_COLLECTION_NOT_FOUND",
) {
  static readonly constraints = ["23503:BundleSlotOption_collectionId_fkey"];

  constructor(ids?: string[]) {
    super(
      "variants",
      ids
        ? `There is no collection ${ids.join(", ")} to offer in a pack slot. Use collection ids from list_collections.`
        : "A collection offered in a pack slot does not exist. Use collection ids from list_collections.",
      { ids },
    );
  }
}

export class ProductInBundle extends HTTPError.id(
  PACK_CONFLICTS.productInPack,
  "Conflict",
) {
  readonly bundleIds: string[];

  constructor(bundleIds: string[] = [], detail?: string) {
    super(
      detail ??
        `Packs ${bundleIds.join(", ")} hold a variant of this product: archive them or remove the variant from their slots first.`,
    );
    this.bundleIds = bundleIds;
  }

  override extension() {
    return { ids: this.bundleIds };
  }
}

export class BundleComponentUnpublished extends HTTPError.id(
  PACK_CONFLICTS.itemUnpublished,
  "Conflict",
) {
  readonly productIds: string[];

  constructor(productIds: string[] = []) {
    super(
      `A published pack holds only published products: publish ${productIds.join(", ")} first, or keep the pack unpublished.`,
    );
    this.productIds = productIds;
  }

  override extension() {
    return { ids: this.productIds };
  }
}

export class BundleComponentArchived extends HTTPError.id(
  PACK_CONFLICTS.itemArchived,
  "Conflict",
) {
  readonly productIds: string[];

  constructor(productIds: string[] = []) {
    super(
      `Products ${productIds.join(", ")} are archived: unarchive them first. A pack never holds an archived product unless it is archived too.`,
    );
    this.productIds = productIds;
  }

  override extension() {
    return { ids: this.productIds };
  }
}

export class VariantInBundle extends HTTPError.id(
  "VARIANT_IN_BUNDLE",
  "Conflict",
) {
  static readonly constraints = [
    "23001:BundleSlotOption_componentVariantId_fkey",
    "23001:BundleSlotOption_componentProductId_fkey",
  ];
  override readonly detail =
    "A pack slot holds this variant: remove it from the pack before deleting it";
}

export class StockInBundle extends HTTPError.id(
  PACK_CONFLICTS.stockInPack,
  "Conflict",
) {
  static readonly constraints = ["23001:BundleSlotOption_inventoryId_fkey"];
  override readonly detail =
    "A pack slot holds this stock: remove it from the pack before deleting it";
}

export class BundleVariantNameTaken extends HTTPError.id(
  "BUNDLE_VARIANT_NAME_ALREADY_EXISTS",
  "Conflict",
) {
  static readonly constraints = [
    "23505:BundleVariantTranslation_productId_locale_name_key",
  ];
  override readonly detail =
    "Another variant of this pack has this name: give each variant its own name";
}

export class BundleStockTooLarge extends HTTPError.id(
  "BUNDLE_STOCK_TOO_LARGE",
  "Conflict",
) {
  static readonly constraints = [
    "23514:VariantInventory_quantityPerUnit_check",
  ];
  override readonly detail =
    "A pack variant would take more than 10^12 base units of a stock per unit sold";
}
