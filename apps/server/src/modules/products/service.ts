import {
  MAX_CDN_AGE_MINUTES,
  purgeOnSuccess,
  tag,
} from "@spice-world/server/lib/cdn";
import { catchConstraints, db, rowColumn } from "@spice-world/server/lib/db";
import type { MultiSizeUploadData } from "@spice-world/server/lib/images";
import {
  claimUploads,
  enqueueImageCheck,
  uploadColumns,
  uploadFiles,
} from "@spice-world/server/lib/images";
import {
  and,
  asc,
  count,
  desc,
  EmptyFilter,
  eq,
  exists,
  getColumns,
  gt,
  inArray,
  lte,
  max,
  min,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { status } from "elysia";

import {
  attributeValueToProductVariantTable,
  categoryTable,
  collectionProductTable,
  collectionTable,
  commentTable,
  imageTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productListingTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../drizzle/schema";
import { categoryService } from "../categories/service";
import type * as InventoryModel from "../inventories/model";
import type { ExpectedVersion, uuidGuard } from "../shared";
import { uploadFileErrStatus } from "../shared";
import {
  InsufficientStock,
  ProductCategoryNotFound,
  ProductCollectionNotFound,
  ProductHasComments,
  ProductNameTaken,
  ProductNotFound,
  ProductReserved,
  ProductVersionConflict,
  StockInUse,
  StockLimitExceeded,
  StockNameTaken,
  StockNotFound,
  StockReserved,
  VariantAttributeValueNotFound,
  VariantReserved,
  VariantSkuTaken,
} from "./errors";
import type * as ProductModel from "./model";
import { validateChange } from "./validators/change";
import { hasProductChanges } from "./validators/has-changes";
import { validateImages } from "./validators/images";
import { validateStock, validateStockIds } from "./validators/stock";
import { validateVariantIds } from "./validators/variants";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const RELINKED = Symbol("relinked");

/** A new name moves a page to a new slug and a new status can hide it: drop those pages. */
const productPurge = (ids: string[], pagesMayMove: boolean) => {
  const pages = ids.map(tag.product);
  return pagesMayMove
    ? { stale: [tag.products], gone: pages }
    : { stale: [tag.products, ...pages] };
};
type ProductKey = { id: string } | { slug: string };

export const available = sql<number>`${inventoryTable.onHand} - ${inventoryTable.reserved}`;
const stockRatio = sql`(${available})::float8 / greatest(${inventoryTable.lowStockAt}, 1)`;

const LISTED = [
  "stockState",
  "stockDimension",
  "totalStock",
  "stockCount",
  "variantCount",
  "priceMin",
  "priceMax",
  "stockRatio",
] as const;
const excluded = (key: (typeof LISTED)[number]) =>
  rowColumn("excluded", productListingTable[key]);
const differs = (key: (typeof LISTED)[number]) =>
  sql`${rowColumn("old", productListingTable[key])} is distinct from ${rowColumn("new", productListingTable[key])}`;

export async function refreshListing(
  tx: Pick<Tx, "select" | "selectDistinct" | "insert">,
  productIds?: string[],
) {
  if (productIds?.length === 0) {
    return [];
  }
  const among = (column: SQLWrapper) =>
    productIds && sql`${column} = any(${`{${productIds.join(",")}}`}::uuid[])`;
  await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(among(productTable.id))
    .orderBy(asc(productTable.id))
    .for("no key update");
  const { quantityPerUnit } = variantInventoryTable;
  const { lowStockAt, dimension } = inventoryTable;
  const variants = tx
    .select({
      productId: productVariantTable.productId,
      price: productVariantTable.price,
      sellable:
        sql<boolean>`coalesce(bool_and(${available} >= ${quantityPerUnit}), true)`.as(
          "sellable",
        ),
      low: sql<boolean>`coalesce(bool_or(${available} <= ${lowStockAt}) filter (where ${inventoryTable.productId} = ${productVariantTable.productId}), false)`.as(
        "low",
      ),
    })
    .from(productVariantTable)
    .leftJoin(
      variantInventoryTable,
      eq(variantInventoryTable.variantId, productVariantTable.id),
    )
    .leftJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .where(among(productVariantTable.productId))
    .groupBy(productVariantTable.id)
    .as("variants");
  const sales = tx
    .select({
      productId: variants.productId,
      stockState:
        sql<InventoryModel.stockState>`(case when not bool_or(${variants.sellable}) then 'out'
        when bool_or(not ${variants.sellable} or ${variants.low}) then 'low'
        else 'in' end)::"StockState"`.as("salesStockState"),
      priceMin: sql<number>`min(${variants.price})`.as("salesPriceMin"),
      priceMax: sql<number>`max(${variants.price})`.as("salesPriceMax"),
      variantCount: count().as("salesVariantCount"),
    })
    .from(variants)
    .groupBy(variants.productId)
    .as("sales");
  const drawn = tx
    .selectDistinct({
      productId: variantInventoryTable.productId,
      inventoryId: variantInventoryTable.inventoryId,
    })
    .from(variantInventoryTable)
    .where(among(variantInventoryTable.productId))
    .as("drawn");
  const own = sql`filter (where ${inventoryTable.productId} = ${drawn.productId})`;
  const single = sql`count(distinct ${dimension}) ${own} = 1`;
  const stocks = tx
    .select({
      productId: drawn.productId,
      stockCount: count().as("stocksCount"),
      stockDimension:
        sql<InventoryModel.stockDimension | null>`case when ${single} then min(${dimension}) ${own} end`.as(
          "stocksDimension",
        ),
      totalStock:
        sql`case when ${single} then (sum(${available}) ${own})::bigint end`.as(
          "stocksTotal",
        ),
      stockRatio: sql`min(${stockRatio}) ${own}`.as("stocksRatio"),
    })
    .from(drawn)
    .innerJoin(inventoryTable, eq(inventoryTable.id, drawn.inventoryId))
    .groupBy(drawn.productId)
    .as("stocks");
  const listed = await tx
    .insert(productListingTable)
    .select(
      tx
        .select({
          productId: productTable.id,
          stockState: sql`coalesce(${sales.stockState}, 'out')`.as(
            "stockState",
          ),
          stockDimension: sql`${stocks.stockDimension}`.as("stockDimension"),
          totalStock: sql`${stocks.totalStock}`.as("totalStock"),
          stockCount: sql`coalesce(${stocks.stockCount}, 0)`.as("stockCount"),
          variantCount: sql`coalesce(${sales.variantCount}, 0)`.as(
            "variantCount",
          ),
          priceMin: sql`${sales.priceMin}`.as("priceMin"),
          priceMax: sql`${sales.priceMax}`.as("priceMax"),
          stockRatio: sql`${stocks.stockRatio}`.as("stockRatio"),
        })
        .from(productTable)
        .leftJoin(sales, eq(sales.productId, productTable.id))
        .leftJoin(stocks, eq(stocks.productId, productTable.id))
        .where(among(productTable.id)),
    )
    .onConflictDoUpdate({
      target: productListingTable.productId,
      set: Object.fromEntries(LISTED.map((key) => [key, excluded(key)])),
      setWhere: sql`(${sql.join(
        LISTED.map((key) => productListingTable[key]),
        sql`, `,
      )}) is distinct from (${sql.join(LISTED.map(excluded), sql`, `)})`,
    })
    .returning({
      productId: productListingTable.productId,
      shown: sql<boolean>`${sql.join(
        (["stockState", "priceMin", "priceMax"] as const).map(differs),
        sql` or `,
      )}`,
    });
  return listed.flatMap(({ productId, shown }) => (shown ? [productId] : []));
}

export async function refreshPerUnit(
  tx: Pick<Tx, "select" | "update">,
  inventoryIds?: string[],
) {
  if (inventoryIds?.length === 0) {
    return;
  }
  const { inventoryId, quantityPerUnit } = variantInventoryTable;
  const drawn = (aggregate: typeof min) =>
    sql`${tx
      .select({ value: aggregate(quantityPerUnit) })
      .from(variantInventoryTable)
      .where(eq(inventoryId, inventoryTable.id))}`;
  const selling = exists(
    tx
      .select({ id: variantInventoryTable.variantId })
      .from(variantInventoryTable)
      .innerJoin(
        productTable,
        eq(productTable.id, variantInventoryTable.productId),
      )
      .where(
        and(
          eq(inventoryId, inventoryTable.id),
          eq(productTable.status, "PUBLISHED"),
        ),
      ),
  );
  await tx
    .update(inventoryTable)
    .set({ minPerUnit: drawn(min), maxPerUnit: drawn(max), selling })
    .where(inventoryIds && inArray(inventoryTable.id, inventoryIds));
}

export interface StockMove {
  after: number;
  before: number;
  id: string;
  lowStockAt: number;
  lowStockBefore?: number;
  productId: string | null;
}

export const crossedConsumers = async (
  tx: Pick<Tx, "selectDistinct">,
  moves: Pick<StockMove, "id" | "before" | "after">[],
) => {
  const { inventoryId, quantityPerUnit, productId } = variantInventoryTable;
  const crossing = moves
    .filter(({ before, after }) => before !== after)
    .map(({ id, before, after }) =>
      and(
        eq(inventoryId, id),
        gt(quantityPerUnit, Math.min(before, after)),
        lte(quantityPerUnit, Math.max(before, after)),
      ),
    );
  if (!crossing.length) {
    return [];
  }
  const consumers = await tx
    .selectDistinct({ productId })
    .from(variantInventoryTable)
    .where(or(...crossing));
  return consumers.map((consumer) => consumer.productId);
};

export async function refreshMoved(
  tx: Pick<Tx, "select" | "selectDistinct" | "insert">,
  moves: StockMove[],
) {
  const crossed = await crossedConsumers(tx, moves);
  const owners = moves.flatMap(({ productId }) => productId ?? []);
  const shown = await refreshListing(tx, [...new Set([...owners, ...crossed])]);
  const lowered = moves.flatMap(
    ({ productId, before, after, lowStockAt, lowStockBefore = lowStockAt }) =>
      productId && before <= lowStockBefore !== after <= lowStockAt
        ? [productId]
        : [],
  );
  return {
    stale: [
      ...(shown.length ? [tag.products] : []),
      ...new Set([...crossed, ...lowered, ...shown].map(tag.product)),
    ],
  };
}

const listedProduct = eq(productListingTable.productId, productTable.id);

const listingFilters = ({
  name,
  status: productStatus,
  categories,
  stock,
}: Pick<ProductModel.getQuery, "name" | "status" | "categories" | "stock">) =>
  and(
    productStatus && eq(productTable.status, productStatus),
    name
      ? sql`to_tsvector('french', ${productTable.name}) @@ plainto_tsquery('french', ${name})`
      : undefined,
    categories?.length
      ? inArray(
          productTable.categoryId,
          db
            .select({ id: categoryTable.id })
            .from(categoryTable)
            .where(inArray(categoryTable.name, categories)),
        )
      : undefined,
    stock && eq(productListingTable.stockState, stock),
  );

async function find(
  {
    status: productStatus,
    ...key
  }: ProductKey & { status?: ProductModel.productStatus },
  tx: Tx | typeof db = db,
) {
  const product = await tx.query.product.findFirst({
    where: { ...key, status: productStatus ?? EmptyFilter },
    with: {
      category: {
        columns: { id: true, name: true },
        with: {
          attributes: {
            columns: { id: true, name: true },
            orderBy: { id: "asc" },
            with: {
              values: {
                columns: { id: true, value: true },
                orderBy: { id: "asc" },
              },
            },
          },
        },
      },
      images: { columns: { productId: false }, orderBy: { position: "asc" } },
      variants: {
        columns: {
          id: true,
          sku: true,
          price: true,
          currency: true,
        },
        orderBy: { id: "asc" },
        with: {
          stock: {
            columns: { inventoryId: true, quantityPerUnit: true },
            orderBy: { inventoryId: "asc" },
            with: {
              inventory: {
                columns: {
                  id: true,
                  productId: true,
                  name: true,
                  dimension: true,
                  onHand: true,
                  reserved: true,
                  lowStockAt: true,
                },
                with: { product: { columns: { name: true } } },
              },
            },
          },
          attributeValues: {
            columns: { id: true, value: true, attributeId: true },
            orderBy: { id: "asc" },
          },
        },
      },
      collections: {
        columns: { collectionId: true },
        orderBy: { collectionId: "asc" },
      },
      listing: { columns: { productId: false, stockRatio: false } },
    },
  });
  if (!product) {
    return;
  }
  const { collections, listing, ...columns } = product;
  const inventories = new Map(
    product.variants.flatMap(({ stock }) =>
      stock.map(
        ({ inventory: { product: owner, onHand, reserved, ...inventory } }) =>
          [
            inventory.id,
            {
              ...inventory,
              quantity: onHand - reserved,
              reserved,
              productName: owner?.name ?? null,
            },
          ] as const,
      ),
    ),
  );
  return {
    ...columns,
    ...listing,
    collectionIds: collections.map((c) => c.collectionId),
    inventories: [...inventories.values()].toSorted((a, b) =>
      a.id.localeCompare(b.id),
    ),
    variants: product.variants.map(({ stock, ...variant }) => {
      const drawn = stock.map(({ quantityPerUnit, inventory }) => ({
        quantityPerUnit,
        productId: inventory.productId,
        quantity: inventory.onHand - inventory.reserved,
        lowStockAt: inventory.lowStockAt,
      }));
      const units = drawn.length
        ? Math.min(
            ...drawn.map(({ quantityPerUnit, quantity }) =>
              Math.floor(quantity / quantityPerUnit),
            ),
          )
        : null;
      return {
        ...variant,
        stock: stock.length
          ? stock.map(({ inventoryId, quantityPerUnit }) => ({
              inventoryId,
              quantityPerUnit,
            }))
          : null,
        available: units,
        stockState: variantState(
          units,
          drawn.some(
            ({ productId, quantity, lowStockAt }) =>
              productId === product.id && quantity <= lowStockAt,
          ),
        ),
      };
    }),
  };
}

const variantState = (
  units: number | null,
  low: boolean,
): InventoryModel.stockState => {
  if (units === 0) {
    return "out";
  }
  return low ? "low" : "in";
};

function validateOperations(
  current: ProductModel.productResult,
  {
    iOps,
    stockOps,
    vOps,
  }: {
    iOps?: ProductModel.imageOperations;
    stockOps?: ProductModel.inventoryOperations;
    vOps?: ProductModel.variantOperations;
  },
) {
  return (
    (iOps &&
      validateImages({ imagesOps: iOps, currentImages: current.images })) ??
    (vOps && validateVariantIds(current.variants, vOps)) ??
    (stockOps && validateStockIds(current, stockOps))
  );
}

export const slugOf = (name: string) =>
  name.toLowerCase().replace(/\s+/gu, "-");

async function insertImages(
  tx: Tx,
  productId: string,
  images: NonNullable<ProductModel.imageOperations["create"]>,
  uploads: MultiSizeUploadData[],
) {
  if (images.length) {
    await tx.insert(imageTable).values(
      images.map(({ altText, position }, index) => ({
        ...uploadColumns(uploads[index] as MultiSizeUploadData),
        id: Bun.randomUUIDv7(),
        productId,
        altText,
        position,
      })),
    );
  }
}

async function linkAttributeValues(
  tx: Tx,
  variants: { id: string; attributeValueIds?: string[] }[],
) {
  const links = variants.flatMap(({ id, attributeValueIds = [] }) =>
    attributeValueIds.map((valueId) => ({ a: valueId, b: id })),
  );
  if (links.length) {
    await tx.insert(attributeValueToProductVariantTable).values(links);
  }
}

async function unlinkAttributeValues(tx: Tx, variantIds: string[]) {
  await tx
    .delete(attributeValueToProductVariantTable)
    .where(inArray(attributeValueToProductVariantTable.b, variantIds));
}

type StockRefs = Map<string, string>;

async function linkStock(
  tx: Tx,
  productId: string,
  variants: { id: string; stock?: ProductModel.stockLink[] | null }[],
  refs: StockRefs,
) {
  const links = variants.flatMap(({ id, stock }) =>
    (stock ?? []).map((link) => ({
      variantId: id,
      productId,
      inventoryId:
        "ref" in link ? (refs.get(link.ref) as string) : link.inventoryId,
      quantityPerUnit: link.quantityPerUnit,
    })),
  );
  if (links.length) {
    await tx.insert(variantInventoryTable).values(links);
  }
}

async function insertVariants(
  tx: Tx,
  productId: string,
  variants: NonNullable<ProductModel.variantOperations["create"]>,
  refs: StockRefs,
) {
  const rows = variants.map((variant) => ({
    ...variant,
    id: Bun.randomUUIDv7(),
    productId,
  }));
  if (!rows.length) {
    return;
  }
  await tx
    .insert(productVariantTable)
    .values(rows.map(({ attributeValueIds, stock, ...row }) => row));
  await linkAttributeValues(tx, rows);
  await linkStock(tx, productId, rows, refs);
}

async function insertInventories(
  tx: Tx,
  productId: string,
  inventories: NonNullable<ProductModel.inventoryOperations["create"]>,
): Promise<StockRefs> {
  const rows = inventories.map(({ ref, quantity, ...inventory }) => ({
    ...inventory,
    onHand: quantity,
    ref,
    id: Bun.randomUUIDv7(),
    productId,
  }));
  if (rows.length) {
    await tx.insert(inventoryTable).values(rows.map(({ ref, ...row }) => row));
  }
  return new Map(rows.map(({ ref, id }) => [ref, id]));
}

async function writeInventories(
  tx: Tx,
  productId: string,
  {
    create = [],
    update = [],
    delete: deleted = [],
    release = [],
  }: ProductModel.inventoryOperations,
) {
  if (deleted.length) {
    await tx.delete(inventoryTable).where(inArray(inventoryTable.id, deleted));
  }
  if (release.length) {
    await tx
      .update(inventoryTable)
      .set({ productId: null })
      .where(inArray(inventoryTable.id, release));
  }
  const moves: StockMove[] = [];
  for (const stock of update) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    moves.push(await updateStock(tx, stock));
  }
  return { moves, refs: await insertInventories(tx, productId, create) };
}

export async function updateStock(
  tx: Pick<Tx, "update">,
  {
    id,
    name,
    adjust = 0,
    lowStockAt,
  }: NonNullable<ProductModel.inventoryOperations["update"]>[number],
): Promise<StockMove> {
  const [moved] = await tx
    .update(inventoryTable)
    .set({
      onHand: sql`${inventoryTable.onHand} + ${adjust}`,
      name,
      lowStockAt,
    })
    .where(eq(inventoryTable.id, id))
    .returning({
      after: available.mapWith(Number),
      lowStockAt: inventoryTable.lowStockAt,
      lowStockBefore: rowColumn("old", inventoryTable.lowStockAt),
      productId: inventoryTable.productId,
    });
  const after = moved?.after ?? 0;
  return {
    id,
    before: after - adjust,
    after,
    lowStockAt: moved?.lowStockAt ?? 0,
    lowStockBefore: moved?.lowStockBefore ?? 0,
    productId: moved?.productId ?? null,
  };
}

const linkedIds = (variants: { stock?: ProductModel.stockLink[] | null }[]) =>
  variants.flatMap(({ stock }) =>
    (stock ?? []).flatMap((link) =>
      "inventoryId" in link ? [link.inventoryId] : [],
    ),
  );

const heldStock = (
  current: ProductModel.productResult,
  vOps: ProductModel.variantOperations = {},
  stockOps: ProductModel.inventoryOperations = {},
  requestedStatus?: ProductModel.productStatus,
) => {
  const relisted =
    requestedStatus !== undefined && requestedStatus !== current.status;
  const restocked = new Set([
    ...(vOps.delete ?? []),
    ...(vOps.update ?? [])
      .filter(({ stock }) => stock !== undefined)
      .map((variant) => variant.id),
  ]);
  return [
    ...current.variants
      .filter((variant) => relisted || restocked.has(variant.id))
      .flatMap(({ stock }) => (stock ?? []).map((link) => link.inventoryId)),
    ...(stockOps.update ?? []).map((stock) => stock.id),
    ...(stockOps.delete ?? []),
    ...(stockOps.release ?? []),
  ];
};

async function lockStock(tx: Tx, inventoryIds: string[]) {
  const locked = inventoryIds.length
    ? await tx
        .select({ id: inventoryTable.id })
        .from(inventoryTable)
        .where(inArray(inventoryTable.id, inventoryIds))
        .orderBy(asc(inventoryTable.id))
        .for("update")
    : [];
  return new Set(locked.map(({ id }) => id));
}

async function lockProductStock(tx: Tx, productIds: string[]) {
  return await tx
    .select({ id: inventoryTable.id, productId: inventoryTable.productId })
    .from(inventoryTable)
    .where(
      or(
        inArray(inventoryTable.productId, productIds),
        inArray(
          inventoryTable.id,
          tx
            .select({ id: variantInventoryTable.inventoryId })
            .from(variantInventoryTable)
            .where(inArray(variantInventoryTable.productId, productIds)),
        ),
      ),
    )
    .orderBy(asc(inventoryTable.id))
    .for("update");
}

async function relinkedStock(
  tx: Tx,
  productIds: string[],
  locked: { id: string }[],
) {
  const [relinked] = await tx
    .select({ id: variantInventoryTable.inventoryId })
    .from(variantInventoryTable)
    .where(
      and(
        inArray(variantInventoryTable.productId, productIds),
        notInArray(
          variantInventoryTable.inventoryId,
          locked.map((stock) => stock.id),
        ),
      ),
    )
    .limit(1);
  return relinked !== undefined;
}

async function variantAdded(
  tx: Tx,
  productIds: string[],
  locked: { id: string }[],
) {
  const [added] = await tx
    .select({ id: productVariantTable.id })
    .from(productVariantTable)
    .where(
      and(
        inArray(productVariantTable.productId, productIds),
        notInArray(
          productVariantTable.id,
          locked.map((variant) => variant.id),
        ),
      ),
    )
    .limit(1);
  return added !== undefined;
}

async function lockBulk(
  tx: Tx,
  { ids, status: requestedStatus, categoryId }: ProductModel.bulkPatchBody,
) {
  const stocks = requestedStatus ? await lockProductStock(tx, ids) : [];
  const variants = categoryId
    ? await lockVariants(tx, inArray(productVariantTable.productId, ids))
    : [];
  const locked = await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, ids))
    .orderBy(productTable.id)
    .for("update");
  if (locked.length !== ids.length) {
    return new ProductNotFound();
  }
  return (requestedStatus && (await relinkedStock(tx, ids, stocks))) ||
    (categoryId && (await variantAdded(tx, ids, variants)))
    ? RELINKED
    : stocks;
}

