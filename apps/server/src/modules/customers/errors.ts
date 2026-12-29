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

export class CustomerOwnerRequired extends HTTPError.id(
  "CUSTOMER_OWNER_REQUIRED",
  "Forbidden",
) {
  override readonly detail = "Only an owner forgets a customer.";
}

export class CustomerEmailMismatch extends HTTPError.id(
  "CUSTOMER_EMAIL_MISMATCH",
  "Unprocessable Content",
) {
  override readonly detail =
    "This is not the email of this customer: type it again exactly to forget them.";
}

export class CustomerAlreadyForgotten extends HTTPError.id(
  "CUSTOMER_ALREADY_FORGOTTEN",
  "Conflict",
) {
  override readonly detail =
    "This customer was already forgotten, or deleted their account: nothing names them any more.";
}

export class CustomerHasOwnAccount extends HTTPError.id(
  "CUSTOMER_HAS_OWN_ACCOUNT",
  "Conflict",
) {
  override readonly detail =
    "This customer shops with a Rechop account of their own, which only they delete.";
}

export class CustomerOrderAwaitingPayment extends HTTPError.id(
  "CUSTOMER_ORDER_AWAITING_PAYMENT",
  "Conflict",
) {
  readonly orders: number[];

  constructor(orders: number[]) {
    super(
      "An order of this customer awaits its payment, which would bring their email back: cancel it, then forget them.",
    );
    this.orders = orders;
  }

  override extension() {
    return { orders: this.orders };
  }
}
