import { HTTPError } from "elysia";

import { unresolved } from "../errors";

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

export class CartLineNotFound extends unresolved("CART_LINE_NOT_FOUND") {
  constructor(field: string, ids: string[]) {
    super(
      field,
      `The cart has no line ${ids.join(", ")}. Use line ids from get_cart.`,
      { ids },
    );
  }
}

export class CartVariantNotFound extends unresolved("VARIANT_NOT_FOUND") {
  constructor(ids: string[]) {
    super(
      "items.add",
      `There is no variant ${ids.join(", ")}. Use variant ids from get_product.`,
      { ids },
    );
  }
}

export class ChoiceNotExpected extends unresolved("CHOICE_NOT_EXPECTED") {
  constructor(ids: string[]) {
    super(
      "items.add",
      `Variant ${ids.join(", ")} has nothing to choose: send it without selections.`,
      { ids },
    );
  }
}

export class ChoiceRequired extends unresolved("CHOICE_REQUIRED") {
  constructor(ids: string[]) {
    super(
      "items.add",
      `Pack variant ${ids.join(", ")} has slots to choose: send selections for each of them. Use the slots and options from get_product.`,
      { ids },
    );
  }
}

export class ChoiceSlotMissing extends unresolved("CHOICE_SLOT_MISSING") {
  constructor(ids: string[]) {
    super(
      "items.add",
      `Choose the content of slot ${ids.join(", ")}: send selections of its options.`,
      { ids },
    );
  }
}

export class ChoiceOptionNotFound extends unresolved(
  "CHOICE_OPTION_NOT_FOUND",
) {
  constructor(ids: string[]) {
    super(
      "items.add",
      `Option ${ids.join(", ")} is not a choice of this pack variant: pick options of its slots with several options or a collection.`,
      { ids },
    );
  }
}

export class ChoiceVariantNotEligible extends unresolved(
  "CHOICE_VARIANT_NOT_ELIGIBLE",
) {
  constructor(ids: string[]) {
    super(
      "items.add",
      `Variant ${ids.join(", ")} cannot be picked here: pick a variant of a published single product of the option's collection, and send variantId only for a collection option.`,
      { ids },
    );
  }
}

export class ChoiceVariantMissing extends unresolved("CHOICE_VARIANT_MISSING") {
  constructor(ids: string[]) {
    super(
      "items.add",
      `Collection option ${ids.join(", ")} needs the picked variantId.`,
      { ids },
    );
  }
}

export class ChoiceQuantityMismatch extends unresolved(
  "CHOICE_QUANTITY_MISMATCH",
) {
  constructor(ids: string[]) {
    super(
      "items.add",
      `The selections of slot ${ids.join(", ")} must add up to the slot quantity.`,
      { ids },
    );
  }
}

export class NothingKept extends Error {
  readonly skipped: string[];

  constructor(skipped: string[]) {
    super("No line of the merge was kept");
    this.skipped = skipped;
  }
}