async function pendingVariants(tx: Tx, variantIds: string[]) {
  const pending = variantIds.length
    ? await tx
        .selectDistinct({ variantId: orderItemTable.variantId })
        .from(orderItemTable)
        .innerJoin(orderTable, eq(orderTable.id, orderItemTable.orderId))
        .where(
          and(
            inArray(orderItemTable.variantId, variantIds),
            eq(orderTable.status, "PENDING"),
          ),
        )
    : [];
  return new Set(pending.map(({ variantId }) => variantId));
}

export async function stockReserved(
  tx: Pick<Tx, "select">,
  inventoryIds: string[],
) {
  const unshipped = tx
    .select({ id: orderItemInventoryTable.id })
    .from(orderItemInventoryTable)
    .innerJoin(
      orderItemTable,
      eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
    )
    .innerJoin(orderTable, eq(orderTable.id, orderItemTable.orderId))
    .where(
      and(
        eq(orderItemInventoryTable.inventoryId, inventoryTable.id),
        eq(orderTable.status, "FULFILLED"),
        eq(orderTable.shippingStatus, "PENDING"),
      ),
    );
  const [reserved] = inventoryIds.length
    ? await tx
        .select({ id: inventoryTable.id })
        .from(inventoryTable)
        .where(
          and(
            inArray(inventoryTable.id, inventoryIds),
            or(gt(inventoryTable.reserved, 0), exists(unshipped)),
          ),
        )
        .limit(1)
    : [];
  return reserved && new StockReserved();
}

