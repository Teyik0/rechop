import { HTTPError } from "elysia";

export class SubscriptionOwnerRequired extends HTTPError.id(
  "SUBSCRIPTION_OWNER_REQUIRED",
  "Forbidden",
) {
  override readonly detail = "Only owners change the plan";
}

export class SellerRequired extends HTTPError.id(
  "SELLER_REQUIRED",
  "Conflict",
) {
  override readonly detail =
    "Say which business sells on Settings > Legal first: the invoices of the plan name it";
}

export class PlanRequired extends HTTPError.id(
  "PLAN_REQUIRED",
  "Unprocessable Content",
) {
  readonly field = "plan";
  override readonly detail = "Choose the plan to pay for";

  override extension() {
    return { field: this.field };
  }
}

export class BillingUnavailable extends HTTPError.id(
  "BILLING_UNAVAILABLE",
  "Service Unavailable",
) {
  override readonly detail = "Stripe did not answer: try again";
}
