import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, inArray, isNotNull, lt } from "drizzle-orm";

import {
  locationExceptionTable,
  locationTable,
  stockPoolLocationTable,
  storeTable,
} from "../../../../drizzle/schema";
import { MAX_EXCEPTIONS } from "../constants";
import {
  ExceptionLimit,
  ExceptionPast,
  ExceptionUnknown,
  HoursMissing,
} from "../errors";
import type * as LocationModel from "../model";
import { localNow } from "../opening-hours";

type ExceptionRow = LocationModel.exception & { locationId: string };

export const readExceptions = async (
  tx: Pick<Tx, "select">,
  locationIds: string[],
): Promise<ExceptionRow[]> =>
  await tx
    .select({
      id: locationExceptionTable.id,
      locationId: locationExceptionTable.locationId,
      startsOn: locationExceptionTable.startsOn,
      endsOn: locationExceptionTable.endsOn,
      label: locationExceptionTable.label,
      ranges: locationExceptionTable.ranges,
    })
    .from(locationExceptionTable)
    .where(inArray(locationExceptionTable.locationId, locationIds))
    .orderBy(asc(locationExceptionTable.startsOn));

const todayAt = ({ timeZone }: LocationModel.hours) =>
  localNow(timeZone, new Date()).date;

export function exceptionsOf(
  location: { hours: LocationModel.hours | null; id: string },
  rows: ExceptionRow[],
): LocationModel.exception[] {
  const { hours, id } = location;
  if (!hours) {
    return [];
  }
  const today = todayAt(hours);
  return rows.flatMap(({ locationId, ...exception }) =>
    locationId === id && exception.endsOn >= today ? [exception] : [],
  );
}

export async function readPublished(
  tx: Pick<Tx, "select">,
  storeId: string,
): Promise<LocationModel.publicLocation[]> {
  const places = await tx
    .select({
      id: locationTable.id,
      name: locationTable.name,
      address: locationTable.address,
      hours: locationTable.hours,
    })
    .from(storeTable)
    .innerJoin(
      stockPoolLocationTable,
      eq(stockPoolLocationTable.stockPoolId, storeTable.stockPoolId),
    )
    .innerJoin(
      locationTable,
      eq(locationTable.id, stockPoolLocationTable.locationId),
    )
    .where(and(eq(storeTable.id, storeId), isNotNull(locationTable.hours)))
    .orderBy(
      asc(stockPoolLocationTable.priority),
      asc(stockPoolLocationTable.locationId),
    );
  const exceptions = places.length
    ? await readExceptions(
        tx,
        places.map(({ id }) => id),
      )
    : [];
  return places.flatMap(({ hours, ...place }) =>
    hours
      ? [
          {
            ...place,
            hours,
            exceptions: exceptionsOf({ hours, id: place.id }, exceptions),
          },
        ]
      : [],
  );
}

export const storesShowing = async (
  tx: Pick<Tx, "select">,
  locationId: string,
) => {
  const stores = await tx
    .select({ id: storeTable.id })
    .from(storeTable)
    .innerJoin(
      stockPoolLocationTable,
      eq(stockPoolLocationTable.stockPoolId, storeTable.stockPoolId),
    )
    .where(eq(stockPoolLocationTable.locationId, locationId))
    .orderBy(asc(storeTable.id));
  return stores.map(({ id }) => id);
};

type Edits = NonNullable<LocationModel.patchBody["exceptions"]>;

interface ExceptionPlan {
  create: LocationModel.exception[];
  problems: (
    ExceptionLimit | ExceptionPast | ExceptionUnknown | HoursMissing
  )[];
  removed: string[];
  update: LocationModel.exception[];
}

function unknownIn(
  known: Set<string>,
  operation: "delete" | "update",
  ids: string[],
) {
  const unknown = ids.filter((id) => !known.has(id));
  return unknown.length ? [new ExceptionUnknown(operation, unknown)] : [];
}

export async function planExceptions(
  tx: Pick<Tx, "select">,
  locationId: string,
  hours: LocationModel.hours | null,
  { create = [], update = [], delete: removed = [] }: Edits,
): Promise<ExceptionPlan> {
  const rows = await readExceptions(tx, [locationId]);
  if (!hours) {
    const known = new Set(rows.map(({ id }) => id));
    return {
      problems: [
        ...unknownIn(
          known,
          "update",
          update.map(({ id }) => id),
        ),
        ...unknownIn(known, "delete", removed),
        ...(create.length ? [new HoursMissing()] : []),
      ],
      create: [],
      update: [],
      removed: rows.map(({ id }) => id),
    };
  }
  const today = todayAt(hours);
  const current = new Map(
    exceptionsOf({ hours, id: locationId }, rows).map((row) => [row.id, row]),
  );
  const known = new Set(current.keys());
  const added = create.map(({ label = null, ...period }) => ({
    ...period,
    id: Bun.randomUUIDv7(),
    label,
  }));
  const edited = update.flatMap((edit) => {
    const before = current.get(edit.id);
    const after = before && { ...before, ...edit };
    return after && !Bun.deepEquals(before, after) ? [after] : [];
  });
  const past = (
    operation: "create" | "update",
    periods: LocationModel.exception[],
  ) =>
    periods
      .filter(({ endsOn }) => endsOn < today)
      .map(({ endsOn }) => new ExceptionPast(operation, endsOn, today));
  return {
    problems: [
      ...unknownIn(
        known,
        "update",
        update.map(({ id }) => id),
      ),
      ...unknownIn(known, "delete", removed),
      ...past("create", added),
      ...past("update", edited),
      ...(current.size + added.length - removed.length > MAX_EXCEPTIONS
        ? [new ExceptionLimit()]
        : []),
    ],
    create: added,
    update: edited,
    removed,
  };
}

export async function writeExceptions(
  tx: Pick<Tx, "delete" | "insert" | "update">,
  locationId: string,
  hours: LocationModel.hours | null,
  { create, update, removed }: Omit<ExceptionPlan, "problems">,
) {
  if (create.length + update.length + removed.length === 0) {
    return false;
  }
  if (removed.length) {
    await tx
      .delete(locationExceptionTable)
      .where(
        and(
          eq(locationExceptionTable.locationId, locationId),
          inArray(locationExceptionTable.id, removed),
        ),
      );
  }
  if (hours) {
    await tx
      .delete(locationExceptionTable)
      .where(
        and(
          eq(locationExceptionTable.locationId, locationId),
          lt(locationExceptionTable.endsOn, todayAt(hours)),
        ),
      );
  }
  for (const { id, startsOn, endsOn, label, ranges } of update) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .update(locationExceptionTable)
      .set({ startsOn, endsOn, label, ranges })
      .where(eq(locationExceptionTable.id, id));
  }
  if (create.length) {
    await tx
      .insert(locationExceptionTable)
      .values(create.map((exception) => ({ ...exception, locationId })));
  }
  return true;
}
