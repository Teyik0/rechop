import type * as CategoryModel from "@rechop/server/modules/categories/model";
import { adminCategory } from "@rechop/server/modules/categories/model";
import { resolveCategory } from "@rechop/server/modules/locales/resolve";
import { Await, defer, defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { EditorSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { organizationSlug } from "../../../../lib/organization";
import { m } from "../../../../paraglide/messages";
import { packView } from "../components/pack-draft";
import { PackEditor } from "../components/pack-editor";
import { ProductEditor } from "../components/product-editor";
import { productView } from "../components/product-view";

export const route = defineRoute("/$org/products/$slug/")
  .config({
    mode: "ssr",
    params: t.Object({ org: organizationSlug, slug: t.String() }),
  })
  .loader(async ({ headers: { cookie }, catalogLocale, params }) => {
    const locale = await catalogLocale;
    const lists = (async () => {
      try {
        const results = await Promise.all([
          api.categories.get({
            query: { locale, take: 100 },
            headers: { cookie },
          }),
          api.collections.get({ headers: { cookie } }),
          api.seller.get({ headers: { cookie } }),
        ]);
        return { results };
      } catch (error) {
        return { error };
      }
    })();
    const product = await api.products
      .slug({ slug: params.slug })
      .get({ query: { locale }, headers: { cookie } });
    if (product.error) {
      if (product.error.status === 404) {
        notFound();
      }
      throw product.error;
    }
    const view = product.data;
    if (view.kind === "BUNDLE") {
      const collections = (async () => {
        const settled = await lists;
        if ("error" in settled) {
          throw settled.error;
        }
        const [, list, seller] = settled.results;
        if (list.error) {
          throw list.error;
        }
        return {
          categories: [] as CategoryModel.listedCategory[],
          collections: list.data,
          vatExempt: seller.data?.vatExempt,
        };
      })();
      return defer({
        options: collections,
        product: packView(view, locale),
      });
    }
    const { categoryId } = view;
    const options = (async () => {
      const settled = await lists;
      if ("error" in settled) {
        throw settled.error;
      }
      const [categories, collections, seller] = settled.results;
      const vatExempt = seller.data?.vatExempt;
      if (categories.error) {
        throw categories.error;
      }
      if (collections.error) {
        throw collections.error;
      }
      if (categories.data.some(({ id }) => id === categoryId)) {
        return {
          categories: categories.data,
          collections: collections.data,
          vatExempt,
        };
      }
      const current = await api
        .categories({ id: categoryId })
        .get({ query: { locale }, headers: { cookie } });
      if (current.error) {
        throw current.error;
      }
      return {
        categories: [
          ...categories.data,
          resolveCategory(adminCategory(current.data), locale),
        ],
        collections: collections.data,
        vatExempt,
      };
    })();
    return defer({
      options,
      product: productView(view, locale),
    });
  })
  .head(({ product }) => ({
    meta: [{ title: `${product.name} — Rechop` }],
  }))
  .page(({ options, product }) => (
    <Page
      parents={[{ label: m.common_nav_products(), to: "/products" }]}
      title={product.name}
    >
      <Await fallback={<EditorSkeleton />} key={product.id} resolve={options}>
        {(loaded) =>
          product.kind === "BUNDLE" ? (
            <PackEditor
              initialCollections={loaded.collections}
              pack={product}
              vatExempt={loaded.vatExempt}
            />
          ) : (
            <ProductEditor
              initialCategories={loaded.categories}
              initialCollections={loaded.collections}
              product={product}
              vatExempt={loaded.vatExempt}
            />
          )
        }
      </Await>
    </Page>
  ));
