import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  inventoryLevelTable,
  locationTable,
  stockPoolLocationTable,
} from "../../../../drizzle/schema";
import type * as OrderModel from "../../orders/model";
import { storePricing } from "../../price-lists/helpers/queries";
import { TOLD_AHEAD_DAYS } from "../constants";
import { KitchenFull, PickupNotOffered, PickupTimeGone } from "../errors";
import type * as LocationModel from "../model";
import { addDays, localNow, weekLines, withIsoDays } from "../opening-hours";
import { exceptionsOf, readExceptions, readPublished } from "./opening";
import { keptPickup, pickupTimes } from "./pickup-times";

const pickupPlaces = (published: LocationModel.publicLocation[], now: Date) =>
  published.flatMap(({ address, pickup, ...place }) => {
    if (!(address && pickup)) {
      return [];
    }
    const { instructions, readyMinutes } = pickup;
    return [
      {
        ...place,
        address,
        instructions,
        times: pickupTimes({ ...place, readyMinutes }, now),
      },
    ];
  });

export const readPickups = async (tx: Pick<Tx, "select">, storeId: string) =>
  pickupPlaces(await readPublished(tx, storeId), new Date());

async function readPlace(
  tx: Pick<Tx, "select">,
  locationId: string,
  stockPoolId?: string,
) {
  const [place] = await tx
    .select({
      id: locationTable.id,
      name: locationTable.name,
      address: locationTable.address,
      hours: locationTable.hours,
      pickup: locationTable.pickup,
    })
    .from(locationTable)
    .where(
      and(
        eq(locationTable.id, locationId),
        stockPoolId
          ? inArray(
              locationTable.id,
              tx
                .select({ id: stockPoolLocationTable.locationId })
                .from(stockPoolLocationTable)
                .where(eq(stockPoolLocationTable.stockPoolId, stockPoolId)),
            )
          : undefined,
      ),
    );
  if (!place?.hours) {
    return;
  }
  const { hours, id } = place;
  return {
    ...place,
    exceptions: exceptionsOf({ hours, id }, await readExceptions(tx, [id])),
    hours,
  };
}

export interface Collection {
  at: Date;
  locationId: string;
}

export async function pickupAt(
  tx: Pick<Tx, "select">,
  stockPoolId: string,
  { at, locationId }: Collection,
  now: Date,
) {
  const place = await readPlace(tx, locationId, stockPoolId);
  if (!(place?.address && place.pickup)) {
    return new PickupNotOffered(locationId);
  }
  const { address, hours, name, pickup } = place;
  const { instructions, readyMinutes } = pickup;
  const times = pickupTimes({ ...place, readyMinutes }, now);
  if (times.length > 10_000) {
    return new KitchenFull();
  }
  if (!times.some((time) => time.getTime() === at.getTime())) {
    return new PickupTimeGone(times);
  }
  return {
    locationId,
    name,
    address,
    instructions,
    readyMinutes,
    timeZone: hours.timeZone,
  };
}

export async function storePickup(
  tx: Pick<Tx, "select">,
  storeId: string,
  to: Collection,
  now: Date,
) {
  const pricing = await storePricing(tx, storeId);
  return pricing instanceof Error
    ? pricing
    : await pickupAt(tx, pricing.stockPoolId, to, now);
}

export async function pickupKept(
  tx: Pick<Tx, "select">,
  { locationId, readyMinutes }: OrderModel.orderPickup,
  { at, orderedAt }: { at: Date; orderedAt: Date },
) {
  const place = await readPlace(tx, locationId);
  return place
    ? keptPickup(
        { ...place, readyMinutes: place.pickup?.readyMinutes ?? readyMinutes },
        { at, orderedAt, readyMinutes },
        new Date(),
      )
    : at;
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
