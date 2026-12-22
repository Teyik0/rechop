import {
  MAX_EXCEPTIONS,
  WEEKDAYS,
} from "@rechop/server/modules/locations/constants";
import * as LocationModel from "@rechop/server/modules/locations/model";
import { localNow } from "@rechop/server/modules/locations/opening-hours";
import { t } from "@rechop/server/modules/shared";
import type { UnwrapSchema } from "elysia";

import type { LocationDraft, PeriodDraft } from "./location-draft";
import { withPeriod } from "./location-draft";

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
  },
  closed,
);
export type LocationForm = UnwrapSchema<typeof locationForm>;

export const locationFormTool = {
  name: "fill_location_form",
  starter: {
    label: "Set my opening hours",
    prompt: "Set the opening hours and holidays of this location: ",
  },
  description:
    "Fill the form of the location open in the dashboard: its name, address, weekly opening hours and special dates. It does not save: the user reviews and saves it. Send only what the user gave you, never an invented hour or address. week takes only the days to change, each with all its ranges, [] for a closed day; it also turns shown on. shown false takes the place off the stores' sites and, once saved, deletes its hours and its special dates: use it only when the user asks to stop showing the hours, never to close for holidays. specialDates replace the weekly hours from startsOn to endsOn, both included: ranges [] for closed, such as holidays, other ranges to open at those times; label is a short note shown to customers as written, null when the user gave none. An added date takes over the days it shares with an earlier one, so to open one day in the middle of holidays, add the holidays, then that day. Dates are written YYYY-MM-DD: a date without a year is the next one to come. The result shows what the form now holds.",
  schema: locationForm,
};

export function filledFrom(
  { address, shown, specialDates, week, ...fields }: Partial<LocationForm>,
  current: LocationDraft,
): Partial<LocationDraft> {
  const removed = new Set(specialDates?.remove);
  const added = (specialDates?.add ?? []).map((period): PeriodDraft => ({
    ...period,
    label: period.label ?? "",
  }));
  const { date: today } = localNow(
    fields.timeZone ?? current.timeZone,
    new Date(),
  );
  const visible = shown ?? (week || added.length ? true : undefined);
  return {
    ...fields,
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
  };
}

export const locationRecap = ({
  exceptions,
  week,
  ...draft
}: LocationDraft) => ({
  ...draft,
  today: localNow(draft.timeZone, new Date()).date,
  week: draft.shown
    ? Object.fromEntries(WEEKDAYS.map((day) => [day, week[day]]))
    : null,
  specialDates: draft.shown
    ? exceptions.map(({ id: _, ...period }) => period)
    : [],
});
