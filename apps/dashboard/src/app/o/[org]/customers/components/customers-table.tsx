import { Badge } from "@rechop/ui/components/badge";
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
import { useRouter } from "@teyik0/furin/link";

import type { SortOption } from "../../../../../components/filters";
import { ColumnHeader } from "../../../../../components/filters";
import { Link } from "../../../../../components/link";
import { LoadMore } from "../../../../../components/load-more";
import { ROW_LINK } from "../../../../../components/row-link";
import { UserAvatar } from "../../../../../components/user-avatar";
import { api } from "../../../../../lib/api";
import {
  customerName,
  formatAgo,
  formatAmounts,
  formatCount,
  formatDate,
} from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import type { CustomersQuery, CustomersState } from "./customers-toolbar";
import {
  customersCount,
  JoinedFilter,
  OrdersFilter,
} from "./customers-toolbar";

export const PAGE_SIZE = 25;

type CustomerSort = SortOption<NonNullable<CustomersQuery["sortBy"]>>;
const nameSorts = (): CustomerSort[] => [
  ["name", "asc", "A → Z"],
  ["name", "desc", "Z → A"],
];
const ordersSorts = (): CustomerSort[] => [
  ["ordersCount", "desc", m.common_sort_most()],
  ["ordersCount", "asc", m.common_sort_fewest()],
];
const spentSorts = (): CustomerSort[] => [
  ["totalSpent", "desc", m.common_sort_highest()],
  ["totalSpent", "asc", m.common_sort_lowest()],
];
const lastOrderSorts = (): CustomerSort[] => [
  ["lastOrderAt", "desc", m.customers_sort_recent()],
  ["lastOrderAt", "asc", m.customers_sort_not_recent()],
];
const joinedSorts = (): CustomerSort[] => [
  ["createdAt", "desc", m.common_sort_newest()],
  ["createdAt", "asc", m.common_sort_oldest()],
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
          <EmptyTitle>{m.customers_none_found()}</EmptyTitle>
          <EmptyDescription>{m.common_no_match()}</EmptyDescription>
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
                  sorts={nameSorts()}
                  title={m.orders_column_customer()}
                />
              </TableHead>
              <TableHead className="text-right">
                <ColumnHeader
                  align="end"
                  {...sorting}
                  filtered={Boolean(current.orders)}
                  sorts={ordersSorts()}
                  title={m.customers_paid_orders()}
                >
                  <OrdersFilter facets={facets} state={state} />
                </ColumnHeader>
              </TableHead>
              <TableHead className="text-right">
                <ColumnHeader
                  align="end"
                  {...sorting}
                  sorts={spentSorts()}
                  title={m.customers_total_spent()}
                />
              </TableHead>
              <TableHead className="hidden md:table-cell">
                <ColumnHeader
                  {...sorting}
                  sorts={lastOrderSorts()}
                  title={m.customers_last_order()}
                />
              </TableHead>
              <TableHead className="hidden pr-4 lg:table-cell">
                <ColumnHeader
                  {...sorting}
                  filtered={Boolean(current.joined)}
                  sorts={joinedSorts()}
                  title={m.customers_since()}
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
                    <UserAvatar user={{ ...customer, image: null }} />
                    <div className="grid min-w-0">
                      <div className="flex min-w-0 items-center gap-2">
                        <Link
                          className={`truncate font-medium ${ROW_LINK}`}
                          params={{ id: customer.id }}
                          to="/customers/:id"
                        >
                          {customerName(customer)}
                        </Link>
                        {customer.account ? (
                          <Badge className="shrink-0" variant="secondary">
                            {m.customers_account()}
                          </Badge>
                        ) : null}
                      </div>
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
