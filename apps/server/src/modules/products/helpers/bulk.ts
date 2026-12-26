import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import {
  collectionTable,
  localeTable,
  productStatus as statusEnum,
  productTable,
  productTranslationTable,
} from "../../../../drizzle/schema";
import { VersionConflict } from "../../errors";
import type { LockedLocales } from "../../locales/helpers/queries";
import {
  editedTexts,
  editProblems,
  translationProblems,
} from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import { localeEntries, written } from "../../locales/model";
import { priceMapOf } from "../../price-lists/model";
import type { References } from "../../shared";
import { referenced, repeated } from "../../shared";
import {
  BulkProductsRejected,
  BundleComponentArchived,
  BundleComponentUnpublished,
  BundleVariantNameTaken,
  ProductCollectionNotFound,
  ProductNameTaken,
  ProductNotFound,
  ProductVariantNotFound,
  TaxRateRequired,
  VariantKindMismatch,
} from "../errors";
import type * as ProductModel from "../model";
import { bundlePublishProblem } from "../validators/bundles";
import { validateChange } from "../validators/change";
import type { VariantRename } from "./bundle-variants";
import type { BundleLink } from "./bundles";
import { blockingPacks, inBundleProblem, packedProducts } from "./bundles";
import { renamed } from "./purge";
import { listPrices } from "./queries";
import { slugOf } from "./slug";
import type { TranslationChange } from "./translations";
import { editedTranslations } from "./translations";

export async function readBulk(tx: Tx, ids: string[]) {
  const products = await tx.query.product.findMany({
    where: { id: { in: ids } },
    columns: {
      id: true,
      status: true,
      version: true,
      kind: true,
      perishable: true,
      taxRate: true,
    },
    with: {
      translations: {
        columns: { locale: true, name: true, slug: true, description: true },
      },
      category: {
        columns: { id: true },
        with: {
          attributes: {
            columns: { id: true },
            with: { values: { columns: { id: true } } },
          },
        },
      },
      images: { columns: { id: true }, limit: 1 },
      variants: {
        columns: { id: true },
        with: {
          prices: listPrices,
          attributeValues: { columns: { id: true } },
          names: { columns: { locale: true, name: true } },
        },
      },
    },
  });
  return new Map(
    products.map(({ translations, variants, ...product }) => [
      product.id,
      {
        ...product,
        translations: Object.fromEntries(
          translations.map(({ locale, ...text }) => [locale, text]),
        ) as ProductModel.productResult["translations"],
        variants: variants.map(({ names, prices, ...variant }) => ({
          ...variant,
          prices: priceMapOf(prices),
          names: Object.fromEntries(
            names.map(({ locale, name }) => [locale, name]),
          ) as { [code in languageCode]?: string },
        })),
      },
    ]),
  );
}

type Current = Awaited<ReturnType<typeof readBulk>>;

const isIdle = (
  {
    collections,
    perishable,
    status,
    taxRate,
    variants,
  }: ProductModel.bulkPatchBody["products"][number],
  found: Found,
  texts: TranslationChange["texts"],
) =>
  !(referenced(collections).length || variants?.update?.length) &&
  localeEntries(texts).every(
    ([locale, text]) =>
      text &&
      text.name === found.translations[locale]?.name &&
      text.description === found.translations[locale]?.description,
  ) &&
  (status === undefined || status === found.status) &&
  (perishable === undefined || perishable === found.perishable) &&
  (taxRate === undefined || taxRate === found.taxRate);

const valuesOf = (
  products: ProductModel.bulkPatchBody["products"],
  field: "perishable" | "status" | "taxRate",
  type: SQL,
) => {
  const values = products.flatMap(({ id, [field]: value }) =>
    value === undefined ? [] : [sql`when ${id}::uuid then ${value}::${type}`],
  );
  return values.length
    ? sql`case ${productTable.id} ${sql.join(values, sql` `)} else ${productTable[field]} end`
    : undefined;
};

export const bulkValues = (
  products: ProductModel.bulkPatchBody["products"],
) => ({
  perishable: valuesOf(products, "perishable", sql`boolean`),
  status: valuesOf(
    products,
    "status",
    sql`${sql.identifier(statusEnum.enumName)}`,
  ),
  taxRate: valuesOf(products, "taxRate", sql`int`),
});

interface Problem {
  detail?: string;
  error: Error & { code?: string; detail?: string };
  version?: number;
}

const problemOf = (
  id: string,
  name: string | undefined,
  { error, detail, version }: Problem,
): ProductModel.bulkProblem => ({
  id,
  ...(name ? { name } : {}),
  code: error.code ?? "INVALID",
  detail: detail ?? error.detail ?? error.message,
  ...(version === undefined ? {} : { version }),
});

type Found = NonNullable<ReturnType<Current["get"]>>;

type Renames = NonNullable<ProductModel.bulkVariants["update"]>;

