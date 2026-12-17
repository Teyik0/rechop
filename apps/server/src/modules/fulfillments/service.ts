import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { fulfillmentTable, orderTable } from "../../../drizzle/schema";
import { listFilter } from "../orders/helpers/queries";
import type { uuidGuard } from "../shared";
import { FulfillmentNotFound } from "./errors";
import { advanceFulfillment } from "./helpers/advance";
import { readRecipient, sendShipped } from "./helpers/email";
import { everPaid, readFulfillments } from "./helpers/queries";
import type * as FulfillmentModel from "./model";

export const fulfillmentService = {
  async list({
    organizationId,
    skip = 0,
    take = 25,
    sortDir = "desc",
    locationId,
    storeId,
    status,
    q,
  }: FulfillmentModel.getQuery & { organizationId: string }) {
    const direction = sortDir === "asc" ? asc : desc;
    return await withTenant(
      organizationId,
      async (tx) => {
        const page = await tx
          .select({ id: fulfillmentTable.id })
          .from(fulfillmentTable)
          .innerJoin(orderTable, eq(orderTable.id, fulfillmentTable.orderId))
          .where(
            and(
              everPaid,
              listFilter({ storeId, q }),
              locationId
                ? eq(fulfillmentTable.locationId, locationId)
                : undefined,
              status && inArray(fulfillmentTable.status, status),
            ),
          )
          .orderBy(
            direction(fulfillmentTable.createdAt),
            direction(fulfillmentTable.id),
          )
          .offset(skip)
          .limit(take);
        return await readFulfillments(
          tx,
          page.map(({ id }) => id),
        );
      },
      SNAPSHOT,
    );
  },

  async facets({
    organizationId,
    locationId,
    storeId,
    q,
  }: FulfillmentModel.facetsQuery & { organizationId: string }) {
    const is = (status: FulfillmentModel.FulfillmentStatus) =>
      eq(fulfillmentTable.status, status);
    const counted = (status: FulfillmentModel.FulfillmentStatus) =>
      sql<number>`(count(*) filter (where ${is(status)}))::int`;
    const [facets] = await withTenant(
      organizationId,
      (tx) =>
        tx
          .select({
            status: {
              PENDING: counted("PENDING"),
              PREPARED: counted("PREPARED"),
              SHIPPED: counted("SHIPPED"),
              DELIVERED: counted("DELIVERED"),
              CANCELLED: counted("CANCELLED"),
            },
            oldestToPrepare:
              sql<Date | null>`min(${orderTable.paidAt}) filter (where ${is("PENDING")})`.mapWith(
                orderTable.paidAt,
              ),
          })
          .from(fulfillmentTable)
          .innerJoin(orderTable, eq(orderTable.id, fulfillmentTable.orderId))
          .where(
            and(
              everPaid,
              listFilter({ storeId, q }),
              locationId
                ? eq(fulfillmentTable.locationId, locationId)
                : undefined,
            ),
          ),
      SNAPSHOT,
    );
    return facets as NonNullable<typeof facets>;
  },

  async patch({
    id,
    organizationId,
    step,
  }: uuidGuard & {
    organizationId: string;
    step: FulfillmentModel.patchBody;
  }) {
    const advanced = await withTenant(organizationId, async (tx) => {
      const refused = await advanceFulfillment(tx, id, step);
      if (refused) {
        return refused;
      }
      const [fulfillment] = await readFulfillments(tx, [id]);
      return fulfillment
        ? {
            fulfillment,
            recipient:
              step.status === "SHIPPED"
                ? await readRecipient(tx, fulfillment.order.id)
                : undefined,
          }
        : new FulfillmentNotFound();
    });
    if (advanced instanceof Error) {
      return advanced;
    }
    const { fulfillment, recipient } = advanced;
    await sendShipped(fulfillment, recipient);
    return fulfillment;
  },
};
