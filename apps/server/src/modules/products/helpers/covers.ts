import type { AnyColumn } from "drizzle-orm";
import { eq, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { imageTable, variantImageTable } from "../../../../drizzle/schema";

export const coverOf = (
  { productId, variantId }: { productId: AnyColumn; variantId: AnyColumn },
  url: typeof imageTable.urlThumb | typeof imageTable.urlMedium,
) =>
  sql<string | null>`coalesce((${new QueryBuilder()
    .select({ url })
    .from(variantImageTable)
    .innerJoin(imageTable, eq(imageTable.id, variantImageTable.imageId))
    .where(eq(variantImageTable.variantId, variantId))
    .orderBy(variantImageTable.position)
    .limit(1)}), (${new QueryBuilder()
    .select({ url })
    .from(imageTable)
    .where(eq(imageTable.productId, productId))
    .orderBy(imageTable.position)
    .limit(1)}))`;
