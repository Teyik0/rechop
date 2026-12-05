import {
  MAX_CDN_AGE_MINUTES,
  purgeOnSuccess,
  tag,
} from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import {
  claimUploads,
  enqueueImageCheck,
  uploadFiles,
} from "@spice-world/server/lib/images";
import {
  and,
  asc,
  count,
  desc,
  eq,
  getColumns,
  inArray,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { status } from "elysia";

import {
  collectionProductTable,
  collectionTable,
  commentTable,
  imageTable,
  inventoryTable,
  orderItemTable,
  orderTable,
  productListingTable,
  productSlugRedirectTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  variantComponentTable,
} from "../../../drizzle/schema";
import { categoryService } from "../categories/service";
import { CollectionFull } from "../collections/errors";
import { patchProblem, VersionConflict } from "../errors";
import { lockLocales } from "../locales/helpers/queries";
import {
  lockEdited,
  translationProblems,
} from "../locales/helpers/translations";
import type * as LocaleModel from "../locales/model";
import type { ExpectedVersion, uuidGuard } from "../shared";
import { referenced, uploadFileErrStatus } from "../shared";
import { RELINKED } from "./constants";
import {
  InsufficientStock,
  InvalidComponent,
  ProductCategoryNotFound,
  ProductCollectionNotFound,
  ProductHasComments,
  ProductNameTaken,
  ProductNotFound,
  ProductReserved,
  ProductStockShared,
  StockInUse,
  StockLimitExceeded,
  StockNameTaken,
  VariantAttributeValueNotFound,
  VariantInPack,
  VariantSkuTaken,
} from "./errors";
import { readBulk, reviewBulk } from "./helpers/bulk";
import { setCollections } from "./helpers/collections";
import {
  insertImages,
  uploadImages,
  writeImages,
} from "./helpers/images";
import {
  available,
  packsOf,
  refreshListing,
  refreshPerUnit,
  stockRatio,
} from "./helpers/listing";
import { productPurge, renamed } from "./helpers/purge";
import {
  find,
  listedProduct,
  listingFilters,
  staleProduct,
  translatedIn,
} from "./helpers/queries";
import { missingReferences } from "./helpers/references";
import {
  componentIds,
  heldBy,
  insertInventories,
  linkedBy,
  linkedIds,
  lockBulk,
  lockConsumers,
  lockProductStock,
  relinkedStock,
  stockConflict,
  stockReserved,
  stockScope,
  writeStock,
} from "./helpers/stock";
import {
  createdTranslations,
  editedTranslations,
  firstName,
  nameTaken,
  writeProductTranslations,
} from "./helpers/translations";
import { insertVariants, lockVariants } from "./helpers/variants";
import type * as ProductModel from "./model";
import { validateChange } from "./validators/change";
import { hasProductChanges } from "./validators/has-changes";
import { validateImages } from "./validators/images";
import { referenceProblems } from "./validators/patch";
import { validateStock } from "./validators/stock";

export const productService = {
  async get(query: ProductModel.getQuery) {
    const { locale, skip, take, collection, sortBy, sortDir, stock } = query;
    return await db.transaction(
      async (tx) => {
        const page = tx
          .select({ id: productTable.id })
          .from(productTable)
          .innerJoin(productTranslationTable, translatedIn(locale))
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
          name: [productTranslationTable.name, productTable.id],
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
            name: productTranslationTable.name,
            slug: productTranslationTable.slug,
            description: productTranslationTable.description,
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
          .innerJoin(productTranslationTable, translatedIn(locale))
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

  async getBySlug({
    slug,
    locale,
    status: productStatus,
  }: { slug: string } & LocaleModel.localeQuery & ProductModel.countQuery) {
    const product = await find({ slug, locale, status: productStatus });
    if (product) {
      return product;
    }
    const [moved] = await db
      .select({ id: productSlugRedirectTable.productId })
      .from(productSlugRedirectTable)
      .where(
        and(
          eq(productSlugRedirectTable.locale, locale),
          eq(productSlugRedirectTable.slug, slug),
        ),
      );
    return (
      (moved && (await find({ id: moved.id, status: productStatus }))) ??
      new ProductNotFound()
    );
  },

  async count({ status: productStatus }: ProductModel.countQuery) {
    return await db.$count(
      productTable,
      productStatus && eq(productTable.status, productStatus),
    );
  },

  async facets(query: ProductModel.facetsQuery) {
    const translated = translatedIn(query.locale);
    const state = productListingTable.stockState;
    const counted = (where: SQL) =>
      sql<number>`(count(*) filter (where ${where}))::int`;
    const byStatus = db
      .select({
        status: productTable.status,
        count: count(),
      })
      .from(productTable)
      .innerJoin(productTranslationTable, translated)
      .$dynamic();
    const byCategory = db
      .select({
        categoryId: productTable.categoryId,
        count: count(),
      })
      .from(productTable)
      .innerJoin(productTranslationTable, translated)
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
        .innerJoin(productTranslationTable, translated)
        .innerJoin(productListingTable, listedProduct)
        .where(listingFilters({ ...query, stock: undefined })),
      byCategory
        .where(listingFilters({ ...query, categories: undefined }))
        .groupBy(productTable.categoryId),
      db
        .select({
          all: count(),
          published: counted(eq(productTable.status, "PUBLISHED")),
          draft: counted(eq(productTable.status, "DRAFT")),
          low: counted(eq(state, "low")),
          out: counted(eq(state, "out")),
        })
        .from(productTable)
        .innerJoin(productTranslationTable, translated)
        .innerJoin(productListingTable, listedProduct)
        .where(listingFilters({ locale: query.locale, name: query.name })),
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
      category: Object.fromEntries(
        categories.map((c) => [c.categoryId, c.count]),
      ),
      stats: stats as NonNullable<typeof stats>,
    };
  },

  async post({
    translations,
    status: requestedStatus,
    categoryId,
    variants,
    images,
    collectionIds,
    inventories = [],
  }: ProductModel.postBody) {
    const category = await categoryService.getById({ id: categoryId });
    if (category instanceof Error) {
      return new ProductCategoryNotFound([categoryId]);
    }
    const [missing] = await missingReferences({
      collectionIds,
      collectionsField: "collectionIds",
      inventoryIds: linkedIds(variants),
      componentIds: componentIds(variants),
    });
    if (missing) {
      return missing;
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

    const texts = createdTranslations(translations);
    if (await nameTaken(texts)) {
      return new ProductNameTaken();
    }

    const { data: uploads, error } = await uploadFiles(
      firstName(texts),
      images.map(({ file }) => file),
    );
    if (error || uploads?.length !== images.length) {
      return uploadFileErrStatus(error);
    }

    const id = Bun.randomUUIDv7();
    let freed: string[] = [];
    const attempt = () =>
      catchConstraints(
        [
          ProductNameTaken,
          VariantSkuTaken,
          ProductCategoryNotFound,
          ProductCollectionNotFound,
          CollectionFull,
          VariantAttributeValueNotFound,
          StockNameTaken,
          InvalidComponent,
        ],
        db.transaction(async (tx) => {
          const locales = await lockLocales(tx);
          const [untranslated] = translationProblems(locales, {
            created: [{ field: "translations", texts }],
          });
          if (untranslated) {
            return untranslated;
          }
          const stock = await stockConflict(tx, {
            linked: linkedIds(variants),
            components: componentIds(variants),
          });
          if (stock === RELINKED || stock instanceof Error) {
            return stock;
          }
          await claimUploads(tx, uploads);
          await tx.insert(productTable).values({
            id,
            categoryId,
            status: requestedStatus,
          });
          freed = await writeProductTranslations(
            tx,
            [{ productId: id, texts }],
            locales,
          );
          const refs = await insertInventories(tx, id, inventories);
          await insertImages(tx, id, images, uploads);
          await insertVariants(tx, id, variants, refs, stock.owners);
          await refreshPerUnit(tx, [...refs.values(), ...stock.locked]);
          await refreshListing(tx, [id]);
          if (collectionIds) {
            await setCollections(tx, [{ productId: id, add: collectionIds }]);
          }
          return await find({ id }, tx);
        }),
      );
    let product = await attempt();
    while (product === RELINKED) {
      // biome-ignore lint/performance/noAwaitInLoops: an attempt starts once the previous one rolled back
      product = await attempt();
    }
    if (product instanceof Error) {
      return product;
    }
    return purgeOnSuccess(
      status("Created", product as ProductModel.productResult),
      { stale: [tag.products], gone: freed.map(tag.product) },
    );
  },

  async patch({
    id,
    translations,
    status: requestedStatus,
    categoryId,
    inventories: stockOps,
    images: iOps,
    variants: vOps,
    collections,
    expectedVersion,
  }: ProductModel.patchBody & uuidGuard & ExpectedVersion) {
    const current = await find({ id });
    if (!current) {
      return new ProductNotFound();
    }
    if (current.version !== expectedVersion) {
      return new VersionConflict("product", expectedVersion, current.version);
    }
    const categoryChanged =
      categoryId !== undefined && categoryId !== current.categoryId;
    const category = categoryChanged
      ? await categoryService.getById({ id: categoryId })
      : current.category;
    const linked = linkedBy(vOps);
    const texts = editedTranslations(current.translations, translations);
    const edited = translations && texts;
    const rejected = patchProblem([
      ...referenceProblems(current, { iOps, stockOps, translations, vOps }),
      ...(await missingReferences({
        category,
        categoryId,
        collectionIds: referenced(collections),
        inventoryIds: linked,
        componentIds: heldBy(vOps),
        texts: edited,
      })),
    ]);
    if (rejected) {
      return rejected;
    }
    if (category instanceof Error) {
      throw category;
    }
    const invalidImages = validateImages({
      imagesOps: iOps,
      currentImages: current.images,
    });
    if (invalidImages) {
      return invalidImages;
    }
    if (
      !hasProductChanges({
        newData: {
          translations,
          requestedStatus,
          categoryId,
          stockOps,
          iOps,
          vOps,
          collections,
        },
        currentProduct: current,
      })
    ) {
      return current;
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
    const images = await uploadImages(
      current,
      firstName({ ...current.translations, ...texts }),
      iOps,
    );
    if (images instanceof Error) {
      return images;
    }

    const relinkedVariants = (vOps?.update ?? []).filter(
      ({ attributeValueIds }) => attributeValueIds,
    );
    const relabeled = (
      categoryChanged ? current.variants : relinkedVariants
    ).map((variant) => variant.id);

    const { restocked, packsStale, ...scope } = stockScope(current, {
      vOps,
      stockOps,
      requestedStatus,
      translations,
      categoryId,
    });
    let consumers: string[] = [];
    let freed: string[] = [];

    const attempt = () =>
      catchConstraints(
        [
          ProductNameTaken,
          VariantSkuTaken,
          ProductCategoryNotFound,
          ProductCollectionNotFound,
          CollectionFull,
          VariantAttributeValueNotFound,
          InsufficientStock,
          StockLimitExceeded,
          StockNameTaken,
          StockInUse,
          VariantInPack,
          InvalidComponent,
        ],
        db.transaction(async (tx) => {
          const locales = await lockEdited(tx, edited);
          if (locales instanceof Error) {
            return locales;
          }
          const stock = await stockConflict(tx, { ...scope, relabeled });
          if (stock === RELINKED) {
            return stock;
          }
          if (stock instanceof Error) {
            return patchProblem([stock]);
          }
          const { packed, shown } = await lockConsumers(tx, id, {
            restocked,
            updates: stockOps?.update,
            packsStale,
          });
          const [updated] = await tx
            .update(productTable)
            .set({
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
            .returning({ id: productTable.id });
          // Everything above was validated against this version. Nothing written yet: safe to return.
          if (!updated) {
            return await staleProduct(tx, id, expectedVersion);
          }

          freed = await writeProductTranslations(
            tx,
            [{ productId: id, texts, current: current.translations }],
            locales,
          );
          await writeImages(tx, id, images);

          consumers = [
            ...shown,
            ...(await writeStock(tx, id, {
              vOps,
              stockOps,
              unlinked: categoryChanged ? current.variants : relinkedVariants,
              relinked: relinkedVariants,
              touched: stock.locked,
              owners: stock.owners,
              packs: packed,
            })),
          ];
          if (collections) {
            await setCollections(tx, [{ productId: id, ...collections }]);
          }

          return (await find({ id }, tx)) as ProductModel.productResult;
        }),
      );
    let outcome = await attempt();
    while (outcome === RELINKED) {
      // biome-ignore lint/performance/noAwaitInLoops: an attempt starts once the previous one rolled back
      outcome = await attempt();
    }
    const purged = productPurge(
      [id],
      renamed(translations, current.translations) ||
        requestedStatus !== undefined,
      freed,
    );
    return purgeOnSuccess(outcome, {
      ...purged,
      stale: [
        ...purged.stale,
        ...consumers.filter((consumer) => consumer !== id).map(tag.product),
      ],
    });
  },

  async bulkPatch({ products }: ProductModel.bulkPatchBody) {
    const ids = products.map((product) => product.id);
    const translating = products.some((product) => product.translations);
    let freed: string[] = [];
    let pagesMayMove = false;
    let drawing: string[] = [];
    const attempt = () =>
      catchConstraints(
        [ProductNameTaken, ProductCollectionNotFound, CollectionFull],
        db.transaction(async (tx) => {
          const locales = translating ? await lockLocales(tx) : [];
          const locked = await lockBulk(tx, ids);
          if (locked === RELINKED) {
            return RELINKED;
          }
          const reviewed = await reviewBulk(
            tx,
            products,
            await readBulk(tx, locked.found),
            locales,
          );
          if (reviewed instanceof Error) {
            return reviewed;
          }
          const statuses = products.flatMap(({ id, status: next }) =>
            next ? [sql`when ${id}::uuid then ${next}::"ProductStatus"`] : [],
          );
          await tx
            .update(productTable)
            .set({
              status: statuses.length
                ? sql`case ${productTable.id} ${sql.join(statuses, sql` `)} else ${productTable.status} end`
                : undefined,
              version: sql`${productTable.version} + 1`,
            })
            .where(inArray(productTable.id, ids));
          freed = await writeProductTranslations(
            tx,
            reviewed.translations,
            locales,
          );
          await setCollections(tx, reviewed.memberships);
          await refreshPerUnit(
            tx,
            locked.stocks.map((stock) => stock.id),
          );
          drawing = await packsOf(
            tx,
            inArray(variantComponentTable.componentProductId, ids),
          );
          ({ pagesMayMove } = reviewed);
          return {
            count: products.length,
            products: products.map(({ id, version }) => ({
              id,
              version: version + 1,
            })),
          };
        }),
      );
    let outcome = await attempt();
    while (outcome === RELINKED) {
      // biome-ignore lint/performance/noAwaitInLoops: an attempt starts once the previous one rolled back
      outcome = await attempt();
    }
    const purged = productPurge(ids, pagesMayMove, freed);
    return purgeOnSuccess(outcome, {
      ...purged,
      stale: [
        ...purged.stale,
        ...drawing
          .filter((consumer) => !ids.includes(consumer))
          .map(tag.product),
      ],
    });
  },

  async delete({ id }: uuidGuard) {
    const attempt = () =>
      catchConstraints(
        [ProductHasComments, ProductStockShared, VariantInPack],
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
