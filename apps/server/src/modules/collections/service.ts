import { purgeOnSuccess, tag } from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { status } from "elysia";

import {
  collectionTable,
  collectionTranslationTable,
} from "../../../drizzle/schema";
import { patchProblem, VersionConflict } from "../errors";
import { defaultLocale, lockLocales } from "../locales/helpers/queries";
import {
  createdTexts,
  editedTexts,
  textEditProblems,
  translationProblems,
} from "../locales/helpers/translations";
import type { ExpectedVersion, uuidGuard } from "../shared";
import { referenced } from "../shared";
import {
  CollectionFull,
  CollectionHandleTaken,
  CollectionNotFound,
  CollectionProductNotFound,
} from "./errors";
import {
  find,
  membersAfter,
  missingProducts,
  setProducts,
  shape,
  staleCollection,
  unchanged,
  withItems,
} from "./helpers/queries";
import { writeCollectionName } from "./helpers/translations";
import type * as CollectionModel from "./model";

export const collectionService = {
  async get() {
    const rows = await db.query.collection.findMany({
      orderBy: (collection) => [
        asc(
          sql`${db
            .select({ name: collectionTranslationTable.name })
            .from(collectionTranslationTable)
            .where(
              and(
                eq(collectionTranslationTable.collectionId, collection.id),
                eq(collectionTranslationTable.locale, sql`${defaultLocale}`),
              ),
            )}`,
        ),
        asc(collection.id),
      ],
      with: withItems,
    });
    return rows.map(shape);
  },

  async getById({ id }: uuidGuard) {
    return (await find(id)) ?? new CollectionNotFound();
  },

  async post({
    handle,
    translations,
    productIds = [],
  }: CollectionModel.postBody) {
    const id = Bun.randomUUIDv7();
    const name = createdTexts(translations);
    const collection = await catchConstraints(
      [CollectionHandleTaken, CollectionProductNotFound, CollectionFull],
      db.transaction(async (tx) => {
        const [invalid] = [
          ...translationProblems(await lockLocales(tx), {
            created: [{ field: "translations", texts: name }],
          }),
          ...(await missingProducts(tx, productIds)),
        ];
        if (invalid) {
          return invalid;
        }
        await tx.insert(collectionTable).values({ id, handle });
        await writeCollectionName(tx, id, name);
        await setProducts(tx, id, productIds);
        return (await find(id, tx)) as CollectionModel.collectionResult;
      }),
    );
    if (collection instanceof Error) {
      return collection;
    }
    // product listings filter by collection; collections themselves are never cached
    return purgeOnSuccess(status("Created", collection), {
      stale: [tag.products],
    });
  },

  async patch({
    id,
    handle,
    translations,
    products,
    productIds: ordered,
    expectedVersion,
  }: uuidGuard & CollectionModel.patchBody & ExpectedVersion) {
    const result = await catchConstraints(
      [CollectionHandleTaken, CollectionProductNotFound, CollectionFull],
      db.transaction(async (tx) => {
        const locales = translations ? await lockLocales(tx) : [];
        const current = await find(id, tx);
        if (!current) {
          return new CollectionNotFound();
        }
        if (current.version !== expectedVersion) {
          return new VersionConflict(
            "collection",
            expectedVersion,
            current.version,
          );
        }
        const invalid = patchProblem([
          ...(translations
            ? textEditProblems(
                { field: "translations", owner: "This collection" },
                locales,
                current.name,
                translations,
              )
            : []),
          ...(await missingProducts(tx, ordered)),
          ...(await missingProducts(tx, referenced(products), "products")),
        ]);
        if (invalid) {
          return invalid;
        }
        const productIds = products
          ? membersAfter(current.productIds, products)
          : ordered;
        if (unchanged(current, { handle, productIds, translations })) {
          return current;
        }
        const [row] = await tx
          .update(collectionTable)
          .set({ handle, version: sql`${collectionTable.version} + 1` })
          .where(
            and(
              eq(collectionTable.id, id),
              eq(collectionTable.version, expectedVersion),
            ),
          )
          .returning({ id: collectionTable.id });
        if (!row) {
          return await staleCollection(tx, id, expectedVersion);
        }
        if (translations) {
          await writeCollectionName(tx, id, editedTexts(translations));
        }
        if (productIds) {
          await setProducts(tx, id, productIds);
        }
        return (await find(id, tx)) as CollectionModel.collectionResult;
      }),
    );
    return purgeOnSuccess(result, { stale: [tag.products] });
  },

  async delete({ id }: uuidGuard) {
    const [row] = await db
      .delete(collectionTable)
      .where(eq(collectionTable.id, id))
      .returning({ id: collectionTable.id });
    if (!row) {
      return new CollectionNotFound();
    }
    return purgeOnSuccess(status("OK"), { stale: [tag.products] });
  },
};