async function lockVariants(tx: Tx, where: SQL | undefined) {
  return await tx
    .select({ id: productVariantTable.id })
    .from(productVariantTable)
    .where(where)
    .orderBy(asc(productVariantTable.id))
    .for("update");
}

async function adjustedConsumers(
  tx: Tx,
  updates: NonNullable<ProductModel.inventoryOperations["update"]>,
) {
  const adjusted = updates.filter(({ adjust }) => adjust);
  const current = adjusted.length
    ? await tx
        .select({ id: inventoryTable.id, before: available.mapWith(Number) })
        .from(inventoryTable)
        .where(
          inArray(
            inventoryTable.id,
            adjusted.map((stock) => stock.id),
          ),
        )
    : [];
  return await crossedConsumers(
    tx,
    current.map(({ id, before }) => ({
      id,
      before,
      after: before + (adjusted.find((stock) => stock.id === id)?.adjust ?? 0),
    })),
  );
}

async function lockProducts(tx: Pick<Tx, "select">, productIds: string[]) {
  await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, productIds))
    .orderBy(asc(productTable.id))
    .for("no key update");
}

function reservedConflict(
  reserved: Set<string | null>,
  deleted: string[] = [],
  relabeled: string[] = [],
) {
  const variantId = deleted.find((id) => reserved.has(id));
  if (variantId) {
    return new VariantReserved(
      `Pending orders reserve variant ${variantId}: it can be deleted once they are paid or cancelled`,
    );
  }
  return relabeledConflict(reserved, relabeled);
}

