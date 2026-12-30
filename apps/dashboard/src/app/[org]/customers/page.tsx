import type * as CustomerModel from "@rechop/server/modules/customers/model";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";
import type { ComponentProps } from "react";

import { useQueryState } from "../../../components/filters";
import { useNavigate } from "../../../components/link";
import { Page } from "../../../components/page";
import { ListSkeleton } from "../../../components/skeletons";
import { Stats } from "../../../components/stats";
import { api } from "../../../lib/api";
import { formatCount, formatPercent } from "../../../lib/format";
import { organizationSlug } from "../../../lib/organization";
import { m } from "../../../paraglide/messages";
import { CustomersTable, PAGE_SIZE } from "./components/customers-table";
import type { CustomersQuery } from "./components/customers-toolbar";
import {
  customersQuery,
  CustomersToolbar,
} from "./components/customers-toolbar";

export const route = defineRoute("/$org/customers/")
  .config({
    mode: "ssr",
    params: t.Object({ org: organizationSlug }),
    query: customersQuery,
  })
  .loader(({ headers: { cookie }, query }) => {
    const list = (async () => {
      const { data: stores, error } = await api.stores.get({
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      const currencies = [
        ...new Set([
          ...stores.map((store) => store.currency),
          ...(query.currency ? [query.currency] : []),
        ]),
      ];
      const currency =
        query.sortBy === "totalSpent"
          ? (query.currency ?? currencies[0])
          : undefined;
      const listed = {
        ...query,
        sortBy:
          currency || query.sortBy !== "totalSpent" ? query.sortBy : undefined,
        currency,
      };
      const filtered = Boolean(listed.orders || listed.joined);
      const [customers, facets, overall] = await Promise.all([
        api.customers.get.live({
          query: { ...listed, skip: 0, take: PAGE_SIZE },
          headers: { cookie },
        }),
        api.customers.facets.get({
          query: {
            search: listed.search,
            orders: listed.orders,
            joined: listed.joined,
          },
          headers: { cookie },
        }),
        filtered
          ? api.customers.facets.get({
              query: { search: listed.search },
              headers: { cookie },
            })
          : undefined,
      ]);
      if (customers.error) {
        throw customers.error;
      }
      if (facets.error) {
        throw facets.error;
      }
      if (overall?.error) {
        throw overall.error;
      }
      return {
        currencies,
        facets: facets.data,
        listed,
        stats: overall?.data ?? facets.data,
      };
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: `${m.common_nav_customers()} — Rechop` }] }))
  .page(({ list, query }) => (
    <Page title={m.common_nav_customers()}>
      <Customers list={list} query={query} />
    </Page>
  ));

function Customers({
  list,
  query,
}: {
  list: Promise<{
    currencies: NonNullable<CustomersQuery["currency"]>[];
    facets: CustomerModel.facets;
    listed: CustomersQuery;
    stats: CustomerModel.facets;
  }>;
  query: CustomersQuery;
}) {
  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({ to: "/customers", search, replace: true }),
  );
  return (
    <Await fallback={<ListSkeleton />} resolve={list}>
      {({ currencies, facets, listed, stats }, stale) => (
        <>
          <Stats items={statsOf(stats)} />
          <CustomersToolbar
            currencies={currencies}
            currency={listed.currency}
            facets={facets}
            state={state}
          />
          <CustomersTable
            facets={facets}
            query={listed}
            stale={stale}
            state={state}
          />
        </>
      )}
    </Await>
  );
}

function statsOf(
  facets: CustomerModel.facets,
): ComponentProps<typeof Stats>["items"] {
  return [
    {
      label: m.common_nav_customers(),
      value: formatCount(facets.all),
      hint: m.customers_joined_30({ count: formatCount(facets.joined) }),
    },
    {
      label: m.customers_with_paid(),
      value: formatCount(facets.orders.with),
      hint: facets.all
        ? formatPercent(facets.orders.with / facets.all)
        : undefined,
    },
    {
      label: m.customers_no_paid_yet(),
      value: formatCount(facets.orders.without),
    },
  ];
}
