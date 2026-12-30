import type * as ProductModel from "@rechop/server/modules/products/model";
import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_CONTENT,
  MENU_ITEM,
} from "@rechop/ui/components/dropdown-menu";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@rechop/ui/components/toggle-group";
import { ChevronDownIcon, PlusIcon, StoreIcon } from "lucide-react";
import { useState } from "react";

import {
  ActiveFilters,
  FilterGroup,
  SearchInput,
  Shortcut,
} from "../../../../../components/filters";
import { Link } from "../../../../../components/link";
import { formatCount, plural } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import type { ListedCategory } from "./category-order";
import { CategoryOrderDialog } from "./category-order";
import type { ProductsQuery } from "./products-query";
import { STATUS, useProductsQuery } from "./products-query";

const KINDS = [
  ["ALL", m.common_all, undefined],
  ["SINGLE", m.common_nav_products, "SINGLE"],
  ["BUNDLE", m.products_packs, "BUNDLE"],
] as const;

const STOCK_LABELS = {
  low: m.common_low,
  out: m.common_out_of_stock,
  untracked: m.products_untracked,
} satisfies Record<NonNullable<ProductsQuery["stock"]>, () => string>;

function StorePicker({
  store,
  stores,
}: {
  store: { id: string; name: string };
  stores: { id: string; name: string }[];
}) {
  const [, update] = useProductsQuery();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" />}>
        <StoreIcon data-icon="inline-start" />
        {m.products_prices_in({ store: store.name })}
      </DropdownMenuTrigger>
      <DropdownMenuContent className={MENU_CONTENT}>
        <FilterGroup>
          <DropdownMenuRadioGroup
            onValueChange={(storeId) => update({ storeId })}
            value={store.id}
          >
            {stores.map(({ id, name }) => (
              <DropdownMenuRadioItem className={MENU_ITEM} key={id} value={id}>
                {name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </FilterGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ProductsToolbar({
  categories,
  facets,
  stalled,
  store,
  stores,
}: {
  categories: ListedCategory[];
  facets: ProductModel.facets | undefined;
  stalled: boolean;
  store?: { id: string; name: string };
  stores: { id: string; name: string }[];
}) {
  const [query, update] = useProductsQuery();
  const [ordering, setOrdering] = useState(false);
  const assorted = store && query.assortment;
  const alerts = [
    ["low", m.products_low_count, "text-warning"],
    ["out", m.products_out_count, "text-destructive"],
  ] as const;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          aria-label={m.products_search()}
          className="sm:w-64"
          name="search"
          onSearch={(name) => update({ name })}
          placeholder={m.products_search_placeholder()}
          value={query.name}
        />
        <ToggleGroup
          aria-label={m.products_kind()}
          className="bg-muted p-0.5"
          onValueChange={([value]) => {
            if (value) {
              update({ kind: KINDS.find(([kind]) => kind === value)?.[2] });
            }
          }}
          spacing={0.5}
          value={[query.kind ?? "ALL"]}
        >
          {KINDS.map(([kind, text]) => (
            <ToggleGroupItem
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
              key={kind}
              value={kind}
            >
              {" "}
              {text()}
              <span className="text-muted-foreground text-xs tabular-nums">
                {facets ? formatCount(facets.kind[kind]) : null}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {store && stores.length > 1 ? (
          <StorePicker store={store} stores={stores} />
        ) : null}
        <div className="ml-auto flex">
          <Button
            className="rounded-r-none"
            nativeButton={false}
            render={<Link to="/products/new" />}
          >
            <PlusIcon data-icon="inline-start" />
            {m.products_new()}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  aria-label={m.products_more_actions()}
                  className="border-primary-foreground/25 rounded-l-none border-l"
                  size="icon"
                />
              }
            >
              <ChevronDownIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem
                className="grid gap-0.5"
                render={<Link search={{ kind: "BUNDLE" }} to="/products/new" />}
              >
                <span className="font-medium">{m.products_new_pack()}</span>
                <span className="text-muted-foreground text-xs">
                  {m.products_new_pack_hint()}
                </span>
              </DropdownMenuItem>
              {categories.length > 1 ? (
                <DropdownMenuItem
                  className="grid gap-0.5"
                  onClick={() => setOrdering(true)}
                >
                  <span className="font-medium">{m.products_reorder()}</span>
                  <span className="text-muted-foreground text-xs">
                    {m.products_reorder_hint()}
                  </span>
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          <CategoryOrderDialog
            categories={categories}
            onClose={() => setOrdering(false)}
            open={ordering}
          />
        </div>
      </div>

      <ActiveFilters
        chips={[
          ...(query.name
            ? [
                {
                  key: "name",
                  text: m.common_search_chip({ text: query.name }),
                  onRemove: () => update({ name: undefined }),
                },
              ]
            : []),
          ...(query.status
            ? [
                {
                  key: "status",
                  text: m.products_chip_status({
                    status: STATUS[query.status](),
                  }),
                  onRemove: () => update({ status: undefined }),
                },
              ]
            : []),
          ...(query.categories ?? []).map((category) => ({
            key: category,
            text: m.products_chip_category({
              category:
                categories.find(({ id }) => id === category)?.name ?? category,
            }),
            onRemove: () => {
              const next = query.categories?.filter((c) => c !== category);
              update({ categories: next?.length ? next : undefined });
            },
          })),
          ...(query.stock
            ? [
                {
                  key: "stock",
                  text: m.products_chip_stock({
                    stock: STOCK_LABELS[query.stock](),
                  }),
                  onRemove: () => update({ stock: undefined }),
                },
              ]
            : []),
          ...(assorted
            ? [
                {
                  key: "assortment",
                  text: (assorted === "in"
                    ? m.products_in_named
                    : m.products_out_named)({ store: store.name }),
                  onRemove: () => update({ assortment: undefined }),
                },
              ]
            : []),
        ]}
        onClear={() =>
          update({
            name: undefined,
            kind: undefined,
            status: undefined,
            categories: undefined,
            stock: undefined,
            assortment: undefined,
          })
        }
      >
        {facets ? (
          <>
            <span className="tabular-nums">
              {m.products_count(plural(facets.status[query.status ?? "ALL"]))}
            </span>
            {facets.preparing ? (
              <span role="status">
                {" · "}
                {stalled ? m.products_recount_stalled() : m.products_recount()}
              </span>
            ) : null}
            {alerts.map(([stock, text, tone]) =>
              facets.stock[stock].count && !facets.preparing ? (
                <span key={stock}>
                  {" · "}
                  <Shortcut
                    active={query.stock === stock}
                    className={tone}
                    onClick={() =>
                      update({
                        stock: query.stock === stock ? undefined : stock,
                      })
                    }
                  >
                    {text({ shown: formatCount(facets.stock[stock]) })}
                  </Shortcut>
                </span>
              ) : null,
            )}
          </>
        ) : (
          m.common_nav_products()
        )}
      </ActiveFilters>
    </div>
  );
}
