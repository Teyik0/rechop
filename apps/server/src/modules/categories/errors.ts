import { HTTPError } from "elysia";

import { attributeConstraintNames } from "../../../drizzle/schema";
import { unresolved } from "../errors";

export class CategoryNotFound extends HTTPError.id(
  "CATEGORY_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Category not found";
}

export class CategoryAttributeNotFound extends unresolved(
  "CATEGORY_ATTRIBUTE_NOT_FOUND",
) {
  constructor(field: "attributes" | "values.create", ids: string[]) {
    super(
      field,
      field === "attributes"
        ? `This category has no attribute ${ids.join(", ")} to update or delete. Use attribute ids from get_category.`
        : `This category has no attribute ${ids.join(", ")} to add a value to. Use attribute ids from get_category; an attribute deleted in this request is gone.`,
      { ids },
    );
  }
}

export class CategoryAttributeValueNotFound extends unresolved(
  "CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND",
) {
  constructor(ids: string[]) {
    super(
      "values",
      `This category has no attribute value ${ids.join(", ")} to update or delete. Use value ids from get_category; the values of an attribute deleted in this request go with it.`,
      { ids },
    );
  }
}

export class CategoryNameTaken extends HTTPError.id(
  "CATEGORY_NAME_ALREADY_EXISTS",
  "Conflict",
) {
  static readonly constraints = [
    "23505:CategoryTranslation_organizationId_locale_name_key",
  ];
  override readonly detail = "A category with this name already exists";
}

export class CategoryInUse extends HTTPError.id(
  "CATEGORY_IN_USE",
  "Bad Request",
) {
  static readonly constraints = ["23001:Product_categoryId_fkey"];
  override readonly detail = "Category is used by products";
}

export class AttributeValueLastValue extends HTTPError.id(
  "ATTRIBUTE_VALUE_LAST_VALUE",
  "Conflict",
) {
  readonly ids: string[];

  constructor(ids: string[]) {
    super(
      `Attribute ${ids.join(", ")} would have no value left. Keep at least one value, or delete the attribute.`,
    );
    this.ids = ids;
  }

  override extension() {
    return { field: "values.delete", ids: this.ids };
  }
}

export class AttributeNameTaken extends HTTPError.id(
  "ATTRIBUTE_NAME_ALREADY_EXISTS",
  "Conflict",
) {
  static readonly constraints = [
    `23505:${attributeConstraintNames.namePerCategory}`,
  ];
  override readonly detail =
    "An attribute with this name already exists in this category";
}

export class AttributeValueTaken extends HTTPError.id(
  "ATTRIBUTE_VALUE_ALREADY_EXISTS",
  "Conflict",
) {
  static readonly constraints = [
    `23505:${attributeConstraintNames.valuePerAttribute}`,
  ];
  override readonly detail = "This value already exists for this attribute";
}

export class AttributeValueInUse extends HTTPError.id(
  "ATTRIBUTE_VALUE_IN_USE",
  "Conflict",
) {
  static readonly constraints = [
    `23001:${attributeConstraintNames.variantValueReference}`,
  ];
  override readonly detail =
    "Attribute values used by product variants cannot be deleted";
}
