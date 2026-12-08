import { tag } from "@spice-world/server/lib/cdn";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";

import {
  attributeTable,
  attributeTranslationTable,
  attributeValueTable,
  attributeValueTranslationTable,
  categoryTable,
  categoryTranslationTable,
  collectionTable,
  collectionTranslationTable,
  productSlugRedirectTable,
  productTable,
  productTranslationTable,
} from "../../../drizzle/schema";

export const TRANSLATED: [
  string,
  PgTable,
  AnyPgColumn,
  PgTable,
  AnyPgColumn,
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
];

export const LOCALIZED: (PgTable & { locale: AnyPgColumn })[] = [
  ...TRANSLATED.map(
    ([, , , translations]) => translations as PgTable & { locale: AnyPgColumn },
  ),
  productSlugRedirectTable,
];

export const CATALOG = [tag.products, tag.categories, tag.attributes];
