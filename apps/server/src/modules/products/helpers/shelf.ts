import type { Tx } from "@rechop/server/lib/db";
import { anyOf, rowColumn } from "@rechop/server/lib/db";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { and, asc, eq, exists, sql } from "drizzle-orm";

import {
  inventoryTable,
  shelfListingTable,
  shelfTable,
  storeTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import type * as InventoryModel from "../../inventories/model";
import { leftIn } from "../../locations/helpers/queries";
import { SHELF_LISTED } from "../constants";
import type * as ProductModel from "../model";
import { choiceDraws, packStats } from "./choice";
import { fillChoices } from "./fill";
import type { ShelfKey } from "./variant-states";
import { ratioOf, shelfState, variantStates } from "./variant-states";

type StockState = InventoryModel.stockState;
type Among = (column: SQLWrapper) => SQL | undefined;

export const shelfSold = (tx: Pick<Tx, "select">) =>
  exists(
    tx
      .select({ id: storeTable.id })
      .from(storeTable)
      .where(
        and(
          eq(storeTable.stockPoolId, shelfTable.stockPoolId),
          eq(storeTable.priceListId, shelfTable.priceListId),
        ),
      ),
  );

async function shelvedStates(
  tx: Pick<Tx, "$with" | "with" | "select" | "selectDistinct">,
  among: Among,
  shelves: ShelfKey[],
  packs: boolean,
) {
  const fills = new Map<string, ReturnType<typeof fillChoices>>();
  if (packs) {
    for (const id of new Set(shelves.map(({ stockPoolId }) => stockPoolId))) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
      fills.set(id, fillChoices(await choiceDraws(tx, among, { id })));
    }
  }
  return variantStates(tx, among, packStats(tx, among, new Map()), {
    shelves,
    fills,
  });
}

interface Listed {
  id: string;
  kind: ProductModel.productKind;
}

export async function shelfStates(
  tx: Pick<Tx, "$with" | "with" | "select" | "selectDistinct">,
  shelf: ShelfKey,
  products: Listed[],
) {
  const ids = products.map(({ id }) => id);
  const { stockPoolId, priceListId } = shelfTable;
  const stored = ids.length
    ? await tx
        .select({
          ready: shelfTable.ready,
          productId: shelfListingTable.productId,
          stockState: shelfListingTable.stockState,
        })
        .from(shelfTable)
        .leftJoin(
          shelfListingTable,
          and(
            eq(shelfListingTable.stockPoolId, stockPoolId),
            eq(shelfListingTable.priceListId, priceListId),
            anyOf(shelfListingTable.productId, ids),
          ),
        )
        .where(
          and(
            eq(stockPoolId, shelf.stockPoolId),
            eq(priceListId, shelf.priceListId),
          ),
        )
    : [];
  return stored[0]?.ready
    ? new Map(
        stored.flatMap(({ productId, stockState }) =>
          productId && stockState ? [[productId, stockState] as const] : [],
        ),
      )
    : await countedStates(tx, shelf, products);
}

async function listedStates(
  tx: Pick<Tx, "$with" | "with" | "select" | "selectDistinct">,
  among: Among,
  shelves: ShelfKey[],
  packs: boolean,
) {
  const variants = await shelvedStates(tx, among, shelves, packs);
  const alone = sql`filter (where ${variants.alone})`;
  return tx
    .select({
      priceListId: variants.priceListId,
      productId: variants.productId,
      stockPoolId: variants.stockPoolId,
      stockState:
        sql<StockState>`(${shelfState(variants, alone)})::"StockState"`.as(
          "stockState",
        ),
    })
    .from(variants)
    .groupBy(variants.priceListId, variants.productId, variants.stockPoolId)
    .having(sql`count(*) ${alone} > 0`)
    .as("states");
}

export async function countedShelves(
  tx: Pick<Tx, "$with" | "with" | "select" | "selectDistinct">,
  shelves: ShelfKey[],
  products: Listed[],
) {
  if (!(products.length && shelves.length)) {
    return [];
  }
  const ids = products.map(({ id }) => id);
  return await tx.select().from(
    await listedStates(
      tx,
      (column) => anyOf(column, ids),
      shelves,
      products.some(({ kind }) => kind === "BUNDLE"),
    ),
  );
}

async function countedStates(
  tx: Pick<Tx, "$with" | "with" | "select" | "selectDistinct">,
  shelf: ShelfKey,
  products: Listed[],
) {
  const rows = await countedShelves(tx, [shelf], products);
  return new Map(
    rows.map(({ productId, stockState }) => [productId, stockState]),
  );
}

const excluded = (key: (typeof SHELF_LISTED)[number]) =>
  rowColumn("excluded", shelfListingTable[key]);

export async function refreshShelves(
  tx: Pick<
    Tx,
    "$with" | "with" | "select" | "selectDistinct" | "insert" | "delete"
  >,
  {
    productIds,
    packs,
    only,
  }: { only?: ShelfKey; packs: boolean; productIds?: string[] },
) {
  const { stockPoolId, priceListId } = shelfTable;
  const shelves = only
    ? [only]
    : await tx
        .select({ stockPoolId, priceListId })
        .from(shelfTable)
        .where(shelfSold(tx))
        .orderBy(asc(stockPoolId), asc(priceListId))
        .for("key share", { of: shelfTable });
  if (!shelves.length) {
    return;
  }
  const states = await listedStates(
    tx,
    (column) => productIds && anyOf(column, productIds),
    shelves,
    packs,
  );
  const { dimension, id, productId } = inventoryTable;
  const left = leftIn(states.stockPoolId, id);
  const single = sql`count(distinct ${dimension}) = 1`;
  const own = tx
    .select({
      stockDimension: sql`case when ${single} then min(${dimension}) end`.as(
        "stockDimension",
      ),
      totalStock: sql`case when ${single} then sum(${left})::bigint end`.as(
        "totalStock",
      ),
      stockRatio: sql`min(${ratioOf(left)})`.as("stockRatio"),
    })
    .from(inventoryTable)
    .where(
      and(
        eq(productId, states.productId),
        exists(
          tx
            .select({ id: variantInventoryTable.variantId })
            .from(variantInventoryTable)
            .where(
              and(
                eq(variantInventoryTable.inventoryId, id),
                eq(variantInventoryTable.productId, states.productId),
              ),
            ),
        ),
      ),
    )
    .as("own");
  await tx
    .insert(shelfListingTable)
    .select(
      tx
        .select({
          priceListId: states.priceListId,
          productId: states.productId,
          stockPoolId: states.stockPoolId,
          stockState: states.stockState,
          stockDimension: own.stockDimension,
          totalStock: own.totalStock,
          stockRatio: own.stockRatio,
        })
        .from(states)
        .leftJoinLateral(own, sql`true`),
    )
    .onConflictDoUpdate({
      target: [
        shelfListingTable.priceListId,
        shelfListingTable.productId,
        shelfListingTable.stockPoolId,
      ],
      set: Object.fromEntries(SHELF_LISTED.map((key) => [key, excluded(key)])),
      setWhere: sql`(${sql.join(
        SHELF_LISTED.map((key) => shelfListingTable[key]),
        sql`, `,
      )}) is distinct from (${sql.join(SHELF_LISTED.map(excluded), sql`, `)})`,
    });
}
