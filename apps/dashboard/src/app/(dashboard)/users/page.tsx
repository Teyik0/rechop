import type * as UserModel from "@spice-world/server/modules/users/model";
import { defer, defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";
import type { ComponentProps } from "react";

import { Deferred, ListSkeleton } from "../../../components/deferred";
import { useQueryState } from "../../../components/filters";
import { Page } from "../../../components/page";
import { Stats } from "../../../components/stats";
import { api } from "../../../lib/api";
import { formatCount } from "../../../lib/format";
import { PAGE_SIZE, UsersTable } from "./components/users-table";
import type { UsersQuery } from "./components/users-toolbar";
import { usersQuery, UsersToolbar } from "./components/users-toolbar";

export const route = defineRoute("/(dashboard)/users/")
  .config({ mode: "ssr", query: usersQuery })
  .loader(({ headers: { cookie }, query }) => {
    const facets = (async () => {
      const [users, counts] = await Promise.all([
        api.users.get.live({
          query: { ...query, skip: 0, take: PAGE_SIZE },
          headers: { cookie },
        }),
        api.users.facets.get({
          query: {
            search: query.search,
            filter: query.filter,
            orders: query.orders,
            joined: query.joined,
          },
          headers: { cookie },
        }),
      ]);
      if (users.error) {
        throw users.error;
      }
      if (counts.error) {
        throw counts.error;
      }
      return counts.data;
    })();
    return defer({ facets });
  })
  .head(() => ({ meta: [{ title: "Users — Spice World" }] }))
  .page(({ facets, query }) => (
    <Page title="Users">
      <Users facets={facets} query={query} />
    </Page>
  ));

function Users({
  facets,
  query,
}: {
  facets: Promise<UserModel.facets>;
  query: UsersQuery;
}) {
  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({ to: "/users", search, replace: true }),
  );
  return (
    <Deferred fallback={<ListSkeleton />} resolve={facets}>
      {(loaded) => (
        <>
          <Stats items={statsOf(loaded)} />
          <UsersToolbar facets={loaded} state={state} />
          <UsersTable facets={loaded} query={query} state={state} />
        </>
      )}
    </Deferred>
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
