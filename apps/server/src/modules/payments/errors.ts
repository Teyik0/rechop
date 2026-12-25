import { HTTPError } from "elysia";

export class PaymentAccountNotFound extends HTTPError.id(
  "PAYMENT_ACCOUNT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail =
    "No Stripe account yet: an owner opens it on Settings > Organization";
}

export class PaymentAccountOwnerRequired extends HTTPError.id(
  "PAYMENT_ACCOUNT_OWNER_REQUIRED",
  "Forbidden",
) {
  override readonly detail = "Only owners open and manage the Stripe account";
}

export class CountryRequired extends HTTPError.id(
  "COUNTRY_REQUIRED",
  "Unprocessable Content",
) {
  readonly field = "country";
  override readonly detail =
    "Give the country of the business to open its Stripe account";

  override extension() {
    return { field: this.field };
  }
}

export class CountryNotSupported extends HTTPError.id(
  "COUNTRY_NOT_SUPPORTED",
  "Unprocessable Content",
) {
  readonly field = "country";
  override readonly detail =
    "Stripe does not open an account for a business in this country";

  override extension() {
    return { field: this.field };
  }
}

export class PaymentsNotReady extends HTTPError.id(
  "PAYMENTS_NOT_READY",
  "Conflict",
) {
  override readonly detail =
    "This store cannot take payments yet: its Stripe account is not active";
}

export class PaymentAccountDisconnected extends HTTPError.id(
  "PAYMENT_ACCOUNT_DISCONNECTED",
  "Conflict",
) {
  override readonly detail =
    "The Stripe account of this order no longer gives access to Rechop: refund it from the Stripe Dashboard, or through Stripe support if the account is closed";
}

export class StripeAccountUnavailable extends HTTPError.id(
  "STRIPE_ACCOUNT_UNAVAILABLE",
  "Service Unavailable",
) {
  override readonly detail = "Stripe did not answer: try again";
}
