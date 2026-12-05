import {
  MAX_CDN_AGE_MINUTES,
  purgeOnSuccess,
  tag,
} from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import type { MultiSizeUploadData } from "@spice-world/server/lib/images";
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
  collectionTranslationTable,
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
} from "../../../drizzle/schema";
import { categoryService } from "../categories/service";
import { CollectionFull } from "../collections/errors";
import {
  availableLocale,
  inDefaultLocale,
  lockLocales,
} from "../locales/helpers/queries";
import { translationProblem } from "../locales/helpers/translations";
import type * as LocaleModel from "../locales/model";
import type { ExpectedVersion, uuidGuard } from "../shared";
import { uploadFileErrStatus } from "../shared";
import { RELINKED } from "./constants";
import {
  InsufficientStock,
  ProductCategoryNotFound,
  ProductCollectionNotFound,
  ProductHasComments,
  ProductNameTaken,
  ProductNotFound,
  ProductReserved,
  ProductStockShared,
  ProductVersionConflict,
  StockInUse,
  StockLimitExceeded,
  StockNameTaken,
  VariantAttributeValueNotFound,
  VariantSkuTaken,
} from "./errors";
import { setCollections } from "./helpers/collections";
import { insertImages, updateImages } from "./helpers/images";
import {
  available,
  refreshListing,
  refreshPerUnit,
  stockRatio,
} from "./helpers/listing";
import { productPurge, renamed } from "./helpers/purge";
import {
  find,
  listedProduct,
  listingFilters,
  translatedIn,
} from "./helpers/queries";
import {
  adjustedConsumers,
  heldStock,
  insertInventories,
  linkedIds,
  lockBulk,
  lockProducts,
  lockProductStock,
  relinkedStock,
  stockConflict,
  stockReserved,
  writeStock,
} from "./helpers/stock";
import {
  completed,
  firstName,
  nameTaken,
  writeTranslations,
} from "./helpers/translations";
import { insertVariants, lockVariants } from "./helpers/variants";
import type * as ProductModel from "./model";
import { validateChange } from "./validators/change";
import { hasProductChanges } from "./validators/has-changes";
import { validateOperations } from "./validators/patch";
import { validateStock } from "./validators/stock";

export const productService = {
  async get(query: ProductModel.getQuery) {
    const { locale, skip, take, collection, sortBy, sortDir, stock } = query;
    const unavailable = await availableLocale(locale);
    if (unavailable) {
      return unavailable;
    }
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
              collectionTranslationTable,
              and(
                eq(
                  collectionTranslationTable.collectionId,
                  collectionProductTable.collectionId,
                ),
                eq(collectionTranslationTable.locale, locale),
                eq(collectionTranslationTable.handle, collection),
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

  async getById({
    locale,
    ...query
  }: uuidGuard & LocaleModel.localeQuery & ProductModel.countQuery) {
    return (
      (await availableLocale(locale)) ??
      (await find(query)) ??
      new ProductNotFound()
    );
  },

  async getBySlug({
    slug,
    locale,
    status: productStatus,
  }: { slug: string } & LocaleModel.localeQuery & ProductModel.countQuery) {
    const unavailable = await availableLocale(locale);
    if (unavailable) {
      return unavailable;
    }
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
    const unavailable = await availableLocale(query.locale);
    if (unavailable) {
      return unavailable;
    }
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

    if (await nameTaken(translations)) {
      return new ProductNameTaken();
    }

    const { data: uploads, error } = await uploadFiles(
      firstName(translations),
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
        CollectionFull,
        VariantAttributeValueNotFound,
        StockNameTaken,
      ],
      db.transaction(async (tx) => {
        const locales = await lockLocales(tx);
        const untranslated = translationProblem(locales, {
          created: [translations],
        });
        if (untranslated) {
          return untranslated;
        }
        const conflict = await stockConflict(tx, {
          linked: linkedIds(variants),
        });
        if (conflict) {
          return conflict;
        }
        await claimUploads(tx, uploads);
        await tx.insert(productTable).values({
          id,
          categoryId,
          status: requestedStatus,
        });
        await writeTranslations(tx, id, translations, locales);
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
    translations,
    status: requestedStatus,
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
          translations,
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
    const texts = completed(current.translations, translations);
    if (texts instanceof Error) {
      return texts;
    }

    const createdImages = iOps?.create ?? [];
    const updatedImages = iOps?.update ?? [];
    const replacedImages = updatedImages.flatMap(({ id: imageId, file }) =>
      file ? [{ id: imageId, file }] : [],
    );
    const files = [...createdImages, ...replacedImages].map(({ file }) => file);
    const { data: uploads, error } = files.length
      ? await uploadFiles(
          firstName({ ...current.translations, ...texts }),
          files,
        )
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
        CollectionFull,
        VariantAttributeValueNotFound,
        InsufficientStock,
        StockLimitExceeded,
        StockNameTaken,
        StockInUse,
      ],
      db.transaction(async (tx) => {
        const locales = await lockLocales(tx);
        const untranslated = translationProblem(locales, {
          edited: [translations ?? {}],
        });
        if (untranslated) {
          return untranslated;
        }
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
          return new ProductVersionConflict();
        }

        await writeTranslations(tx, id, texts, locales, current.translations);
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
      renamed(translations) || requestedStatus !== undefined,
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
  }: ProductModel.bulkPatchBody) {
    const attempt = () =>
      db.transaction(async (tx) => {
        const stocks = await lockBulk(tx, ids);
        if (!Array.isArray(stocks)) {
          return stocks;
        }
        const products = await tx.query.product.findMany({
          where: { id: { in: ids } },
          columns: { id: true, categoryId: true, status: true },
          with: {
            translations: {
              columns: { name: true },
              where: {
                RAW: inDefaultLocale,
              },
            },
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

        for (const product of products) {
          const invalid = validateChange({
            product,
            category: product.category,
            categoryChanged: false,
            requestedStatus,
            label: `Product "${product.translations[0]?.name}": `,
          });
          if (invalid) {
            return invalid;
          }
        }

        await tx
          .update(productTable)
          .set({
            status: requestedStatus,
            version: sql`${productTable.version} + 1`,
          })
          .where(inArray(productTable.id, ids));
        await refreshPerUnit(
          tx,
          stocks.map((stock) => stock.id),
        );
        return { count: products.length };
      });
    let outcome = await attempt();
    while (outcome === RELINKED) {
      // biome-ignore lint/performance/noAwaitInLoops: an attempt starts once the previous one rolled back
      outcome = await attempt();
    }
    return purgeOnSuccess(outcome, productPurge(ids, true));
  },

  async delete({ id }: uuidGuard) {
    const attempt = () =>
      catchConstraints(
        [ProductHasComments, ProductStockShared],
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
