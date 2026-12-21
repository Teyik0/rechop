import {
  paymentAccountTenant,
  SNAPSHOT,
  withTenant,
} from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { stripeClient } from "@rechop/server/lib/stripe";
import { log } from "evlog";
import type Stripe from "stripe";

import { stripeEvents } from "../orders/metrics";
import {
  CountryNotSupported,
  CountryRequired,
  PaymentAccountDisconnected,
  PaymentAccountNotFound,
  PaymentAccountOwnerRequired,
  StripeAccountUnavailable,
} from "./errors";
import type { Owner } from "./helpers/account";
import {
  addPaymentAccount,
  openingOf,
  ownAccount,
  refreshPaymentAccount,
  shownAccount,
} from "./helpers/account";
import { settleEvent } from "./helpers/events";
import {
  accountLink,
  openStripeAccount,
  refusesCountry,
  stateOf,
} from "./helpers/stripe";
import type * as PaymentModel from "./model";

export const paymentService = {
  async get(organizationId: string, { refresh }: PaymentModel.getQuery) {
    const account = await withTenant(organizationId, ownAccount, SNAPSHOT);
    if (!account) {
      return new PaymentAccountNotFound();
    }
    if (!refresh || account.status === "DISCONNECTED") {
      return shownAccount(account);
    }
    try {
      await refreshPaymentAccount(organizationId, account.stripeAccountId);
    } catch (error) {
      log.warn({ message: "Stripe account not refreshed", error });
      return shownAccount(account);
    }
    return shownAccount(
      (await withTenant(organizationId, ownAccount, SNAPSHOT)) ?? account,
    );
  },

  async link(
    { organizationId, role }: Owner,
    { country }: PaymentModel.linkBody,
  ) {
    if (role !== "owner") {
      return new PaymentAccountOwnerRequired();
    }
    let account = await withTenant(organizationId, ownAccount, SNAPSHOT);
    if (!account) {
      if (!country) {
        return new CountryRequired();
      }
      const opening = await withTenant(
        organizationId,
        (tx) => openingOf(tx, organizationId),
        SNAPSHOT,
      );
      if (!opening) {
        return new PaymentAccountOwnerRequired();
      }
      try {
        const opened = await openStripeAccount({
          organizationId,
          ...opening,
          country,
        });
        await withTenant(organizationId, (tx) =>
          addPaymentAccount(tx, opened.id, stateOf(opened)),
        );
      } catch (error) {
        if (refusesCountry(error)) {
          return new CountryNotSupported();
        }
        log.error({ message: "Stripe account not opened", error });
        return new StripeAccountUnavailable();
      }
      account = await withTenant(organizationId, ownAccount, SNAPSHOT);
    }
    if (!account) {
      return new PaymentAccountNotFound();
    }
    if (account.status === "DISCONNECTED") {
      return new PaymentAccountDisconnected();
    }
    try {
      const { url } = await accountLink(
        account.stripeAccountId,
        account.status === "ACTIVE",
      );
      return { url };
    } catch (error) {
      log.error({ message: "Stripe account link failed", error });
      return new StripeAccountUnavailable();
    }
  },

  async receive(payload: string, signature: string | null) {
    let event: Stripe.Event;
    try {
      event = await stripeClient.webhooks.constructEventAsync(
        payload,
        signature ?? "",
        env.STRIPE_CONNECT_WEBHOOK_SECRET,
      );
    } catch {
      return false;
    }
    const owner = event.account
      ? await paymentAccountTenant(event.account)
      : undefined;
    if (!(owner && event.account)) {
      stripeEvents.add(1, {
        "stripe.event.type": event.type,
        "stripe.event.result": "ignored",
      });
      return true;
    }
    try {
      await settleEvent(event, {
        organizationId: owner.organizationId,
        paymentAccountId: owner.id,
        stripeAccountId: event.account,
      });
    } catch (error) {
      stripeEvents.add(1, {
        "stripe.event.type": event.type,
        "error.type":
          error instanceof Error && error.cause instanceof Error
            ? error.cause.name
            : "unexpected",
      });
      throw error;
    }
    stripeEvents.add(1, { "stripe.event.type": event.type });
    return true;
  },
};
