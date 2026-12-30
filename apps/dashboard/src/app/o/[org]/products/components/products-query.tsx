import * as ProductModel from "@rechop/server/modules/products/model";
import { uuid } from "@rechop/server/modules/shared";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import type { ReactNode } from "react";
import { createContext, use } from "react";

import { useQueryState } from "../../../../../components/filters";
import { useNavigate } from "../../../../../components/link";
import { m } from "../../../../../paraglide/messages";

export const productsQuery = t.Object(
  {
    ...t.Omit(ProductModel.getQuery, ["skip", "take", "collection", "locale"])
      .properties,
    edit: t.Optional(uuid),
  },
  { additionalProperties: false },
);
export type ProductsQuery = UnwrapSchema<typeof productsQuery>;

export const listQuery = ({
  assortment,
  categories,
  kind,
  name,
  sortBy,
  sortDir,
  status,
  stock,
  storeId,
}: ProductsQuery) => ({
  assortment,
  categories,
  kind,
  name,
  sortBy,
  sortDir,
  status,
  stock,
  storeId,
});

export const STATUSES = ProductModel.productStatus.anyOf.map((s) => s.const);

export const STATUS = {
  DRAFT: m.products_status_draft,
  PUBLISHED: m.products_status_published,
  ARCHIVED: m.products_status_archived,
} satisfies Record<ProductModel.productStatus, () => string>;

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
