import { m } from "../paraglide/messages";
import { formatCount } from "./format";

export interface Problem {
  available?: number;
  code?: string;
  detail?: string;
  details?: {
    problems?: Problem[];
    subErrors?: Problem[];
    urls?: string[];
  };
  file?: string;
  message?: string;
  title?: string;
}

export const REFUSALS: Partial<Record<string, (problem: Problem) => string>> = {
  ALREADY_MERCHANT: () => m.refusal_already_merchant(),
  APP_NOT_FOUND: () => m.refusal_app_not_found(),
  ASSEMBLY_SHORT: ({ available = 0 }) =>
    m.refusal_assembly_short({ available: formatCount(available) }),
  ATTRIBUTE_NAME_ALREADY_EXISTS: () => m.refusal_attribute_name_taken(),
  ATTRIBUTE_VALUED_TWICE: () => m.refusal_valued_twice(),
  ATTRIBUTE_VALUE_ALREADY_EXISTS: () => m.refusal_attribute_value_taken(),
  ATTRIBUTE_VALUE_IN_USE: () => m.refusal_attribute_value_in_use(),
  ATTRIBUTE_VALUE_LAST_VALUE: () => m.refusal_attribute_last_value(),
  ATTRIBUTE_VALUE_NOT_IN_CATEGORY: () => m.refusal_value_not_in_category(),
  BUNDLE_COLLECTION_NOT_FOUND: () => m.refusal_bundle_component_gone(),
  BUNDLE_COMPONENT_ARCHIVED: () => m.refusal_component_archived(),
  BUNDLE_COMPONENT_NOT_FOUND: () => m.refusal_bundle_component_gone(),
  BUNDLE_COMPONENT_UNPUBLISHED: () => m.refusal_component_unpublished(),
  BUNDLE_IN_BUNDLE: () => m.refusal_bundle_in_bundle(),
  BUNDLE_OPTION_DUPLICATE: () => m.refusal_bundle_option_twice(),
  BUNDLE_SLOT_NOT_FOUND: () => m.refusal_bundle_component_gone(),
  BUNDLE_STOCK_TOO_LARGE: () => m.refusal_bundle_stock_large(),
  BUNDLE_VARIANT_NAME_ALREADY_EXISTS: () => m.refusal_bundle_name_taken(),
  CATALOG_BUSY: () => m.refusal_catalog_busy(),
  CATEGORY_ATTRIBUTE_NOT_FOUND: () => m.refusal_attribute_not_found(),
  CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND: () => m.refusal_attribute_not_found(),
  CATEGORY_IN_USE: () => m.refusal_category_in_use(),
  CATEGORY_NAME_ALREADY_EXISTS: () => m.refusal_category_name_taken(),
  CATEGORY_NOT_FOUND: () => m.refusal_category_not_found(),
  COLLECTION_FULL: () => m.refusal_collection_full(),
  COLLECTION_HANDLE_ALREADY_EXISTS: () => m.refusal_collection_handle_taken(),
  COLLECTION_IN_BUNDLE: () => m.refusal_collection_in_bundle(),
  COLLECTION_NOT_FOUND: () => m.refusal_collection_not_found(),
  CUSTOMER_NOT_FOUND: () => m.refusal_customer_not_found(),
  DATABASE_WRITE_UNAVAILABLE: () => m.refusal_unavailable(),
  DUPLICATE_VARIANT_COMBINATION: () => m.refusal_variants_duplicate(),
  INSUFFICIENT_STOCK: () => m.refusal_insufficient_stock(),
  INVALID_IMAGE: ({ file = "" }) => m.refusal_image_invalid({ file }),
  INVALID_STATUS_TRANSITION: () => m.refusal_invalid_status_transition(),
  INVALID_STOCK: () => m.refusal_invalid_stock(),
  INVENTORY_NOT_FOUND: () => m.refusal_inventory_not_found(),
  LEGAL_TEXT_NOT_FOUND: () => m.refusal_legal_text_not_found(),
  LOCATION_NOT_FOUND: () => m.refusal_location_not_found(),
  MOVE_VAT_NOT_COMPUTED: () => m.refusal_move_vat_not_computed(),
  NO_PAYMENT_TO_REFUND: () => m.refusal_no_payment_to_refund(),
  ORDER_ALREADY_PAID: () => m.refusal_order_already_paid(),
  ORDER_DISPUTED: () => m.refusal_order_disputed(),
  ORDER_EMAIL_NOT_SENT: () => m.refusal_order_email_not_sent(),
  ORDER_NOT_FOUND: () => m.refusal_order_not_found(),
  ORDER_NOT_PAID: () => m.refusal_order_not_paid(),
  ORDER_REQUIRES_REFUND: () => m.refusal_order_requires_refund(),
  PACK_NOT_ASSEMBLABLE: () => m.refusal_pack_not_assemblable(),
  PACK_READY_LEFT: () => m.refusal_pack_ready_left(),
  PACK_VARIANT_NOT_FOUND: () => m.refusal_pack_variant_not_found(),
  PAYMENT_ACCOUNT_DISCONNECTED: () => m.refusal_payment_account_disconnected(),
  PRODUCT_CATEGORY_NOT_FOUND: () => m.refusal_product_category_not_found(),
  PRODUCT_COLLECTION_NOT_FOUND: () => m.refusal_product_collection_not_found(),
  PRODUCT_IMAGE_IN_USE: () => m.refusal_image_in_use(),
  PRODUCT_IMAGE_NOT_FOUND: () => m.refusal_image_gone(),
  PRODUCT_IN_BUNDLE: () => m.refusal_product_in_bundle(),
  PRODUCT_LIMIT: () => m.refusal_product_limit(),
  PRODUCT_NAME_ALREADY_EXISTS: () => m.refusal_product_name_taken(),
  PRODUCT_NOT_FOUND: () => m.refusal_product_not_found(),
  PRODUCT_RESERVED: () => m.refusal_product_reserved(),
  PRODUCT_STOCK_NOT_FOUND: () => m.refusal_stock_gone(),
  PRODUCT_STOCK_SHARED: () => m.refusal_product_stock_shared(),
  PRODUCT_VARIANT_NOT_FOUND: () => m.refusal_variant_gone(),
  PUBLISH_IMAGE_REQUIRED: () => m.refusal_publish_image(),
  PUBLISH_PRICE_REQUIRED: () => m.refusal_publish_price(),
  PUBLISH_VARIANTS_INDISTINCT: () => m.refusal_publish_indistinct(),
  READY_SHORT: ({ available = 0 }) =>
    m.refusal_ready_short({ available: formatCount(available) }),
  READY_STOCK_LINKED: () => m.refusal_ready_stock_linked(),
  REFUND_FAILED: () => m.refusal_refund_failed(),
  REFUND_PENDING: () => m.refusal_refund_pending(),
  SAME_LOCATION: () => m.refusal_same_location(),
  SESSION_NOT_FOUND: () => m.refusal_session_not_found(),
  SHARED_PRICE_CONFLICT: () => m.refusal_price_shared(),
  STOCK_IN_BUNDLE: () => m.refusal_stock_in_bundle(),
  STOCK_IN_USE: () => m.refusal_stock_in_use(),
  STOCK_LIMIT_EXCEEDED: () => m.refusal_stock_limit(),
  STOCK_NAME_ALREADY_EXISTS: () => m.refusal_stock_name_taken(),
  STOCK_NOT_FOUND: () => m.refusal_stock_gone(),
  STOCK_OWNED_BY_PRODUCT: () => m.refusal_stock_owned(),
  STOCK_RESERVED: () => m.refusal_stock_reserved(),
  STORE_HANDLE_RESERVED: () => m.refusal_store_handle_reserved(),
  STORE_HANDLE_TAKEN: () => m.refusal_store_handle_taken(),
  UPLOAD_FAILED: () => m.refusal_upload_failed(),
  VARIANT_ATTRIBUTES_MISMATCH: () => m.refusal_variants_mismatch(),
  VARIANT_ATTRIBUTE_VALUE_NOT_FOUND: () =>
    m.refusal_attribute_value_not_found(),
  VARIANT_COUNT_OUT_OF_RANGE: () => m.refusal_variant_count(),
  VARIANT_IMAGE_NOT_FOUND: () => m.refusal_image_gone(),
  VARIANT_IMAGE_UNKNOWN: () => m.refusal_image_gone(),
  VARIANT_IN_BUNDLE: () => m.refusal_variant_in_bundle(),
  VARIANT_RESERVED: () => m.refusal_variant_reserved(),
  VARIANT_SKU_ALREADY_EXISTS: () => m.refusal_sku_taken(),
  VERSION_CONFLICT: () => m.refusal_version_conflict(),
  WITHDRAWAL_NOT_FOUND: () => m.refusal_withdrawal_not_found(),
};
