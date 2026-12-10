import { purgeOnSuccess, tag } from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import type { Mutation } from "@spice-world/server/lib/sync";
import { and, asc, eq, sql } from "drizzle-orm";
import { status } from "elysia";

import {
  collectionTable,
  collectionTranslationTable,
} from "../../../drizzle/schema";
import { defaultLocale, lockLocales } from "../locales/helpers/queries";
import {
  createdTexts,
  editedTexts,
  translationProblems,
} from "../locales/helpers/translations";
import { RELINKED } from "../products/constants";
import { refreshListing } from "../products/helpers/listing";
import { settle } from "../products/helpers/stock";
import type { ExpectedVersion, uuidGuard } from "../shared";
import {
  CollectionFull,
  CollectionHandleTaken,
  CollectionInBundle,
  CollectionNotFound,
  CollectionProductNotFound,
} from "./errors";
import {
  find,
  missingProducts,
  setProducts,
  shape,
  staleCollection,
  unchanged,
  withItems,
} from "./helpers/queries";
import { reviewPatch } from "./helpers/review";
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

  async post(
    mutation: Mutation,
    { handle, translations, productIds = [] }: CollectionModel.postBody,
  ) {
    const id = Bun.randomUUIDv7();
    const name = createdTexts(translations);
    const collection = await catchConstraints(
      [CollectionHandleTaken, CollectionProductNotFound, CollectionFull],
      mutation(async (tx) => {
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
        return status(
          "Created",
          (await find(id, tx)) as CollectionModel.collectionResult,
        );
      }),
    );
    // product listings filter by collection; collections themselves are never cached
    return purgeOnSuccess(collection, {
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
    let choicePacks: string[] = [];
    const attempt = () =>
      catchConstraints(
        [CollectionHandleTaken, CollectionProductNotFound, CollectionFull],
        db.transaction(async (tx) => {
          const reviewed = await reviewPatch(tx, id, {
            translations,
            products,
            productIds: ordered,
            expectedVersion,
          });
          if (reviewed === RELINKED || reviewed instanceof Error) {
            return reviewed;
          }
          const { current, packs, productIds } = reviewed;
          choicePacks = packs;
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
          await refreshListing(tx, choicePacks);
          return (await find(id, tx)) as CollectionModel.collectionResult;
        }),
      );
    const result = await settle(attempt);
    return purgeOnSuccess(result, {
      stale: [
        tag.products,
        tag.collection(id),
        ...choicePacks.map(tag.product),
      ],
    });
  },

  async delete(mutation: Mutation, { id }: uuidGuard) {
    const deleted = await catchConstraints(
      [CollectionInBundle],
      mutation(async (tx) => {
        const [row] = await tx
          .delete(collectionTable)
          .where(eq(collectionTable.id, id))
          .returning({ id: collectionTable.id });
        return row ? status("OK") : new CollectionNotFound();
      }),
    );
    return purgeOnSuccess(deleted, {
      stale: [tag.products, tag.collection(id)],
    });
  },
};
