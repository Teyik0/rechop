import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, gt, inArray } from "drizzle-orm";

import { fulfillmentTable, orderTable } from "../../../../drizzle/schema";
import { MAX_MISSED_PICKUPS } from "../constants";
import type * as LocationModel from "../model";
import { openState } from "../opening-hours";

type Place = Pick<
  LocationModel.locationResult,
  "exceptions" | "hours" | "id" | "pickup"
>;
type Expected = LocationModel.missedPickup & { locationId: string };

export async function readExpected(
  tx: Pick<Tx, "select">,
  locationIds: string[],
): Promise<Expected[]> {
  const expected = await tx
    .select({
      locationId: fulfillmentTable.locationId,
      orderId: orderTable.id,
      number: orderTable.number,
      pickup: orderTable.pickup,
      pickupAt: orderTable.pickupAt,
    })
    .from(orderTable)
    .innerJoin(fulfillmentTable, eq(fulfillmentTable.orderId, orderTable.id))
    .where(
      and(
        eq(orderTable.status, "PAID"),
        gt(orderTable.pickupAt, new Date()),
        inArray(fulfillmentTable.status, ["PENDING", "PREPARED"]),
        inArray(fulfillmentTable.locationId, locationIds),
      ),
    )
    .orderBy(asc(orderTable.pickupAt), asc(orderTable.id));
  return expected.flatMap(({ pickup, pickupAt, ...order }) =>
    pickup && pickupAt
      ? [{ ...order, pickupAt, timeZone: pickup.timeZone }]
      : [],
  );
}

export function missedAt(
  { exceptions, hours, id, pickup }: Place,
  expected: Expected[],
): LocationModel.missedPickup[] {
  const collectedAt = (at: Date) =>
    pickup !== null &&
    hours !== null &&
    openState({ exceptions, hours }, at).open;
  return expected
    .flatMap(({ locationId, ...order }) =>
      locationId === id && !collectedAt(order.pickupAt) ? [order] : [],
    )
    .slice(0, MAX_MISSED_PICKUPS);
}
