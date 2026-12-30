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
  formatAverages,
  formatCount,
} from "../../../../lib/format";
import { organizationSlug } from "../../../../lib/organization";
import { m } from "../../../../paraglide/messages";
import { countOf } from "../../orders/components/order-status";
import { PAID_STATUSES, UNPAID_STATUSES } from "../../orders/constants";
import { CustomerHeader } from "../components/customer-header";
import { CustomerOrders } from "../components/customer-orders";
import { ForgetCustomer } from "../components/forget-customer";

export const route = defineRoute("/$org/customers/$id/")
  .config({
    mode: "ssr",
    params: t.Object({ org: organizationSlug, id: t.String() }),
  })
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
    const teamRequest = api.organization.team.get({ headers: { cookie } });
    const { data: customer, error } = await api
      .customers({ id: params.id })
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
    const team = await teamRequest;
    if (team.error) {
      throw team.error;
    }
    return defer({
      customer,
      isOwner: team.data.me.role === "owner",
      orderFacets,
    });
  })
  .head(({ customer }) => ({
    meta: [{ title: `${customerName(customer)} — Rechop` }],
  }))
  .page(({ customer, isOwner, orderFacets }) => (
    <Page
      parents={[{ label: m.common_nav_customers(), to: "/customers" }]}
      title={customerName(customer)}
    >
      <CustomerHeader customer={customer} />
      <Stats
        items={[
          {
            label: m.customers_paid_orders(),
            value: formatCount(customer.ordersCount),
          },
          {
            label: m.customers_total_spent(),
            value: formatAmounts(customer.totalSpent),
          },
          {
            label: m.customers_average_order(),
            value: formatAverages(customer.totalSpent),
          },
          {
            label: m.customers_last_order(),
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
      <ForgetCustomer customer={customer} isOwner={isOwner} />
    </Page>
  ));
