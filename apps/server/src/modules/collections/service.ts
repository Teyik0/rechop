import { purgeOnSuccess, tag } from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import { and, eq, sql } from "drizzle-orm";
import { status } from "elysia";

import { collectionTable } from "../../../drizzle/schema";
import type { ExpectedVersion, uuidGuard } from "../shared";
import {
  CollectionFull,
  CollectionHandleTaken,
  CollectionNotFound,
  CollectionProductNotFound,
  CollectionVersionConflict,
} from "./errors";
import { find, setProducts } from "./helpers/queries";
import type * as CollectionModel from "./model";

export const collectionService = {
  async get() {
    const rows = await db.query.collection.findMany({
      orderBy: { name: "asc" },
      with: {
        items: { columns: { productId: true }, orderBy: { position: "asc" } },
      },
    });
    return rows.map(({ items, ...collection }) => ({
      ...collection,
      productIds: items.map((i) => i.productId),
    }));
  },

  async getById({ id }: uuidGuard) {
    return (await find(id)) ?? new CollectionNotFound();
  },

  async post({ productIds = [], ...data }: CollectionModel.postBody) {
    const id = Bun.randomUUIDv7();
    const collection = await catchConstraints(
      [CollectionHandleTaken, CollectionProductNotFound, CollectionFull],
      db.transaction(async (tx) => {
        await tx.insert(collectionTable).values({ id, ...data });
        await setProducts(tx, id, productIds);
        return find(id, tx);
      }),
    );
    if (collection instanceof Error) {
      return collection;
    }
    // product listings filter by collection; collections themselves are never cached
    return purgeOnSuccess(
      status("Created", collection as CollectionModel.collectionResult),
      { stale: [tag.products] },
    );
  },

  async patch({
    id,
    productIds,
    expectedVersion,
    ...data
  }: uuidGuard & CollectionModel.patchBody & ExpectedVersion) {
    const result = await catchConstraints(
      [CollectionHandleTaken, CollectionProductNotFound, CollectionFull],
      db.transaction(async (tx) => {
        const [row] = await tx
          .update(collectionTable)
          .set({ ...data, version: sql`${collectionTable.version} + 1` })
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
