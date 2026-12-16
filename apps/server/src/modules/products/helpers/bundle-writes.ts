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
import { patchProblem } from "../../errors";
import type { LockedLocales } from "../../locales/helpers/queries";
import { localeColumns, lockLocales } from "../../locales/helpers/queries";
import {
  createdTexts,
  editedTexts,
  translationProblems,
} from "../../locales/helpers/translations";
import {
  lockPricedStores,
  storeCurrencies,
} from "../../price-lists/helpers/queries";
import type { ExpectedVersion } from "../../shared";
import { referenced } from "../../shared";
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
  ProductNameTaken,
  StockNotFound,
  VariantSkuTaken,
} from "../errors";
import type * as ProductModel from "../model";
import {
  bundlePublishProblem,
  bundleReferenceProblems,
  bundleShapeProblem,
  choiceCountProblem,
  componentProblems,
  optionTwiceProblems,
  resultingTargets,
  resultingVariants,
  sentComponents,
  slotOrderProblem,
  splitVariantOperations,
  surchargeProblem,
} from "../validators/bundles";
import { hasProductChanges } from "../validators/has-changes";
import { validateImages } from "../validators/images";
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
import { uploadImages, writeImages } from "./images";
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
  resulting: ReturnType<typeof resultingVariants>,
  held: readonly string[] = [],
) => {
  const refused = await lockPricedStores(tx, vOps, held);
  return refused instanceof Error
    ? refused
    : surchargeProblem(resulting, await storeCurrencies(tx));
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

const droppedChoices = ({
  update = [],
  delete: deleted = [],
}: ProductModel.bundleVariantOperations) => ({
  bundleVariantIds: deleted,
  slotIds: update.flatMap(({ slots }) => slots?.delete ?? []),
  optionIds: update.flatMap(({ slots }) =>
    (slots?.update ?? []).flatMap(({ options }) => options?.delete ?? []),
  ),
});

const resized = (
  slots: NonNullable<ProductModel.slotOperations["update"]>,
  saved: Map<string, number>,
) =>
  slots.some(
    ({ id, quantity, options }) =>
      (quantity !== undefined && quantity !== saved.get(id)) ||
      options?.create?.length ||
      options?.delete?.length,
  );

const recomposed = (
  slots: ProductModel.slotOperations | undefined,
  saved: Map<string, number>,
) =>
  Boolean(
    slots?.create?.length ||
    slots?.delete?.length ||
    resized(slots?.update ?? [], saved),
  );

const recomposedVariants = (
  current: ProductModel.bundleResult,
  { update = [], delete: deleted = [] }: ProductModel.bundleVariantOperations,
) => {
  const saved = new Map(
    current.variants.flatMap(({ slots }) =>
      slots.map(({ id, quantity }) => [id, quantity] as const),
    ),
  );
  return [
    ...deleted,
    ...update
      .filter(({ slots }) => recomposed(slots, saved))
      .map(({ id }) => id),
  ];
};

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
    variants,
    images,
    collectionIds,
  }: ProductModel.bundlePostBody,
) {
  const vOps = { create: variants };
  const {
    variantIds,
    inventoryIds,
    collectionIds: offered,
  } = sentComponents(vOps);
  const resulting = resultingVariants([], vOps);
  const texts = createdTranslations(translations);
  const [currencies, components, missing, taken] = await withTenant(
    organizationId,
    (tx) =>
      Promise.all([
        storeCurrencies(tx),
        readComponents(tx, variantIds),
        missingReferences(tx, {
          collectionIds,
          collectionsField: "collectionIds",
          inventoryIds,
          offeredCollectionIds: offered,
          prices: vOps,
        }),
        nameTaken(tx, texts),
      ]),
  );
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
    surchargeProblem(resulting, currencies) ??
    choiceCountProblem(resulting) ??
    (publishing ? bundlePublishProblem([], vOps) : undefined);
  if (unpriced) {
    return unpriced;
  }
  if (taken) {
    return new ProductNameTaken();
  }
  const uploaded = await uploadImages(firstName(texts), {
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
        const priceProblem = await lockBundlePrices(tx, vOps, resulting);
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
          status: requestedStatus,
        });
        freed = await writeProductTranslations(
          tx,
          [{ productId: id, texts }],
          locales,
        );
        await writeImages(tx, id, [], { create: images }, uploaded);
        const created = await insertBundleVariants(
          tx,
          id,
          variants,
          productsOf(components),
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
  {
    translations,
    status: requestedStatus,
    categoryId,
    locationId,
    inventories: stockOps,
    images: iOps,
    variants,
    collections,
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
  const vOps = split.bundle ?? {};
  const {
    variantIds,
    inventoryIds,
    collectionIds: offered,
  } = sentComponents(vOps);
  const resulting = resultingVariants(current.variants, vOps);
  const texts = editedTranslations(current.translations, translations);
  const edited = translations && texts;
  const [currencies, components, missing, locales] = await withTenant(
    organizationId,
    (tx) =>
      Promise.all([
        storeCurrencies(tx),
        readComponents(tx, variantIds),
        missingReferences(tx, {
          collectionIds: referenced(collections),
          inventoryIds,
          offeredCollectionIds: offered,
          prices: vOps,
          texts: edited,
        }),
        readLocales(tx, namesEdited(vOps)),
      ]),
  );
  const rejected = patchProblem([
    ...referenceProblems(
      { ...current, inventories: [] },
      { iOps, translations, vOps },
    ),
    ...bundleReferenceProblems(current.variants, vOps),
    ...componentProblems(variantIds, components),
    ...optionTwiceProblems(resulting),
    ...missing,
    ...nameProblems(locales, vOps),
  ]);
  const invalid =
    rejected ??
    validateImages({ imagesOps: iOps, currentImages: current.images }) ??
    bundleShapeProblem(current.variants, vOps) ??
    slotOrderProblem(current.variants, vOps) ??
    surchargeProblem(resulting, currencies) ??
    choiceCountProblem(resulting);
  if (invalid) {
    return invalid;
  }
  if (
    !hasProductChanges({
      newData: { translations, requestedStatus, iOps, vOps, collections },
      currentProduct: current,
    })
  ) {
    return current;
  }
  const publishing = (requestedStatus ?? current.status) === "PUBLISHED";
  const unpriced =
    publishing && (requestedStatus || variants)
      ? bundlePublishProblem(current.variants, vOps)
      : undefined;
  return (
    unpriced ?? {
      vOps,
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
  { status: requestedStatus, collections }: BundlePatch,
  {
    vOps,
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
  const priceProblem = await lockBundlePrices(
    tx,
    vOps,
    resultingVariants(current.variants, vOps),
    current.variants.flatMap(({ prices }) => Object.keys(prices)),
  );
  if (priceProblem) {
    return priceProblem;
  }
  const checked = [
    ...new Set([...kept.map((option) => option.variantId), ...sent]),
  ];
  const drawnBeforePatch = resultingTargets(
    resultingVariants(current.variants),
  );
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
  const ready = await emptyReadyStocks(tx, recomposedVariants(current, vOps));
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
  body: BundlePatch,
) {
  const { id } = current;
  const { translations, status: requestedStatus, images: iOps } = body;
  const { collections, expectedVersion } = body;
  const reviewed = await reviewBundlePatch(organizationId, current, body);
  if (reviewed instanceof Error || reviewed === current) {
    return reviewed;
  }
  const { vOps, texts, sent, componentProductIds, targets } =
    reviewed as Reviewed;
  const uploaded = await uploadImages(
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
          body,
          reviewed as Reviewed,
        );
        if (ready === RELINKED || ready instanceof Error) {
          return ready;
        }
        const [updated] = await tx
          .update(productTable)
          .set({ status: requestedStatus, version: expectedVersion + 1 })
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
        await writeImages(tx, id, current.images, iOps, uploaded);
        const memberships = collections
          ? await planCollections(tx, [{ productId: id, ...collections }])
          : undefined;
        await writeCartSelections(tx, {
          drop: { ...droppedChoices(vOps), memberships: memberships?.removed },
        });
        const touched = await writeBundleVariants(
          tx,
          id,
          current.variants,
          vOps,
          productsOf(await readComponents(tx, sent)),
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
          ...resultingTargets(resultingVariants(current.variants))
            .collectionIds,
          ...targets.collectionIds,
        ].map(tag.collection),
      ),
    ],
  });
}
