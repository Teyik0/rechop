import { createFileRoute, notFound } from "@tanstack/react-router";

import { PackView } from "../../../components/pack-view";
import { SingleView } from "../../../components/single-view";
import { rechop, STORE_ID } from "../../../lib/rechop";

export const Route = createFileRoute("/{-$locale}/products/$slug")({
  loader: async ({ context: { locale }, params: { slug } }) => {
    const { data, error, response } = await rechop.GET(
      "/stores/{storeId}/products/slug/{slug}",
      { params: { path: { storeId: STORE_ID, slug }, query: { locale } } },
    );
    if (response.status === 404) {
      throw notFound();
    }
    if (error) {
      throw new Error(error.detail ?? error.title);
    }
    return data;
  },
  head: ({ loaderData, match }) => ({
    meta: loaderData
      ? [
          { title: `${loaderData.name} · ${match.context.store.name}` },
          {
            name: "description",
            content: loaderData.description.slice(0, 160),
          },
          { property: "og:title", content: loaderData.name },
          ...(loaderData.images[0]
            ? [{ property: "og:image", content: loaderData.images[0].urlLarge }]
            : []),
        ]
      : [],
  }),
  component: ProductPage,
});

function ProductPage() {
  const product = Route.useLoaderData();
  return product.kind === "BUNDLE" ? (
    <PackView key={product.id} pack={product} />
  ) : (
    <SingleView key={product.id} product={product} />
  );
}
