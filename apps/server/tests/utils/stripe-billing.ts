import { spyOn } from "bun:test";

import {
  PAID_PLANS,
  PLAN_PRODUCTS,
  PLANS,
} from "@rechop/server/modules/subscriptions/constants";
import type Stripe from "stripe";

type PaidPlan = (typeof PAID_PLANS)[number];

const DAY = 86_400;

export const inDays = (days: number) =>
  Math.floor(Date.now() / 1000) + days * DAY;

export const createBillingMock = (stripeClient: Stripe) => {
  const customers = new Map<string, Stripe.CustomerUpdateParams>();
  const customerIds = new Map<string, string>();
  const subscriptions = new Map<string, Record<string, unknown>[]>();
  const pages = new Map<string, { customer: string; status: string }>();
  const amounts = new Map<string, number>(
    PAID_PLANS.map((plan) => [PLAN_PRODUCTS[plan], PLANS[plan].monthly]),
  );
  const downFor = new Set<string>();
  const afterRead = new Map<string, () => Promise<unknown>>();
  const beforeExpirePage = new Map<string, () => Promise<unknown>>();
  const reach = (customer?: string) => {
    if (customer && downFor.has(customer)) {
      throw new Error("Stripe is down for this customer");
    }
  };

  const openCustomer = spyOn(
    stripeClient.customers,
    "create",
  ).mockImplementation(((
    { metadata }: Stripe.CustomerCreateParams,
    options?: Stripe.RequestOptions,
  ) => {
    const key = options?.idempotencyKey ?? crypto.randomUUID();
    const id = customerIds.get(key) ?? `cus_${crypto.randomUUID()}`;
    customerIds.set(key, id);
    customers.set(id, customers.get(id) ?? {});
    return Promise.resolve({ id, metadata });
  }) as never);
  const updateCustomer = spyOn(
    stripeClient.customers,
    "update",
  ).mockImplementation((async (
    id: string,
    params: Stripe.CustomerUpdateParams,
  ) => {
    await Promise.resolve();
    reach(id);
    customers.set(id, params);
    return { id };
  }) as never);
  const listSubscriptions = spyOn(
    stripeClient.subscriptions,
    "list",
  ).mockImplementation((async ({
    customer = "",
    status,
  }: Stripe.SubscriptionListParams) => {
    reach(customer);
    const data = (subscriptions.get(customer) ?? []).filter(
      (held) => status === "all" || held.status !== "canceled",
    );
    const next = afterRead.get(customer);
    afterRead.delete(customer);
    await next?.();
    return { data };
  }) as never);
  const listPrices = spyOn(stripeClient.prices, "list").mockImplementation((({
    lookup_keys = [],
  }: Stripe.PriceListParams) =>
    Promise.resolve({
      data: lookup_keys.map((key) => ({
        id: `price_${key}`,
        unit_amount: amounts.get(key),
      })),
    })) as never);
  const readPrice = spyOn(stripeClient.prices, "retrieve").mockImplementation(((
    id: string,
  ) => Promise.resolve({ id, product: id.replace("price_", "") })) as never);
  const invoices = new Map<string, Stripe.InvoiceUpdateParams>();
  const updateInvoice = spyOn(
    stripeClient.invoices,
    "update",
  ).mockImplementation(((id: string, params: Stripe.InvoiceUpdateParams) => {
    invoices.set(id, params);
    return Promise.resolve({ id });
  }) as never);
  const listPages = spyOn(
    stripeClient.checkout.sessions,
    "list",
  ).mockImplementation((({
    customer,
    status,
  }: Stripe.Checkout.SessionListParams) =>
    Promise.resolve({
      data: [...pages]
        .filter(
          ([, page]) => page.customer === customer && page.status === status,
        )
        .map(([id, page]) => ({ id, ...page })),
    })) as never);
  const openPortal = spyOn(
    stripeClient.billingPortal.sessions,
    "create",
  ).mockImplementation((({
    customer,
  }: Stripe.BillingPortal.SessionCreateParams) =>
    Promise.resolve({
      url: `https://billing.stripe.com/${customer}`,
    })) as never);

  return {
    afterRead,
    amounts,
    beforeExpirePage,
    customers,
    downFor,
    invoices,
    openCustomer,
    openPortal,
    pages,
    openPage: ({ customer = "" }: Stripe.Checkout.SessionCreateParams) => {
      const id = `cs_test_${crypto.randomUUID()}`;
      pages.set(id, { customer, status: "open" });
      return { id, url: `https://checkout.stripe.com/${id}`, status: "open" };
    },
    expirePage: async (id: string) => {
      await beforeExpirePage.get(id)?.();
      const page = pages.get(id);
      if (page?.status !== "open") {
        throw new Error("Only an open Checkout Session can be expired");
      }
      pages.set(id, { ...page, status: "expired" });
      return { id, status: "expired" };
    },
    subscribe: (
      customer: string,
      plan: PaidPlan,
      state: Partial<Stripe.Subscription> = {},
    ) =>
      subscriptions.set(customer, [
        {
          id: `sub_${customer}`,
          status: "active",
          cancel_at: null,
          cancel_at_period_end: false,
          items: {
            data: [
              {
                price: { product: PLAN_PRODUCTS[plan] },
                current_period_end: inDays(30),
              },
            ],
          },
          ...state,
        },
      ]),
    subscriptions,
    restore: () => {
      for (const spy of [
        openCustomer,
        updateCustomer,
        listSubscriptions,
        listPrices,
        readPrice,
        updateInvoice,
        listPages,
        openPortal,
      ]) {
        spy.mockRestore();
      }
    },
  };
};
