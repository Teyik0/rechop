import {
  MAX_CDN_AGE_MINUTES,
  purgeOnSuccess,
  tag,
} from "@rechop/server/lib/cdn";
import type { Tx } from "@rechop/server/lib/db";
import { catchConstraints, SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import {
  claimUploads,
  enqueueImageCheck,
  uploadFiles,
} from "@rechop/server/lib/images";
import {
  and,
  count,
  eq,
  getColumns,
  inArray,
  isNotNull,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { status } from "elysia";

import {
  bundleSlotTable,
  collectionProductTable,
  collectionTable,
  commentTable,
  imageTable,
  inventoryTable,
  orderItemTable,
  orderTable,
  productListingTable,
  productTable,
  productTranslationTable,
  productVariantTable,
} from "../../../drizzle/schema";
import { writeCartSelections } from "../carts/helpers/selections";
import { readCategory } from "../categories/helpers/queries";
import { CollectionFull } from "../collections/errors";
import { patchProblem, VersionConflict } from "../errors";
import { availableLocale, lockLocales } from "../locales/helpers/queries";
import {
  lockEdited,
  translationProblems,
} from "../locales/helpers/translations";
import type * as LocaleModel from "../locales/model";
import { stockLocation } from "../locations/helpers/queries";
import { sharedUpdates, storeLists } from "../price-lists/helpers/prices";
import { lockPricedStores, storePricing } from "../price-lists/helpers/queries";
import type { ExpectedVersion, uuidGuard } from "../shared";
import { referenced, uploadFileErrStatus } from "../shared";
import { RELINKED } from "./constants";
import {
  BundleStockTooLarge,
  BundleVariantNameTaken,
  InsufficientStock,
  ProductCategoryNotFound,
  ProductCollectionNotFound,
  ProductHasComments,
  ProductInBundle,
  ProductNameTaken,
  ProductNotFound,
  ProductReserved,
  ProductStockShared,
  StockInBundle,
  StockInUse,
  StockLimitExceeded,
  StockNameTaken,
  VariantAttributeValueNotFound,
  VariantInBundle,
  VariantSkuTaken,
} from "./errors";
import { readBulk, reviewBulk } from "./helpers/bulk";
import { renameBundleVariants } from "./helpers/bundle-variants";
import { patchBundle, postBundle } from "./helpers/bundle-writes";
import {
  blockingPacks,
  bundleLinks,
  bundlesOf,
  linkedProducts,
  lockSinglePatch,
  packedProducts,
  packsHoldingStock,
} from "./helpers/bundles";
import { collectionPacks, offeredBy, offersMoved } from "./helpers/choice";
import {
  applyCollections,
  planCollections,
  setCollections,
} from "./helpers/collections";
import { searchComponents } from "./helpers/components";
import { insertImages, uploadImages, writeImages } from "./helpers/images";
import {
  available,
  refreshListing,
  refreshPerUnit,
  stockRatio,
} from "./helpers/listing";
import { pagePicks, pickOption } from "./helpers/picks";
import { publicProduct } from "./helpers/public";
import { productPurge, renamed } from "./helpers/purge";
import type { ShopRef } from "./helpers/queries";
import {
  bySlug,
  find,
  joinStore,
  listedProduct,
  listingFilters,
  listingOrder,
  onShelf,
  pricedStore,
  shelfColumns,
  sortsByPrice,
  staleProduct,
  storePrices,
  translatedIn,
} from "./helpers/queries";
import { emptyReadyStocks } from "./helpers/ready";
import { missingReferences } from "./helpers/references";
import { shelfStates } from "./helpers/shelf";
import { shownBy, soldBy } from "./helpers/shop";
import {
  editedVariants,
  heldStock,
  insertInventories,
  linkedBy,
  linkedIds,
  lockBulk,
  lockProducts,
  lockProductStock,
  picksMoved,
  relinkedStock,
  settle,
  stockConflict,
  stockReserved,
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
import { splitVariantOperations } from "./validators/bundles";
import { validateChange } from "./validators/change";
import { hasProductChanges } from "./validators/has-changes";
import { validateImages } from "./validators/images";
import { referenceProblems } from "./validators/patch";
import { validateStock } from "./validators/stock";

export const productService = {
  async get(
    query: Omit<ProductModel.getQuery, "sortBy"> & {
      sortBy?:
        ProductModel.getQuery["sortBy"] | ProductModel.publicQuery["sortBy"];
      shelf?: ShopRef;
      organizationId: string;
    },
  ) {
    const {
      organizationId,
      locale,
      skip,
      take,
      collection,
      sortBy,
      sortDir,
      stock,
      storeId,
      shelf,
      assortment,
    } = query;
    return await withTenant(
      organizationId,
      async (tx) => {
        const unavailable = await availableLocale(tx, locale);
        if (unavailable) {
          return unavailable;
        }
        const store = await pricedStore(tx, {
          shelf,
          storeId,
          sortBy,
          assortment,
        });
        if (store instanceof Error) {
          return store;
        }
        const live = shelf && store;
        const page = tx
          .select({ id: productTable.id })
          .from(productTable)
          .innerJoin(productTranslationTable, translatedIn(locale))
          .where(listingFilters({ ...query, store }))
          .$dynamic();
        joinStore(page, {
          shelf: live,
          store: sortsByPrice(sortBy) ? store : undefined,
        });
        if (stock || sortBy === "stock" || sortBy === "level") {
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
        const ids = (
          await page
            .orderBy(
              ...listingOrder(
                sortBy ?? (collection ? "position" : "name"),
                sortDir,
                !shelf,
              ),
            )
            .limit(take ?? 25)
            .offset(skip ?? 0)
        ).map(({ id }) => id);

        const cover = tx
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
        const pieces = tx
          .select({
            total: sql<number>`sum(${bundleSlotTable.quantity})::int`.as(
              "total",
            ),
          })
          .from(bundleSlotTable)
          .where(eq(bundleSlotTable.bundleProductId, productTable.id))
          .groupBy(bundleSlotTable.bundleVariantId)
          .as("pieces");
        const {
          productId: _,
          stockRatio: __,
          organizationId: ___,
          ...listed
        } = getColumns(productListingTable);
        const { organizationId: ____, ...columns } = getColumns(productTable);
        const rows = tx
          .select({
            ...columns,
            name: productTranslationTable.name,
            slug: productTranslationTable.slug,
            description: productTranslationTable.description,
            ...listed,
            lowestStock: sql<ProductModel.productListItem["lowestStock"]>`${tx
              .select({
                value: sql`json_build_object('available', ${available}, 'lowStockAt', ${inventoryTable.lowStockAt}, 'dimension', ${inventoryTable.dimension})`,
              })
              .from(inventoryTable)
              .where(eq(inventoryTable.productId, productTable.id))
              .orderBy(stockRatio, inventoryTable.id)
              .limit(1)}`,
            img: cover.urlThumb,
            imgMedium: cover.urlMedium,
            pieces: sql<
              number | null
            >`(select min(${pieces.total}) from ${pieces})`,
            ...(live
              ? { ...shelfColumns, carried: sql<boolean | null>`null` }
              : storePrices(store)),
          })
          .from(productTable)
          .innerJoin(productTranslationTable, translatedIn(locale))
          .innerJoin(productListingTable, listedProduct)
          .leftJoinLateral(cover, sql`true`)
          .where(inArray(productTable.id, ids))
          .$dynamic();
        joinStore(rows, { shelf: live, store });
        const found = await rows;
        const states = live && (await shelfStates(tx, live, found));
        const byId = new Map(
          found.map((row) => [
            row.id,
            states
              ? { ...row, stockState: states.get(row.id) ?? ("out" as const) }
              : row,
          ]),
        );
        return ids.flatMap((id) => byId.get(id) ?? []);
      },
      SNAPSHOT,
    );
  },

  /** Newest first; only the author's display name leaves the server. */
  async getComments({
    organizationId,
    id,
    skip,
    take,
    status: productStatus,
    shelf,
  }: uuidGuard &
    ProductModel.commentsQuery &
    ProductModel.countQuery & { organizationId: string; shelf?: ShopRef }) {
    const read = await withTenant(
      organizationId,
      async (tx) => {
        const store = shelf && (await storePricing(tx, shelf.id));
        if (store instanceof Error) {
          return store;
        }
        if (store && !(await shownBy(tx, store, id))) {
          return new ProductNotFound();
        }
        return await Promise.all([
          tx.query.comment.findMany({
            where: { productId: id },
            orderBy: { createdAt: "desc", id: "desc" },
            offset: skip,
            limit: take,
            columns: { id: true, text: true, createdAt: true },
            with: { user: { columns: { name: true } } },
          }),
          tx.$count(commentTable, eq(commentTable.productId, id)),
          tx.$count(
            productTable,
            and(
              eq(productTable.id, id),
              productStatus && eq(productTable.status, productStatus),
            ),
          ),
        ]);
      },
      SNAPSHOT,
    );
    if (read instanceof Error) {
      return read;
    }
    const [comments, total, visible] = read;
    return visible ? { comments, total } : new ProductNotFound();
  },

  async components({
    organizationId,
    ...query
  }: ProductModel.componentsQuery & { organizationId: string }) {
    return await withTenant(
      organizationId,
      (tx) => searchComponents(tx, query),
      SNAPSHOT,
    );
  },

  async getById({
    organizationId,
    locale,
    ...key
  }: uuidGuard &
    ProductModel.countQuery & {
      organizationId: string;
      locale?: LocaleModel.languageCode;
    }) {
    return await withTenant(
      organizationId,
      async (tx) =>
        (locale && (await availableLocale(tx, locale))) ||
        ((await find(key, tx)) ?? new ProductNotFound()),
      SNAPSHOT,
    );
  },

  async picks({
    organizationId,
    locale,
    id,
    optionId,
    status: productStatus,
    shelf,
    ...page
  }: uuidGuard & { optionId: string } & Omit<
      ProductModel.picksQuery,
      "locale"
    > &
    ProductModel.countQuery & {
      organizationId: string;
      locale?: LocaleModel.languageCode;
      shelf?: ShopRef;
    }) {
    return await withTenant(
      organizationId,
      async (tx) => {
        const unavailable = locale && (await availableLocale(tx, locale));
        if (unavailable) {
          return unavailable;
        }
        const store = shelf && (await storePricing(tx, shelf.id));
        if (store instanceof Error) {
          return store;
        }
        if (store && !(await onShelf(tx, store, [id])).length) {
          return new ProductNotFound();
        }
        const collectionId = await pickOption(tx, {
          id,
          optionId,
          status: productStatus,
        });
        return collectionId instanceof Error
          ? collectionId
          : await pagePicks(tx, collectionId, {
              ...page,
              pool: store?.stockPoolId,
            });
      },
      SNAPSHOT,
    );
  },

  async getBySlug({
    organizationId,
    ...query
  }: { slug: string } & LocaleModel.localeQuery &
    ProductModel.countQuery & { organizationId: string }) {
    return await withTenant(
      organizationId,
      (tx) => bySlug(tx, query),
      SNAPSHOT,
    );
  },

  async shopProduct({
    organizationId,
    store,
    locale,
    key,
  }: {
    key: { id: string } | { slug: string };
    locale: LocaleModel.languageCode;
    organizationId: string;
    store: ShopRef;
  }) {
    return await withTenant(
      organizationId,
      async (tx) => {
        const live = await storePricing(tx, store.id);
        if (live instanceof Error) {
          return live;
        }
        const shown = { status: "PUBLISHED", pool: live.stockPoolId } as const;
        const product =
          "id" in key
            ? ((await find({ id: key.id, ...shown }, tx)) ??
              new ProductNotFound())
            : await bySlug(tx, { slug: key.slug, locale, ...shown });
        if (product instanceof Error) {
          return product;
        }
        const view = await soldBy(tx, live, product);
        return view
          ? publicProduct(product, locale, live, view.shelf, view.sold)
          : new ProductNotFound();
      },
      SNAPSHOT,
    );
  },

  async count({
    organizationId,
    status: productStatus,
    shelf,
  }: ProductModel.countQuery & {
    shelf?: ShopRef;
    organizationId: string;
  }) {
    return await withTenant(
      organizationId,
      async (tx) => {
        const store = shelf && (await storePricing(tx, shelf.id));
        if (store instanceof Error) {
          return store;
        }
        const counting = tx
          .select({ count: count() })
          .from(productTable)
          .where(productStatus && eq(productTable.status, productStatus))
          .$dynamic();
        joinStore(counting, { shelf: store });
        const [counted] = await counting;
        return counted?.count ?? 0;
      },
      SNAPSHOT,
    );
  },

  async facets({
    organizationId,
    ...query
  }: ProductModel.facetsQuery & { organizationId: string }) {
    return await withTenant(
      organizationId,
      async (tx) => {
        const unavailable = await availableLocale(tx, query.locale);
        if (unavailable) {
          return unavailable;
        }
        const store = await pricedStore(tx, query);
        if (store instanceof Error) {
          return store;
        }
        const filters = { ...query, store };
        const translated = translatedIn(query.locale);
        const state = productListingTable.stockState;
        const counted = (where: SQL) =>
          sql<number>`(count(*) filter (where ${where}))::int`;
        const byStatus = tx
          .select({
            status: productTable.status,
            count: count(),
          })
          .from(productTable)
          .innerJoin(productTranslationTable, translated)
          .$dynamic();
        const byCategory = tx
          .select({
            categoryId: sql<string>`${productTable.categoryId}`,
            count: count(),
          })
          .from(productTable)
          .innerJoin(productTranslationTable, translated)
          .$dynamic();
        if (query.stock) {
          byStatus.innerJoin(productListingTable, listedProduct);
          byCategory.innerJoin(productListingTable, listedProduct);
        }
        const byKind = tx
          .select({
            single: counted(eq(productTable.kind, "SINGLE")),
            bundle: counted(eq(productTable.kind, "BUNDLE")),
          })
          .from(productTable)
          .innerJoin(productTranslationTable, translated)
          .$dynamic();
        if (query.stock) {
          byKind.innerJoin(productListingTable, listedProduct);
        }
        const [statuses, [byStock], categories, [stats], [kinds]] =
          await Promise.all([
            byStatus
              .where(listingFilters({ ...filters, status: undefined }))
              .groupBy(productTable.status),
            tx
              .select({
                low: counted(eq(state, "low")),
                out: counted(eq(state, "out")),
                untracked: counted(eq(productListingTable.stockCount, 0)),
              })
              .from(productTable)
              .innerJoin(productTranslationTable, translated)
              .innerJoin(productListingTable, listedProduct)
              .where(listingFilters({ ...filters, stock: undefined })),
            byCategory
              .where(
                and(
                  listingFilters({ ...filters, categories: undefined }),
                  isNotNull(productTable.categoryId),
                ),
              )
              .groupBy(productTable.categoryId),
            tx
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
              .where(
                listingFilters({ locale: query.locale, name: query.name }),
              ),
            byKind.where(listingFilters({ ...filters, kind: undefined })),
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
          kind: {
            ALL: (kinds?.single ?? 0) + (kinds?.bundle ?? 0),
            SINGLE: kinds?.single ?? 0,
            BUNDLE: kinds?.bundle ?? 0,
          },
          stock: byStock ?? { low: 0, out: 0, untracked: 0 },
          category: Object.fromEntries(
            categories.map((c) => [c.categoryId, c.count]),
          ),
          stats: stats as NonNullable<typeof stats>,
        };
      },
      SNAPSHOT,
    );
  },

  async post({
    organizationId,
    ...body
  }: ProductModel.postBody & { organizationId: string }) {
    if (body.kind === "BUNDLE") {
      return await postBundle(organizationId, body);
    }
    const {
      translations,
      status: requestedStatus,
      categoryId,
      variants,
      images,
      collectionIds,
      inventories = [],
      locationId: namedLocation,
    } = body;
    const id = Bun.randomUUIDv7();
    const texts = createdTranslations(translations);
    const rejected = await withTenant(organizationId, async (tx) => {
      const category = await readCategory(tx, categoryId);
      if (category instanceof Error) {
        return new ProductCategoryNotFound([categoryId]);
      }
      const [missing] = await missingReferences(tx, {
        collectionIds,
        collectionsField: "collectionIds",
        inventoryIds: linkedIds(variants),
        locationId: namedLocation,
        prices: { create: variants },
      });
      const invalid =
        missing ??
        validateChange({
          product: { status: requestedStatus, variants: [] },
          category,
          categoryChanged: true,
          requestedStatus,
          inPack: (
            await packedProducts(tx, [
              { id, collections: { add: collectionIds } },
            ])
          ).has(id),
          vOps: { create: variants },
        });
      if (invalid) {
        return invalid;
      }
      return (await nameTaken(tx, texts)) ? new ProductNameTaken() : undefined;
    });
    if (rejected) {
      return rejected;
    }

    const { data: uploads, error } = await uploadFiles(
      firstName(texts),
      images.map(({ file }) => file),
    );
    if (error || uploads?.length !== images.length) {
      return uploadFileErrStatus(error);
    }

    let freed: string[] = [];
    let choicePacks: string[] = [];
    const offered = collectionIds ?? [];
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
        ],
        withTenant(organizationId, async (tx) => {
          const locales = await lockLocales(tx);
          const [untranslated] = translationProblems(locales, {
            created: [{ field: "translations", texts }],
          });
          if (untranslated) {
            return untranslated;
          }
          const unpriced = await lockPricedStores(tx, { create: variants });
          if (unpriced instanceof Error) {
            return unpriced;
          }
          const locationId = await stockLocation(tx, namedLocation);
          if (locationId instanceof Error) {
            return locationId;
          }
          const conflict = await stockConflict(tx, {
            linked: linkedIds(variants),
          });
          if (conflict) {
            return conflict;
          }
          choicePacks = await collectionPacks(tx, { collectionIds: offered });
          await lockProducts(tx, choicePacks);
          if (await offersMoved(tx, { collectionIds: offered }, choicePacks)) {
            return RELINKED;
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
          const refs = await insertInventories(tx, id, inventories, locationId);
          await insertImages(tx, id, images, uploads);
          await insertVariants(tx, id, variants, refs);
          await refreshPerUnit(tx, [...refs.values(), ...linkedIds(variants)]);
          await refreshListing(tx, [id]);
          if (collectionIds) {
            await setCollections(tx, [{ productId: id, add: collectionIds }]);
          }
          await refreshListing(tx, choicePacks);
          return await find({ id }, tx);
        }),
      );
    const product = await settle(attempt);
    if (product instanceof Error) {
      return product;
    }
    return purgeOnSuccess(
      status("Created", product as ProductModel.productResult),
      {
        stale: [
          tag.products(organizationId),
          ...choicePacks.map(tag.product),
          ...offered.map(tag.collection),
        ],
        gone: freed.map(tag.product),
      },
    );
  },

  async patch({
    organizationId,
    id,
    translations,
    status: requestedStatus,
    categoryId,
    locationId: namedLocation,
    inventories: stockOps,
    images: iOps,
    variants,
    collections,
    expectedVersion,
  }: ProductModel.patchBody &
    uuidGuard &
    ExpectedVersion & { organizationId: string }) {
    const current = await withTenant(
      organizationId,
      (tx) => find({ id }, tx),
      SNAPSHOT,
    );
    if (!current) {
      return new ProductNotFound();
    }
    if (current.version !== expectedVersion) {
      return new VersionConflict("product", expectedVersion, current.version);
    }
    if (current.kind === "BUNDLE") {
      return await patchBundle(organizationId, current, {
        translations,
        status: requestedStatus,
        categoryId,
        locationId: namedLocation,
        inventories: stockOps,
        images: iOps,
        variants,
        collections,
        expectedVersion,
      });
    }
    const split = splitVariantOperations("SINGLE", variants);
    if (split instanceof Error) {
      return split;
    }
    const vOps = split.single;
    const categoryChanged =
      categoryId !== undefined && categoryId !== current.categoryId;
    const linked = linkedBy(vOps);
    const texts = editedTranslations(current.translations, translations);
    const edited = translations && texts;
    const { category, missing, packs, inPack, lists } = await withTenant(
      organizationId,
      async (tx) => {
        const read = categoryChanged
          ? await readCategory(tx, categoryId)
          : current.category;
        return {
          category: read,
          missing: await missingReferences(tx, {
            category: read,
            categoryId,
            collectionIds: referenced(collections),
            inventoryIds: linked,
            locationId: namedLocation,
            prices: vOps,
            texts: edited,
          }),
          packs: await bundlesOf(
            tx,
            current.variants.map((variant) => variant.id),
          ),
          lists: await storeLists(tx),
          inPack: (await packedProducts(tx, [{ id, collections }])).has(id),
        };
      },
    );
    const rejected = patchProblem([
      ...referenceProblems(current, { iOps, stockOps, translations, vOps }),
      ...missing,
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
      inPack,
      vOps: vOps && { ...vOps, update: sharedUpdates(vOps.update, lists) },
    });
    const invalid = invalidChange ?? validateStock(current, stockOps, vOps);
    if (invalid) {
      return invalid;
    }
    const uploaded = await uploadImages(
      firstName({ ...current.translations, ...texts }),
      iOps,
    );
    if (uploaded instanceof Error) {
      return uploaded;
    }

    const { relinked, unlinked, changed, restocked } = editedVariants(
      current,
      vOps,
      categoryChanged,
    );
    const blocking = blockingPacks(current.status, requestedStatus);

    const held = heldStock(current, vOps, stockOps, requestedStatus);
    let consumers: string[] = [];
    let packaged: string[] = [];
    let freed: string[] = [];
    let choicePacks: string[] = [];
    const offered = referenced(collections);
    const offering = picksMoved(current, {
      requestedStatus,
      vOps,
      stockOps,
      collections,
      shown: categoryChanged || renamed(translations, current.translations),
    });
    const offeringPacks = async (tx: Tx) =>
      offering
        ? await collectionPacks(tx, {
            productIds: [id],
            collectionIds: offered,
          })
        : [];
    const linkedStock = current.variants.flatMap(({ stock }) =>
      (stock ?? []).map((link) => link.inventoryId),
    );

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
          VariantInBundle,
          StockInBundle,
          BundleStockTooLarge,
        ],
        withTenant(organizationId, async (tx) => {
          const locales = await lockEdited(tx, edited);
          if (locales instanceof Error) {
            return locales;
          }
          choicePacks = await offeringPacks(tx);
          const locked = await lockSinglePatch(tx, {
            productId: id,
            variantIds: current.variants.map((variant) => variant.id),
            restocked,
            blocking,
            to: requestedStatus,
            stockUpdates: stockOps?.update ?? [],
            held: [
              ...held,
              ...(offered.length && choicePacks.length ? linkedStock : []),
            ],
            packs: offering && choicePacks,
            collectionIds: offered,
            prices: vOps,
            heldStores: current.variants.flatMap(({ prices }) =>
              Object.keys(prices),
            ),
            linked,
            deletedVariants: vOps?.delete,
            relabeled: unlinked.map((variant) => variant.id),
            updated: changed,
            deletedStocks: stockOps?.delete,
            locationId: namedLocation,
          });
          if (locked === RELINKED || locked instanceof Error) {
            return locked;
          }
          const { bundleVariants, locationId } = locked;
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
          await writeImages(tx, id, current.images, iOps, uploaded);

          const memberships = await planCollections(
            tx,
            collections ? [{ productId: id, ...collections }] : [],
          );
          await writeCartSelections(tx, {
            drop: {
              variantIds: vOps?.delete,
              memberships: memberships.removed,
            },
          });
          consumers = await writeStock(tx, id, {
            vOps,
            stockOps,
            unlinked,
            relinked,
            touched: [...held, ...linked],
            bundleVariants,
            locationId,
          });
          packaged = await packsHoldingStock(
            tx,
            (stockOps?.update ?? []).flatMap((stock) =>
              stock.name === undefined ? [] : [stock.id],
            ),
          );
          await applyCollections(tx, memberships);
          await refreshListing(tx, choicePacks);

          return (await find({ id }, tx)) as ProductModel.productResult;
        }),
      );
    const outcome = await settle(attempt);
    const purged = productPurge(
      organizationId,
      [id],
      renamed(translations, current.translations) ||
        requestedStatus !== undefined,
      freed,
    );
    return purgeOnSuccess(outcome, {
      ...purged,
      stale: [
        ...purged.stale,
        ...new Set(
          [
            ...consumers,
            ...packaged,
            ...packs.map((pack) => pack.productId),
            ...choicePacks,
          ]
            .filter((consumer) => consumer !== id)
            .map(tag.product),
        ),
        ...offered.map(tag.collection),
      ],
    });
  },

  async bulkPatch({
    organizationId,
    products,
  }: ProductModel.bulkPatchBody & { organizationId: string }) {
    const ids = products.map((product) => product.id);
    const translating = products.some(
      (product) => product.translations || product.variants,
    );
    let freed: string[] = [];
    let neighbours: string[] = [];
    let choicePacks: string[] = [];
    let renamedOffers: string[] = [];
    let pagesMayMove = false;
    const offered = [
      ...new Set(
        products.flatMap((product) => referenced(product.collections)),
      ),
    ];
    const attempt = () =>
      catchConstraints(
        [
          ProductNameTaken,
          BundleVariantNameTaken,
          ProductCollectionNotFound,
          CollectionFull,
        ],
        withTenant(organizationId, async (tx) => {
          const locales = translating ? await lockLocales(tx) : [];
          const related = linkedProducts(await bundleLinks(tx, ids));
          choicePacks = await collectionPacks(tx, {
            productIds: ids,
            collectionIds: offered,
          });
          const locked = await lockBulk(tx, ids, [...related, ...choicePacks]);
          if (locked === RELINKED) {
            return RELINKED;
          }
          const moved = await offersMoved(
            tx,
            { productIds: ids, collectionIds: offered },
            choicePacks,
          );
          const links = await bundleLinks(tx, ids);
          if (
            moved ||
            linkedProducts(links).some((linked) => !related.includes(linked))
          ) {
            return RELINKED;
          }
          const changed = new Set(
            products.flatMap((product) =>
              product.status || product.translations ? [product.id] : [],
            ),
          );
          neighbours = links.flatMap(({ bundleId, productId }) => {
            if (!ids.includes(bundleId)) {
              return [bundleId];
            }
            return changed.has(bundleId) ? [productId] : [];
          });
          renamedOffers = await offeredBy(
            tx,
            ids.filter((id) => changed.has(id)),
          );
          const reviewed = await reviewBulk(
            tx,
            products,
            await readBulk(tx, locked.found),
            locales,
            links,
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
          await renameBundleVariants(tx, reviewed.renames);
          await setCollections(tx, reviewed.memberships);
          await refreshListing(tx, choicePacks);
          await refreshPerUnit(
            tx,
            locked.stocks.map((stock) => stock.id),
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
    const outcome = await settle(attempt);
    const purged = productPurge(organizationId, ids, pagesMayMove, freed);
    return purgeOnSuccess(outcome, {
      ...purged,
      stale: [
        ...purged.stale,
        ...new Set([...neighbours, ...choicePacks].map(tag.product)),
        ...new Set([...offered, ...renamedOffers].map(tag.collection)),
      ],
    });
  },

  async delete({ id, organizationId }: uuidGuard & { organizationId: string }) {
    let held: string[] = [];
    let offered: string[] = [];
    let choicePacks: string[] = [];
    const attempt = () =>
      catchConstraints(
        [
          ProductHasComments,
          ProductStockShared,
          StockInBundle,
          VariantInBundle,
        ],
        withTenant(organizationId, async (tx) => {
          const stocks = await lockProductStock(tx, [id]);
          await lockVariants(tx, eq(productVariantTable.productId, id));
          choicePacks = await collectionPacks(tx, { productIds: [id] });
          // Locked first: no image can be added before the cascade removes them.
          const locked = await tx
            .select({ id: productTable.id })
            .from(productTable)
            .where(inArray(productTable.id, [id, ...choicePacks]))
            .orderBy(productTable.id)
            .for("update");
          if (!locked.some((row) => row.id === id)) {
            return new ProductNotFound();
          }
          if (
            (await relinkedStock(tx, [id], stocks)) ||
            (await offersMoved(tx, { productIds: [id] }, choicePacks))
          ) {
            return RELINKED;
          }
          held = (await bundleLinks(tx, [id])).flatMap(
            ({ bundleId, productId }) => (bundleId === id ? [productId] : []),
          );
          offered = await offeredBy(tx, [id]);
          const variantIds = (
            await tx
              .select({ id: productVariantTable.id })
              .from(productVariantTable)
              .where(eq(productVariantTable.productId, id))
          ).map((variant) => variant.id);
          const packs = await bundlesOf(tx, variantIds);
          const holders = [...new Set(packs.map((pack) => pack.productId))];
          if (holders.length) {
            return new ProductInBundle(
              holders,
              `Packs ${holders.join(", ")} hold a variant of this product: remove it from their slots before deleting it.`,
            );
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
          const ready = await emptyReadyStocks(tx, variantIds);
          if (ready instanceof Error) {
            return ready;
          }
          await writeCartSelections(tx, {
            drop: { variantIds, bundleVariantIds: variantIds },
          });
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
          await refreshListing(
            tx,
            choicePacks.filter((pack) => pack !== id),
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
    const outcome = await settle(attempt);
    return purgeOnSuccess(outcome, {
      stale: [
        tag.products(organizationId),
        ...new Set([...held, ...choicePacks].map(tag.product)),
        ...offered.map(tag.collection),
      ],
      gone: [tag.product(id)],
    });
  },
};