function variantNameProblems(
  found: Found,
  renames: Renames,
  locales: LockedLocales,
): Error[] {
  if (!renames.length) {
    return [];
  }
  if (found.kind !== "BUNDLE") {
    return [
      new VariantKindMismatch(
        "A single product's variants have no names to edit: their labels come from their attribute values",
      ),
    ];
  }
  const unknown = renames.flatMap(({ id }) =>
    found.variants.some((variant) => variant.id === id) ? [] : [id],
  );
  if (unknown.length) {
    return [new ProductVariantNotFound(unknown)];
  }
  const after = found.variants.map((variant) => {
    const edits = renames.find(({ id }) => id === variant.id)?.names;
    const names = { ...variant.names };
    for (const locale of edits?.delete ?? []) {
      delete names[locale];
    }
    for (const { locale, name } of written(edits)) {
      names[locale] = name;
    }
    return localeEntries(names).map(([locale, name]) => `${locale}:${name}`);
  });
  const taken = repeated(after.flat());
  return [
    ...renames.flatMap(({ id, names }) =>
      editProblems(
        { field: "variants", owner: `Variant ${id}`, id },
        found.variants.find((variant) => variant.id === id)?.names ?? {},
        names,
      ),
    ),
    ...translationProblems(locales, {
      edited: renames.map(({ names }) => ({
        field: "variants",
        texts: editedTexts(names),
      })),
    }),
    ...(taken ? [new BundleVariantNameTaken()] : []),
  ];
}

function changeProblems(
  product: ProductModel.bulkPatchBody["products"][number],
  found: Found,
  locales: LockedLocales,
  collections: Set<string>,
  inPack: boolean,
) {
  if (found.version !== product.version) {
    return {
      problems: [
        {
          error: new VersionConflict("product", product.version, found.version),
          version: found.version,
        },
      ],
    };
  }
  const texts = editedTranslations(found.translations, product.translations);
  const untranslated = product.translations
    ? [
        ...editProblems(
          { field: "translations", owner: "This product" },
          found.translations,
          product.translations,
        ),
        ...translationProblems(locales, {
          edited: [{ field: "translations", texts }],
        }),
      ]
    : [];
  const invalid = found.category
    ? validateChange({
        product: found,
        category: found.category,
        categoryChanged: false,
        images: found.images.length,
        inPack,
        requestedStatus: product.status,
      })
    : product.status === "PUBLISHED" &&
      bundlePublishProblem(found.variants, found.images.length > 0);
  const missing = referenced(product.collections).filter(
    (id) => !collections.has(id),
  );
  const problems: Problem[] = [
    ...untranslated.map((error) => ({ error })),
    ...variantNameProblems(found, product.variants?.update ?? [], locales).map(
      (error) => ({ error }),
    ),
    ...(invalid ? [{ error: invalid }] : []),
    ...(product.taxRate === null && found.kind === "SINGLE"
      ? [{ error: new TaxRateRequired(product.id) }]
      : []),
    ...(missing.length
      ? [{ error: new ProductCollectionNotFound(missing) }]
      : []),
  ];
  return problems.length ? { problems } : { problems, texts };
}

async function knownCollections(
  tx: Tx,
  products: ProductModel.bulkPatchBody["products"],
) {
  const ids = [
    ...new Set(products.flatMap((product) => referenced(product.collections))),
  ];
  if (!ids.length) {
    return new Set<string>();
  }
  const rows = await tx
    .select({ id: collectionTable.id })
    .from(collectionTable)
    .where(inArray(collectionTable.id, ids));
  return new Set(rows.map((row) => row.id));
}

async function nameClashes(tx: Tx, changes: TranslationChange[]) {
  const wanted = changes.flatMap(({ productId, texts, current }) =>
    localeEntries(texts).flatMap(([locale, text]) =>
      text && text.name !== current?.[locale]?.name
        ? [{ productId, locale, name: text.name, slug: slugOf(text.name) }]
        : [],
    ),
  );
  if (!wanted.length) {
    return [];
  }
  const keyOf = (row: { locale: languageCode; slug: string }) =>
    `${row.locale}:${row.slug}`;
  const nextSlug = new Map(
    changes.flatMap(({ productId, texts }) =>
      localeEntries(texts).flatMap(([locale, text]) =>
        text ? [[`${productId}:${locale}`, slugOf(text.name)] as const] : [],
      ),
    ),
  );
  const owners = await tx
    .select({
      productId: productTranslationTable.productId,
      locale: productTranslationTable.locale,
      slug: productTranslationTable.slug,
    })
    .from(productTranslationTable)
    .where(
      or(
        ...wanted.map((row) =>
          and(
            eq(productTranslationTable.locale, row.locale),
            eq(productTranslationTable.slug, row.slug),
          ),
        ),
      ),
    );
  return wanted.flatMap((row) => {
    const twin = wanted.find(
      (other) => other !== row && keyOf(other) === keyOf(row),
    );
    if (twin) {
      return [
        {
          productId: row.productId,
          detail: `Product ${twin.productId} in this batch gets the same web address as the ${row.locale} name "${row.name}". Give each product its own name.`,
        },
      ];
    }
    const owner = owners.find(
      (taken) =>
        taken.locale === row.locale &&
        taken.productId !== row.productId &&
        taken.slug === row.slug &&
        (nextSlug.get(`${taken.productId}:${taken.locale}`) ?? taken.slug) ===
          taken.slug,
    );
    return owner
      ? [
          {
            productId: row.productId,
            detail: `The ${row.locale} name "${row.name}" gives the web address of product ${owner.productId}. Choose another name.`,
          },
        ]
      : [];
  });
}

