import {
  paymentAccountTenant,
  SNAPSHOT,
  withTenant,
} from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { stripeClient } from "@rechop/server/lib/stripe";
import { isLiveKey } from "@rechop/server/lib/stripe-key";
import { log } from "evlog";
import type Stripe from "stripe";

import { stripeEvents } from "../orders/metrics";
import { dashboardOf } from "../organizations/helpers/dashboard";
import { isReplaceable } from "./constants";
import {
  CountryNotSupported,
  CountryRequired,
  PaymentAccountNotFound,
  PaymentAccountOwnerRequired,
  StripeAccountUnavailable,
} from "./errors";
import type { Owner } from "./helpers/account";
import {
  addPaymentAccount,
  ownAccount,
  payeeOf,
  shownAccount,
} from "./helpers/account";
import { followAccount, settleEvent } from "./helpers/events";
import {
  accountLink,
  openStripeAccount,
  refusesCountry,
  stateOf,
} from "./helpers/stripe";
import type * as PaymentModel from "./model";

export const paymentService = {
  async current(organizationId: string, { refresh = false } = {}) {
    const read = () => withTenant(organizationId, ownAccount, SNAPSHOT);
    const account = await read();
    if (!(account && refresh)) {
      return account;
    }
    try {
      await followAccount(payeeOf(organizationId, account));
    } catch (error) {
      log.warn({ message: "Stripe account not refreshed", error });
    }
    return await read();
  },

  async get(organizationId: string, query: PaymentModel.getQuery) {
    const account = await this.current(organizationId, query);
    return account ? shownAccount(account) : new PaymentAccountNotFound();
  },

  async link(
    { organizationId, role }: Owner,
    { country }: PaymentModel.linkBody,
  ) {
    if (role !== "owner") {
      return new PaymentAccountOwnerRequired();
    }
    let account = await this.current(organizationId);
    if (account) {
      try {
        await followAccount(payeeOf(organizationId, account));
      } catch (error) {
        log.error({ message: "Stripe account not read", error });
        return new StripeAccountUnavailable();
      }
      account = await this.current(organizationId);
    }
    if (!account || isReplaceable(account.status)) {
      if (!country) {
        return new CountryRequired();
      }
      const replaces = account?.id;
      try {
        const opened = await openStripeAccount({
          organizationId,
          country,
          replaces,
        });
        await withTenant(organizationId, (tx) =>
          addPaymentAccount(tx, opened.id, stateOf(opened), replaces),
        );
      } catch (error) {
        if (refusesCountry(error)) {
          return new CountryNotSupported();
        }
        log.error({ message: "Stripe account not opened", error });
        return new StripeAccountUnavailable();
      }
      account = await this.current(organizationId);
    }
    if (!account) {
      return new PaymentAccountNotFound();
    }
    const page = await dashboardOf(organizationId);
    try {
      const { url } = await accountLink(
        account.stripeAccountId,
        account.status === "ACTIVE",
        page("/settings"),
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
    const owner =
      event.account && event.livemode === isLiveKey(env.STRIPE_SECRET_KEY)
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
