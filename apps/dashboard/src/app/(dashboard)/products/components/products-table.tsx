import type * as ProductModel from "@spice-world/server/modules/products/model";
import { adminView } from "@spice-world/server/modules/products/model";
import { Badge } from "@spice-world/ui/components/badge";
import { Button } from "@spice-world/ui/components/button";
import { Checkbox } from "@spice-world/ui/components/checkbox";
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  MENU_ITEM,
} from "@spice-world/ui/components/dropdown-menu";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@spice-world/ui/components/tooltip";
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
import { CategoryFilter } from "./products-toolbar";

export const PAGE_SIZE = 25;

export const STATUS_BADGE = {
  PUBLISHED: "bg-success/10 text-success dark:bg-success/20",
  DRAFT: "bg-warning/10 text-warning dark:bg-warning/20",
  ARCHIVED: "bg-muted text-muted-foreground",
} as const;

export function Price({
  priceMin,
  priceMax,
}: Pick<ProductModel.productListItem, "priceMin" | "priceMax">) {
  if (priceMin === null || priceMax === null) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <>
      {formatPrice(priceMin)}
      {priceMin === priceMax ? null : (
        <span className="text-muted-foreground text-xs">
          {" "}
          – {formatPrice(priceMax)}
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
  const alert = stockState === "in" ? undefined : STOCK_ALERT[stockState];
  return (
    <span
      className={`inline-flex items-center gap-1.5 ${alert ? alert[0] : ""}`}
    >
      {alert ? (
        <span className="rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium">
          {alert[1]}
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
  return bundleOnlyCount && variantCount
    ? `${plural(total, "variant")} · ${bundleOnlyCount} pack only`
    : plural(total, "variant");
};

export function PackOnlyBadges({
  variantCount,
  bundleOnlyCount,
  unsoldCount,
}: Pick<
  ProductModel.productListItem,
  "variantCount" | "bundleOnlyCount" | "unsoldCount"
>) {
  return (
    <>
      {bundleOnlyCount && !variantCount ? (
        <Badge variant="outline">Pack only</Badge>
      ) : null}
      {unsoldCount ? (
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
      ) : null}
    </>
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
}: {
  categories: { id: string; name: string }[];
  facets: ProductModel.facets;
  query: ProductsQuery;
  stale: boolean;
}) {
  const total = facets.status[query.status ?? "ALL"];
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
  const products = infinite.pages.flat().map(adminView);
  const [selected, setSelected] = useState(new Set<string>());
  const quickEdit = useQuickEditContext();
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));

  if (products.length === 0 && !infinite.error) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No products found</EmptyTitle>
          <EmptyDescription>
            Try another search, or clear the filters.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const allSelected = selected.size === products.length;
  return (
    <div
      aria-busy={isNavigating || stale}
      className="flex flex-col gap-3 transition-opacity aria-busy:opacity-60"
    >
      {selected.size ? (
        <BulkActions
          onDone={() => setSelected(new Set())}
          products={products.filter((product) => selected.has(product.id))}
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
                          <MenuCount value={facets.status[status]} />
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
                    counts={facets.category}
                  />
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
                          stock:
                            value === "low" || value === "out"
                              ? value
                              : undefined,
                        })
                      }
                      value={current.stock ?? "any"}
                    >
                      <DropdownMenuRadioItem className={MENU_ITEM} value="any">
                        Any Stock
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem className={MENU_ITEM} value="low">
                        Low Stock
                        <MenuCount value={facets.stock.low} />
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem className={MENU_ITEM} value="out">
                        Out of Stock
                        <MenuCount value={facets.stock.out} />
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
                    {product.kind === "BUNDLE" ? (
                      <Badge variant="outline">
                        <PackageIcon data-icon="inline-start" />
                        Pack
                      </Badge>
                    ) : null}
                    <PackOnlyBadges {...product} />
                  </div>
                </TableCell>
                <TableCell className="text-muted-foreground hidden md:table-cell">
                  {product.kind === "BUNDLE"
                    ? "Pack"
                    : ((product.categoryId &&
                        categoryName.get(product.categoryId)) ??
                      "—")}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <Price {...product} />
                </TableCell>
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
      <LoadMore {...infinite} loaded={products.length} total={total} />
    </div>
  );
}
