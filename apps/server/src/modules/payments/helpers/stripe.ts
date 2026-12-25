import { deployment, env } from "@rechop/server/lib/env";
import { stripeClient } from "@rechop/server/lib/stripe";
import Stripe from "stripe";

import type * as PaymentModel from "../model";

export interface AccountState {
  dueBy: Date | null;
  status: PaymentModel.status;
}

const INCLUDE = ["configuration.merchant", "requirements"] as const;

const back = () => new URL("/settings", env.DASHBOARD_URL).href;

const COUNTRY_REFUSALS = new Set([
  "capability_not_available_for_entity_type_in_country",
  "capability_not_available_in_country",
  "cross_border_connected_account_creation_not_allowed",
  "entity_type_not_supported_in_country",
]);

export const refusesCountry = (error: unknown) =>
  error instanceof Stripe.errors.StripeError &&
  COUNTRY_REFUSALS.has(error.code ?? "");

export function openStripeAccount({
  organizationId,
  country,
  replaces,
}: {
  country: string;
  organizationId: string;
  replaces?: string;
}) {
  const params = {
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
  } satisfies Stripe.V2.Core.AccountCreateParams;
  const sent = new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(params))
    .digest("hex");
  const key = `payment-account:${deployment}:${sent}`;
  return stripeClient.v2.core.accounts.create(params, {
    idempotencyKey: replaces ? `${key}:${replaces}` : key,
    maxNetworkRetries: 5,
  });
}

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
  if (account.closed) {
    return { status: "DISCONNECTED", dueBy: null };
  }
  const card =
    account.configuration?.merchant?.capabilities?.card_payments?.status;
  const deadline = account.requirements?.summary?.minimum_deadline;
  const dueBy = deadline?.time ? new Date(deadline.time) : null;
  if (card === "active") {
    return { status: "ACTIVE", dueBy };
  }
  if (card === "rejected" || card === "unsupported") {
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
