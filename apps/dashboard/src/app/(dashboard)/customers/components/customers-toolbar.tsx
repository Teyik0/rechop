import * as CustomerModel from "@rechop/server/modules/customers/model";
import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_CONTENT,
  MENU_ITEM,
} from "@rechop/ui/components/dropdown-menu";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { ListFilterIcon } from "lucide-react";

import type { QueryState } from "../../../../components/filters";
import {
  ActiveFilters,
  FilterGroup,
  MenuCount,
  SearchInput,
  Shortcut,
  SortMenu,
} from "../../../../components/filters";
import { formatCount } from "../../../../lib/format";

export const customersQuery = t.Omit(CustomerModel.getQuery, ["skip", "take"], {
  additionalProperties: false,
});
export type CustomersQuery = UnwrapSchema<typeof customersQuery>;
type Currency = NonNullable<CustomersQuery["currency"]>;

const ORDERS = {
  with: "With Paid Orders",
  without: "No Paid Orders",
} satisfies Record<NonNullable<CustomersQuery["orders"]>, string>;

const SORTS = {
  createdAt: "Customer Since",
  lastOrderAt: "Last Order",
  totalSpent: "Total Spent",
  ordersCount: "Paid Orders",
  name: "Name",
} satisfies Record<NonNullable<CustomersQuery["sortBy"]>, string>;

export interface CustomersState {
  facets: CustomerModel.facets;
  state: QueryState<CustomersQuery>;
}

export const customersCount = (
  facets: CustomerModel.facets,
  { orders, joined }: Pick<CustomersQuery, "joined" | "orders">,
) => {
  if (orders) {
    return facets.orders[orders];
  }
  return joined ? facets.joined : facets.all;
};

export function OrdersFilter({
  facets,
  state: [current, update],
}: CustomersState) {
  return (
    <FilterGroup>
      <DropdownMenuRadioGroup
        onValueChange={(value) =>
          update({
            orders: value === "with" || value === "without" ? value : undefined,
          })
        }
        value={current.orders ?? "any"}
      >
        <DropdownMenuRadioItem className={MENU_ITEM} value="any">
          Any
        </DropdownMenuRadioItem>
        {(["with", "without"] as const).map((orders) => (
          <DropdownMenuRadioItem
            className={MENU_ITEM}
            key={orders}
            value={orders}
          >
            {ORDERS[orders]}
            <MenuCount value={facets.orders[orders]} />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FilterGroup>
  );
}

export function JoinedFilter({
  facets,
  state: [current, update],
}: CustomersState) {
  return (
    <FilterGroup>
      <DropdownMenuRadioGroup
        onValueChange={(value) =>
          update({ joined: value === "30d" ? value : undefined })
        }
        value={current.joined ?? "any"}
      >
        <DropdownMenuRadioItem className={MENU_ITEM} value="any">
          Any Time
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem className={MENU_ITEM} value="30d">
          Last 30 Days
          <MenuCount value={facets.joined} />
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
    </FilterGroup>
  );
}

function CurrencyPicker({
  currencies,
  currency,
  update,
}: {
  currencies: Currency[];
  currency: Currency;
  update: QueryState<CustomersQuery>[1];
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" />}>
        Spent in {currency}
      </DropdownMenuTrigger>
      <DropdownMenuContent className={MENU_CONTENT}>
        <FilterGroup>
          <DropdownMenuRadioGroup
            onValueChange={(value) =>
              update({ currency: currencies.find((code) => code === value) })
            }
            value={currency}
          >
            {currencies.map((code) => (
              <DropdownMenuRadioItem
                className={MENU_ITEM}
                key={code}
                value={code}
              >
                {code}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </FilterGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function CustomersToolbar({
  currencies,
  currency,
  facets,
  state,
}: CustomersState & { currencies: Currency[]; currency?: Currency }) {
  const [current, update] = state;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          aria-label="Search customers"
          name="search"
          onSearch={(search) => update({ search })}
          placeholder="Search name or email…"
          value={current.search}
        />
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <ListFilterIcon data-icon="inline-start" />
            Orders
            {current.orders ? (
              <span>· {current.orders === "with" ? "With" : "None"}</span>
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent className={MENU_CONTENT}>
            <OrdersFilter facets={facets} state={state} />
          </DropdownMenuContent>
        </DropdownMenu>
        <SortMenu
          onChange={update}
          sortBy={current.sortBy ?? "createdAt"}
          sortDir={current.sortDir ?? "desc"}
          sorts={SORTS}
        />
        {currency && currencies.length > 1 ? (
          <CurrencyPicker
            currencies={currencies}
            currency={currency}
            update={update}
          />
        ) : null}
      </div>
      <ActiveFilters
        chips={[
          ...(current.search
            ? [
                {
                  key: "search",
                  text: `Search: “${current.search}”`,
                  onRemove: () => update({ search: undefined }),
                },
              ]
            : []),
          ...(current.orders
            ? [
                {
                  key: "orders",
                  text: `Orders: ${ORDERS[current.orders]}`,
                  onRemove: () => update({ orders: undefined }),
                },
              ]
            : []),
          ...(current.joined
            ? [
                {
                  key: "joined",
                  text: "Customer Since: Last 30 Days",
                  onRemove: () => update({ joined: undefined }),
                },
              ]
            : []),
        ]}
        onClear={() =>
          update({ search: undefined, orders: undefined, joined: undefined })
        }
      >
        <span className="tabular-nums">
          {formatCount(customersCount(facets, current))}
        </span>{" "}
        customers
        {facets.joined ? (
          <>
            {" · "}
            <Shortcut
              active={current.joined === "30d"}
              onClick={() =>
                update({ joined: current.joined ? undefined : "30d" })
              }
            >
              {formatCount(facets.joined)} new in 30 days
            </Shortcut>
          </>
        ) : null}
      </ActiveFilters>
    </div>
  );
}
