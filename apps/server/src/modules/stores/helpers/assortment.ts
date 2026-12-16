import type { SQLWrapper } from "drizzle-orm";
import { and, eq, exists, notExists } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { storeProductTable } from "../../../../drizzle/schema";
import type { StorePricing } from "../../price-lists/model";

const excepted = (storeId: string, productId: SQLWrapper) =>
  new QueryBuilder()
    .select({ productId: storeProductTable.productId })
    .from(storeProductTable)
    .where(
      and(
        eq(storeProductTable.storeId, storeId),
        eq(storeProductTable.productId, productId),
      ),
    );

export const carries = (
  { id, assortment }: Pick<StorePricing, "id" | "assortment">,
  productId: SQLWrapper,
  carried = true,
) =>
  ((assortment === "ALL") === carried ? notExists : exists)(
    excepted(id, productId),
  );
