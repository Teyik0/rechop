import { tag } from "@spice-world/server/lib/cdn";
import { db } from "@spice-world/server/lib/db";
import type { SQL } from "drizzle-orm";
import { eq, inArray } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

import {
  attributeTable,
  attributeTranslationTable,
  attributeValueTable,
  attributeValueTranslationTable,
  bundleVariantTranslationTable,
  categoryTable,
  categoryTranslationTable,
  collectionTable,
  collectionTranslationTable,
  discountTable,
  discountTranslationTable,
  productSlugRedirectTable,
  productTable,
  productTranslationTable,
  productVariantTable,
} from "../../../drizzle/schema";

export const TRANSLATED: [
  string,
  PgTable,
  AnyPgColumn,
  PgTable,
  AnyPgColumn,
  SQL?,
][] = [
  [
    "products",
    productTable,
    productTable.id,
    productTranslationTable,
    productTranslationTable.productId,
  ],
  [
    "categories",
    categoryTable,
    categoryTable.id,
    categoryTranslationTable,
    categoryTranslationTable.categoryId,
  ],
  [
    "attributes",
    attributeTable,
    attributeTable.id,
    attributeTranslationTable,
    attributeTranslationTable.attributeId,
  ],
  [
    "attribute values",
    attributeValueTable,
    attributeValueTable.id,
    attributeValueTranslationTable,
    attributeValueTranslationTable.attributeValueId,
  ],
  [
    "collections",
    collectionTable,
    collectionTable.id,
    collectionTranslationTable,
    collectionTranslationTable.collectionId,
  ],
  [
    "discounts",
    discountTable,
    discountTable.id,
    discountTranslationTable,
    discountTranslationTable.discountId,
  ],
  [
    "pack variants",
    productVariantTable,
    productVariantTable.id,
    bundleVariantTranslationTable,
    bundleVariantTranslationTable.variantId,
    inArray(
      productVariantTable.productId,
      db
        .select({ id: productTable.id })
        .from(productTable)
        .where(eq(productTable.kind, "BUNDLE")),
    ),
  ],
];

export const LOCALIZED: (PgTable & { locale: AnyPgColumn })[] = [
  ...TRANSLATED.map(
    ([, , , translations]) => translations as PgTable & { locale: AnyPgColumn },
  ),
  productSlugRedirectTable,
];

export const CATALOG = [tag.products, tag.categories, tag.attributes];
