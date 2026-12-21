import { HTTPError } from "elysia";

export class CustomerNotFound extends HTTPError.id(
  "CUSTOMER_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "Customer not found";
}

export class SpentSortWithoutCurrency extends HTTPError.id(
  "SPENT_SORT_WITHOUT_CURRENCY",
  "Unprocessable Content",
) {
  override readonly detail =
    "Amounts in different currencies do not compare: send currency to sort by totalSpent.";
}
