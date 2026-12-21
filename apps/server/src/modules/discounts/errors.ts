import { HTTPError } from "elysia";

export class DiscountNotFound extends HTTPError.id(
  "DISCOUNT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Discount not found";
}

export class DiscountCodeNotFound extends HTTPError.id(
  "DISCOUNT_CODE_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This discount code is not valid";
}

export class DiscountNotInStore extends HTTPError.id(
  "DISCOUNT_NOT_IN_STORE",
  "Conflict",
) {
  override readonly detail = "This discount code is not valid in this store";
}

export class DiscountNotApplicable extends HTTPError.id(
  "DISCOUNT_NOT_APPLICABLE",
  "Conflict",
) {
  readonly missing?: number;

  constructor(detail?: string, missing?: number) {
    super(detail);
    this.missing = missing;
  }

  override extension() {
    return this.missing === undefined ? {} : { missing: this.missing };
  }
}

export class DiscountAttemptsExceeded extends HTTPError.id(
  "DISCOUNT_ATTEMPTS_EXCEEDED",
  "Too Many Requests",
) {
  override readonly detail =
    "Too many discount code attempts. Wait a minute and retry.";
}

export class DiscountExhausted extends HTTPError.id(
  "DISCOUNT_EXHAUSTED",
  "Conflict",
) {
  static readonly constraints = ["23514:DiscountCode_used_check"];
  override readonly detail = "This discount code has no use left";
}

export class DiscountHeld extends HTTPError.id("DISCOUNT_HELD", "Conflict") {
  static readonly constraints = [
    "23505:Order_customerId_discountCodeId_pending_key",
  ];
  override readonly detail =
    "A checkout with this code is already open: finish it or retry in a minute";
}

export class DiscountAlreadyUsed extends HTTPError.id(
  "DISCOUNT_ALREADY_USED",
  "Conflict",
) {
  override readonly detail = "This discount can only be used once per customer";
}

export class DiscountCodeTaken extends HTTPError.id(
  "DISCOUNT_CODE_ALREADY_EXISTS",
  "Conflict",
) {
  static readonly constraints = ["23505:DiscountCode_organizationId_code_key"];
  override readonly detail = "A discount code with this value already exists";
}

export class DiscountInUse extends HTTPError.id("DISCOUNT_IN_USE", "Conflict") {
  static readonly constraints = [
    "23001:Order_discountCodeId_fkey",
    "23001:OrderDiscount_discountId_fkey",
  ];
  override readonly detail =
    "Orders used this discount: deactivate it instead of deleting it";
}

export class DiscountTargetNotFound extends HTTPError.id(
  "DISCOUNT_TARGET_NOT_FOUND",
  "Bad Request",
) {
  static readonly constraints = [
    "23503:DiscountTarget_productId_fkey",
    "23503:DiscountTarget_variantId_fkey",
    "23503:DiscountTarget_categoryId_fkey",
    "23503:DiscountTarget_collectionId_fkey",
    "23503:DiscountTarget_inventoryId_fkey",
  ];
  override readonly detail = "A target does not exist";
}

export class DiscountPeriodInvalid extends HTTPError.id(
  "DISCOUNT_PERIOD_INVALID",
  "Bad Request",
) {
  static readonly constraints = ["23514:Discount_period_check"];
  override readonly detail = "endsAt must come after startsAt";
}

export class DiscountGiftInvalid extends HTTPError.id(
  "DISCOUNT_GIFT_INVALID",
  "Unprocessable Content",
) {
  override readonly detail =
    "A gift is a variant sold on its own: not one sold only in packs, nor a pack with choices";
}

export class DiscountAutomatic extends HTTPError.id(
  "DISCOUNT_AUTOMATIC",
  "Conflict",
) {
  static readonly constraints = [
    "23514:DiscountCode_discountAutomatic_check",
    "23503:DiscountCode_discountId_fkey",
  ];
  override readonly detail =
    "An automatic discount applies without codes: delete its codes or keep it manual";
}
