import type * as UserModel from "@spice-world/server/modules/users/model";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@spice-world/ui/components/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@spice-world/ui/components/table";
import { useInfiniteQuery } from "@teyik0/furin/client";
import { Link, useRouter } from "@teyik0/furin/link";

import { LoadMore } from "../../../../components/load-more";
import { api } from "../../../../lib/api";
import {
  formatAgo,
  formatCount,
  formatDate,
  formatPrice,
} from "../../../../lib/format";
import { BannedBadge, RoleBadge, UserAvatar } from "./user-ui";
import type { UsersQuery } from "./users-toolbar";

export const PAGE_SIZE = 25;

const Muted = () => <span className="text-muted-foreground">—</span>;

export function UsersTable({
  facets,
  query,
}: {
  facets: UserModel.facets;
  query: UsersQuery;
}) {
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
      aria-busy={isNavigating}
      className="flex flex-col gap-3 transition-opacity aria-busy:opacity-60"
    >
      <div className="bg-card overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead className="text-right">Paid Orders</TableHead>
              <TableHead className="text-right">Total Spent</TableHead>
              <TableHead className="hidden md:table-cell">
                Last Active
              </TableHead>
              <TableHead className="hidden pr-4 lg:table-cell">
                Joined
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
                          className="truncate font-medium after:absolute after:inset-0 hover:underline focus-visible:underline focus-visible:outline-none"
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
                  {user.totalSpent ? formatPrice(user.totalSpent) : <Muted />}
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
