import { purgeOnSuccess, tag } from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { status } from "elysia";

import {
  collectionTable,
  collectionTranslationTable,
} from "../../../drizzle/schema";
import { defaultLocale, lockLocales } from "../locales/helpers/queries";
import {
  lockEdited,
  translationProblem,
} from "../locales/helpers/translations";
import type { ExpectedVersion, uuidGuard } from "../shared";
import {
  CollectionFull,
  CollectionHandleTaken,
  CollectionNotFound,
  CollectionProductNotFound,
  CollectionVersionConflict,
} from "./errors";
import { find, setProducts, shape, withItems } from "./helpers/queries";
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

  async post({ handle, name, productIds = [] }: CollectionModel.postBody) {
    const id = Bun.randomUUIDv7();
    const collection = await catchConstraints(
      [CollectionHandleTaken, CollectionProductNotFound, CollectionFull],
      db.transaction(async (tx) => {
        const untranslated = translationProblem(await lockLocales(tx), {
          created: [name],
        });
        if (untranslated) {
          return untranslated;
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
    name,
    productIds,
    expectedVersion,
  }: uuidGuard & CollectionModel.patchBody & ExpectedVersion) {
    const result = await catchConstraints(
      [CollectionHandleTaken, CollectionProductNotFound, CollectionFull],
      db.transaction(async (tx) => {
        const locales = await lockEdited(tx, name);
        if (locales instanceof Error) {
          return locales;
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
          return (await find(id, tx))
            ? new CollectionVersionConflict()
            : new CollectionNotFound();
        }
        if (name) {
          await writeCollectionName(tx, id, name);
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
