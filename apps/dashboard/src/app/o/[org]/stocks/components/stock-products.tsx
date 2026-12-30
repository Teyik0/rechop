import { Button } from "@rechop/ui/components/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@rechop/ui/components/empty";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@rechop/ui/components/sheet";
import { Skeleton } from "@rechop/ui/components/skeleton";
import { useInfiniteQuery, useQuery } from "@teyik0/furin/client";
import { PencilIcon } from "lucide-react";
import { useState } from "react";

import { Link, useNavigate } from "../../../../../components/link";
import { LoadMore } from "../../../../../components/load-more";
import { ROW_LINK } from "../../../../../components/row-link";
import { problemLines } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { formatCount, formatStock } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import { StockLocations } from "./stock-locations";
import type { StocksQuery } from "./stocks-table";
import { Restock, StockDialog } from "./stocks-table";

const PAGE_SIZE = 50;

export function StockProducts({ query }: { query: StocksQuery }) {
  const navigate = useNavigate();
  const [id, setId] = useState(query.usedBy);
  if (query.usedBy && query.usedBy !== id) {
    setId(query.usedBy);
  }
  return (
    <Sheet
      disablePointerDismissal
      modal={false}
      onOpenChange={(open) =>
        open
          ? null
          : navigate({ to: "/stocks", search: { ...query, usedBy: undefined } })
      }
      open={Boolean(query.usedBy)}
    >
      <SheetContent
        className="gap-0 rounded-xl border data-[side=right]:inset-y-2 data-[side=right]:right-2 data-[side=right]:h-auto data-[side=right]:w-[calc(100%-1rem)] data-[side=right]:sm:max-w-md"
        overlay={false}
      >
        {id ? <Loaded id={id} key={id} locationId={query.locationId} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function Loaded({
  id,
  locationId,
}: {
  id: string;
  locationId: string | undefined;
}) {
  const { data: stock, error } = useQuery(api.inventories({ id }).get.live());
  const products = useInfiniteQuery(
    (index) =>
      api.inventories({ id }).products.get.live({
        query: { skip: index * PAGE_SIZE, take: PAGE_SIZE },
      }),
    { next: (last) => last.length === PAGE_SIZE },
  );
  const rows = products.pages.flat();

  if (error) {
    return (
      <SheetHeader>
        <SheetTitle>{m.stocks_load_failed()}</SheetTitle>
        <SheetDescription>
          {problemLines(error.value).join("\n")}
        </SheetDescription>
      </SheetHeader>
    );
  }
  if (!stock) {
    return (
      <div aria-busy="true" className="flex flex-col gap-4 p-4">
        <SheetTitle className="sr-only">{m.stocks_loading()}</SheetTitle>
        <Skeleton className="h-9" />
        <Skeleton className="h-20 rounded-lg" />
        <Skeleton className="h-48" />
      </div>
    );
  }

  return (
    <>
      <SheetHeader className="border-b pr-12">
        <SheetTitle className="first-letter:uppercase">{stock.name}</SheetTitle>
        <SheetDescription>{m.stocks_used_hint()}</SheetDescription>
      </SheetHeader>

      <div className="flex flex-1 flex-col gap-6 overflow-y-auto overscroll-contain p-4">
        <dl className="bg-border grid shrink-0 grid-cols-3 gap-px overflow-hidden rounded-xl border">
          {(
            [
              [m.common_nav_products(), formatCount(stock.usedBy.products)],
              [m.products_variants(), formatCount(stock.usedBy.variants)],
              [
                m.stocks_total_available(),
                formatStock(stock.quantity, stock.dimension),
              ],
            ] as const
          ).map(([term, value]) => (
            <div className="bg-card px-3 py-2.5" key={term}>
              <dt className="text-muted-foreground text-xs">{term}</dt>
              <dd className="mt-0.5 text-lg font-semibold tracking-tight tabular-nums">
                {value}
              </dd>
            </div>
          ))}
        </dl>

        <StockLocations locationId={locationId} stock={stock} />

        {stock.usedBy.variants ? (
          <section aria-label={m.common_nav_products()} className="grid gap-2">
            <div className="text-muted-foreground grid grid-cols-[1fr_4.5rem_6.5rem] gap-2 text-xs">
              <span>{m.common_product()}</span>
              <span className="text-right">{m.products_variants()}</span>
              <span className="text-right">{m.products_per_sale()}</span>
            </div>
            {rows.length ? (
              <ul className="grid">
                {rows.map((product) => (
                  <li
                    className="hover:bg-muted relative -mx-2 grid grid-cols-[1fr_4.5rem_6.5rem] items-center gap-2 rounded-md px-2 py-2 text-sm"
                    key={product.productId}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="bg-muted size-7 shrink-0 overflow-hidden rounded-md">
                        {product.productImg ? (
                          <img
                            alt=""
                            className="size-full object-cover"
                            height={28}
                            loading="lazy"
                            src={product.productImg}
                            width={28}
                          />
                        ) : null}
                      </span>
                      <Link
                        className={`truncate first-letter:uppercase ${ROW_LINK}`}
                        params={{ slug: product.productSlug }}
                        to="/products/:slug"
                      >
                        {product.productName}
                      </Link>
                    </div>
                    <span className="text-muted-foreground text-right tabular-nums">
                      {formatCount(product.variants)}
                    </span>
                    <span className="text-muted-foreground text-right tabular-nums">
                      {formatStock(product.minPerUnit, stock.dimension)}
                      {product.maxPerUnit === product.minPerUnit
                        ? null
                        : `–${formatStock(product.maxPerUnit, stock.dimension)}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {rows.length || products.error ? null : (
              <Skeleton aria-busy="true" className="h-48" />
            )}
            <LoadMore
              error={products.error}
              fetchNext={products.fetchNext}
              hasNext={products.hasNext}
              isFetching={products.isFetching}
              loaded={rows.length}
              total={stock.usedBy.products}
            />
          </section>
        ) : (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>{m.stocks_unused_title()}</EmptyTitle>
              <EmptyDescription>{m.stocks_unused_hint()}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>

      <SheetFooter className="flex-row justify-end border-t">
        <StockDialog
          stock={stock}
          trigger={
            <Button size="sm" type="button" variant="outline">
              <PencilIcon data-icon="inline-start" />
              {m.stocks_edit()}
            </Button>
          }
        />
        <Restock locationId={locationId} stock={stock} />
      </SheetFooter>
    </>
  );
}
