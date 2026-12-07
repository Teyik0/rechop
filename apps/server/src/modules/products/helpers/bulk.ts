import type { Tx } from "@spice-world/server/lib/db";
import { and, eq, inArray, or } from "drizzle-orm";

import {
  collectionTable,
  productTranslationTable,
} from "../../../../drizzle/schema";
import { LocaleNotFound, TranslationRequired } from "../../locales/errors";
import type { LockedLocales } from "../../locales/helpers/queries";
import { defaultLocale } from "../../locales/helpers/queries";
import type { languageCode } from "../../locales/model";
import { editedLocales, localeEntries } from "../../locales/model";
import {
  BulkProductsRejected,
  ProductCollectionNotFound,
  ProductNameTaken,
  ProductNotFound,
  ProductVersionConflict,
} from "../errors";
import type * as ProductModel from "../model";
import { validateChange } from "../validators/change";
import { renamed } from "./purge";
import { slugOf } from "./slug";
import type { TranslationChange } from "./translations";
import { editedTranslations } from "./translations";

export async function readBulk(tx: Tx, ids: string[]) {
  const products = await tx.query.product.findMany({
    where: { id: { in: ids } },
    columns: { id: true, status: true, version: true },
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
      variants: {
        columns: { id: true, price: true },
        with: { attributeValues: { columns: { id: true } } },
      },
    },
  });
  return new Map(
    products.map(({ translations, ...product }) => [
      product.id,
      {
        ...product,
        translations: Object.fromEntries(
          translations.map(({ locale, ...text }) => [locale, text]),
        ) as ProductModel.productResult["translations"],
      },
    ]),
  );
}

type Current = Awaited<ReturnType<typeof readBulk>>;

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

function changeProblems(
  product: ProductModel.bulkPatchBody["products"][number],
  found: Found,
  locales: LockedLocales,
  collections: Set<string>,
) {
  if (found.version !== product.version) {
    return {
      problems: [
        {
          error: new ProductVersionConflict(),
          detail: `Sent version ${product.version}, but the product is at version ${found.version}: someone changed it. Read it again, then resend it with version ${found.version}.`,
          version: found.version,
        },
      ],
    };
  }
  const unknown = editedLocales(product.translations ?? {}).find(
    (code) => !locales.some((locale) => locale.code === code),
  );
  const required = product.translations?.delete?.find((code) =>
    locales.some((locale) => locale.code === code && locale.enabled),
  );
  const texts = editedTranslations(found.translations, product.translations);
  const invalid = validateChange({
    product: found,
    category: found.category,
    categoryChanged: false,
    requestedStatus: product.status,
  });
  const missing = (product.collectionIds ?? []).filter(
    (id) => !collections.has(id),
  );
  const problems: Problem[] = [
    ...(unknown
      ? [
          {
            error: new LocaleNotFound(),
            detail: `There is no "${unknown}" language. Add it first.`,
          },
        ]
      : []),
    ...(required ? [{ error: new TranslationRequired(required) }] : []),
    ...(texts instanceof Error ? [{ error: texts }] : []),
    ...(invalid ? [{ error: invalid }] : []),
    ...(missing.length
      ? [
          {
            error: new ProductCollectionNotFound(),
            detail: `No collection ${missing.join(", ")}.`,
          },
        ]
      : []),
  ];
  return texts instanceof Error || problems.length
    ? { problems }
    : { problems, texts };
}

async function knownCollections(
  tx: Tx,
  products: ProductModel.bulkPatchBody["products"],
) {
  const ids = [
    ...new Set(products.flatMap((product) => product.collectionIds ?? [])),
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
          detail: `Product ${twin.productId} in this batch also gets the ${row.locale} name "${row.name}". Give each product its own name.`,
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
            detail: `The ${row.locale} name "${row.name}" is already used by product ${owner.productId}. Choose another name.`,
          },
        ]
      : [];
  });
}

export async function reviewBulk(
  tx: Tx,
  products: ProductModel.bulkPatchBody["products"],
  current: Current,
  locales: LockedLocales,
) {
  const problems: ProductModel.bulkProblem[] = [];
  const collections = await knownCollections(tx, products);
  const translations: TranslationChange[] = [];
  const memberships: { productId: string; collectionIds: string[] }[] = [];
  const fallback =
    locales.find((locale) => locale.isDefault)?.code ??
    (await defaultLocale)[0]?.code;
  const nameOf = (found: Found | undefined) =>
    found &&
    (
      (fallback ? found.translations[fallback] : undefined) ??
      Object.values(found.translations)[0]
    )?.name;
  let pagesMayMove = false;

  for (const product of products) {
    const found = current.get(product.id);
    if (!found) {
      problems.push(
        problemOf(product.id, undefined, { error: new ProductNotFound() }),
      );
      continue;
    }
    const checked = changeProblems(product, found, locales, collections);
    problems.push(
      ...checked.problems.map((problem) =>
        problemOf(product.id, nameOf(found), problem),
      ),
    );
    if (!checked.texts) {
      continue;
    }
    if (Object.keys(checked.texts).length) {
      translations.push({
        productId: product.id,
        texts: checked.texts,
        current: found.translations,
      });
    }
    if (product.collectionIds) {
      memberships.push({
        productId: product.id,
        collectionIds: product.collectionIds,
      });
    }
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
    : { translations, memberships, pagesMayMove };
}
