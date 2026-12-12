import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@rechop/ui/components/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import { useInfiniteQuery } from "@teyik0/furin/client";
import { Link, useRouter } from "@teyik0/furin/link";

import type { SortOption } from "../../../../components/filters";
import { ColumnHeader } from "../../../../components/filters";
import { LoadMore } from "../../../../components/load-more";
import { ROW_LINK } from "../../../../components/row-link";
import { api } from "../../../../lib/api";
import {
  formatAgo,
  formatAmounts,
  formatCount,
  formatDate,
} from "../../../../lib/format";
import { BannedBadge, RoleBadge, UserAvatar } from "./user-ui";
import type { UsersQuery, UsersState } from "./users-toolbar";
import { JoinedFilter, OrdersFilter, RoleFilter } from "./users-toolbar";

export const PAGE_SIZE = 25;

type UserSort = SortOption<NonNullable<UsersQuery["sortBy"]>>;
const NAME_SORTS: UserSort[] = [
  ["name", "asc", "A → Z"],
  ["name", "desc", "Z → A"],
];
const ORDERS_SORTS: UserSort[] = [
  ["ordersCount", "desc", "Most First"],
  ["ordersCount", "asc", "Fewest First"],
];
const SPENT_SORTS: UserSort[] = [
  ["totalSpent", "desc", "Highest First"],
  ["totalSpent", "asc", "Lowest First"],
];
const ACTIVE_SORTS: UserSort[] = [
  ["lastActiveAt", "desc", "Most Recent"],
  ["lastActiveAt", "asc", "Least Recent"],
];
const JOINED_SORTS: UserSort[] = [
  ["createdAt", "desc", "Newest First"],
  ["createdAt", "asc", "Oldest First"],
];

const Muted = () => <span className="text-muted-foreground">—</span>;

export function UsersTable({
  facets,
  query,
  stale,
  state,
}: UsersState & { query: UsersQuery; stale: boolean }) {
  const [current, update] = state;
  const sorting = {
    sortBy: current.sortBy ?? "createdAt",
    sortDir: current.sortDir ?? "desc",
    onSort: update,
  };
  const { isNavigating } = useRouter();
  const infinite = useInfiniteQuery(
    (index) =>
      api.users.get.live({
        query: { ...query, skip: index * PAGE_SIZE, take: PAGE_SIZE },
      }),
    { next: (last) => last.length === PAGE_SIZE },
  );
  const users = infinite.pages.flat();

  if (users.length === 0 && !infinite.error) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No users found</EmptyTitle>
          <EmptyDescription>
            Try another search, or clear the filters.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div
      aria-busy={isNavigating || stale}
      className="flex flex-col gap-3 transition-opacity aria-busy:opacity-60"
    >
      <div className="bg-card overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">
                <ColumnHeader {...sorting} sorts={NAME_SORTS} title="User" />
              </TableHead>
              <TableHead>
                <ColumnHeader filtered={Boolean(current.filter)} title="Role">
                  <RoleFilter facets={facets} state={state} />
                </ColumnHeader>
              </TableHead>
              <TableHead className="text-right">
                <ColumnHeader
                  align="end"
                  {...sorting}
                  filtered={Boolean(current.orders)}
                  sorts={ORDERS_SORTS}
                  title="Paid Orders"
                >
                  <OrdersFilter facets={facets} state={state} />
                </ColumnHeader>
              </TableHead>
              <TableHead className="text-right">
                <ColumnHeader
                  align="end"
                  {...sorting}
                  sorts={SPENT_SORTS}
                  title="Total Spent"
                />
              </TableHead>
              <TableHead className="hidden md:table-cell">
                <ColumnHeader
                  {...sorting}
                  sorts={ACTIVE_SORTS}
                  title="Last Active"
                />
              </TableHead>
              <TableHead className="hidden pr-4 lg:table-cell">
                <ColumnHeader
                  {...sorting}
                  filtered={Boolean(current.joined)}
                  sorts={JOINED_SORTS}
                  title="Joined"
                >
                  <JoinedFilter facets={facets} state={state} />
                </ColumnHeader>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((user) => (
              <TableRow className="relative" key={user.id}>
                <TableCell className="max-w-0 min-w-64 py-2.5 pl-4">
                  <div className="flex items-center gap-3">
                    <UserAvatar user={user} />
                    <div className="grid min-w-0">
                      <span className="flex min-w-0 items-center gap-2">
                        <Link
                          className={`truncate font-medium ${ROW_LINK}`}
                          params={{ id: user.id }}
                          to="/users/:id"
                        >
                          {user.name || user.email}
                        </Link>
                        {user.banned ? <BannedBadge /> : null}
                      </span>
                      <span className="text-muted-foreground truncate text-xs">
                        {user.email}
                        {user.emailVerified ? null : (
                          <span className="text-warning"> · Unverified</span>
                        )}
                      </span>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <RoleBadge role={user.role} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {user.ordersCount ? formatCount(user.ordersCount) : <Muted />}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {user.totalSpent.length ? (
                    formatAmounts(user.totalSpent)
                  ) : (
                    <Muted />
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground hidden text-sm md:table-cell">
                  {user.lastActiveAt ? (
                    <time
                      dateTime={new Date(user.lastActiveAt).toISOString()}
                      suppressHydrationWarning
                    >
                      {formatAgo(user.lastActiveAt)}
                    </time>
                  ) : (
                    <Muted />
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground hidden pr-4 text-sm tabular-nums lg:table-cell">
                  <time
                    dateTime={new Date(user.createdAt).toISOString()}
                    suppressHydrationWarning
                  >
                    {formatDate(user.createdAt)}
                  </time>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <LoadMore
        {...infinite}
        loaded={users.length}
        total={facets.filter[query.filter ?? "all"]}
      />
    </div>
  );
}
