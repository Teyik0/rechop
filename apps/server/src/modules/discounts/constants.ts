import {
  categoryTable,
  collectionTable,
  inventoryTable,
  productTable,
  productVariantTable,
} from "../../../drizzle/schema";
import {
  DiscountCodeTaken,
  DiscountPeriodInvalid,
  DiscountTargetNotFound,
} from "./errors";

export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const PAID = ["PAID", "FULFILLED"] as const;

export const ATTEMPTS_PER_MINUTE = { user: 10, ip: 30 };

export const targetTables = [
  [inventoryTable, "inventoryId"],
  [productVariantTable, "variantId"],
  [productTable, "productId"],
  [categoryTable, "categoryId"],
  [collectionTable, "collectionId"],
] as const;

export const writeFailures = [
  DiscountCodeTaken,
  DiscountTargetNotFound,
  DiscountPeriodInvalid,
] as const;
