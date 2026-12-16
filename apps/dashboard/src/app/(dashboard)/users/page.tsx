import type * as UserModel from "@rechop/server/modules/users/model";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";
import type { ComponentProps } from "react";

import { useQueryState } from "../../../components/filters";
import { Page } from "../../../components/page";
import { ListSkeleton } from "../../../components/skeletons";
import { Stats } from "../../../components/stats";
import { api } from "../../../lib/api";
import { formatCount } from "../../../lib/format";
import { PAGE_SIZE, UsersTable } from "./components/users-table";
import type { UsersQuery } from "./components/users-toolbar";
import { usersQuery, UsersToolbar } from "./components/users-toolbar";

export const route = defineRoute("/(dashboard)/users/")
  .config({ mode: "ssr", query: usersQuery })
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
      const [users, facets] = await Promise.all([
        api.users.get.live({
          query: { ...listed, skip: 0, take: PAGE_SIZE },
          headers: { cookie },
        }),
        api.users.facets.get({
          query: {
            search: listed.search,
            filter: listed.filter,
            orders: listed.orders,
            joined: listed.joined,
          },
          headers: { cookie },
        }),
      ]);
      if (users.error) {
        throw users.error;
      }
      if (facets.error) {
        throw facets.error;
      }
      return { currencies, facets: facets.data, listed };
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: "Users — Rechop" }] }))
  .page(({ list, query }) => (
    <Page title="Users">
      <Users list={list} query={query} />
    </Page>
  ));

function Users({
  list,
  query,
}: {
  list: Promise<{
    currencies: NonNullable<UsersQuery["currency"]>[];
    facets: UserModel.facets;
    listed: UsersQuery;
  }>;
  query: UsersQuery;
}) {
  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({ to: "/users", search, replace: true }),
  );
  return (
    <Await fallback={<ListSkeleton />} resolve={list}>
      {({ currencies, facets, listed }, stale) => (
        <>
          <Stats items={statsOf(facets)} />
          <UsersToolbar
            currencies={currencies}
            currency={listed.currency}
            facets={facets}
            state={state}
          />
          <UsersTable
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
  facets: UserModel.facets,
): ComponentProps<typeof Stats>["items"] {
  return [
    {
      label: "Accounts",
      value: formatCount(facets.all),
      hint: `+${formatCount(facets.joinedLast30Days)} in 30 days`,
    },
    {
      label: "Customers with Orders",
      value: formatCount(facets.withOrders),
      hint: facets.all
        ? `${Math.round((facets.withOrders / facets.all) * 100)}%`
        : undefined,
    },
    { label: "Admins", value: formatCount(facets.admin) },
    { label: "Banned", value: formatCount(facets.banned) },
  ];
}
