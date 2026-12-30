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

import type { QueryState } from "../../../../../components/filters";
import {
  ActiveFilters,
  FilterGroup,
  MenuCount,
  SearchInput,
  Shortcut,
  SortMenu,
} from "../../../../../components/filters";
import { plural } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";

export const customersQuery = t.Omit(CustomerModel.getQuery, ["skip", "take"], {
  additionalProperties: false,
});
export type CustomersQuery = UnwrapSchema<typeof customersQuery>;
type Currency = NonNullable<CustomersQuery["currency"]>;

const ORDERS = {
  with: m.customers_with_paid,
  without: m.customers_without_paid,
} satisfies Record<NonNullable<CustomersQuery["orders"]>, () => string>;

const sorts = () =>
  ({
    createdAt: m.customers_since(),
    lastOrderAt: m.customers_last_order(),
    totalSpent: m.customers_total_spent(),
    ordersCount: m.customers_paid_orders(),
    name: m.customers_name(),
  }) satisfies Record<NonNullable<CustomersQuery["sortBy"]>, string>;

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
          {m.customers_any()}
        </DropdownMenuRadioItem>
        {(["with", "without"] as const).map((orders) => (
          <DropdownMenuRadioItem
            className={MENU_ITEM}
            key={orders}
            value={orders}
          >
            {ORDERS[orders]()}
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
          {m.common_any_time()}
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem className={MENU_ITEM} value="30d">
          {m.common_last_30_days()}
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
        {m.customers_spent_in({ currency })}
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
          aria-label={m.customers_search()}
          name="search"
          onSearch={(search) => update({ search })}
          placeholder={m.customers_search_placeholder()}
          value={current.search}
        />
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <ListFilterIcon data-icon="inline-start" />
            {m.common_nav_orders()}
            {current.orders ? (
              <span>
                ·{" "}
                {current.orders === "with"
                  ? m.customers_with()
                  : m.customers_none()}
              </span>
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
          sorts={sorts()}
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
                  text: m.common_search_chip({ text: current.search }),
                  onRemove: () => update({ search: undefined }),
                },
              ]
            : []),
          ...(current.orders
            ? [
                {
                  key: "orders",
                  text: m.customers_chip_orders({
                    orders: ORDERS[current.orders](),
                  }),
                  onRemove: () => update({ orders: undefined }),
                },
              ]
            : []),
          ...(current.joined
            ? [
                {
                  key: "joined",
                  text: m.customers_chip_since({
                    period: m.common_last_30_days(),
                  }),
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
          {m.customers_count(plural(customersCount(facets, current)))}
        </span>
        {facets.joined ? (
          <>
            {" · "}
            <Shortcut
              active={current.joined === "30d"}
              onClick={() =>
                update({ joined: current.joined ? undefined : "30d" })
              }
            >
              {m.customers_new_30(plural(facets.joined))}
            </Shortcut>
          </>
        ) : null}
      </ActiveFilters>
    </div>
  );
}