function relabeledConflict(reserved: Set<string | null>, relabeled: string[]) {
  const variantId = relabeled.find((id) => reserved.has(id));
  if (variantId) {
    return new VariantReserved(
      `Pending orders reserve variant ${variantId}: its attribute values can change once they are paid or cancelled`,
    );
  }
}

async function updateVariants(
  tx: Tx,
  updates: NonNullable<ProductModel.variantOperations["update"]>,
) {
  for (const { id, price, sku, currency } of updates) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .update(productVariantTable)
      .set({ price, sku, currency, updatedAt: sql`CURRENT_TIMESTAMP` })
      .where(eq(productVariantTable.id, id));
  }
  const restocked = updates.filter(({ stock }) => stock !== undefined);
  if (restocked.length) {
    await tx.delete(variantInventoryTable).where(
      inArray(
        variantInventoryTable.variantId,
        restocked.map(({ id }) => id),
      ),
    );
  }
  return restocked;
}

async function stockConflict(
  tx: Tx,
  {
    held = [],
    linked,
    deletedVariants = [],
    relabeled = [],
    updated = [],
    deletedStocks = [],
  }: {
    deletedStocks?: string[];
    deletedVariants?: string[];
    held?: string[];
    linked: string[];
    relabeled?: string[];
    updated?: string[];
  },
) {
  const locked = await lockStock(tx, [...held, ...linked]);
  if (linked.some((inventoryId) => !locked.has(inventoryId))) {
    return new StockNotFound();
  }
  const changedVariants = [...deletedVariants, ...relabeled, ...updated];
  if (changedVariants.length) {
    await lockVariants(tx, inArray(productVariantTable.id, changedVariants));
  }
  const reserved = reservedConflict(
    await pendingVariants(tx, [...deletedVariants, ...relabeled]),
    deletedVariants,
    relabeled,
  );
  if (reserved) {
    return reserved;
  }
  return await stockReserved(tx, deletedStocks);
}

