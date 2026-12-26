import { createFileRoute, Link } from "@tanstack/react-router";

import { ProductCard } from "../../components/product-card";
import { rechop, STORE_ID } from "../../lib/rechop";
import { useShop } from "../../lib/shop";
import { textsOf } from "../../lib/texts";

const PAGE_SIZE = 24;

interface Search {
  category?: string;
  page?: number;
}

export const Route = createFileRoute("/{-$locale}/")({
  validateSearch: (search: Record<string, unknown>): Search => {
    const page = Number(search.page);
    return {
      ...(typeof search.category === "string" && { category: search.category }),
      ...(Number.isInteger(page) && page > 1 && { page }),
    };
  },
  loaderDeps: ({ search: { category, page } }) => ({ category, page }),
  loader: async ({ context: { locale }, deps: { category, page = 1 } }) => {
    const path = { storeId: STORE_ID };
    const [products, categories] = await Promise.all([
      rechop.GET("/stores/{storeId}/products", {
        params: {
          path,
          query: {
            locale,
            skip: (page - 1) * PAGE_SIZE,
            take: PAGE_SIZE + 1,
            sortBy: "name",
            ...(category && { categories: [category] }),
          },
        },
      }),
      rechop.GET("/stores/{storeId}/categories", {
        params: { path, query: { locale, take: 50 } },
      }),
    ]);
    if (products.error) {
      throw new Error(products.error.detail ?? products.error.title);
    }
    if (categories.error) {
      throw new Error(categories.error.detail ?? categories.error.title);
    }
    return {
      categories: categories.data,
      more: products.data.length > PAGE_SIZE,
      products: products.data.slice(0, PAGE_SIZE),
    };
  },
  head: ({ match }) => ({
    meta: [
      {
        title: `${textsOf(match.context.locale).catalogTitle} · ${match.context.store.name}`,
      },
    ],
  }),
  component: Catalog,
});

function Catalog() {
  const { categories, more, products } = Route.useLoaderData();
  const { category, page = 1 } = Route.useSearch();
  const { prefix, texts } = useShop();
  const params = { locale: prefix };
  return (
    <div className="grid gap-8">
      <h1 className="text-4xl sm:text-5xl">{texts.catalogTitle}</h1>
      {categories.length > 1 ? (
        <nav aria-label={texts.products}>
          <ul className="flex flex-wrap gap-2">
            {[{ id: undefined, name: texts.allProducts }, ...categories].map(
              ({ id, name }) => (
                <li key={id ?? "all"}>
                  <Link
                    aria-current={id === category ? "page" : undefined}
                    className="button-ghost aria-[current]:bg-ink aria-[current]:text-paper min-h-9 rounded-full first-letter:uppercase"
                    params={params}
                    search={id ? { category: id } : {}}
                    to="/{-$locale}"
                  >
                    {name}
                  </Link>
                </li>
              ),
            )}
          </ul>
        </nav>
      ) : null}
      {products.length ? (
        <ul className="grid grid-cols-2 gap-x-5 gap-y-10 md:grid-cols-3 lg:grid-cols-4">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </ul>
      ) : (
        <p className="text-mute">{texts.noProducts}</p>
      )}
      {page > 1 || more ? (
        <nav className="flex justify-between gap-4">
          {page > 1 ? (
            <Link
              className="button-ghost"
              params={params}
              search={{ category, page: page - 1 }}
              to="/{-$locale}"
            >
              {texts.previous}
            </Link>
          ) : (
            <span />
          )}
          {more ? (
            <Link
              className="button-ghost"
              params={params}
              search={{ category, page: page + 1 }}
              to="/{-$locale}"
            >
              {texts.next}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
