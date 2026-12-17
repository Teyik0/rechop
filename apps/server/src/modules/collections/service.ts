import { purgeOnSuccess, tag } from "@rechop/server/lib/cdn";
import { catchConstraints, withTenant } from "@rechop/server/lib/db";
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
  collectionColumns,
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
  async get({ organizationId }: { organizationId: string }) {
    const rows = await withTenant(organizationId, (tx) =>
      tx.query.collection.findMany({
        columns: collectionColumns,
        orderBy: (collection) => [
          asc(
            sql`${tx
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
      }),
    );
    return rows.map(shape);
  },

  async getById({
    id,
    organizationId,
  }: uuidGuard & { organizationId: string }) {
    return (
      (await withTenant(organizationId, (tx) => find(id, tx))) ??
      new CollectionNotFound()
    );
  },

  async post({
    organizationId,
    handle,
    translations,
    productIds = [],
  }: CollectionModel.postBody & { organizationId: string }) {
    const id = Bun.randomUUIDv7();
    const name = createdTexts(translations);
    const collection = await catchConstraints(
      [CollectionHandleTaken, CollectionProductNotFound, CollectionFull],
      withTenant(organizationId, async (tx) => {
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
    return purgeOnSuccess(organizationId, status("Created", collection), {
      stale: [tag.products(organizationId)],
    });
  },

  async patch({
    organizationId,
    id,
    handle,
    translations,
    products,
    productIds: ordered,
    expectedVersion,
  }: uuidGuard &
    CollectionModel.patchBody &
    ExpectedVersion & { organizationId: string }) {
    let choicePacks: string[] = [];
    const attempt = () =>
      catchConstraints(
        [CollectionHandleTaken, CollectionProductNotFound, CollectionFull],
        withTenant(organizationId, async (tx) => {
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
    return purgeOnSuccess(organizationId, result, {
      stale: [
        tag.products(organizationId),
        tag.collection(id),
        ...choicePacks.map(tag.product),
      ],
    });
  },

  async delete({ id, organizationId }: uuidGuard & { organizationId: string }) {
    const deleted = await catchConstraints(
      [CollectionInBundle],
      withTenant(organizationId, (tx) =>
        tx
          .delete(collectionTable)
          .where(eq(collectionTable.id, id))
          .returning({ id: collectionTable.id }),
      ),
    );
    if (deleted instanceof Error) {
      return deleted;
    }
    if (!deleted.length) {
      return new CollectionNotFound();
    }
    return purgeOnSuccess(organizationId, status("OK"), {
      stale: [tag.products(organizationId), tag.collection(id)],
    });
  },
};
