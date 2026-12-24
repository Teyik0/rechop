import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  inventoryLevelTable,
  locationTable,
  stockPoolLocationTable,
} from "../../../../drizzle/schema";
import { storePricing } from "../../price-lists/helpers/queries";
import { TOLD_AHEAD_DAYS } from "../constants";
import { PickupNotOffered } from "../errors";
import type * as LocationModel from "../model";
import { addDays, localNow, weekLines, withIsoDays } from "../opening-hours";
import { exceptionsOf, readExceptions, readPublished } from "./opening";

export const pickupPlaces = (published: LocationModel.publicLocation[]) =>
  published.flatMap(({ address, pickup, ...place }) =>
    address && pickup ? [{ ...place, address, ...pickup }] : [],
  );

export const readPickups = async (tx: Pick<Tx, "select">, storeId: string) =>
  pickupPlaces(await readPublished(tx, storeId));

export async function pickupAt(
  tx: Pick<Tx, "select">,
  stockPoolId: string,
  locationId: string,
  locked = false,
) {
  const read = tx
    .select({
      name: locationTable.name,
      address: locationTable.address,
      pickup: locationTable.pickup,
    })
    .from(locationTable)
    .innerJoin(
      stockPoolLocationTable,
      eq(stockPoolLocationTable.locationId, locationTable.id),
    )
    .where(
      and(
        eq(locationTable.id, locationId),
        eq(stockPoolLocationTable.stockPoolId, stockPoolId),
      ),
    );
  const [place] = locked
    ? await read.for("share", { of: locationTable })
    : await read;
  return place?.address && place.pickup
    ? {
        locationId,
        name: place.name,
        address: place.address,
        ...place.pickup,
      }
    : new PickupNotOffered(locationId);
}

export async function pickupRefusal(
  tx: Pick<Tx, "select">,
  storeId: string,
  locationId: string,
) {
  const pricing = await storePricing(tx, storeId);
  if (pricing instanceof Error) {
    return pricing;
  }
  const place = await pickupAt(tx, pricing.stockPoolId, locationId);
  return place instanceof Error ? place : undefined;
}

export async function leftAt(
  tx: Pick<Tx, "select">,
  locationIds: string[],
  inventoryIds: string[],
) {
  return locationIds.length && inventoryIds.length
    ? await tx
        .select({
          inventoryId: inventoryLevelTable.inventoryId,
          locationId: inventoryLevelTable.locationId,
          quantity:
            sql`${inventoryLevelTable.onHand} - ${inventoryLevelTable.reserved}`.mapWith(
              Number,
            ),
        })
        .from(inventoryLevelTable)
        .where(
          and(
            inArray(inventoryLevelTable.locationId, locationIds),
            inArray(inventoryLevelTable.inventoryId, inventoryIds),
          ),
        )
    : [];
}

export async function readHours(tx: Pick<Tx, "select">, locationId: string) {
  const [place] = await tx
    .select({ id: locationTable.id, hours: locationTable.hours })
    .from(locationTable)
    .where(eq(locationTable.id, locationId));
  if (!place?.hours) {
    return null;
  }
  const { hours, id } = place;
  const { date } = localNow(hours.timeZone, new Date());
  const { exceptions } = withIsoDays({
    exceptions: exceptionsOf({ id, hours }, await readExceptions(tx, [id])),
  });
  return {
    week: weekLines(hours.week),
    exceptions: exceptions.filter(
      ({ startsOn }) => startsOn <= addDays(date, TOLD_AHEAD_DAYS),
    ),
  };
}
