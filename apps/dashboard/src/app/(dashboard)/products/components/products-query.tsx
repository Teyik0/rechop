import * as ProductModel from "@spice-world/server/modules/products/model";
import { uuid } from "@spice-world/server/modules/shared";
import { useNavigate, useRouter } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import type { ReactNode } from "react";
import { createContext, use } from "react";

import { useQueryState } from "../../../../components/filters";

export const productsQuery = t.Object(
  {
    ...t.Omit(ProductModel.getQuery, [
      "skip",
      "take",
      "collection",
      "contains",
      "locale",
    ]).properties,
    edit: t.Optional(uuid),
  },
  { additionalProperties: false },
);
export type ProductsQuery = UnwrapSchema<typeof productsQuery>;

export const listQuery = ({
  categories,
  kind,
  name,
  sortBy,
  sortDir,
  status,
  stock,
}: ProductsQuery) => ({
  categories,
  kind,
  name,
  sortBy,
  sortDir,
  status,
  stock,
});

export const STATUSES = ProductModel.productStatus.anyOf.map((s) => s.const);

function useOptimisticQuery(query: ProductsQuery) {
  const navigate = useNavigate();
  return useQueryState(query, (search) =>
    navigate({ to: "/products", search, replace: true }),
  );
}

const ProductsQueryContext = createContext<ReturnType<
  typeof useOptimisticQuery
> | null>(null);

export function ProductsQueryProvider({
  children,
  query,
}: {
  children: ReactNode;
  query: ProductsQuery;
}) {
  return (
    <ProductsQueryContext value={useOptimisticQuery(query)}>
      {children}
    </ProductsQueryContext>
  );
}

export function useProductsQuery() {
  const context = use(ProductsQueryContext);
  if (!context) {
    throw new Error(
      "useProductsQuery must be used within ProductsQueryProvider",
    );
  }
  return context;
}

export function usePrefetchQuery(query: ProductsQuery) {
  const { prefetch } = useRouter();
  return (patch: Partial<ProductsQuery>) =>
    prefetch({ to: "/products", search: { ...query, ...patch } });
}
