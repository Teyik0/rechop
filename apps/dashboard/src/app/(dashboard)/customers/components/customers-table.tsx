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
import { UserAvatar } from "../../../../components/user-avatar";
import { api } from "../../../../lib/api";
import {
  customerName,
  formatAgo,
  formatAmounts,
  formatCount,
  formatDate,
} from "../../../../lib/format";
import type { CustomersQuery, CustomersState } from "./customers-toolbar";
import {
  customersCount,
  JoinedFilter,
  OrdersFilter,
} from "./customers-toolbar";

export const PAGE_SIZE = 25;

type CustomerSort = SortOption<NonNullable<CustomersQuery["sortBy"]>>;
const NAME_SORTS: CustomerSort[] = [
  ["name", "asc", "A → Z"],
  ["name", "desc", "Z → A"],
];
const ORDERS_SORTS: CustomerSort[] = [
  ["ordersCount", "desc", "Most First"],
  ["ordersCount", "asc", "Fewest First"],
];
const SPENT_SORTS: CustomerSort[] = [
  ["totalSpent", "desc", "Highest First"],
  ["totalSpent", "asc", "Lowest First"],
];
const LAST_ORDER_SORTS: CustomerSort[] = [
  ["lastOrderAt", "desc", "Most Recent"],
  ["lastOrderAt", "asc", "Least Recent"],
];
const JOINED_SORTS: CustomerSort[] = [
  ["createdAt", "desc", "Newest First"],
  ["createdAt", "asc", "Oldest First"],
];

const Muted = () => <span className="text-muted-foreground">—</span>;

export function CustomersTable({
  facets,
  query,
  stale,
  state,
}: CustomersState & { query: CustomersQuery; stale: boolean }) {
  const [current, update] = state;
  const sorting = {
    sortBy: current.sortBy ?? "createdAt",
    sortDir: current.sortDir ?? "desc",
    onSort: update,
  };
  const { isNavigating } = useRouter();
  const infinite = useInfiniteQuery(
    (index) =>
      api.customers.get.live({
        query: { ...query, skip: index * PAGE_SIZE, take: PAGE_SIZE },
      }),
    { next: (last) => last.length === PAGE_SIZE },
  );
  const customers = infinite.pages.flat();

  if (customers.length === 0 && !infinite.error) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No customers found</EmptyTitle>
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
                <ColumnHeader
                  {...sorting}
                  sorts={NAME_SORTS}
                  title="Customer"
                />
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
                  sorts={LAST_ORDER_SORTS}
                  title="Last Order"
                />
              </TableHead>
              <TableHead className="hidden pr-4 lg:table-cell">
                <ColumnHeader
                  {...sorting}
                  filtered={Boolean(current.joined)}
                  sorts={JOINED_SORTS}
                  title="Customer Since"
                >
                  <JoinedFilter facets={facets} state={state} />
                </ColumnHeader>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {customers.map((customer) => (
              <TableRow className="relative" key={customer.id}>
                <TableCell className="max-w-0 min-w-64 py-2.5 pl-4">
                  <div className="flex items-center gap-3">
                    <UserAvatar user={customer} />
                    <div className="grid min-w-0">
                      <Link
                        className={`truncate font-medium ${ROW_LINK}`}
                        params={{ id: customer.id }}
                        to="/customers/:id"
                      >
                        {customerName(customer)}
                      </Link>
                      {customer.name !== "" && customer.email ? (
                        <span className="text-muted-foreground truncate text-xs">
                          {customer.email}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {customer.ordersCount ? (
                    formatCount(customer.ordersCount)
                  ) : (
                    <Muted />
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {customer.totalSpent.length ? (
                    formatAmounts(customer.totalSpent)
                  ) : (
                    <Muted />
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground hidden text-sm md:table-cell">
                  {customer.lastOrderAt ? (
                    <time
                      dateTime={new Date(customer.lastOrderAt).toISOString()}
                      suppressHydrationWarning
                    >
                      {formatAgo(customer.lastOrderAt)}
                    </time>
                  ) : (
                    <Muted />
                  )}
                </TableCell>
                <TableCell className="text-muted-foreground hidden pr-4 text-sm tabular-nums lg:table-cell">
                  <time
                    dateTime={new Date(customer.createdAt).toISOString()}
                    suppressHydrationWarning
                  >
                    {formatDate(customer.createdAt)}
                  </time>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <LoadMore
        {...infinite}
        loaded={customers.length}
        total={customersCount(facets, query)}
      />
    </div>
  );
}
