import type { languageCode } from "@spice-world/server/modules/locales/model";
import type { publicListItem } from "@spice-world/server/modules/products/model";
import { getQuery } from "@spice-world/server/modules/products/model";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";
import { t } from "elysia";
import { useEffect, useRef, useState } from "react";

import { ProductCard } from "../../components/product-card";
import { api } from "../../lib/api";
import { storeLocale } from "../../lib/locale";
import { chip, ghost } from "../../lib/styles";

export const route = defineRoute("/collection/")
  .config({
    mode: "isr",
    revalidate: 600,
    tags: ["products", "categories"],
    query: t.Object(
      {
        ...t.Pick(getQuery, ["name", "sortBy", "sortDir"]).properties,
        categories: t.Optional(t.Array(t.String({ maxLength: 100 }))),
      },
      { additionalProperties: false },
    ),
  })
  .loader(async ({ query }) => {
    const locale = await storeLocale();
    const listed = api.categories.get({ query: { locale, take: 100 } });
    const [categories, first] = await Promise.all([
      listed,
      (async () => {
        const families =
          query.categories &&
          familyIds((await listed).data ?? [], query.categories);
        return families?.length === 0
          ? null
          : await api.products.get({
              query: listQuery(query, locale, families, 0),
            });
      })(),
    ]);
    if (categories.error) {
      throw categories.error;
    }
    if (first?.error) {
      throw first.error;
    }
    const products = first?.data ?? [];
    const since = Date.now() - RECENT;
    if (products.length) {
      return {
        categories: categories.data,
        locale,
        products,
        since,
        suggestions: [],
      };
    }
    const { data: suggestions, error } = await api.products.get({
      query: {
        locale,
        collection: "featured",
        status: "PUBLISHED",
        kind: "SINGLE",
        take: 3,
      },
    });
    if (error) {
      throw error;
    }
    return {
      categories: categories.data,
      locale,
      products,
      since,
      suggestions,
    };
  })
  .head(() => ({
    meta: [
      { title: "La collection — Spice World" },
      {
        name: "description",
        content:
          "Toutes nos épices, choisies à la source et conditionnées à Paris.",
      },
    ],
  }))
  .page(({ categories, locale, products, query, since, suggestions }) => {
    const family = query.categories?.[0];
    const sort = sortOf(query);
    const families = new Map(
      categories.map((category) => [category.id, category.name]),
    );
    return (
      <>
        <section className="fog px-gutter text-soft bg-(image:--spot-lead) pt-[120px] pb-10 text-center sm:pt-[150px]">
          <h1 className="text-[clamp(44px,7vw,88px)] leading-none font-light tracking-[-0.035em]">
            La collection
          </h1>
          <p className="mt-4 text-base/[1.6]">
            Toutes nos épices, choisies à la source.
          </p>
          <Search query={query} />
        </section>

        <div className="border-line bg-fog/92 px-gutter sticky top-0 z-1 flex items-center justify-between gap-4 border-b py-3.5">
          <nav
            aria-label="Familles"
            className="-ml-gutter pl-gutter text-label flex gap-1.5 overflow-x-auto uppercase sm:ml-0 sm:flex-wrap sm:pl-0"
          >
            <Link
              aria-current={family ? undefined : "page"}
              className={`${chip} shrink-0`}
              resetScroll={false}
              search={{ ...query, categories: undefined }}
              to="/collection"
            >
              Tout
            </Link>
            {categories.map((category) => (
              <Link
                aria-current={family === category.name ? "page" : undefined}
                className={`${chip} shrink-0`}
                key={category.id}
                resetScroll={false}
                search={{ ...query, categories: [category.name] }}
                to="/collection"
              >
                {category.name}
              </Link>
            ))}
          </nav>
          <details
            className="group text-label relative flex-none uppercase"
            key={sort[0]}
          >
            <summary className="flex min-h-[34px] cursor-pointer list-none items-center gap-1.5 group-open:before:fixed group-open:before:inset-0 group-open:before:bg-black/35 sm:group-open:before:hidden [&::-webkit-details-marker]:hidden">
              Trier <span className="hidden sm:inline">par</span>{" "}
              <b className="border-ink border-b font-medium">{sort[0]}</b>
            </summary>
            <ul className="bg-soft fixed inset-x-0 bottom-0 rounded-t-2xl pt-2 pb-6 shadow-[0_18px_40px_rgb(0_0_0/0.18)] sm:absolute sm:top-[calc(100%+8px)] sm:right-0 sm:bottom-auto sm:left-auto sm:min-w-[220px] sm:rounded-none sm:py-1.5">
              {SORTS.map(([label, value]) => (
                <li key={label}>
                  <Link
                    aria-current={label === sort[0] ? "true" : undefined}
                    className="px-gutter hover:bg-ink/6 sm:text-label flex min-h-12 items-center justify-between text-[13px] aria-[current]:after:content-['✓'] sm:min-h-0 sm:px-[18px] sm:py-2.5"
                    resetScroll={false}
                    search={{ ...query, ...value }}
                    to="/collection"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        </div>

        <section aria-live="polite" className="px-gutter scroll-mt-6 pt-6">
          <h2 className="text-label mb-4 uppercase opacity-80">
            {query.name
              ? `Résultats pour « ${query.name} »`
              : (family ?? "Toutes les épices")}
          </h2>
          {products.length === 0 ? (
            <div className="grid justify-items-center gap-4 pt-[72px] pb-6 text-center">
              <h2 className="text-title">
                {query.name
                  ? `Rien pour « ${query.name} ».`
                  : "Aucune épice ici pour l’instant."}
              </h2>
              <p className="opacity-80">
                Essayez un autre mot, ou parcourez toute la collection.
              </p>
              <Link className={ghost} to="/collection">
                Voir toutes les épices
              </Link>
              {suggestions.length ? (
                <ul
                  aria-label="Suggestions"
                  className="text-label flex flex-wrap justify-center gap-1.5 uppercase"
                >
                  {suggestions.map((product) => (
                    <li key={product.id}>
                      <a className={chip} href={`/produits/${product.slug}`}>
                        {product.name}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : (
            <Results
              categoryIds={familyIds(categories, query.categories)}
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
  });

const PAGE = 24;
const RECENT = 30 * 24 * 3600 * 1000;

type CatalogQuery = Pick<
  getQuery,
  "name" | "categories" | "sortBy" | "sortDir"
>;

const SORTS = [
  ["Nouveautés", { sortBy: "createdAt", sortDir: "desc" }],
  ["Prix croissant", { sortBy: "priceMin", sortDir: "asc" }],
  ["Prix décroissant", { sortBy: "priceMin", sortDir: "desc" }],
  ["Nom, de A à Z", { sortBy: "name", sortDir: "asc" }],
] as const;

const sortOf = ({ sortBy, sortDir }: CatalogQuery) =>
  SORTS.find(
    ([, value]) => value.sortBy === sortBy && value.sortDir === sortDir,
  ) ?? SORTS[0];

const familyIds = (
  categories: { id: string; name: string }[],
  names: string[] | undefined,
) =>
  names &&
  categories.filter(({ name }) => names.includes(name)).map(({ id }) => id);

const listQuery = (
  query: CatalogQuery,
  locale: languageCode,
  categories: string[] | undefined,
  index: number,
) => ({
  ...sortOf(query)[1],
  locale,
  categories,
  name: query.name,
  status: "PUBLISHED" as const,
  kind: "SINGLE" as const,
  skip: index * PAGE,
  take: PAGE + 1,
});

function Results({
  categoryIds,
  families,
  first,
  locale,
  query,
  since,
}: {
  categoryIds: string[] | undefined;
  families: Map<string, string>;
  first: publicListItem[];
  locale: languageCode;
  query: CatalogQuery;
  since: number;
}) {
  const [pages, setPages] = useState([first]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const products = pages.flatMap((page) => page.slice(0, PAGE));
  const hasNext = (pages.at(-1)?.length ?? 0) > PAGE;
  const plural = products.length > 1 ? "s" : "";
  const loadMore = async () => {
    setLoading(true);
    try {
      const { data, error } = await api.products.get({
        query: listQuery(query, locale, categoryIds, pages.length),
      });
      setFailed(error !== null);
      if (data) {
        setPages((previous) => [...previous, data]);
      }
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <ul className="grid grid-cols-2 gap-x-3.5 gap-y-7 md:grid-cols-4">
        {products.map((product) => (
          <ProductCard
            family={
              product.categoryId ? families.get(product.categoryId) : undefined
            }
            fresh={new Date(product.createdAt).getTime() > since}
            key={product.id}
            product={product}
          />
        ))}
      </ul>
      <div className="text-label grid justify-items-center gap-3 pt-10 uppercase">
        {failed ? (
          <p role="alert">Impossible de charger la suite, réessayez.</p>
        ) : null}
        {hasNext ? (
          <button
            className={ghost}
            disabled={loading}
            onClick={loadMore}
            type="button"
          >
            {loading ? "Chargement…" : "Voir plus d’épices"}
          </button>
        ) : null}
        <p className="opacity-80">
          {products.length} épice{plural} affichée{plural}
        </p>
      </div>
    </>
  );
}

function Search({ query }: { query: CatalogQuery }) {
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
      action="/collection"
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
        aria-label="Rechercher une épice"
        autoComplete="off"
        className="min-w-0 flex-1 bg-transparent text-xl/[1.3] font-light outline-0 placeholder:text-current placeholder:opacity-70"
        defaultValue={query.name}
        enterKeyHint="search"
        key={query.name}
        name="name"
        placeholder="Rechercher une épice…"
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
