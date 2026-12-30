import {
  SNAPSHOT,
  subscriptionTenant,
  withTenant,
} from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { usedOf } from "@rechop/server/lib/rate-limit";
import { stripeClient } from "@rechop/server/lib/stripe";
import { isLiveKey } from "@rechop/server/lib/stripe-key";
import { log } from "evlog";
import type Stripe from "stripe";

import { currentSeller } from "../legal/helpers/seller";
import { stripeEvents } from "../orders/metrics";
import { dashboardOf } from "../organizations/helpers/dashboard";
import type { Owner } from "../payments/helpers/account";
import { PLANS } from "./constants";
import {
  BillingUnavailable,
  PlanRequired,
  SellerRequired,
  SubscriptionOwnerRequired,
} from "./errors";
import {
  billTo,
  checkoutUrl,
  nameOnInvoice,
  portalUrl,
} from "./helpers/stripe";
import {
  billingCustomer,
  followSubscription,
  readSubscription,
} from "./helpers/subscription";
import { countOwned } from "./helpers/usage";
import type * as SubscriptionModel from "./model";

export const subscriptionService = {
  async get(
    organizationId: string,
    { refresh = false }: SubscriptionModel.getQuery = {},
  ): Promise<SubscriptionModel.subscription> {
    if (refresh) {
      try {
        await followSubscription(organizationId);
      } catch (error) {
        log.warn({ message: "Subscription not refreshed", error });
      }
    }
    const { row, owned } = await withTenant(
      organizationId,
      async (tx) => ({
        row: await readSubscription(tx),
        owned: await countOwned(tx),
      }),
      SNAPSHOT,
    );
    const limits = PLANS[row?.plan ?? "FREE"];
    return {
      plan: row?.plan ?? "FREE",
      status: row?.status ?? "INACTIVE",
      periodEnd: row?.periodEnd ?? null,
      cancelsAt: row?.cancelsAt ?? null,
      nextPlan: row?.nextPlan ?? null,
      billed: Boolean(row?.stripeSubscriptionId),
      usage: {
        stores: { used: owned.stores, max: limits.stores },
        products: { used: owned.products, max: limits.products },
        messages: await usedOf(
          "chat:organization",
          organizationId,
          limits.messages,
        ),
      },
    };
  },

  async link(
    { organizationId, role }: Owner,
    { plan }: SubscriptionModel.linkBody,
  ) {
    if (role !== "owner") {
      return new SubscriptionOwnerRequired();
    }
    const seller = await withTenant(organizationId, currentSeller, SNAPSHOT);
    if (!seller) {
      return new SellerRequired();
    }
    try {
      const page = await dashboardOf(organizationId);
      const back = page("/settings");
      const customer = await billingCustomer(organizationId);
      await billTo(customer, seller);
      await followSubscription(organizationId);
      const { billed, status } = await this.get(organizationId);
      if (status === "INACTIVE" && plan) {
        const url = await checkoutUrl(customer, plan, back);
        return { url: url ?? (await portalUrl(customer, back)) };
      }
      return billed
        ? { url: await portalUrl(customer, back) }
        : new PlanRequired();
    } catch (error) {
      log.error({ message: "Subscription link failed", error });
      return new BillingUnavailable();
    }
  },

  async receive(payload: string, signature: string | null) {
    const secret = env.STRIPE_BILLING_WEBHOOK_SECRET;
    if (!secret) {
      return false;
    }
    let event: Stripe.Event;
    try {
      event = await stripeClient.webhooks.constructEventAsync(
        payload,
        signature ?? "",
        secret,
      );
    } catch {
      return false;
    }
    if (event.livemode === isLiveKey(env.STRIPE_SECRET_KEY)) {
      await this.settle(event);
    }
    stripeEvents.add(1, { "stripe.event.type": event.type });
    return true;
  },

  async settle(event: Stripe.Event) {
    switch (event.type) {
      case "customer.subscription.created":
      case "customer.subscription.deleted":
      case "customer.subscription.updated": {
        const organizationId = await subscriptionTenant(
          event.data.object.customer,
        );
        if (organizationId) {
          await followSubscription(organizationId);
        }
        return;
      }
      case "invoice.created": {
        const { customer, id, status } = event.data.object;
        const organizationId = await subscriptionTenant(customer);
        const seller =
          organizationId && status === "draft"
            ? await withTenant(organizationId, currentSeller, SNAPSHOT)
            : undefined;
        if (seller && typeof customer === "string") {
          await billTo(customer, seller);
          await nameOnInvoice(id, seller);
        }
        return;
      }
      default:
    }
  },
};
