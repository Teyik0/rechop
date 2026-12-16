import type { Tx } from "@rechop/server/lib/db";
import { anyOf } from "@rechop/server/lib/db";
import type { SQLWrapper } from "drizzle-orm";
import { and, eq, sql } from "drizzle-orm";

import { priceTable } from "../../../../drizzle/schema";
import { leftIn } from "../../locations/helpers/queries";
import type { StorePricing } from "../../price-lists/model";
import type * as ProductModel from "../model";
import { choiceDraws, packStats } from "./choice";
import { fillChoices } from "./fill";
import { shelfState, variantStates } from "./listing";

type StockState = ProductModel.productListItem["stockState"];

export async function shelfStates(
  tx: Pick<Tx, "$with" | "with" | "select" | "selectDistinct">,
  {
    priceListId,
    stockPoolId,
  }: Pick<StorePricing, "priceListId" | "stockPoolId">,
  products: { id: string; kind: ProductModel.productKind }[],
) {
  if (!products.length) {
    return new Map<string, StockState>();
  }
  const ids = products.map(({ id }) => id);
  const among = (column: SQLWrapper) => anyOf(column, ids);
  const draws = products.some(({ kind }) => kind === "BUNDLE")
    ? await choiceDraws(tx, among, { id: stockPoolId })
    : [];
  const variants = variantStates(
    tx,
    among,
    packStats(tx, among, fillChoices(draws)),
    (stock) =>
      sql`case when ${stock.id} is not null then ${leftIn(stockPoolId, stock.id)} end`,
  );
  const alone = sql`filter (where ${variants.alone})`;
  const rows = await tx
    .select({
      productId: variants.productId,
      stockState: sql<StockState>`${shelfState(variants, alone)}`,
    })
    .from(variants)
    .innerJoin(
      priceTable,
      and(
        eq(priceTable.variantId, variants.variantId),
        eq(priceTable.priceListId, priceListId),
      ),
    )
    .groupBy(variants.productId)
    .having(sql`count(*) ${alone} > 0`);
  return new Map(
    rows.map(({ productId, stockState }) => [productId, stockState]),
  );
}
