import type { Tx } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, count, eq, inArray, sql } from "drizzle-orm";

import {
  categoryTable,
  productListingTable,
  productTable,
  productTranslationTable,
  shelfListingTable,
} from "../../../../drizzle/schema";
import { SKIP_MAX } from "../../constants";
import { carries } from "../../stores/helpers/assortment";
import type * as ProductModel from "../model";
import type { StoreShelf } from "./queries";
import { listedProduct, searched, stockedIn, translatedIn } from "./queries";

type Filters = Pick<
  ProductModel.facetsQuery,
  "status" | "kind" | "categories" | "stock" | "assortment"
>;

interface Counter {
  byCategory: (
    filters: Filters,
  ) => Record<string, number> | Promise<Record<string, number>>;
  count: (filters: Filters) => number | Promise<number>;
}

const ENOUGH = sql.raw(`limit ${SKIP_MAX + 1}`);

const sourceOf = (
  store: StoreShelf | undefined,
  { status, kind, categories, stock, assortment }: Filters,
  among?: SQL,
) => {
  const shelf = stock === "untracked" ? undefined : store;
  const listing = shelf ? shelfListingTable : productListingTable;
  const id = stock ? listing.productId : productTable.id;
  const ofProduct = and(
    status && eq(productTable.status, status).inlineParams(),
    kind && eq(productTable.kind, kind).inlineParams(),
    categories?.length
      ? inArray(productTable.categoryId, categories)
      : undefined,
    among,
  );
  const ofStock =
    stock === "untracked"
      ? eq(productListingTable.stockCount, 0).inlineParams()
      : stock &&
        and(
          eq(listing.stockState, stock).inlineParams(),
          shelf && eq(shelfListingTable.stockPoolId, shelf.stockPoolId),
          shelf && eq(shelfListingTable.priceListId, shelf.priceListId),
          shelf && carries(shelf, id),
        );
  return {
    id,
    table: stock ? listing : productTable,
    joined: Boolean(stock && ofProduct),
    where: and(
      ofProduct,
      ofStock,
      store && assortment ? carries(store, id, assortment === "in") : undefined,
    ),
  };
};

const limited = (tx: Tx, ...filtered: Parameters<typeof sourceOf>) => {
  const { id, joined, table, where } = sourceOf(...filtered);
  const rows = tx.select({ id }).from(table).where(where).$dynamic();
  if (joined) {
    rows.innerJoin(productTable, eq(productTable.id, id));
  }
  return tx.$count(sql`(${rows} ${ENOUGH}) as counted`);
};

const perCategory = async (
  tx: Tx,
  store: StoreShelf | undefined,
  filters: Filters,
) => {
  if (filters.stock) {
    const { id, table, where } = sourceOf(store, filters);
    return await tx
      .select({ id: productTable.categoryId, count: count() })
      .from(table)
      .innerJoin(productTable, eq(productTable.id, id))
      .where(where)
      .groupBy(productTable.categoryId);
  }
  return await tx
    .select({
      id: categoryTable.id,
      count: limited(
        tx,
        store,
        filters,
        eq(productTable.categoryId, categoryTable.id),
      ),
    })
    .from(categoryTable);
};

const indexed = (tx: Tx, store: StoreShelf | undefined): Counter => ({
  count: async (filters) => await limited(tx, store, filters),
  async byCategory(filters) {
    if (filters.kind === "BUNDLE") {
      return {};
    }
    const categories = await perCategory(tx, store, filters);
    return Object.fromEntries(
      categories.flatMap(({ id, count: products }) =>
        id && products ? [[id, products]] : [],
      ),
    );
  },
});

async function named(
  tx: Tx,
  store: StoreShelf | undefined,
  { locale, name }: Pick<ProductModel.facetsQuery, "locale"> & { name: string },
): Promise<Counter> {
  const grouped = tx
    .select({
      status: productTable.status,
      kind: productTable.kind,
      categoryId: productTable.categoryId,
      stockState: (store ? shelfListingTable : productListingTable).stockState,
      untracked: sql<boolean>`${productListingTable.stockCount} = 0`,
      carried: store
        ? sql<boolean>`${carries(store, productTable.id)}`
        : sql<boolean>`true`,
      count: count(),
    })
    .from(productTable)
    .innerJoin(productTranslationTable, translatedIn(locale))
    .innerJoin(productListingTable, listedProduct)
    .$dynamic();
  if (store) {
    grouped.leftJoin(shelfListingTable, stockedIn(store));
  }
  const groups = await grouped
    .where(searched(locale, name))
    .groupBy(sql`1, 2, 3, 4, 5, 6`);
  const kept = ({ status, kind, categories, stock, assortment }: Filters) =>
    groups.filter(
      (group) =>
        (!status || group.status === status) &&
        (!kind || group.kind === kind) &&
        (!categories?.length ||
          (group.categoryId !== null &&
            categories.includes(group.categoryId))) &&
        (!stock ||
          (stock === "untracked"
            ? group.untracked
            : group.stockState === stock)) &&
        (!assortment || group.carried === (assortment === "in")),
    );
  return {
    count: (filters) =>
      kept(filters).reduce((sum, group) => sum + group.count, 0),
    byCategory(filters) {
      const found: Record<string, number> = {};
      for (const { categoryId, count: products } of kept(filters)) {
        if (categoryId) {
          found[categoryId] = (found[categoryId] ?? 0) + products;
        }
      }
      return found;
    },
  };
}

const capped = (...found: number[]) => {
  const total = found.reduce((sum, products) => sum + products, 0);
  return { count: Math.min(total, SKIP_MAX), more: total > SKIP_MAX };
};

export async function facetCounts(
  tx: Tx,
  { locale, name, ...filters }: ProductModel.facetsQuery,
  store: StoreShelf | undefined,
): Promise<Omit<ProductModel.facets, "preparing">> {
  const { count: products, byCategory } = name
    ? await named(tx, store, { locale, name })
    : indexed(tx, store);
  const [
    published,
    draft,
    archived,
    single,
    bundle,
    low,
    out,
    untracked,
    all,
    allPublished,
    allDraft,
    allLow,
    allOut,
    categories,
  ] = await Promise.all([
    products({ ...filters, status: "PUBLISHED" }),
    products({ ...filters, status: "DRAFT" }),
    products({ ...filters, status: "ARCHIVED" }),
    products({ ...filters, kind: "SINGLE" }),
    products({ ...filters, kind: "BUNDLE" }),
    products({ ...filters, stock: "low" }),
    products({ ...filters, stock: "out" }),
    products({ ...filters, stock: "untracked" }),
    products({}),
    products({ status: "PUBLISHED" }),
    products({ status: "DRAFT" }),
    products({ stock: "low" }),
    products({ stock: "out" }),
    byCategory({ ...filters, categories: undefined }),
  ]);
  return {
    status: {
      ALL: capped(published, draft, archived),
      PUBLISHED: capped(published),
      DRAFT: capped(draft),
      ARCHIVED: capped(archived),
    },
    kind: {
      ALL: capped(single, bundle),
      SINGLE: capped(single),
      BUNDLE: capped(bundle),
    },
    stock: {
      low: capped(low),
      out: capped(out),
      untracked: capped(untracked),
    },
    category: Object.fromEntries(
      Object.entries(categories).map(([id, found]) => [id, capped(found)]),
    ),
    stats: {
      all: capped(all),
      published: capped(allPublished),
      draft: capped(allDraft),
      low: capped(allLow),
      out: capped(allOut),
    },
  };
}