async function writeStock(
  tx: Tx,
  productId: string,
  {
    vOps = {},
    stockOps = {},
    unlinked,
    relinked,
    touched,
  }: {
    relinked: { id: string; attributeValueIds?: string[] }[];
    stockOps?: ProductModel.inventoryOperations;
    touched: string[];
    unlinked: { id: string }[];
    vOps?: ProductModel.variantOperations;
  },
) {
  if (vOps.delete?.length) {
    await tx
      .delete(productVariantTable)
      .where(inArray(productVariantTable.id, vOps.delete));
  }
  const restocked = await updateVariants(tx, vOps.update ?? []);
  const { moves, refs } = await writeInventories(tx, productId, stockOps);
  if (unlinked.length) {
    await unlinkAttributeValues(
      tx,
      unlinked.map((variant) => variant.id),
    );
  }
  await linkAttributeValues(tx, relinked);
  await linkStock(tx, productId, restocked, refs);
  await insertVariants(tx, productId, vOps.create ?? [], refs);
  await refreshPerUnit(tx, [...touched, ...refs.values()]);
  const crossed = await crossedConsumers(tx, moves);
  await refreshListing(tx, [...new Set([productId, ...crossed])]);
  return crossed;
}

async function updateImages(
  tx: Tx,
  images: NonNullable<ProductModel.imageOperations["update"]>,
  replacements: Map<string, MultiSizeUploadData>,
) {
  for (const { id, altText, position } of images) {
    const upload = replacements.get(id);
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .update(imageTable)
      .set({
        ...(upload && uploadColumns(upload)),
        altText,
        position,
        updatedAt: sql`CURRENT_TIMESTAMP`,
      })
      .where(eq(imageTable.id, id));
  }
}

async function setCollections(
  tx: Tx,
  productId: string,
  collectionIds: string[],
) {
  const { collectionId, position } = collectionProductTable;
  const memberships = await tx
    .select({ collectionId })
    .from(collectionProductTable)
    .where(eq(collectionProductTable.productId, productId));
  const current = memberships.map((m) => m.collectionId);
  const added = collectionIds.filter((id) => !current.includes(id));
  const removed = current.filter((id) => !collectionIds.includes(id));
  const changed = [...added, ...removed];
  if (!changed.length) {
    return;
  }
  await tx
    .select({ id: collectionTable.id })
    .from(collectionTable)
    .where(inArray(collectionTable.id, changed))
    .orderBy(asc(collectionTable.id))
    .for("update");
  await tx
    .update(collectionTable)
    .set({ version: sql`${collectionTable.version} + 1` })
    .where(inArray(collectionTable.id, changed));
  await tx
    .delete(collectionProductTable)
    .where(
      and(
        eq(collectionProductTable.productId, productId),
        inArray(collectionId, removed),
      ),
    );
  if (!added.length) {
    return;
  }
  const tails = await tx
    .select({ collectionId, next: sql<number>`max(${position}) + 1` })
    .from(collectionProductTable)
    .where(inArray(collectionId, added))
    .groupBy(collectionId);
  await tx.insert(collectionProductTable).values(
    added.map((id) => ({
      collectionId: id,
      productId,
      position: tails.find((tail) => tail.collectionId === id)?.next ?? 0,
    })),
  );
}