function bundleStatusProblems(
  product: ProductModel.bulkPatchBody["products"][number],
  found: Found,
  links: BundleLink[],
  next: Map<string, ProductModel.productStatus>,
): Problem[] {
  const after = (id: string, saved: ProductModel.productStatus) =>
    next.get(id) ?? saved;
  if (found.kind === "SINGLE") {
    const blocking = blockingPacks(found.status, product.status);
    const bundles = [
      ...new Set(
        links.flatMap(({ bundleId, bundleStatus, productId }) =>
          productId === product.id &&
          blocking.includes(after(bundleId, bundleStatus))
            ? [bundleId]
            : [],
        ),
      ),
    ];
    return bundles.length
      ? [{ error: inBundleProblem(bundles, product.status) }]
      : [];
  }
  if (product.status === undefined || product.status === found.status) {
    return [];
  }
  const components = (
    keep: (status: ProductModel.productStatus) => boolean,
  ) => [
    ...new Set(
      links.flatMap(({ bundleId, productId, productStatus }) =>
        bundleId === product.id && keep(after(productId, productStatus))
          ? [productId]
          : [],
      ),
    ),
  ];
  const archived =
    found.status === "ARCHIVED" || product.status === "PUBLISHED"
      ? components((status) => status === "ARCHIVED")
      : [];
  const unpublished =
    product.status === "PUBLISHED"
      ? components((status) => status === "DRAFT")
      : [];
  return [
    ...(archived.length
      ? [{ error: new BundleComponentArchived(archived) }]
      : []),
    ...(unpublished.length
      ? [{ error: new BundleComponentUnpublished(unpublished) }]
      : []),
  ];
}

export async function reviewBulk(
  tx: Tx,
  products: ProductModel.bulkPatchBody["products"],
  current: Current,
  locales: LockedLocales,
  links: BundleLink[],
) {
  const next = new Map(
    products.flatMap(({ id, status: requested }) =>
      requested ? [[id, requested] as const] : [],
    ),
  );
  const problems: ProductModel.bulkProblem[] = [];
  const collections = await knownCollections(tx, products);
  const packed = await packedProducts(tx, products, next);
  const translations: TranslationChange[] = [];
  const memberships: ({ productId: string } & References)[] = [];
  const renames: VariantRename[] = [];
  const fallback =
    locales.find((locale) => locale.isDefault)?.code ??
    (
      await tx
        .select({ code: localeTable.code })
        .from(localeTable)
        .where(eq(localeTable.isDefault, true))
    )[0]?.code;
  const nameOf = (found: Found | undefined) =>
    found &&
    (
      (fallback ? found.translations[fallback] : undefined) ??
      Object.values(found.translations)[0]
    )?.name;
  let pagesMayMove = false;
  const idle = new Set<string>();

  for (const product of products) {
    const found = current.get(product.id);
    if (!found) {
      problems.push(
        problemOf(product.id, undefined, { error: new ProductNotFound() }),
      );
      continue;
    }
    const checked = changeProblems(
      product,
      found,
      locales,
      collections,
      packed.has(product.id),
    );
    const linked =
      found.version === product.version
        ? bundleStatusProblems(product, found, links, next)
        : [];
    problems.push(
      ...[...checked.problems, ...linked].map((problem) =>
        problemOf(product.id, nameOf(found), problem),
      ),
    );
    if (!checked.texts || linked.length) {
      continue;
    }
    if (isIdle(product, found, checked.texts)) {
      idle.add(product.id);
    }
    if (Object.keys(checked.texts).length) {
      translations.push({
        productId: product.id,
        texts: checked.texts,
        current: found.translations,
      });
    }
    if (product.collections) {
      memberships.push({ productId: product.id, ...product.collections });
    }
    renames.push(
      ...(product.variants?.update ?? []).map(({ id, names }) => ({
        productId: product.id,
        variantId: id,
        edits: names,
      })),
    );
    pagesMayMove ||=
      product.status !== undefined ||
      renamed(product.translations, found.translations);
  }

  for (const clash of await nameClashes(tx, translations)) {
    problems.push(
      problemOf(clash.productId, nameOf(current.get(clash.productId)), {
        error: new ProductNameTaken(),
        detail: clash.detail,
      }),
    );
  }

  return problems.length
    ? new BulkProductsRejected(problems)
    : { translations, memberships, renames, pagesMayMove, idle };
}
