import type * as ProductModel from "@rechop/server/modules/products/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import { Checkbox } from "@rechop/ui/components/checkbox";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  MENU_ITEM,
} from "@rechop/ui/components/dropdown-menu";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@rechop/ui/components/tooltip";
import { useInfiniteQuery } from "@teyik0/furin/client";
import { Link, useRouter } from "@teyik0/furin/link";
import { CircleAlertIcon, PackageIcon, PencilIcon } from "lucide-react";
import { useState } from "react";

import type { SortOption } from "../../../../components/filters";
import {
  ColumnHeader,
  FilterGroup,
  MenuCount,
} from "../../../../components/filters";
import { LoadMore } from "../../../../components/load-more";
import { ROW_LINK } from "../../../../components/row-link";
import { api } from "../../../../lib/api";
import {
  formatAgo,
  formatPrice,
  formatTotalStock,
  label,
} from "../../../../lib/format";
import { useLocales } from "../../../../lib/locales";
import { BulkActions } from "./bulk-actions";
import { useQuickEditContext } from "./product-quick-edit";
import type { ProductsQuery } from "./products-query";
import { listQuery, STATUSES, useProductsQuery } from "./products-query";

export const PAGE_SIZE = 25;
const NONE = new Set<string>();
const ASSORTMENT_FILTERS = ["in", "out"] as const satisfies NonNullable<
  ProductsQuery["assortment"]
>[];
const STOCK_FILTERS = [
  "low",
  "out",
  "untracked",
] as const satisfies NonNullable<ProductsQuery["stock"]>[];

export const STATUS_BADGE = {
  PUBLISHED: "bg-success/10 text-success dark:bg-success/20",
  DRAFT: "bg-warning/10 text-warning dark:bg-warning/20",
  ARCHIVED: "bg-muted text-muted-foreground",
} as const;

function Price({
  priceMin,
  priceMax,
  currency,
}: Pick<ProductModel.productListItem, "priceMin" | "priceMax"> & {
  currency: StoreModel.storeResult["currency"];
}) {
  if (priceMin === null || priceMax === null) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <>
      {formatPrice(priceMin, currency)}
      {priceMin === priceMax ? null : (
        <span className="text-muted-foreground text-xs">
          {" "}
          – {formatPrice(priceMax, currency)}
        </span>
      )}
    </>
  );
}

const STOCK_ALERT = {
  out: ["text-destructive", "Out"],
  low: ["text-warning", "Low"],
} as const;

function Stock({
  totalStock,
  stockCount,
  stockDimension,
  stockState,
}: ProductModel.productListItem) {
  const alert =
    stockState === "low" || stockState === "out"
      ? STOCK_ALERT[stockState]
      : undefined;
  return (
    <span
      className={`inline-flex items-center gap-1.5 ${alert ? alert[0] : ""}`}
    >
      {alert ? (
        <span className="rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium">
          {alert[1]}
        </span>
      ) : null}
      {stockState === null ? (
        <span className="bg-muted text-muted-foreground rounded px-1.5 text-[11px] leading-5 font-medium">
          Not sold here
        </span>
      ) : null}
      {formatTotalStock(totalStock, stockDimension, stockCount)}
    </span>
  );
}

const plural = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

const variantsText = ({
  variantCount,
  bundleOnlyCount,
}: ProductModel.productListItem) => {
  const total = variantCount + bundleOnlyCount;
  if (!total) {
    return "No variants";
  }
  return bundleOnlyCount
    ? `${plural(total, "variant")} · ${bundleOnlyCount} pack only`
    : plural(total, "variant");
};

function NotForSale({
  unsoldCount,
}: Pick<ProductModel.productListItem, "unsoldCount">) {
  if (!unsoldCount) {
    return null;
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge
            className="bg-destructive/10 text-destructive dark:bg-destructive/20 relative z-10"
            render={<button type="button" />}
          />
        }
      >
        <CircleAlertIcon data-icon="inline-start" />
        Not for sale
      </TooltipTrigger>
      <TooltipContent>
        {unsoldCount === 1
          ? "1 pack-only variant is in no published pack: nobody can buy it."
          : `${unsoldCount} pack-only variants are in no published pack: nobody can buy them.`}
      </TooltipContent>
    </Tooltip>
  );
}

