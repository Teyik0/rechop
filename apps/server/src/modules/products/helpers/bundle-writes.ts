import { purgeOnSuccess, tag } from "@rechop/server/lib/cdn";
import type { Tx } from "@rechop/server/lib/db";
import { catchConstraints, withTenant } from "@rechop/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";
import { status } from "elysia";

import {
  inventoryTable,
  localeTable,
  productTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import { writeCartSelections } from "../../carts/helpers/selections";
import { CollectionFull } from "../../collections/errors";
import { CatalogBusy, patchProblem } from "../../errors";
import type { LockedLocales } from "../../locales/helpers/queries";
import { localeColumns, lockLocales } from "../../locales/helpers/queries";
import {
  createdTexts,
  editedTexts,
  translationProblems,
} from "../../locales/helpers/translations";
import type { StoreLists } from "../../price-lists/helpers/prices";
import { pricedStores, storeLists } from "../../price-lists/helpers/prices";
import { lockPricedStores } from "../../price-lists/helpers/queries";
import type { ExpectedVersion } from "../../shared";
import { referenced } from "../../shared";
import { isCatalogFull } from "../../subscriptions/helpers/usage";
import { uploadImages, writeImages } from "../../uploads";
import { RELINKED } from "../constants";
import {
  BundleCollectionNotFound,
  BundleComponentArchived,
  BundleComponentNotFound,
  BundleComponentUnpublished,
  BundleOptionTwice,
  BundleStockTooLarge,
  BundleVariantNameTaken,
  InvalidBundle,
  ProductCollectionNotFound,
  ProductLimit,
  ProductNameTaken,
  StockNotFound,
  VariantSkuTaken,
} from "../errors";
import type * as ProductModel from "../model";
import type { ContentChanges } from "../validators/bundles";
import {
  bundlePublishProblem,
  bundleReferenceProblems,
  bundleShapeProblem,
  changedContents,
  choiceCountProblem,
  componentProblems,
  contentChanges,
  optionTwiceProblems,
  pricedIn,
  recomposed,
  resultingTargets,
  resultingVariants,
  sentComponents,
  splitVariantOperations,
  surchargeProblem,
} from "../validators/bundles";
import { hasProductChanges } from "../validators/has-changes";
import { remainingImages, validateImages } from "../validators/images";
import { referenceProblems } from "../validators/patch";
import { refreshBundleStock } from "./bundle-stock";
import type { ProductOf } from "./bundle-variants";
import { insertBundleVariants, writeBundleVariants } from "./bundle-variants";
import type { Components } from "./bundles";
import { lockBundleWrite, readComponents } from "./bundles";
import {
  applyCollections,
  planCollections,
  setCollections,
} from "./collections";
import { refreshListing, refreshPerUnit } from "./listing";
import { productPurge, renamed } from "./purge";
import { find, staleProduct } from "./queries";
import { emptyReadyStocks } from "./ready";
import { missingReferences } from "./references";
import { settle, stockReserved } from "./stock";
import {
  createdTranslations,
  editedTranslations,
  firstName,
  nameTaken,
  writeProductTranslations,
} from "./translations";
import { pendingVariants, reservedConflict } from "./variants";

const BUNDLE_FAILURES = [
  ProductLimit,
  ProductNameTaken,
  VariantSkuTaken,
  ProductCollectionNotFound,
  CollectionFull,
  BundleVariantNameTaken,
  BundleStockTooLarge,
  BundleCollectionNotFound,
  BundleOptionTwice,
] as const;

const lockBundlePrices = async (
  tx: Tx,
  vOps: ProductModel.bundleVariantOperations,
  current?: { pack: ProductModel.bundleResult; seen: StoreLists },
) => {
  const priced = pricedStores(pricedIn(vOps));
  const held = (current?.pack.variants ?? []).flatMap(({ prices }) =>
    Object.keys(prices),
  );
  const refused = await lockPricedStores(tx, pricedIn(vOps), held);
  if (refused instanceof Error) {
    return refused;
  }
  if (!current) {
    return surchargeProblem(resultingVariants([], vOps, await storeLists(tx)));
  }
  const { pack, seen } = current;
  if (priced.length) {
    const [saved] = await tx
      .select({ version: productTable.version })
      .from(productTable)
      .where(eq(productTable.id, pack.id));
    if (saved?.version !== pack.version) {
      return await staleProduct(tx, pack.id, pack.version);
    }
    const stores = [...new Set([...priced, ...held])];
    const now = await storeLists(tx, stores);
    if (stores.some((storeId) => now.get(storeId) !== seen.get(storeId))) {
      return new CatalogBusy();
    }
  }
  return surchargeProblem(resultingVariants(pack.variants, vOps, seen));
};

const nameProblems = (
  locales: LockedLocales,
  vOps: ProductModel.bundleVariantOperations,
) =>
  translationProblems(locales, {
    created: (vOps.create ?? []).map(({ names }) => ({
      field: "variants",
      texts: createdTexts(names),
    })),
    edited: (vOps.update ?? []).flatMap(({ names }) =>
      names ? [{ field: "variants", texts: editedTexts(names) }] : [],
    ),
  });

const namesEdited = (vOps: ProductModel.bundleVariantOperations) =>
  Boolean(vOps.create?.length) ||
  (vOps.update ?? []).some(({ names }) => names);

const droppedChoices = (
  { delete: deleted = [] }: ProductModel.bundleVariantOperations,
  changes: ContentChanges,
) => ({
  bundleVariantIds: deleted,
  slotIds: [...changes.values()].flatMap((change) => change.deleted),
  optionIds: [...changes.values()].flatMap(({ slots }) =>
    slots.flatMap((slot) => slot.deleted),
  ),
});

const recomposedVariants = (
  { delete: deleted = [] }: ProductModel.bundleVariantOperations,
  changes: ContentChanges,
) => [
  ...deleted,
  ...[...changes].flatMap(([id, change]) => (recomposed(change) ? [id] : [])),
];

const productsOf = (components: Components): ProductOf =>
  new Map(components.map((component) => [component.id, component.productId]));

function keptComponents(resulting: ReturnType<typeof resultingVariants>) {
  return resulting.flatMap(({ slots }) =>
    slots.flatMap(({ options }) =>
      options.flatMap((option) =>
        "id" in option && "productId" in option && "variantId" in option
          ? [
              {
                variantId: option.variantId,
                productId: option.productId as string,
              },
            ]
          : [],
      ),
    ),
  );
}

async function componentsReady(
  tx: Tx,
  {
    checked,
    sent,
    publishing,
    unarchiving,
  }: {
    checked: string[];
    publishing: boolean;
    sent: string[];
    unarchiving: boolean;
  },
) {
  const components = await readComponents(tx, checked);
  const missing = checked.filter(
    (id) => !components.some((component) => component.id === id),
  );
  if (missing.length) {
    return patchProblem([new BundleComponentNotFound(missing)]);
  }
  const archived = [
    ...new Set(
      components.flatMap(({ id, productId, status: productStatus }) =>
        productStatus === "ARCHIVED" &&
        (unarchiving || publishing || sent.includes(id))
          ? [productId]
          : [],
      ),
    ),
  ];
  if (archived.length) {
    return new BundleComponentArchived(archived);
  }
  const unpublished = [
    ...new Set(
      components.flatMap(({ productId, status: productStatus }) =>
        productStatus === "PUBLISHED" ? [] : [productId],
      ),
    ),
  ];
  return publishing && unpublished.length
    ? new BundleComponentUnpublished(unpublished)
    : undefined;
}

export async function postBundle(
  organizationId: string,
  {
    translations,
    status: requestedStatus,
    taxRate,
    variants,
    images = [],
    collectionIds,
    perishable,
  }: ProductModel.bundlePostBody,
) {
  const vOps = { create: variants };
  const {
    variantIds,
    inventoryIds,
    collectionIds: offered,
  } = sentComponents(vOps, new Map());
  const texts = createdTranslations(translations);
  const [lists, components, missing, taken, full] = await withTenant(
    organizationId,
    (tx) =>
      Promise.all([
        storeLists(tx),
        readComponents(tx, variantIds),
        missingReferences(tx, {
          collectionIds,
          collectionsField: "collectionIds",
          inventoryIds,
          offeredCollectionIds: offered,
          prices: pricedIn(vOps),
        }),
        nameTaken(tx, texts),
        isCatalogFull(tx),
      ]),
  );
  if (full) {
    return new ProductLimit();
  }
  const resulting = resultingVariants([], vOps, lists);
  const [problem] = [
    ...componentProblems(variantIds, components),
    ...optionTwiceProblems(resulting),
    ...missing,
  ];
  if (problem) {
    return problem;
  }
  const publishing = requestedStatus === "PUBLISHED";
  const unpriced =
    surchargeProblem(resulting) ??
    choiceCountProblem(resulting) ??
    (publishing
      ? bundlePublishProblem(resulting, images.length > 0)
      : undefined);
  if (unpriced) {
    return unpriced;
  }
  if (taken) {
    return new ProductNameTaken();
  }
  const uploaded = await uploadImages(organizationId, firstName(texts), {
    create: images,
  });
  if (uploaded instanceof Error) {
    return uploaded;
  }
  const id = Bun.randomUUIDv7();
  let freed: string[] = [];
  const product = await settle(() =>
    catchConstraints(
      BUNDLE_FAILURES,
      withTenant(organizationId, async (tx) => {
        const locales = await lockLocales(tx);
        const [untranslated] = [
          ...translationProblems(locales, {
            created: [{ field: "translations", texts }],
          }),
          ...nameProblems(locales, vOps),
        ];
        if (untranslated) {
          return untranslated;
        }
        const priceProblem = await lockBundlePrices(tx, vOps);
        if (priceProblem) {
          return priceProblem;
        }
        const locked = await lockBundleWrite(tx, {
          bundleVariantIds: [],
          componentVariantIds: variantIds,
          inventoryIds,
          collectionIds: offered,
          editedCollectionIds: collectionIds,
          productIds: components.map((component) => component.productId),
        });
        if (locked === RELINKED) {
          return RELINKED;
        }
        const gone = inventoryIds.filter((stockId) => !locked.has(stockId));
        if (gone.length) {
          return new StockNotFound(gone);
        }
        const refused = await componentsReady(tx, {
          checked: variantIds,
          sent: variantIds,
          publishing,
          unarchiving: false,
        });
        if (refused) {
          return refused;
        }
        await tx.insert(productTable).values({
          id,
          kind: "BUNDLE",
          categoryId: null,
          taxRate,
          perishable,
          status: requestedStatus,
        });
        freed = await writeProductTranslations(
          tx,
          [{ productId: id, texts }],
          locales,
        );
        const imageRefs = await writeImages(
          tx,
          { productId: id },
          [],
          uploaded,
          {
            create: images,
          },
        );
        const created = await insertBundleVariants(
          tx,
          id,
          variants,
          productsOf(components),
          imageRefs,
        );
        await refreshBundleStock(tx, created);
        await refreshPerUnit(tx, inventoryIds);
        await refreshListing(tx, [id]);
        if (collectionIds) {
          await setCollections(tx, [{ productId: id, add: collectionIds }]);
        }
        return (await find({ id }, tx)) as ProductModel.productResult;
      }),
    ),
  );
  if (product instanceof Error) {
    return product;
  }
  const held = publishing
    ? [...new Set(components.map(({ productId }) => tag.product(productId)))]
    : [];
  return purgeOnSuccess(organizationId, status("Created", product), {
    stale: [
      tag.products(organizationId),
      ...held,
      ...offered.map(tag.collection),
    ],
    gone: freed.map(tag.product),
  });
}

async function readLocales(tx: Pick<Tx, "select">, read: boolean) {
  return read ? await tx.select(localeColumns).from(localeTable) : [];
}

type BundlePatch = ProductModel.patchBody & ExpectedVersion;

async function reviewBundlePatch(
  organizationId: string,
  current: ProductModel.bundleResult,
  lists: StoreLists,
  {
    translations,
    status: requestedStatus,
    categoryId,
    taxRate,
    locationId,
    inventories: stockOps,
    images: iOps,
    variants,
    collections,
    perishable,
  }: BundlePatch,
) {
  if (categoryId !== undefined) {
    return new InvalidBundle(
      "categoryId",
      "A pack has no category: list it in collections instead",
    );
  }
  if (locationId !== undefined) {
    return new InvalidBundle(
      "locationId",
      "A pack has no stock of its own: assemble it at a location with assemble_packs instead",
    );
  }
  if (Object.values(stockOps ?? {}).some((operations) => operations.length)) {
    return new InvalidBundle(
      "inventories",
      "A pack has no stock of its own: it draws on the stock of what its slots hold. Put a stock such as a gift box in a slot instead",
    );
  }
  const split = splitVariantOperations("BUNDLE", variants);
  if (split instanceof Error) {
    return split;
  }
  const sentOps = split.bundle ?? {};
  const changes = contentChanges(current.variants, sentOps);
  const {
    variantIds,
    inventoryIds,
    collectionIds: offered,
  } = sentComponents(sentOps, changes);
  const texts = editedTranslations(current.translations, translations);
  const edited = translations && texts;
  const [components, missing, locales] = await withTenant(
    organizationId,
    (tx) =>
      Promise.all([
        readComponents(tx, variantIds),
        missingReferences(tx, {
          collectionIds: referenced(collections),
          inventoryIds,
          offeredCollectionIds: offered,
          prices: pricedIn(sentOps),
          texts: edited,
        }),
        readLocales(tx, namesEdited(sentOps)),
      ]),
  );
  const vOps = changedContents(current.variants, sentOps, lists);
  const resulting = resultingVariants(current.variants, vOps, lists);
  const rejected = patchProblem([
    ...referenceProblems(
      { ...current, inventories: [] },
      { iOps, translations, vOps },
    ),
    ...bundleReferenceProblems(current.variants, vOps, changes),
    ...componentProblems(variantIds, components),
    ...optionTwiceProblems(resulting),
    ...missing,
    ...nameProblems(locales, vOps),
  ]);
  const invalid =
    rejected ??
    validateImages(current, iOps, vOps) ??
    bundleShapeProblem(current.variants, vOps) ??
    surchargeProblem(resulting) ??
    choiceCountProblem(resulting);
  if (invalid) {
    return invalid;
  }
  if (
    !hasProductChanges({
      newData: {
        translations,
        requestedStatus,
        iOps,
        vOps,
        collections,
        perishable,
        taxRate,
      },
      currentProduct: current,
    })
  ) {
    return current;
  }
  const publishing = (requestedStatus ?? current.status) === "PUBLISHED";
  const imagesRemoved = Boolean(iOps?.delete?.length);
  const unpriced =
    publishing && (requestedStatus || variants || imagesRemoved)
      ? bundlePublishProblem(
          resulting,
          remainingImages(current.images.length, iOps) > 0 ||
            !(requestedStatus || imagesRemoved),
        )
      : undefined;
  return (
    unpriced ?? {
      vOps,
      changes: contentChanges(current.variants, vOps),
      texts,
      edited,
      inventoryIds,
      publishing,
      componentProductIds: components.map((component) => component.productId),
      kept: keptComponents(resulting),
      sent: variantIds,
      targets: resultingTargets(resulting),
    }
  );
}

type Reviewed = Exclude<
  Awaited<ReturnType<typeof reviewBundlePatch>>,
  Error | ProductModel.bundleResult
>;

async function lockBundlePatch(
  tx: Tx,
  current: ProductModel.bundleResult,
  seen: StoreLists,
  { status: requestedStatus, collections }: BundlePatch,
  {
    vOps,
    changes,
    edited,
    inventoryIds,
    publishing,
    componentProductIds,
    kept,
    sent,
    targets,
  }: Reviewed,
) {
  const locales = edited || namesEdited(vOps) ? await lockLocales(tx) : [];
  const untranslated = patchProblem([
    ...(edited
      ? translationProblems(locales, {
          edited: [{ field: "translations", texts: edited }],
        })
      : []),
    ...nameProblems(locales, vOps),
  ]);
  if (untranslated) {
    return untranslated;
  }
  const priceProblem = await lockBundlePrices(tx, vOps, {
    pack: current,
    seen,
  });
  if (priceProblem) {
    return priceProblem;
  }
  const checked = [
    ...new Set([...kept.map((option) => option.variantId), ...sent]),
  ];
  const drawnBeforePatch = resultingTargets(current.variants);
  const locked = await lockBundleWrite(tx, {
    bundleVariantIds: current.variants.map((variant) => variant.id),
    componentVariantIds: checked,
    inventoryIds: [
      ...new Set([...drawnBeforePatch.inventoryIds, ...targets.inventoryIds]),
    ],
    collectionIds: targets.collectionIds,
    editedCollectionIds: referenced(collections),
    productIds: [
      current.id,
      ...kept.map((option) => option.productId),
      ...componentProductIds,
    ],
  });
  if (locked === RELINKED) {
    return RELINKED;
  }
  const gone = inventoryIds.filter((stockId) => !locked.has(stockId));
  if (gone.length) {
    return patchProblem([new StockNotFound(gone)]);
  }
  const reserved = reservedConflict(
    await pendingVariants(tx, vOps.delete ?? []),
    vOps.delete,
  );
  if (reserved) {
    return reserved;
  }
  const ready = await emptyReadyStocks(tx, recomposedVariants(vOps, changes));
  if (ready instanceof Error) {
    return ready;
  }
  const shipping = await stockReserved(
    tx,
    ready.map(({ inventoryId }) => inventoryId),
  );
  if (shipping) {
    return shipping;
  }
  const statusChanged =
    requestedStatus !== undefined && requestedStatus !== current.status;
  const refused = await componentsReady(tx, {
    checked: statusChanged || sent.length ? checked : sent,
    sent,
    publishing,
    unarchiving:
      statusChanged &&
      current.status === "ARCHIVED" &&
      requestedStatus !== "ARCHIVED",
  });
  return (
    refused ?? {
      locales,
      locked,
      emptied: ready.map(({ inventoryId }) => inventoryId),
    }
  );
}

export async function patchBundle(
  organizationId: string,
  current: ProductModel.bundleResult,
  lists: StoreLists,
  body: BundlePatch,
) {
  const { id } = current;
  const { translations, status: requestedStatus, taxRate, images: iOps } = body;
  const { collections, expectedVersion, perishable } = body;
  const reviewed = await reviewBundlePatch(
    organizationId,
    current,
    lists,
    body,
  );
  if (reviewed instanceof Error || reviewed === current) {
    return reviewed;
  }
  const { vOps, changes, texts, sent, componentProductIds, targets } =
    reviewed as Reviewed;
  const uploaded = await uploadImages(
    organizationId,
    firstName({ ...current.translations, ...texts }),
    iOps,
  );
  if (uploaded instanceof Error) {
    return uploaded;
  }
  let freed: string[] = [];
  let shown: string[] = [];
  const outcome = await settle(() =>
    catchConstraints(
      BUNDLE_FAILURES,
      withTenant(organizationId, async (tx) => {
        const ready = await lockBundlePatch(
          tx,
          current,
          lists,
          body,
          reviewed as Reviewed,
        );
        if (ready === RELINKED || ready instanceof Error) {
          return ready;
        }
        const [updated] = await tx
          .update(productTable)
          .set({
            perishable,
            status: requestedStatus,
            taxRate,
            version: expectedVersion + 1,
          })
          .where(
            and(
              eq(productTable.id, id),
              eq(productTable.version, expectedVersion),
            ),
          )
          .returning({ id: productTable.id });
        if (!updated) {
          return await staleProduct(tx, id, expectedVersion);
        }
        freed = await writeProductTranslations(
          tx,
          [{ productId: id, texts, current: current.translations }],
          ready.locales,
        );
        const imageRefs = await writeImages(
          tx,
          { productId: id },
          current.images,
          uploaded,
          iOps,
        );
        const memberships = collections
          ? await planCollections(tx, [{ productId: id, ...collections }])
          : undefined;
        await writeCartSelections(tx, {
          drop: {
            ...droppedChoices(vOps, changes),
            memberships: memberships?.removed,
          },
        });
        const touched = await writeBundleVariants(
          tx,
          id,
          current.variants,
          vOps,
          changes,
          productsOf(await readComponents(tx, sent)),
          imageRefs,
        );
        if (ready.emptied.length) {
          await tx
            .update(productVariantTable)
            .set({ readyStockId: null })
            .where(inArray(productVariantTable.readyStockId, ready.emptied));
          await tx
            .delete(inventoryTable)
            .where(inArray(inventoryTable.id, ready.emptied));
        }
        shown = await refreshBundleStock(tx, touched);
        await refreshPerUnit(tx, [...ready.locked]);
        await refreshListing(tx, [id]);
        if (memberships) {
          await applyCollections(tx, memberships);
        }
        return (await find({ id }, tx)) as ProductModel.productResult;
      }),
    ),
  );
  const purged = productPurge(
    organizationId,
    [id],
    renamed(translations, current.translations) ||
      requestedStatus !== undefined ||
      shown.length > 0,
    freed,
  );
  const components = current.variants.flatMap(({ slots }) =>
    slots.flatMap(({ options }) =>
      options.flatMap((option) =>
        "variantId" in option ? [option.productId] : [],
      ),
    ),
  );
  return purgeOnSuccess(organizationId, outcome, {
    ...purged,
    stale: [
      ...purged.stale,
      ...new Set([...components, ...componentProductIds].map(tag.product)),
      ...new Set(
        [
          ...resultingTargets(current.variants).collectionIds,
          ...targets.collectionIds,
        ].map(tag.collection),
      ),
    ],
  });
}