export const productService = {
  async get(query: ProductModel.getQuery) {
    const { skip, take, collection, sortBy, sortDir, stock } = query;
    return await db.transaction(
      async (tx) => {
        const page = tx
          .select({ id: productTable.id })
          .from(productTable)
          .where(listingFilters(query))
          .$dynamic();
        if (
          stock ||
          sortBy === "priceMin" ||
          sortBy === "priceMax" ||
          sortBy === "stock" ||
          sortBy === "level"
        ) {
          page.innerJoin(productListingTable, listedProduct);
        }
        if (collection) {
          page
            .innerJoin(
              collectionProductTable,
              eq(collectionProductTable.productId, productTable.id),
            )
            .innerJoin(
              collectionTable,
              and(
                eq(collectionTable.id, collectionProductTable.collectionId),
                eq(collectionTable.handle, collection),
              ),
            );
        }
        const {
          stockState,
          stockDimension,
          totalStock,
          priceMin,
          priceMax,
          stockRatio: ratio,
        } = productListingTable;
        const sortKeys = {
          name: [productTable.name],
          createdAt: [productTable.createdAt, productTable.id],
          updatedAt: [productTable.updatedAt, productTable.id],
          priceMin: [priceMin, productTable.id],
          priceMax: [priceMax, productTable.id],
          stock: [stockState, stockDimension, totalStock, productTable.id],
          level: [ratio, productTable.id],
          position: [collectionProductTable.position],
        };
        const sort = sortBy ?? (collection ? "position" : "name");
        const direction = sortDir === "desc" ? desc : asc;
        const order = sortKeys[sort].map((key, index) =>
          sort === "level" && index === 0
            ? sql`${direction(key)} nulls last`
            : direction(key),
        );
        const ids = (
          await page
            .orderBy(...order)
            .limit(take ?? 25)
            .offset(skip ?? 0)
        ).map(({ id }) => id);

        const cover = db
          .select({
            urlThumb: imageTable.urlThumb,
            urlMedium: imageTable.urlMedium,
          })
          .from(imageTable)
          .where(
            and(
              eq(imageTable.productId, productTable.id),
              eq(imageTable.position, 0),
            ),
          )
          .limit(1)
          .as("cover");
        const {
          productId: _,
          stockRatio: __,
          ...listed
        } = getColumns(productListingTable);
        const rows = await tx
          .select({
            ...getColumns(productTable),
            ...listed,
            lowestStock: sql<ProductModel.productListItem["lowestStock"]>`${db
              .select({
                value: sql`json_build_object('available', ${available}, 'lowStockAt', ${inventoryTable.lowStockAt}, 'dimension', ${inventoryTable.dimension})`,
              })
              .from(inventoryTable)
              .where(eq(inventoryTable.productId, productTable.id))
              .orderBy(stockRatio, inventoryTable.id)
              .limit(1)}`,
            img: cover.urlThumb,
            imgMedium: cover.urlMedium,
          })
          .from(productTable)
          .innerJoin(productListingTable, listedProduct)
          .leftJoinLateral(cover, sql`true`)
          .where(inArray(productTable.id, ids));
        const byId = new Map(rows.map((row) => [row.id, row]));
        return ids.flatMap((id) => byId.get(id) ?? []);
      },
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  },

  /** Newest first; only the author's display name leaves the server. */
  async getComments({
    id,
    skip,
    take,
    status: productStatus,
  }: uuidGuard & ProductModel.commentsQuery & ProductModel.countQuery) {
    const [comments, total, visible] = await Promise.all([
      db.query.comment.findMany({
        where: { productId: id },
        orderBy: { createdAt: "desc", id: "desc" },
        offset: skip,
        limit: take,
        columns: { id: true, text: true, createdAt: true },
        with: { user: { columns: { name: true } } },
      }),
      db.$count(commentTable, eq(commentTable.productId, id)),
      db.$count(
        productTable,
        and(
          eq(productTable.id, id),
          productStatus && eq(productTable.status, productStatus),
        ),
      ),
    ]);
    return visible ? { comments, total } : new ProductNotFound();
  },

  async getById(query: uuidGuard & ProductModel.countQuery) {
    return (await find(query)) ?? new ProductNotFound();
  },

  async getBySlug(query: { slug: string } & ProductModel.countQuery) {
    return (await find(query)) ?? new ProductNotFound();
  },

  async count({ status: productStatus }: ProductModel.countQuery) {
    return await db.$count(
      productTable,
      productStatus && eq(productTable.status, productStatus),
    );
  },

  async facets(query: ProductModel.facetsQuery) {
    const state = productListingTable.stockState;
    const counted = (where: SQL) =>
      sql<number>`(count(*) filter (where ${where}))::int`;
    const byStatus = db
      .select({
        status: productTable.status,
        count: count(),
      })
      .from(productTable)
      .$dynamic();
    const byCategory = db
      .select({
        name: categoryTable.name,
        count: count(),
      })
      .from(productTable)
      .innerJoin(categoryTable, eq(productTable.categoryId, categoryTable.id))
      .$dynamic();
    if (query.stock) {
      byStatus.innerJoin(productListingTable, listedProduct);
      byCategory.innerJoin(productListingTable, listedProduct);
    }
    const [statuses, [byStock], categories, [stats]] = await Promise.all([
      byStatus
        .where(listingFilters({ ...query, status: undefined }))
        .groupBy(productTable.status),
      db
        .select({
          low: counted(eq(state, "low")),
          out: counted(eq(state, "out")),
        })
        .from(productTable)
        .innerJoin(productListingTable, listedProduct)
        .where(listingFilters({ ...query, stock: undefined })),
      byCategory
        .where(listingFilters({ ...query, categories: undefined }))
        .groupBy(categoryTable.name),
      db
        .select({
          all: count(),
          published: counted(eq(productTable.status, "PUBLISHED")),
          draft: counted(eq(productTable.status, "DRAFT")),
          low: counted(eq(state, "low")),
          out: counted(eq(state, "out")),
        })
        .from(productTable)
        .innerJoin(productListingTable, listedProduct)
        .where(listingFilters({ name: query.name })),
    ]);
    const counts: ProductModel.facets["status"] = {
      ALL: 0,
      PUBLISHED: 0,
      DRAFT: 0,
      ARCHIVED: 0,
    };
    for (const row of statuses) {
      counts[row.status] = row.count;
      counts.ALL += row.count;
    }
    return {
      status: counts,
      stock: byStock ?? { low: 0, out: 0 },
      category: Object.fromEntries(categories.map((c) => [c.name, c.count])),
      stats: stats as NonNullable<typeof stats>,
    };
  },

  async post({
    name,
    status: requestedStatus,
    description,
    categoryId,
    variants,
    images,
    collectionIds,
    inventories = [],
  }: ProductModel.postBody) {
    const category = await categoryService.getById({ id: categoryId });
    if (category instanceof Error) {
      return category;
    }

    const invalid = validateChange({
      product: { status: requestedStatus, variants: [] },
      category,
      categoryChanged: true,
      requestedStatus,
      vOps: { create: variants },
    });
    if (invalid instanceof Error) {
      return invalid;
    }

    if (await db.$count(productTable, eq(productTable.name, name))) {
      return new ProductNameTaken();
    }

    const { data: uploads, error } = await uploadFiles(
      name,
      images.map(({ file }) => file),
    );
    if (error || uploads?.length !== images.length) {
      return uploadFileErrStatus(error);
    }

    const id = Bun.randomUUIDv7();
    const product = await catchConstraints(
      [
        ProductNameTaken,
        VariantSkuTaken,
        ProductCategoryNotFound,
        ProductCollectionNotFound,
        VariantAttributeValueNotFound,
        StockNameTaken,
      ],
      db.transaction(async (tx) => {
        const conflict = await stockConflict(tx, {
          linked: linkedIds(variants),
        });
        if (conflict) {
          return conflict;
        }
        await claimUploads(tx, uploads);
        await tx.insert(productTable).values({
          id,
          name,
          slug: slugOf(name),
          description,
          categoryId,
          status: requestedStatus,
        });
        const refs = await insertInventories(tx, id, inventories);
        await insertImages(tx, id, images, uploads);
        await insertVariants(tx, id, variants, refs);
        await refreshPerUnit(tx, [...refs.values(), ...linkedIds(variants)]);
        await refreshListing(tx, [id]);
        if (collectionIds) {
          await setCollections(tx, id, collectionIds);
        }
        return await find({ id }, tx);
      }),
    );
    if (product instanceof Error) {
      return product;
    }
    return purgeOnSuccess(
      status("Created", product as ProductModel.productResult),
      { stale: [tag.products] },
    );
  },

  async patch({
    id,
    name,
    status: requestedStatus,
    description,
    categoryId,
    inventories: stockOps,
    images: iOps,
    variants: vOps,
    collectionIds,
    expectedVersion,
  }: ProductModel.patchBody & uuidGuard & ExpectedVersion) {
    const current = await find({ id });
    if (!current) {
      return new ProductNotFound();
    }
    if (current.version !== expectedVersion) {
      return new ProductVersionConflict();
    }
    const invalidOperations = validateOperations(current, {
      iOps,
      stockOps,
      vOps,
    });
    if (invalidOperations) {
      return invalidOperations;
    }
    if (
      !hasProductChanges({
        newData: {
          name,
          description,
          requestedStatus,
          categoryId,
          stockOps,
          iOps,
          vOps,
          collectionIds,
        },
        currentProduct: current,
      })
    ) {
      return current;
    }

    const categoryChanged =
      categoryId !== undefined && categoryId !== current.categoryId;
    const category = categoryChanged
      ? await categoryService.getById({ id: categoryId })
      : current.category;
    if (category instanceof Error) {
      return category;
    }
    const invalidChange = validateChange({
      product: current,
      category,
      categoryChanged,
      requestedStatus,
      vOps,
    });
    const invalid = invalidChange ?? validateStock(current, stockOps, vOps);
    if (invalid) {
      return invalid;
    }

    const createdImages = iOps?.create ?? [];
    const updatedImages = iOps?.update ?? [];
    const replacedImages = updatedImages.flatMap(({ id: imageId, file }) =>
      file ? [{ id: imageId, file }] : [],
    );
    const files = [...createdImages, ...replacedImages].map(({ file }) => file);
    const { data: uploads, error } = files.length
      ? await uploadFiles(name ?? current.name, files)
      : { data: [], error: null };
    if (error || uploads?.length !== files.length) {
      return uploadFileErrStatus(error);
    }
    const replacements = new Map(
      replacedImages.map((image, index) => [
        image.id,
        uploads[createdImages.length + index] as MultiSizeUploadData,
      ]),
    );

    const relinkedVariants = (vOps?.update ?? []).filter(
      ({ attributeValueIds }) => attributeValueIds,
    );
    const relabeled = (
      categoryChanged ? current.variants : relinkedVariants
    ).map((variant) => variant.id);

    const held = heldStock(current, vOps, stockOps, requestedStatus);
    const linked = linkedIds([
      ...(vOps?.create ?? []),
      ...(vOps?.update ?? []),
    ]);
    let consumers: string[] = [];

    const outcome = await catchConstraints(
      [
        ProductNameTaken,
        VariantSkuTaken,
        ProductCategoryNotFound,
        ProductCollectionNotFound,
        VariantAttributeValueNotFound,
        InsufficientStock,
        StockLimitExceeded,
        StockNameTaken,
        StockInUse,
      ],
      db.transaction(async (tx) => {
        const conflict = await stockConflict(tx, {
          held,
          linked,
          deletedVariants: vOps?.delete,
          relabeled,
          updated: vOps?.update?.map((variant) => variant.id),
          deletedStocks: stockOps?.delete,
        });
        if (conflict) {
          return conflict;
        }
        await lockProducts(tx, [
          id,
          ...(await adjustedConsumers(tx, stockOps?.update ?? [])),
        ]);
        const [updated] = await tx
          .update(productTable)
          .set({
            ...(name && { name, slug: slugOf(name) }),
            description,
            categoryId,
            status: requestedStatus,
            version: expectedVersion + 1,
          })
          .where(
            and(
              eq(productTable.id, id),
              eq(productTable.version, expectedVersion),
            ),
          )
          .returning({ id: productTable.id, name: productTable.name });
        // Everything above was validated against this version. Nothing written yet: safe to return.
        if (!updated) {
          return new ProductVersionConflict();
        }

        if (uploads.length) {
          await claimUploads(tx, uploads);
        }
        const deletedImages = iOps?.delete ?? [];
        await enqueueImageCheck(
          tx,
          current.images
            .filter(
              (image) =>
                deletedImages.includes(image.id) || replacements.has(image.id),
            )
            .flatMap((image) => [
              image.keyThumb,
              image.keyMedium,
              image.keyLarge,
            ]),
          MAX_CDN_AGE_MINUTES, // a cached copy may still show the image
        );
        if (deletedImages.length) {
          await tx
            .delete(imageTable)
            .where(inArray(imageTable.id, deletedImages));
        }
        await updateImages(tx, updatedImages, replacements);
        await insertImages(tx, updated.id, createdImages, uploads);

        consumers = await writeStock(tx, id, {
          vOps,
          stockOps,
          unlinked: categoryChanged ? current.variants : relinkedVariants,
          relinked: relinkedVariants,
          touched: [...held, ...linked],
        });
        if (collectionIds) {
          await setCollections(tx, id, collectionIds);
        }

        return (await find({ id }, tx)) as ProductModel.productResult;
      }),
    );
    const purged = productPurge(
      [id],
      name !== undefined || requestedStatus !== undefined,
    );
    return purgeOnSuccess(outcome, {
      ...purged,
      stale: [
        ...purged.stale,
        ...consumers.filter((consumer) => consumer !== id).map(tag.product),
      ],
    });
  },

  async bulkPatch({
    ids,
    status: requestedStatus,
    categoryId,
  }: ProductModel.bulkPatchBody) {
    const category = categoryId
      ? await categoryService.getById({ id: categoryId })
      : undefined;
    if (category instanceof Error) {
      return category;
    }

    const attempt = () =>
      catchConstraints(
        [ProductCategoryNotFound],
        db.transaction(async (tx) => {
          const stocks = await lockBulk(tx, {
            ids,
            status: requestedStatus,
            categoryId,
          });
          if (!Array.isArray(stocks)) {
            return stocks;
          }
          const products = await tx.query.product.findMany({
            where: { id: { in: ids } },
            columns: { id: true, name: true, categoryId: true, status: true },
            with: {
              category: {
                with: {
                  attributes: {
                    columns: { id: true },
                    with: { values: { columns: { id: true } } },
                  },
                },
              },
              variants: {
                columns: { id: true, price: true },
                with: { attributeValues: { columns: { id: true } } },
              },
            },
          });
          const movesCategory = (product: { categoryId: string }) =>
            categoryId !== undefined && categoryId !== product.categoryId;

          for (const product of products) {
            const invalid = validateChange({
              product,
              category: category ?? product.category,
              categoryChanged: movesCategory(product),
              requestedStatus,
              label: `Product "${product.name}": `,
            });
            if (invalid) {
              return invalid;
            }
          }
          const movedVariants = products
            .filter(movesCategory)
            .flatMap(({ variants }) => variants.map(({ id }) => id));
          const reserved = relabeledConflict(
            await pendingVariants(tx, movedVariants),
            movedVariants,
          );
          if (reserved) {
            return reserved;
          }

          await tx
            .update(productTable)
            .set({
              status: requestedStatus,
              categoryId,
              version: sql`${productTable.version} + 1`,
            })
            .where(inArray(productTable.id, ids));
          await refreshPerUnit(
            tx,
            stocks.map((stock) => stock.id),
          );
          if (movedVariants.length) {
            await unlinkAttributeValues(tx, movedVariants);
          }
          return { count: products.length };
        }),
      );
    let outcome = await attempt();
    while (outcome === RELINKED) {
      // biome-ignore lint/performance/noAwaitInLoops: an attempt starts once the previous one rolled back
      outcome = await attempt();
    }
    return purgeOnSuccess(
      outcome,
      productPurge(ids, requestedStatus !== undefined),
    );
  },

  async delete({ id }: uuidGuard) {
    const attempt = () =>
      catchConstraints(
        [ProductHasComments, StockInUse],
        db.transaction(async (tx) => {
          const stocks = await lockProductStock(tx, [id]);
          await lockVariants(tx, eq(productVariantTable.productId, id));
          // Locked first: no image can be added before the cascade removes them.
          const [locked] = await tx
            .select({ id: productTable.id })
            .from(productTable)
            .where(eq(productTable.id, id))
            .for("update");
          if (!locked) {
            return new ProductNotFound();
          }
          if (await relinkedStock(tx, [id], stocks)) {
            return RELINKED;
          }
          const [reserved] = await tx
            .select({ id: orderItemTable.id })
            .from(orderItemTable)
            .innerJoin(orderTable, eq(orderTable.id, orderItemTable.orderId))
            .where(
              and(
                eq(orderItemTable.productId, id),
                eq(orderTable.status, "PENDING"),
              ),
            )
            .limit(1);
          if (reserved) {
            return new ProductReserved();
          }
          const stockPending = await stockReserved(
            tx,
            stocks.flatMap((stock) =>
              stock.productId === id ? [stock.id] : [],
            ),
          );
          if (stockPending) {
            return stockPending;
          }
          const images = await tx
            .delete(imageTable)
            .where(eq(imageTable.productId, id))
            .returning();
          await tx.delete(productTable).where(eq(productTable.id, id));
          await refreshPerUnit(
            tx,
            stocks.flatMap((stock) =>
              stock.productId === id ? [] : [stock.id],
            ),
          );
          await enqueueImageCheck(
            tx,
            images.flatMap((image) => [
              image.keyThumb,
              image.keyMedium,
              image.keyLarge,
            ]),
            MAX_CDN_AGE_MINUTES, // a cached copy may still show the image
          );
          return status("OK");
        }),
      );
    let outcome = await attempt();
    while (outcome === RELINKED) {
      // biome-ignore lint/performance/noAwaitInLoops: an attempt starts once the previous one rolled back
      outcome = await attempt();
    }
    return purgeOnSuccess(outcome, {
      stale: [tag.products],
      gone: [tag.product(id)],
    });
  },
};
