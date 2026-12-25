import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";

import { useQueryState } from "../../../components/filters";
import { TableSkeleton } from "../../../components/skeletons";
import { api } from "../../../lib/api";
import { PlatformPage } from "../components/platform-page";
import { UsersTable } from "./components/users-table";
import type { UsersQuery } from "./components/users-toolbar";
import { matching, usersQuery, UsersToolbar } from "./components/users-toolbar";

export const route = defineRoute("/platform/users/")
  .config({ mode: "ssr", query: usersQuery })
  .loader(({ headers: { cookie } }) => {
    const users = (async () => {
      const { data, error } = await api.platform.users.get({
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    return defer({ users });
  })
  .head(() => ({ meta: [{ title: "Users — Rechop Platform" }] }))
  .page(({ query, users }) => (
    <PlatformPage section="Users">
      <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
      <Await fallback={<TableSkeleton />} resolve={users}>
        {(all) => <Users query={query} users={all} />}
      </Await>
    </PlatformPage>
  ));

function Users({
  query,
  users,
}: {
  query: UsersQuery;
  users: PlatformModel.user[];
}) {
  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({ to: "/platform/users", search, replace: true }),
  );
  const [current] = state;
  return (
    <>
      <UsersToolbar state={state} users={users} />
      <UsersTable users={matching(users, current)} />
    </>
  );
}
