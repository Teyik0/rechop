import { catchConstraints, withTenant } from "@rechop/server/lib/db";
import { eq } from "drizzle-orm";
import { status } from "elysia";

import { priceListTable } from "../../../drizzle/schema";
import {
  PriceListInUse,
  PriceListLimit,
  PriceListNameTaken,
  PriceListNotFound,
  PriceListSellsPublished,
} from "./errors";
import {
  bumpPricedProducts,
  lockPricedProducts,
  lockPricedVariants,
  publishedOnlyIn,
  readPriceLists,
} from "./helpers/queries";
import type * as PriceListModel from "./model";

export const priceListService = {
  async list({ organizationId }: { organizationId: string }) {
    return await withTenant(organizationId, (tx) => readPriceLists(tx));
  },

  async get({
    organizationId,
    priceListId,
  }: PriceListModel.priceListParams & { organizationId: string }) {
    const [list] = await withTenant(organizationId, (tx) =>
      readPriceLists(tx, priceListId),
    );
    return list ?? new PriceListNotFound();
  },

  async post({
    organizationId,
    name,
    currency,
  }: PriceListModel.postBody & { organizationId: string }) {
    const list = await catchConstraints(
      [PriceListNameTaken, PriceListLimit],
      withTenant(organizationId, async (tx) => {
        const id = Bun.randomUUIDv7();
        await tx.insert(priceListTable).values({ id, name, currency });
        const [created] = await readPriceLists(tx, id);
        return created as PriceListModel.priceListResult;
      }),
    );
    return list instanceof Error ? list : status("Created", list);
  },

  async patch({
    organizationId,
    priceListId,
    name,
  }: PriceListModel.priceListParams &
    PriceListModel.patchBody & { organizationId: string }) {
    return await catchConstraints(
      [PriceListNameTaken],
      withTenant(organizationId, async (tx) => {
        const [list] = await tx
          .select({ name: priceListTable.name })
          .from(priceListTable)
          .where(eq(priceListTable.id, priceListId))
          .for("no key update");
        if (!list) {
          return new PriceListNotFound();
        }
        if (name !== undefined && name !== list.name) {
          await tx
            .update(priceListTable)
            .set({ name })
            .where(eq(priceListTable.id, priceListId));
        }
        const [read] = await readPriceLists(tx, priceListId);
        return read as PriceListModel.priceListResult;
      }),
    );
  },

  async delete({
    organizationId,
    priceListId,
  }: PriceListModel.priceListParams & { organizationId: string }) {
    const outcome = await catchConstraints(
      [PriceListInUse],
      withTenant(organizationId, async (tx) => {
        const [list] = await readPriceLists(tx, priceListId);
        if (!list) {
          return new PriceListNotFound();
        }
        if (list.stores.length) {
          return new PriceListInUse();
        }
        await tx
          .select({ id: priceListTable.id })
          .from(priceListTable)
          .where(eq(priceListTable.id, priceListId))
          .for("update");
        await lockPricedVariants(tx, priceListId);
        await lockPricedProducts(tx, priceListId);
        const alone = await publishedOnlyIn(tx, priceListId);
        if (alone.count) {
          return new PriceListSellsPublished(alone.count, alone.ids);
        }
        await bumpPricedProducts(tx, priceListId);
        await tx
          .delete(priceListTable)
          .where(eq(priceListTable.id, priceListId));
      }),
    );
    return outcome instanceof Error ? outcome : status("OK");
  },
};
