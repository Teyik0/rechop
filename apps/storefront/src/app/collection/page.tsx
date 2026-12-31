import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { Locale, Query } from "@rechop/sdk";
import { SKIP_MAX } from "@rechop/sdk";
import { defineRoute, notFound, useLocale } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";
import { t } from "elysia";
import { useCallback, useEffect, useRef, useState } from "react";

import { ProductCard } from "../../components/product-card";
import { useShopper } from "../../components/shopper";
import { pageError } from "../../lib/page-error";
import { rechop } from "../../lib/rechop";
import { chip, ghost } from "../../lib/styles";
import type { ListedProduct, Store } from "../../lib/types";
import { m } from "../../paraglide/messages";

export const route = defineRoute("/collection/")
  .config({
    mode: "isr",
    revalidate: 60,
    expire: 120,
    query: t.Object(
      {
        name: t.Optional(t.String({ maxLength: 100 })),
        kind: t.Optional(t.Union([t.Literal("SINGLE"), t.Literal("BUNDLE")])),
        sortBy: t.Optional(
          t.Union([
            t.Literal("name"),
            t.Literal("createdAt"),
            t.Literal("updatedAt"),
            t.Literal("priceMin"),
            t.Literal("priceMax"),
          ]),
        ),
        sortDir: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
        categories: t.Optional(t.Array(t.String({ maxLength: 100 }))),
      },
      { additionalProperties: false },
    ),
  })
  .loader(async ({ locale, query }) => {
    const listed = rechop.categories.list({ locale, take: 100 });
    const [{ data: store, error: unknown }, categories, first] =
      await Promise.all([
        rechop.store(),
        listed,
        (async () => {
          const families =
            query.categories &&
            familyIds((await listed).data ?? [], query.categories);
          return families?.length === 0
            ? null
            : await rechop.products.list(listQuery(query, locale, families, 0));
        })(),
      ]);
    if (unknown) {
      if (unknown.status === 404) {
        notFound();
      }
      throw pageError(unknown);
    }
    if (categories.error) {
      throw pageError(categories.error);
    }
    if (first?.error) {
      throw pageError(first.error);
    }
    const products = first?.data ?? [];
    const since = Date.now() - RECENT;
    if (products.length) {
      return {
        categories: categories.data,
        currency: store.currency,
        products,
        since,
        suggestions: [],
      };
    }
    const { data: suggestions, error } = await rechop.products.list({
      locale,
      collection: "featured",
      kind: "SINGLE",
      take: 3,
    });
    if (error) {
      throw pageError(error);
    }
    return {
      categories: categories.data,
      currency: store.currency,
      products,
      since,
      suggestions,
    };
  })
  .head(() => ({
    meta: [
      { title: m.catalog_collection_meta_title() },
      {
        name: "description",
        content: m.catalog_collection_meta_description(),
      },
    ],
  }))
  .page(
    ({ categories, currency, locale, products, query, since, suggestions }) => {
      const family = query.categories?.[0];
      const packs = query.kind === "BUNDLE";
      const filtered = Boolean(query.name || family || query.kind);
      const sort = sortOf(query);
      const sortLabel = sort[0]();
      const families = new Map(
        categories.map((category) => [category.id, category.name]),
      );
      return (
        <>
          <section className="fog px-gutter text-soft bg-(image:--spot-lead) pt-[120px] pb-10 text-center sm:pt-[150px]">
            <h1 className="text-[clamp(44px,7vw,88px)] leading-none font-light tracking-[-0.035em]">
              {m.catalog_collection_title()}
            </h1>
            <p className="mt-4 text-base/[1.6]">
              {m.catalog_collection_subtitle()}
            </p>
            <Search query={query} />
          </section>

          <div className="border-line bg-fog/92 px-gutter sticky top-0 z-1 flex items-center justify-between gap-4 border-b py-3.5">
            <nav
              aria-label={m.catalog_families()}
              className="-ml-gutter pl-gutter text-label flex gap-1.5 overflow-x-auto uppercase sm:ml-0 sm:flex-wrap sm:pl-0"
            >
              <Link
                aria-current={family || packs ? undefined : "page"}
                className={`${chip} shrink-0`}
                resetScroll={false}
                search={{ ...query, categories: undefined, kind: undefined }}
                to="/collection"
              >
                {m.catalog_family_all()}
              </Link>
              <Link
                aria-current={packs ? "page" : undefined}
                className={`${chip} shrink-0`}
                resetScroll={false}
                search={{ ...query, categories: undefined, kind: "BUNDLE" }}
                to="/collection"
              >
                {m.catalog_packs()}
              </Link>
              {categories.map((category) => (
                <Link
                  aria-current={family === category.name ? "page" : undefined}
                  className={`${chip} shrink-0`}
                  key={category.id}
                  resetScroll={false}
                  search={{
                    ...query,
                    categories: [category.name],
                    kind: undefined,
                  }}
                  to="/collection"
                >
                  {category.name}
                </Link>
              ))}
            </nav>
            <details
              className="group text-label relative flex-none uppercase"
              key={sortLabel}
            >
              <summary className="flex min-h-[34px] cursor-pointer list-none items-center gap-1.5 group-open:before:fixed group-open:before:inset-0 group-open:before:bg-black/35 sm:group-open:before:hidden [&::-webkit-details-marker]:hidden">
                <ParaglideMessage
                  inputs={{ sort: sortLabel }}
                  markup={{
                    current: ({ children }) => (
                      <b className="border-ink border-b font-medium">
                        {children}
                      </b>
                    ),
                    wide: ({ children }) => (
                      <span className="hidden sm:inline">{children}</span>
                    ),
                  }}
                  message={m.catalog_sort_by}
                />
              </summary>
              <ul className="bg-soft fixed inset-x-0 bottom-0 rounded-t-2xl pt-2 pb-6 shadow-[0_18px_40px_rgb(0_0_0/0.18)] sm:absolute sm:top-[calc(100%+8px)] sm:right-0 sm:bottom-auto sm:left-auto sm:min-w-[220px] sm:rounded-none sm:py-1.5">
                {SORTS.map(([title, value]) => {
                  const label = title();
                  return (
                    <li key={label}>
                      <Link
                        aria-current={title === sort[0] ? "true" : undefined}
                        className="px-gutter hover:bg-ink/6 sm:text-label flex min-h-12 items-center justify-between text-[13px] aria-[current]:after:content-['✓'] sm:min-h-0 sm:px-[18px] sm:py-2.5"
                        resetScroll={false}
                        search={{ ...query, ...value }}
                        to="/collection"
                      >
                        {label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </details>
          </div>

          <section aria-live="polite" className="px-gutter scroll-mt-6 pt-6">
            <h2 className="text-label mb-4 uppercase opacity-80">
              {query.name
                ? m.catalog_results_for({ name: query.name })
                : (family ??
                  (packs ? m.catalog_packs() : m.catalog_all_spices()))}
            </h2>
            {products.length === 0 ? (
              <div className="grid justify-items-center gap-4 pt-[72px] pb-6 text-center">
                <h2 className="text-title">
                  {emptyTitle(query.name, filtered)}
                </h2>
                {filtered ? (
                  <>
                    <p className="opacity-80">{m.catalog_empty_hint()}</p>
                    <Link className={ghost} to="/collection">
                      {m.catalog_see_all()}
                    </Link>
                  </>
                ) : null}
                {suggestions.length ? (
                  <ul
                    aria-label={m.catalog_suggestions()}
                    className="text-label flex flex-wrap justify-center gap-1.5 uppercase"
                  >
                    {suggestions.map((product) => (
                      <li key={product.id}>
                        <Link
                          className={chip}
                          params={{ slug: product.slug }}
                          to="/products/:slug"
                        >
                          {product.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : (
              <Results
                categoryIds={familyIds(categories, query.categories)}
                currency={currency}
                families={families}
                first={products}
                key={JSON.stringify([locale, query])}
                locale={locale}
                query={query}
                since={since}
              />
            )}
          </section>
        </>
      );
    },
  );

const PAGE = 24;
const RECENT = 30 * 24 * 3600 * 1000;

type CatalogQuery = Pick<
  Query<"products">,
  "name" | "categories" | "kind" | "sortBy" | "sortDir"
>;

const SORTS = [
  [m.catalog_sort_newest, { sortBy: "createdAt", sortDir: "desc" }],
  [m.catalog_sort_price_asc, { sortBy: "priceMin", sortDir: "asc" }],
  [m.catalog_sort_price_desc, { sortBy: "priceMin", sortDir: "desc" }],
  [m.catalog_sort_name, { sortBy: "name", sortDir: "asc" }],
] as const;

const sortOf = ({ sortBy, sortDir }: CatalogQuery) =>
  SORTS.find(
    ([, value]) => value.sortBy === sortBy && value.sortDir === sortDir,
  ) ?? SORTS[0];

const emptyTitle = (name: string | undefined, filtered: boolean) => {
  if (name) {
    return m.catalog_empty_search({ name });
  }
  return filtered ? m.catalog_empty() : m.catalog_empty_store();
};

const familyIds = (
  categories: { id: string; name: string }[],
  names: string[] | undefined,
) =>
  names &&
  categories.filter(({ name }) => names.includes(name)).map(({ id }) => id);

const listQuery = (
  query: CatalogQuery,
  locale: Locale,
  categories: string[] | undefined,
  index: number,
) => ({
  ...sortOf(query)[1],
  locale,
  categories,
  name: query.name,
  kind: query.kind,
  skip: index * PAGE,
  take: PAGE + 1,
});

function Results({
  categoryIds,
  currency,
  families,
  first,
  locale,
  query,
  since,
}: {
  categoryIds: string[] | undefined;
  currency: Store["currency"];
  families: Map<string, string>;
  first: ListedProduct[];
  locale: Locale;
  query: CatalogQuery;
  since: number;
}) {
  const { rechop: client } = useShopper();
  const [pages, setPages] = useState([first]);
  const [isFetching, setFetching] = useState(false);
  const [error, setError] = useState(false);
  const fetchNext = useCallback(async () => {
    setFetching(true);
    setError(false);
    const next = await client.products.list(
      listQuery(query, locale, categoryIds, pages.length),
    );
    setFetching(false);
    if (next.error) {
      setError(true);
      return;
    }
    setPages((held) => [...held, next.data]);
  }, [categoryIds, client, locale, pages.length, query]);
  const sentinel = useRef<HTMLDivElement>(null);
  const products = pages.flatMap((page) => page.slice(0, PAGE));
  const hasNext =
    (pages.at(-1)?.length ?? 0) > PAGE && products.length <= SKIP_MAX;
  useEffect(() => {
    const target = sentinel.current;
    if (!(target && hasNext) || isFetching || error) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          observer.disconnect();
          fetchNext();
        }
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [error, fetchNext, hasNext, isFetching]);
  return (
    <>
      <ul className="grid grid-cols-2 gap-x-3.5 gap-y-7 md:grid-cols-4">
        {products.map((product) => (
          <ProductCard
            currency={currency}
            family={
              product.categoryId ? families.get(product.categoryId) : undefined
            }
            fresh={new Date(product.createdAt).getTime() > since}
            key={product.id}
            product={product}
          />
        ))}
      </ul>
      <div
        className="text-label grid justify-items-center gap-3 pt-10 uppercase"
        ref={sentinel}
      >
        {error ? <p role="alert">{m.catalog_load_more_failed()}</p> : null}
        {isFetching && !error ? (
          <p aria-live="polite">{m.catalog_loading()}</p>
        ) : null}
        {error ? (
          <button
            className={ghost}
            disabled={isFetching}
            onClick={fetchNext}
            type="button"
          >
            {isFetching ? m.catalog_loading() : m.catalog_load_more()}
          </button>
        ) : null}
        <p className="opacity-80">
          {m.catalog_shown({ count: products.length })}
        </p>
      </div>
    </>
  );
}

function Search({ query }: { query: CatalogQuery }) {
  const locale = useLocale();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (
        event.key === "/" &&
        !document.activeElement?.closest("input, textarea")
      ) {
        event.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);
  return (
    <form
      action={`/${locale}/collection`}
      className="border-soft/70 focus-within:border-soft mx-auto mt-8 flex max-w-[460px] items-center gap-3 border-b px-0.5 py-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const name = new FormData(event.currentTarget).get("name");
        await navigate({
          to: "/collection",
          search: {
            ...query,
            name: String(name).trim() || undefined,
          },
        });
      }}
      role="search"
    >
      <svg
        aria-hidden="true"
        fill="none"
        height="18"
        stroke="currentColor"
        strokeWidth="1.4"
        viewBox="0 0 16 16"
        width="18"
      >
        <circle cx="7" cy="7" r="5.2" />
        <path d="M11 11l3.5 3.5" />
      </svg>
      <input
        aria-label={m.catalog_search_label()}
        autoComplete="off"
        className="min-w-0 flex-1 bg-transparent text-xl/[1.3] font-light outline-0 placeholder:text-current placeholder:opacity-70"
        defaultValue={query.name}
        enterKeyHint="search"
        key={query.name}
        name="name"
        placeholder={m.catalog_search_placeholder()}
        ref={input}
        spellCheck={false}
        type="search"
      />
      <kbd className="border-soft/50 border px-[7px] py-0.5 text-[11px] font-medium opacity-75">
        /
      </kbd>
    </form>
  );
}
