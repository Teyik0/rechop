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
import { Link } from "@teyik0/furin/link";
import {
  ChevronDownIcon,
  PackageIcon,
  PlusIcon,
  StoreIcon,
} from "lucide-react";

import {
  ActiveFilters,
  FilterGroup,
  SearchInput,
  Shortcut,
} from "../../../../components/filters";
import { formatCount, label } from "../../../../lib/format";
import type { ProductsQuery } from "./products-query";
import { useProductsQuery } from "./products-query";

const KINDS = [
  ["ALL", "All", undefined],
  ["SINGLE", "Products", "SINGLE"],
  ["BUNDLE", "Packs", "BUNDLE"],
] as const;

const STOCK_LABELS = {
  low: "Low",
  out: "Out of Stock",
  untracked: "Not Tracked",
} as const satisfies Record<NonNullable<ProductsQuery["stock"]>, string>;
const PACK_ONLY_LABELS = {
  some: "Has Pack-Only Variants",
  unsold: "Not for Sale",
} as const satisfies Record<NonNullable<ProductsQuery["bundleOnly"]>, string>;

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
        Prices and Stock in {store.name}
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
  categories: { id: string; name: string }[];
  facets: ProductModel.facets | undefined;
  stalled: boolean;
  store?: { id: string; name: string };
  stores: { id: string; name: string }[];
}) {
  const [query, update] = useProductsQuery();
  const assorted = store && query.assortment;
  const alerts = [
    ["low", "low on stock", "text-warning"],
    ["out", "out of stock", "text-destructive"],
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
                {facets ? formatCount(facets.kind[kind]) : null}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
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
          ...(query.status
            ? [
                {
                  key: "status",
                  text: `Status: ${label(query.status)}`,
                  onRemove: () => update({ status: undefined }),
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
          ...(assorted
            ? [
                {
                  key: "assortment",
                  text: `${assorted === "in" ? "In" : "Not in"} ${store.name}`,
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
            bundleOnly: undefined,
            assortment: undefined,
          })
        }
      >
        {facets ? (
          <>
            <span className="tabular-nums">
              {formatCount(facets.status[query.status ?? "ALL"])}
            </span>{" "}
            products
            {facets.preparing ? (
              <span role="status">
                {" · "}
                {stalled
                  ? "Couldn’t recount low and out of stock. Retrying…"
                  : "Recounting low and out of stock…"}
              </span>
            ) : null}
            {alerts.map(([stock, text, tone]) =>
              facets.stock[stock] && !facets.preparing ? (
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
                    {formatCount(facets.stock[stock])} {text}
                  </Shortcut>
                </span>
              ) : null,
            )}
          </>
        ) : (
          "Products"
        )}
      </ActiveFilters>
    </div>
  );
}
