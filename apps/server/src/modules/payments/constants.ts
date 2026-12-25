export const PAYMENT_ACCOUNT_STATUSES = [
  "ACTION_REQUIRED",
  "PENDING",
  "ACTIVE",
  "REJECTED",
  "DISCONNECTED",
] as const;

export const REPLACEABLE_STATUSES = ["REJECTED", "DISCONNECTED"] as const;

export const isReplaceable = (
  status: (typeof PAYMENT_ACCOUNT_STATUSES)[number],
) => REPLACEABLE_STATUSES.some((replaceable) => replaceable === status);

export const MONEY_EVENTS = [
  "charge.dispute.closed",
  "charge.dispute.created",
  "charge.dispute.updated",
  "refund.created",
  "refund.failed",
  "refund.updated",
] as const;

export const CONNECT_EVENTS = [
  "account.application.deauthorized",
  "account.updated",
  "checkout.session.async_payment_failed",
  "checkout.session.completed",
  "checkout.session.expired",
  ...MONEY_EVENTS,
] as const;

export const STRIPE_API_VERSION = "2026-11-18.endive";
