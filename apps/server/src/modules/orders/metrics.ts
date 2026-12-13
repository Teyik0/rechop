import { meter } from "@rechop/server/lib/observability/telemetry";

export const paidAmount = meter.createHistogram("orders.paid.amount", {
  unit: "{minor_unit}",
  description:
    "Amount Stripe charged for an order that became PAID, in the smallest unit of its currency attribute: read it per currency, never summed across them",
  advice: {
    explicitBucketBoundaries: [
      1000, 2000, 3000, 5000, 7500, 10_000, 15_000, 25_000, 50_000,
    ],
  },
});

export const refundedOrders = meter.createCounter("orders.refunded", {
  description: "Paid orders that a full Stripe refund moved to REFUNDED",
});

export const stripeEvents = meter.createCounter("stripe.webhook.events", {
  description:
    "Stripe webhook events handled, with error.type when Stripe will retry",
});
