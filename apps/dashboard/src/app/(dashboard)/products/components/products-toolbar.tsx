import type * as ProductModel from "@spice-world/server/modules/products/model";
import { Button } from "@spice-world/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  MENU_CONTENT,
  MENU_ITEM,
} from "@spice-world/ui/components/dropdown-menu";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { Link } from "@teyik0/furin/link";
import {
  ChevronDownIcon,
  ListFilterIcon,
  PackageIcon,
  PlusIcon,
} from "lucide-react";

import {
  ActiveFilters,
  FilterGroup,
  MenuCount,
  SearchInput,
  Shortcut,
  SortMenu,
} from "../../../../components/filters";
import { formatCount, label } from "../../../../lib/format";
import type { ProductsQuery } from "./products-query";
import { STATUSES, usePrefetchQuery, useProductsQuery } from "./products-query";

const SORTS = {
  name: "Name",
  createdAt: "Created",
  updatedAt: "Updated",
  priceMin: "Lowest Price",
  priceMax: "Highest Price",
  stock: "Stock",
  level: "Stock Level",
} satisfies Record<NonNullable<ProductsQuery["sortBy"]>, string>;

const KINDS = [
  ["ALL", "All", undefined],
  ["SINGLE", "Products", "SINGLE"],
  ["BUNDLE", "Packs", "BUNDLE"],
] as const;

const STOCK_LABELS = { low: "Low", out: "Out of Stock" } as const;
const PACK_ONLY_LABELS = {
  some: "Has Pack-Only Variants",
  unsold: "Not for Sale",
} as const satisfies Record<NonNullable<ProductsQuery["bundleOnly"]>, string>;

export function CategoryFilter({
  categories,
  counts,
}: {
  categories: { id: string; name: string }[];
  counts: ProductModel.facets["category"];
}) {
  const [query, update] = useProductsQuery();
  const picked = new Set(query.categories);
  return (
    <FilterGroup>
      {categories.map(({ id, name }) => (
        <DropdownMenuCheckboxItem
          checked={picked.has(id)}
          className={MENU_ITEM}
          key={id}
          onCheckedChange={(checked) => {
            const next = new Set(picked);
            if (checked) {
              next.add(id);
            } else {
              next.delete(id);
            }
            update({ categories: next.size ? [...next] : undefined });
          }}
        >
          {name}
          <MenuCount value={counts[id] ?? 0} />
        </DropdownMenuCheckboxItem>
      ))}
      {picked.size ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className={MENU_ITEM}
            onClick={() => update({ categories: undefined })}
          >
            Clear categories
          </DropdownMenuItem>
        </>
      ) : null}
    </FilterGroup>
  );
}

export function ProductsToolbar({
  categories,
  facets,
}: {
  categories: { id: string; name: string }[];
  facets: ProductModel.facets;
}) {
  const [query, update] = useProductsQuery();
  const prefetch = usePrefetchQuery(query);
  const prefetchStatus = (status: string) =>
    prefetch({ status: STATUSES.find((s) => s === status) });
  const alerts = [
    ["low", `${formatCount(facets.stock.low)} low on stock`, "text-warning"],
    [
      "out",
      `${formatCount(facets.stock.out)} out of stock`,
      "text-destructive",
    ],
  ] as const;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          aria-label="Search products"
          className="sm:w-64"
          name="search"
          onSearch={(name) => update({ name })}
          placeholder="Search products…"
          value={query.name}
        />
        <ToggleGroup
          aria-label="Kind"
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
              {text}
              <span className="text-muted-foreground text-xs tabular-nums">
                {formatCount(facets.kind[kind])}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ToggleGroup
          aria-label="Status"
          className="bg-muted p-0.5"
          onValueChange={([value]) => {
            if (!value) {
              return;
            }
            update({ status: STATUSES.find((s) => s === value) });
          }}
          spacing={0.5}
          value={[query.status ?? "ALL"]}
        >
          {(["ALL", ...STATUSES] as const).map((status) => (
            <ToggleGroupItem
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
              key={status}
              onFocus={() => prefetchStatus(status)}
              onPointerEnter={() => prefetchStatus(status)}
              value={status}
            >
              {label(status)}
              <span className="text-muted-foreground text-xs tabular-nums">
                {formatCount(facets.status[status])}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <ListFilterIcon data-icon="inline-start" />
            Category
            {query.categories ? (
              <span className="tabular-nums">· {query.categories.length}</span>
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent className={MENU_CONTENT}>
            <CategoryFilter categories={categories} counts={facets.category} />
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <PackageIcon data-icon="inline-start" />
            Pack Only
          </DropdownMenuTrigger>
          <DropdownMenuContent className={MENU_CONTENT}>
            <FilterGroup>
              <DropdownMenuRadioGroup
                onValueChange={(value) =>
                  update({
                    bundleOnly:
                      value === "some" || value === "unsold"
                        ? value
                        : undefined,
                  })
                }
                value={query.bundleOnly ?? "any"}
              >
                <DropdownMenuRadioItem className={MENU_ITEM} value="any">
                  Any Product
                </DropdownMenuRadioItem>
                {(["some", "unsold"] as const).map((value) => (
                  <DropdownMenuRadioItem
                    className={MENU_ITEM}
                    key={value}
                    value={value}
                  >
                    {PACK_ONLY_LABELS[value]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </FilterGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <SortMenu
          onChange={update}
          sortBy={query.sortBy ?? "name"}
          sortDir={query.sortDir ?? "asc"}
          sorts={SORTS}
        />
        <div className="ml-auto flex">
          <Button
            className="rounded-r-none"
            nativeButton={false}
            render={<Link to="/products/new" />}
          >
            <PlusIcon data-icon="inline-start" />
            New Product
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  aria-label="More ways to create"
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
                <span className="font-medium">New Pack</span>
                <span className="text-muted-foreground text-xs">
                  Several variants sold together
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <ActiveFilters
        chips={[
          ...(query.name
            ? [
                {
                  key: "name",
                  text: `Search: “${query.name}”`,
                  onRemove: () => update({ name: undefined }),
                },
              ]
            : []),
          ...(query.categories ?? []).map((category) => ({
            key: category,
            text: `Category: ${categories.find(({ id }) => id === category)?.name ?? category}`,
            onRemove: () => {
              const next = query.categories?.filter((c) => c !== category);
              update({ categories: next?.length ? next : undefined });
            },
          })),
          ...(query.stock
            ? [
                {
                  key: "stock",
                  text: `Stock: ${STOCK_LABELS[query.stock]}`,
                  onRemove: () => update({ stock: undefined }),
                },
              ]
            : []),
          ...(query.bundleOnly
            ? [
                {
                  key: "bundleOnly",
                  text: `Pack only: ${PACK_ONLY_LABELS[query.bundleOnly]}`,
                  onRemove: () => update({ bundleOnly: undefined }),
                },
              ]
            : []),
        ]}
        onClear={() =>
          update({
            name: undefined,
            kind: undefined,
            categories: undefined,
            stock: undefined,
            bundleOnly: undefined,
          })
        }
      >
        <span className="tabular-nums">{formatCount(facets.status.ALL)}</span>{" "}
        products
        {alerts.map(([stock, text, tone]) =>
          facets.stock[stock] ? (
            <span key={stock}>
              {" · "}
              <Shortcut
                active={query.stock === stock}
                className={tone}
                onClick={() =>
                  update({ stock: query.stock === stock ? undefined : stock })
                }
              >
                {text}
              </Shortcut>
            </span>
          ) : null,
        )}
      </ActiveFilters>
    </div>
  );
}
