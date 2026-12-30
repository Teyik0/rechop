import {
  MAX_EXCEPTIONS,
  WEEKDAYS,
} from "@rechop/server/modules/locations/constants";
import * as LocationModel from "@rechop/server/modules/locations/model";
import { localNow } from "@rechop/server/modules/locations/opening-hours";
import { t, uuid } from "@rechop/server/modules/shared";
import { MAX_STORES } from "@rechop/server/modules/stores/constants";
import type { UnwrapSchema } from "elysia";

import { m } from "../../../../../../paraglide/messages";
import type { LocationDraft, PeriodDraft, StoreName } from "./location-draft";
import { pickupOf, readyFields, soldAfter, withPeriod } from "./location-draft";

const closed = { additionalProperties: false };
const { country, ...addressParts } = LocationModel.address.properties;
const { startsOn, endsOn, label, ranges } =
  LocationModel.newException.properties;

const locationForm = t.Object(
  {
    name: LocationModel.postBody.properties.name,
    address: t.Partial(t.Object({ ...addressParts, country }), closed),
    shown: t.Boolean({
      description:
        "Whether the stores that sell from it show the place and its hours on their site.",
    }),
    collects: t.Boolean({
      description:
        "Whether customers can collect their orders there for free (click and collect), in every store that sells from it.",
    }),
    readyMinutes: LocationModel.pickup.properties.readyMinutes,
    instructions: LocationModel.pickup.properties.instructions,
    alertEmail: LocationModel.locationResult.properties.alertEmail,
    timeZone: LocationModel.hours.properties.timeZone,
    week: t.Partial(LocationModel.hours.properties.week, closed),
    specialDates: t.Object(
      {
        add: t.Optional(
          t.Array(t.Object({ startsOn, endsOn, label, ranges }, closed), {
            maxItems: MAX_EXCEPTIONS,
          }),
        ),
        remove: t.Optional(
          t.Array(startsOn, {
            maxItems: MAX_EXCEPTIONS,
            description: "The startsOn of each special date to remove.",
          }),
        ),
      },
      closed,
    ),
    stores: t.Object(
      {
        add: t.Optional(t.Array(uuid, { maxItems: MAX_STORES })),
        remove: t.Optional(t.Array(uuid, { maxItems: MAX_STORES })),
      },
      closed,
    ),
  },
  closed,
);
export type LocationForm = UnwrapSchema<typeof locationForm>;

export const locationFormTool = {
  name: "fill_location_form",
  starter: {
    label: m.chat_start_hours,
    prompt: m.chat_start_hours_prompt,
  },
  description:
    "Fill the form of the location open in the dashboard: its name, address, weekly opening hours, special dates, order pickup, the email told of its new orders and the stores that sell what it holds. It does not save: the user reviews and saves it, so never call update_location or update_store for what this form holds. Send only what the user gave you, never an invented hour or address. week takes only the days to change, each with all its ranges, [] for a closed day; an open day also turns shown on. shown false takes the place off the stores' sites and, once saved, deletes its hours and its special dates: use it only when the user asks to stop showing the hours, never to close for holidays. specialDates replace the weekly hours from startsOn to endsOn, both included: ranges [] for closed, such as holidays, other ranges to open at those times; label is a short note shown to customers as written, null when the user gave none. An added date takes over the days it shares with an earlier one, so to open one day in the middle of holidays, add the holidays, then that day. collects true lets customers collect their orders there: it needs the address and the opening hours, in the form already or sent in the same call, so ask for them when they are missing. readyMinutes is within how many minutes an order is ready (2 hours is 120, 1 day is 1440): the customer then picks a time from there, during the opening hours. instructions a short note on how to collect it, null for none. alertEmail is where the staff of the place is emailed each new order to prepare there, null to stop these emails: only an address the user gave. Dates are written YYYY-MM-DD: a date without a year is the next one to come. stores: { add, remove } takes the ids of the stores (list_stores) that start or stop selling what this location holds, sent only when the user speaks of stores; it says nothing of the others. A store always keeps one location, so one that sells from this location alone cannot be removed. The result shows what the form now holds.",
  schema: locationForm,
};

const textOf = <Field extends "alertEmail" | "instructions">(
  field: Field,
  text: string | null | undefined,
) => (text === undefined ? {} : { [field]: text ?? "" });

export function filledFrom(
  {
    address,
    alertEmail,
    instructions,
    readyMinutes,
    shown,
    specialDates,
    stores,
    week,
    ...fields
  }: Partial<LocationForm>,
  current: LocationDraft,
  known: StoreName[],
): Partial<LocationDraft> {
  const { add = [], remove = [] } = stores ?? {};
  const missing = [...add, ...remove].filter(
    (id) => !known.some((store) => store.id === id),
  );
  if (missing.length) {
    throw new Error(
      `No store ${missing.join(", ")}: take one from list_stores.`,
    );
  }
  const removed = new Set(specialDates?.remove);
  const added = (specialDates?.add ?? []).map((period): PeriodDraft => ({
    ...period,
    label: period.label ?? "",
  }));
  const { date: today } = localNow(
    fields.timeZone ?? current.timeZone,
    new Date(),
  );
  const opens = Object.values(week ?? {}).some((day) => day.length);
  const visible = shown ?? (opens || added.length ? true : undefined);
  if (fields.collects && !(visible ?? current.shown)) {
    throw new Error(
      "Customers can collect only where the opening hours show: ask the user for them, and send week in the same call.",
    );
  }
  return {
    ...fields,
    ...(readyMinutes === undefined ? {} : readyFields(readyMinutes)),
    ...textOf("instructions", instructions),
    ...textOf("alertEmail", alertEmail),
    ...(address ? { address: { ...current.address, ...address } } : {}),
    ...(visible === undefined ? {} : { shown: visible }),
    ...(week ? { week: { ...current.week, ...week } } : {}),
    ...(specialDates
      ? {
          exceptions: added.reduce(
            (periods, period) => withPeriod(periods, period, today),
            current.exceptions.filter(
              (period) => !removed.has(period.startsOn),
            ),
          ),
        }
      : {}),
    ...(stores
      ? {
          stores: soldAfter(current.stores, { add, remove }, known),
        }
      : {}),
  };
}

export const locationRecap = (
  {
    collects,
    exceptions,
    instructions,
    readyTime,
    readyUnit,
    stores,
    week,
    ...draft
  }: LocationDraft,
  known: StoreName[],
) => ({
  ...draft,
  pickup: pickupOf({
    collects,
    instructions,
    readyTime,
    readyUnit,
    shown: draft.shown,
  }),
  soldBy: known.flatMap(({ id, name }) =>
    stores.includes(id) ? [{ id, name }] : [],
  ),
  today: localNow(draft.timeZone, new Date()).date,
  week: draft.shown
    ? Object.fromEntries(WEEKDAYS.map((day) => [day, week[day]]))
    : null,
  specialDates: draft.shown
    ? exceptions.map(({ id: _, ...period }) => period)
    : [],
});
