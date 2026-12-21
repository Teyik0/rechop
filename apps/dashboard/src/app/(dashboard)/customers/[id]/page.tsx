import { Skeleton } from "@rechop/ui/components/skeleton";
import { Await, defer, defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { Stats } from "../../../../components/stats";
import { api } from "../../../../lib/api";
import {
  customerName,
  formatAgo,
  formatAmounts,
  formatCount,
} from "../../../../lib/format";
import { countOf } from "../../orders/components/order-status";
import { PAID_STATUSES, UNPAID_STATUSES } from "../../orders/constants";
import { CustomerHeader } from "../components/customer-header";
import { CustomerOrders } from "../components/customer-orders";

export const route = defineRoute("/(dashboard)/customers/$id/")
  .config({ mode: "ssr", params: t.Object({ id: t.String() }) })
  .loader(async ({ headers: { cookie }, params }) => {
    const facetsRequest = (async () => {
      try {
        return {
          result: await api.orders.facets.get.live({
            query: { customerId: params.id },
            headers: { cookie },
          }),
        };
      } catch (failure) {
        return { error: failure };
      }
    })();
    const { data: customer, error } = await api
      .customers(params)
      .get({ headers: { cookie } });
    if (error) {
      if (error.status === 404 || error.status === 422) {
        notFound();
      }
      throw error;
    }
    const orderFacets = (async () => {
      const settled = await facetsRequest;
      if ("error" in settled) {
        throw settled.error;
      }
      const { data, error: refused } = settled.result;
      if (refused) {
        throw refused;
      }
      return data;
    })();
    return defer({ customer, orderFacets });
  })
  .head(({ customer }) => ({
    meta: [{ title: `${customerName(customer)} — Rechop` }],
  }))
  .page(({ customer, orderFacets }) => (
    <Page
      parents={[{ label: "Customers", to: "/customers" }]}
      title={customerName(customer)}
    >
      <CustomerHeader customer={customer} />
      <Stats
        items={[
          { label: "Paid Orders", value: formatCount(customer.ordersCount) },
          { label: "Total Spent", value: formatAmounts(customer.totalSpent) },
          {
            label: "Average Order",
            value: formatAmounts(
              customer.totalSpent.map(({ amount, currency, orders }) => ({
                amount: Math.round(amount / orders),
                currency,
              })),
            ),
          },
          {
            label: "Last Order",
            value: customer.lastOrderAt ? formatAgo(customer.lastOrderAt) : "—",
          },
        ]}
      />
      <Await
        fallback={<Skeleton className="h-96 rounded-xl" />}
        resolve={orderFacets}
      >
        {(facets) => (
          <CustomerOrders
            customerId={customer.id}
            total={countOf(facets, PAID_STATUSES)}
            unpaid={countOf(facets, UNPAID_STATUSES)}
          />
        )}
      </Await>
    </Page>
  ));
