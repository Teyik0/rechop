import { deployment, env } from "@rechop/server/lib/env";
import { stripeClient } from "@rechop/server/lib/stripe";
import type Stripe from "stripe";

import type * as PaymentModel from "../model";

export interface AccountState {
  dueBy: Date | null;
  status: PaymentModel.status;
}

const INCLUDE = ["configuration.merchant", "requirements"] as const;

const back = () => new URL("/payments", env.DASHBOARD_URL).href;

export const openStripeAccount = ({
  organizationId,
  name,
  email,
  country,
}: {
  country: string;
  email: string;
  name: string;
  organizationId: string;
}) =>
  stripeClient.v2.core.accounts.create(
    {
      contact_email: email,
      display_name: name,
      identity: { country: country.toLowerCase() },
      dashboard: "full",
      defaults: {
        responsibilities: {
          fees_collector: "stripe",
          losses_collector: "stripe",
        },
      },
      configuration: {
        merchant: { capabilities: { card_payments: { requested: true } } },
      },
      metadata: { organizationId },
      include: [...INCLUDE],
    },
    { idempotencyKey: `payment-account:${deployment}:${organizationId}` },
  );

export const readStripeAccount = (stripeAccountId: string) =>
  stripeClient.v2.core.accounts.retrieve(stripeAccountId, {
    include: [...INCLUDE],
  });

export const accountLink = (stripeAccountId: string, active: boolean) =>
  stripeClient.v2.core.accountLinks.create({
    account: stripeAccountId,
    use_case: active
      ? {
          type: "account_dashboard",
          account_dashboard: { refresh_url: back() },
        }
      : {
          type: "account_onboarding",
          account_onboarding: { refresh_url: back(), return_url: back() },
        },
  });

export function stateOf(account: Stripe.V2.Core.Account): AccountState {
  const card =
    account.configuration?.merchant?.capabilities?.card_payments?.status;
  const deadline = account.requirements?.summary?.minimum_deadline;
  const dueBy = deadline?.time ? new Date(deadline.time) : null;
  if (card === "active") {
    return { status: "ACTIVE", dueBy };
  }
  if (card === "rejected") {
    return { status: "REJECTED", dueBy: null };
  }
  return {
    status:
      deadline?.status === "currently_due" || deadline?.status === "past_due"
        ? "ACTION_REQUIRED"
        : "PENDING",
    dueBy,
  };
}
