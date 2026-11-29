import type * as UserModel from "@spice-world/server/modules/users/model";
import { defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";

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
  .loader(async ({ headers: { cookie }, query }) => {
    const [users, facets] = await Promise.all([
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
    if (facets.error) {
      throw facets.error;
    }
    return { facets: facets.data };
  })
  .head(() => ({ meta: [{ title: "Users — Spice World" }] }))
  .page(({ facets, query }) => (
    <Page title="Users">
      <Stats
        items={[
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
        ]}
      />
      <Users facets={facets} query={query} />
    </Page>
  ));

function Users({
  facets,
  query,
}: {
  facets: UserModel.facets;
  query: UsersQuery;
}) {
  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({ to: "/users", search, replace: true }),
  );
  return (
    <>
      <UsersToolbar facets={facets} state={state} />
      <UsersTable facets={facets} query={query} state={state} />
    </>
  );
}
