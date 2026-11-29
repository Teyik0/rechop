import { getQuery } from "@spice-world/server/modules/products/model";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { useEffect, useRef } from "react";

import { ProductCard } from "../../components/product-card";
import { api } from "../../lib/api";

const PAGE = 24;
const RECENT = 30 * 24 * 3600 * 1000;

const catalogQuery = t.Object(
  {
    ...t.Pick(getQuery, ["name", "categories", "sortBy", "sortDir"]).properties,
    page: t.Optional(t.Integer({ minimum: 1, maximum: 20 })),
  },
  { additionalProperties: false },
);
type CatalogQuery = UnwrapSchema<typeof catalogQuery>;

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
      className="search"
      onSubmit={async (event) => {
        event.preventDefault();
        const name = new FormData(event.currentTarget).get("name");
        await navigate({
          to: "/collection",
          search: {
            ...query,
            name: String(name).trim() || undefined,
            page: undefined,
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
        defaultValue={query.name}
        enterKeyHint="search"
        key={query.name}
        name="name"
        placeholder="Rechercher une épice…"
        ref={input}
        spellCheck={false}
        type="search"
      />
      <kbd>/</kbd>
    </form>
  );
}

export const route = defineRoute("/collection/")
  .config({ mode: "ssr", query: catalogQuery })
  .loader(async ({ query }) => {
    const { categories: picked, name, page = 1 } = query;
    const [, sort] = sortOf(query);
    const [categories, pages] = await Promise.all([
      api.categories.get({ query: { take: 100 } }),
      Promise.all(
        Array.from({ length: page }, (_, index) =>
          api.products.get({
            query: {
              ...sort,
              categories: picked,
              name,
              status: "PUBLISHED",
              skip: index * PAGE,
              take: index === page - 1 ? PAGE + 1 : PAGE,
            },
          }),
        ),
      ),
    ]);
    if (categories.error) {
      throw categories.error;
    }
    const loaded = pages.flatMap((result) => {
      if (result.error) {
        throw result.error;
      }
      return result.data;
    });
    const products = loaded.slice(0, page * PAGE);
    const more = loaded.length > products.length;
    const since = Date.now() - RECENT;
    if (products.length) {
      return {
        categories: categories.data,
        more,
        products,
        since,
        suggestions: [],
      };
    }
    const { data: suggestions, error } = await api.products.get({
      query: { collection: "featured", status: "PUBLISHED", take: 3 },
    });
    if (error) {
      throw error;
    }
    return { categories: categories.data, more, products, since, suggestions };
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
  .page(({ categories, more, products, query, since, suggestions }) => {
    const page = query.page ?? 1;
    const family = query.categories?.[0];
    const sort = sortOf(query);
    const families = new Map(
      categories.map((category) => [category.id, category.name]),
    );
    const plural = products.length > 1 ? "s" : "";
    return (
      <>
        <section className="lead fog">
          <h1>La collection</h1>
          <p className="sub">Toutes nos épices, choisies à la source.</p>
          <Search query={query} />
        </section>

        <div className="tools">
          <nav aria-label="Familles" className="chips mono">
            <Link
              aria-current={family ? undefined : "page"}
              className="chip"
              resetScroll={false}
              search={{ ...query, categories: undefined, page: undefined }}
              to="/collection"
            >
              Tout
            </Link>
            {categories.map((category) => (
              <Link
                aria-current={family === category.name ? "page" : undefined}
                className="chip"
                key={category.id}
                resetScroll={false}
                search={{
                  ...query,
                  categories: [category.name],
                  page: undefined,
                }}
                to="/collection"
              >
                {category.name}
              </Link>
            ))}
          </nav>
          <details className="sort mono" key={sort[0]}>
            <summary>
              Trier <span className="by">par</span> <b>{sort[0]}</b>
            </summary>
            <ul>
              {SORTS.map(([label, value]) => (
                <li key={label}>
                  <Link
                    aria-current={label === sort[0] ? "true" : undefined}
                    className="opt"
                    resetScroll={false}
                    search={{ ...query, ...value, page: undefined }}
                    to="/collection"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        </div>

        <section aria-live="polite" className="sec list">
          <p className="label mono dim">
            {query.name
              ? `Résultats pour « ${query.name} »`
              : (family ?? "Toutes les épices")}
          </p>
          {products.length ? (
            <>
              <ul className="cards">
                {products.map((product) => (
                  <ProductCard
                    family={
                      product.categoryId
                        ? families.get(product.categoryId)
                        : undefined
                    }
                    fresh={new Date(product.createdAt).getTime() > since}
                    key={product.id}
                    product={product}
                  />
                ))}
              </ul>
              <div className="more mono">
                {more && page < 20 ? (
                  <Link
                    className="btn ghost"
                    resetScroll={false}
                    search={{ ...query, page: page + 1 }}
                    to="/collection"
                  >
                    Voir plus d’épices
                  </Link>
                ) : null}
                <p className="dim">
                  {products.length} épice{plural} affichée{plural}
                </p>
              </div>
            </>
          ) : (
            <div className="empty">
              <h2>
                {query.name
                  ? `Rien pour « ${query.name} ».`
                  : "Aucune épice ici pour l’instant."}
              </h2>
              <p className="dim">
                Essayez un autre mot, ou parcourez toute la collection.
              </p>
              <Link className="btn ghost mono" to="/collection">
                Voir toutes les épices
              </Link>
              {suggestions.length ? (
                <ul aria-label="Suggestions" className="chips mono">
                  {suggestions.map((product) => (
                    <li key={product.id}>
                      <a className="chip" href={`/produits/${product.slug}`}>
                        {product.name}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          )}
        </section>
      </>
    );
  });
