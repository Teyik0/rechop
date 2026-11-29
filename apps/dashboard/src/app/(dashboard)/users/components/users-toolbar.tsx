import * as UserModel from "@spice-world/server/modules/users/model";
import { Button } from "@spice-world/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_CONTENT,
  MENU_ITEM,
} from "@spice-world/ui/components/dropdown-menu";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { useNavigate } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { ListFilterIcon } from "lucide-react";

import {
  ActiveFilters,
  FilterGroup,
  MenuCount,
  SearchInput,
  Shortcut,
  SortMenu,
  useQueryState,
} from "../../../../components/filters";
import { formatCount } from "../../../../lib/format";

export const usersQuery = t.Omit(UserModel.getQuery, ["skip", "take"], {
  additionalProperties: false,
});
export type UsersQuery = UnwrapSchema<typeof usersQuery>;

const FILTERS = [
  ["all", "All"],
  ["user", "Customers"],
  ["admin", "Admins"],
  ["banned", "Banned"],
] as const;

const ORDERS = {
  with: "With Paid Orders",
  without: "No Orders",
} satisfies Record<NonNullable<UsersQuery["orders"]>, string>;

const SORTS = {
  createdAt: "Joined",
  lastActiveAt: "Last Active",
  lastOrderAt: "Last Order",
  totalSpent: "Total Spent",
  ordersCount: "Paid Orders",
  name: "Name",
} satisfies Record<NonNullable<UsersQuery["sortBy"]>, string>;

export function UsersToolbar({
  facets,
  query,
}: {
  facets: UserModel.facets;
  query: UsersQuery;
}) {
  const navigate = useNavigate();
  const [current, update] = useQueryState(query, (search) =>
    navigate({ to: "/users", search, replace: true }),
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          aria-label="Search users"
          name="search"
          onSearch={(search) => update({ search })}
          placeholder="Search name or email…"
          value={current.search}
        />
        <ToggleGroup
          aria-label="Filter users"
          className="bg-muted max-w-full overflow-x-auto p-0.5"
          onValueChange={([value]) => {
            const filter = FILTERS.find(([key]) => key === value)?.[0];
            if (filter) {
              update({ filter: filter === "all" ? undefined : filter });
            }
          }}
          spacing={0.5}
          value={[current.filter ?? "all"]}
        >
          {FILTERS.map(([key, text]) => (
            <ToggleGroupItem
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
              key={key}
              value={key}
            >
              {text}
              <span className="text-muted-foreground text-xs tabular-nums">
                {formatCount(facets.filter[key])}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <ListFilterIcon data-icon="inline-start" />
            Orders
            {current.orders ? (
              <span>· {current.orders === "with" ? "With" : "None"}</span>
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent className={MENU_CONTENT}>
            <FilterGroup>
              <DropdownMenuRadioGroup
                onValueChange={(value) =>
                  update({
                    orders:
                      value === "with" || value === "without"
                        ? value
                        : undefined,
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
          </DropdownMenuContent>
        </DropdownMenu>
        <SortMenu
          onChange={update}
          sortBy={current.sortBy ?? "createdAt"}
          sortDir={current.sortDir ?? "desc"}
          sorts={SORTS}
        />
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
                  text: "Joined: Last 30 Days",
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
          {formatCount(facets.filter[current.filter ?? "all"])}
        </span>{" "}
        users
        {facets.joinedLast30Days ? (
          <>
            {" · "}
            <Shortcut
              active={current.joined === "30d"}
              onClick={() =>
                update({ joined: current.joined ? undefined : "30d" })
              }
            >
              {formatCount(facets.joinedLast30Days)} joined in 30 days
            </Shortcut>
          </>
        ) : null}
      </ActiveFilters>
    </div>
  );
}