export function CategoryFilter({
  categories,
  counts,
}: {
  categories: { id: string; name: string }[];
  counts: ProductModel.facets["category"] | undefined;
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
          <MenuCount value={counts && (counts[id] ?? 0)} />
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

type ProductSort = SortOption<NonNullable<ProductsQuery["sortBy"]>>;
const NAME_SORTS: ProductSort[] = [
  ["name", "asc", "A → Z"],
  ["name", "desc", "Z → A"],
];
const PRICE_SORTS: ProductSort[] = [
  ["priceMin", "asc", "Lowest First"],
  ["priceMax", "desc", "Highest First"],
];
const UPDATED_SORTS: ProductSort[] = [
  ["updatedAt", "desc", "Newest First"],
  ["updatedAt", "asc", "Oldest First"],
  ["createdAt", "desc", "Newest Created First"],
  ["createdAt", "asc", "Oldest Created First"],
];
const STOCK_SORTS: ProductSort[] = [
  ["stock", "asc", "Out First"],
  ["stock", "desc", "In Stock First"],
];

export function ProductsTable({
  categories,
  facets,
  query,
  stale,
  store,
}: {
  categories: { id: string; name: string }[];
  facets: ProductModel.facets | undefined;
  query: ProductsQuery;
  stale: boolean;
  store?: Pick<StoreModel.storeResult, "currency" | "id" | "name">;
}) {
  const total = facets?.status[query.status ?? "ALL"];
  const alerts = facets?.preparing ? undefined : facets?.stock;
  const reordering =
    facets?.preparing &&
    (query.stock === "low" ||
      query.stock === "out" ||
      query.sortBy === "stock" ||
      query.sortBy === "level");
  const [current, update] = useProductsQuery();
  const sorting = {
    sortBy: current.sortBy ?? "name",
    sortDir: current.sortDir ?? "asc",
    onSort: update,
  };
  const { isNavigating } = useRouter();
  const { locale } = useLocales();
  const infinite = useInfiniteQuery(
    (index) =>
      api.products.get.live({
        query: {
          ...listQuery(query),
          locale,
          skip: index * PAGE_SIZE,
          take: PAGE_SIZE,
        },
      }),
    { next: (last) => last.length === PAGE_SIZE },
  );
  const products = infinite.pages.flat();
  const listed = JSON.stringify(query);
  const [selection, setSelection] = useState({
    listed,
    ids: new Set<string>(),
  });
  const selected = selection.listed === listed ? selection.ids : NONE;
  const setSelected = (ids: Set<string>) => setSelection({ listed, ids });
  const quickEdit = useQuickEditContext();
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));

  const allSelected = products.length > 0 && selected.size === products.length;
  return (
    <div
      aria-busy={isNavigating || stale}
      className="flex flex-col gap-3 transition-opacity aria-busy:opacity-60"
    >
      {selected.size ? (
        <BulkActions
          onDone={() => setSelected(new Set())}
          products={products.filter((product) => selected.has(product.id))}
          store={store}
        />
      ) : null}
      <div className="bg-card overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-10 pl-3">
                <Checkbox
                  aria-label={`Select ${products.length} loaded products`}
                  checked={allSelected}
                  disabled={products.length === 0}
                  indeterminate={selected.size > 0 && !allSelected}
                  onCheckedChange={(checked) =>
                    setSelected(
                      new Set(checked ? products.map((p) => p.id) : []),
                    )
                  }
                />
              </TableHead>
              <TableHead>
                <ColumnHeader {...sorting} sorts={NAME_SORTS} title="Product" />
              </TableHead>
              <TableHead>
                <ColumnHeader filtered={Boolean(current.status)} title="Status">
                  <FilterGroup>
                    <DropdownMenuRadioGroup
                      onValueChange={(value) =>
                        update({ status: STATUSES.find((s) => s === value) })
                      }
                      value={current.status ?? "ALL"}
                    >
                      {(["ALL", ...STATUSES] as const).map((status) => (
                        <DropdownMenuRadioItem
                          className={MENU_ITEM}
                          key={status}
                          value={status}
                        >
                          {label(status)}
                          <MenuCount value={facets?.status[status]} />
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </FilterGroup>
                </ColumnHeader>
              </TableHead>
              <TableHead className="hidden md:table-cell">
                <ColumnHeader
                  filtered={Boolean(current.categories)}
                  title="Category"
                >
                  <CategoryFilter
                    categories={categories}
                    counts={facets?.category}
                  />
                </ColumnHeader>
              </TableHead>
              {store ? (
                <>
                  <TableHead className="hidden sm:table-cell">
                    <ColumnHeader
                      filtered={Boolean(current.assortment)}
                      title="In Store"
                    >
                      <FilterGroup>
                        <DropdownMenuRadioGroup
                          onValueChange={(value) =>
                            update({
                              assortment: ASSORTMENT_FILTERS.find(
                                (side) => side === value,
                              ),
                            })
                          }
                          value={current.assortment ?? "any"}
                        >
                          <DropdownMenuRadioItem
                            className={MENU_ITEM}
                            value="any"
                          >
                            Any Product
                          </DropdownMenuRadioItem>
                          <DropdownMenuRadioItem
                            className={MENU_ITEM}
                            value="in"
                          >
                            In {store.name}
                          </DropdownMenuRadioItem>
                          <DropdownMenuRadioItem
                            className={MENU_ITEM}
                            value="out"
                          >
                            Not in {store.name}
                          </DropdownMenuRadioItem>
                        </DropdownMenuRadioGroup>
                      </FilterGroup>
                    </ColumnHeader>
                  </TableHead>
                  <TableHead className="text-right">
                    <ColumnHeader
                      align="end"
                      {...sorting}
                      sorts={PRICE_SORTS}
                      title="Price"
                    />
                  </TableHead>
                </>
              ) : null}
              <TableHead className="text-right">
                <ColumnHeader
                  align="end"
                  filtered={Boolean(current.stock)}
                  {...sorting}
                  sorts={STOCK_SORTS}
                  title="Stock"
                >
                  <FilterGroup>
                    <DropdownMenuRadioGroup
                      onValueChange={(value) =>
                        update({
                          stock: STOCK_FILTERS.find((stock) => stock === value),
                        })
                      }
                      value={current.stock ?? "any"}
                    >
                      <DropdownMenuRadioItem className={MENU_ITEM} value="any">
                        Any Stock
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem className={MENU_ITEM} value="low">
                        Low Stock
                        <MenuCount value={alerts?.low} />
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem className={MENU_ITEM} value="out">
                        Out of Stock
                        <MenuCount value={alerts?.out} />
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem
                        className={MENU_ITEM}
                        value="untracked"
                      >
                        Not Tracked
                        <MenuCount value={facets?.stock.untracked} />
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </FilterGroup>
                </ColumnHeader>
              </TableHead>
              <TableHead className="hidden lg:table-cell">
                <ColumnHeader
                  {...sorting}
                  sorts={UPDATED_SORTS}
                  title="Updated"
                />
              </TableHead>
              <TableHead className="w-12 pr-3">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {products.length === 0 && !infinite.error ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={store ? 9 : 7}>
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle>No products found</EmptyTitle>
                      <EmptyDescription>
                        Try another search, or clear the filters.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </TableCell>
              </TableRow>
            ) : null}
            {products.map((product) => (
              <TableRow
                className="group/row data-[state=selected]:bg-primary/10 relative data-peeked:shadow-[inset_2px_0_0_var(--primary)]"
                data-peeked={
                  quickEdit.open && quickEdit.id === product.id ? "" : undefined
                }
                data-state={selected.has(product.id) ? "selected" : undefined}
                key={product.id}
              >
                <TableCell className="pl-3">
                  <Checkbox
                    aria-label={`Select ${product.name}`}
                    checked={selected.has(product.id)}
                    className="relative z-10"
                    onCheckedChange={(checked) => {
                      const next = new Set(selected);
                      if (checked) {
                        next.add(product.id);
                      } else {
                        next.delete(product.id);
                      }
                      setSelected(next);
                    }}
                  />
                </TableCell>
                <TableCell className="max-w-0 min-w-56 py-3">
                  <div className="flex items-center gap-3">
                    {product.img ? (
                      <img
                        alt=""
                        className="size-10 shrink-0 rounded-lg object-cover"
                        height={40}
                        loading="lazy"
                        src={product.img}
                        width={40}
                      />
                    ) : (
                      <div className="bg-muted size-10 shrink-0 rounded-lg" />
                    )}
                    <div className="grid min-w-0">
                      <Link
                        className={`truncate font-medium ${ROW_LINK}`}
                        params={{ slug: product.slug }}
                        to="/products/:slug"
                      >
                        {product.name}
                      </Link>
                      <span className="text-muted-foreground text-xs">
                        {variantsText(product)}
                      </span>
                    </div>
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge className={STATUS_BADGE[product.status]}>
                      {label(product.status)}
                    </Badge>
                    <NotForSale {...product} />
                  </div>
                </TableCell>
                <TableCell className="text-muted-foreground hidden md:table-cell">
                  {product.kind === "BUNDLE" ? (
                    <Badge variant="outline">
                      <PackageIcon data-icon="inline-start" />
                      Pack
                    </Badge>
                  ) : (
                    ((product.categoryId &&
                      categoryName.get(product.categoryId)) ??
                    "—")
                  )}
                </TableCell>
                {store ? (
                  <>
                    <TableCell className="hidden sm:table-cell">
                      {product.carried ? (
                        <Badge variant="outline">In store</Badge>
                      ) : (
                        <Badge className="bg-muted text-muted-foreground">
                          Not in store
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {product.carried && product.priceMin === null ? (
                        <Badge
                          className="border-warning/40 text-warning"
                          title={`${store.name} prices none of the variants sold alone: it does not sell this product.`}
                          variant="outline"
                        >
                          No price
                        </Badge>
                      ) : (
                        <Price {...product} currency={store.currency} />
                      )}
                    </TableCell>
                  </>
                ) : null}
                <TableCell className="text-right tabular-nums">
                  <Stock {...product} />
                </TableCell>
                <TableCell className="text-muted-foreground hidden text-sm lg:table-cell">
                  <time
                    dateTime={new Date(product.updatedAt).toISOString()}
                    suppressHydrationWarning
                  >
                    {formatAgo(product.updatedAt)}
                  </time>
                </TableCell>
                <TableCell className="pr-3">
                  <Button
                    aria-label={`Quick edit ${product.name}`}
                    className="relative z-10 opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                    onClick={() => quickEdit.edit(product.id)}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <PencilIcon />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <LoadMore
        {...infinite}
        hasNext={infinite.hasNext && !reordering}
        loaded={products.length}
        total={total}
      />
    </div>
  );
}
