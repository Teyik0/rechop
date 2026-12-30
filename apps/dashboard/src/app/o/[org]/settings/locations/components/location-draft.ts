import {
  MAX_EXCEPTION_LABEL,
  MAX_LOCATION_NAME,
  MAX_PICKUP_INSTRUCTIONS,
  MAX_READY_MINUTES,
  MIN_READY_MINUTES,
  WEEKDAYS,
} from "@rechop/server/modules/locations/constants";
import type * as LocationModel from "@rechop/server/modules/locations/model";
import { inOrder, isWorded } from "@rechop/server/modules/locations/model";
import {
  addDays,
  withIsoDays,
} from "@rechop/server/modules/locations/opening-hours";
import { SHOP_TIME_ZONE } from "@rechop/server/modules/orders/model";
import { postalCodePattern } from "@rechop/server/modules/stores/constants";
import * as StoreModel from "@rechop/server/modules/stores/model";
import { Value } from "typebox/value";

import { formatList, weekdayName } from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";

export type Weekday = (typeof WEEKDAYS)[number];
export type Week = LocationModel.hours["week"];

export type StoreName = Pick<StoreModel.storeResult, "id" | "name">;

export interface PeriodDraft {
  endsOn: string;
  id?: string;
  label: string;
  ranges: LocationModel.range[];
  startsOn: string;
}

const UNIT_MINUTES = { MINUTES: 1, HOURS: 60 };
export type ReadyUnit = keyof typeof UNIT_MINUTES;

export interface LocationDraft {
  address: {
    city: string;
    country: StoreModel.country;
    line1: string;
    line2: string;
    postalCode: string;
  };
  alertEmail: string;
  collects: boolean;
  exceptions: PeriodDraft[];
  instructions: string;
  name: string;
  readyTime: string;
  readyUnit: ReadyUnit;
  shown: boolean;
  stores: string[];
  timeZone: string;
  week: Week;
}

export const dayName = (day: Weekday) => weekdayName(WEEKDAYS.indexOf(day));
export const dayTitle = (day: Weekday) => {
  const name = dayName(day);
  return name.charAt(0).toUpperCase() + name.slice(1);
};

const USUAL_READY_MINUTES = 60;
const WHOLE = /^\d+$/u;
const MAX_READY_DAYS = MAX_READY_MINUTES / 1440;

export const readyFields = (
  minutes: number,
): Pick<LocationDraft, "readyTime" | "readyUnit"> =>
  minutes % 60
    ? { readyTime: String(minutes), readyUnit: "MINUTES" }
    : { readyTime: String(minutes / 60), readyUnit: "HOURS" };

export const readyLabel = ({
  readyTime,
  readyUnit,
}: Pick<LocationDraft, "readyTime" | "readyUnit">) =>
  readyUnit === "HOURS"
    ? m.locations_pickup_hours({ shown: readyTime })
    : m.locations_pickup_minutes({ shown: readyTime });

const NINE_TO_SIX = [{ opens: "09:00", closes: "18:00" }];
const USUAL_WEEK: Week = {
  mon: NINE_TO_SIX,
  tue: NINE_TO_SIX,
  wed: NINE_TO_SIX,
  thu: NINE_TO_SIX,
  fri: NINE_TO_SIX,
  sat: [],
  sun: [],
};

const CLOSED_WEEK: Week = {
  mon: [],
  tue: [],
  wed: [],
  thu: [],
  fri: [],
  sat: [],
  sun: [],
};

export function weekWhen(shown: boolean, week: Week) {
  const [from, to] = shown
    ? [CLOSED_WEEK, USUAL_WEEK]
    : [USUAL_WEEK, CLOSED_WEEK];
  return Value.Equal(week, from) ? to : week;
}

export const soldAfter = (
  sellers: string[],
  { add = [], remove = [] }: { add?: string[]; remove?: string[] },
  known: StoreName[],
) => [
  ...sellers.filter((id) => !known.some((store) => store.id === id)),
  ...known.flatMap(({ id }) =>
    add.includes(id) || (sellers.includes(id) && !remove.includes(id))
      ? [id]
      : [],
  ),
];

export function draftOf(location: LocationModel.locationResult): LocationDraft {
  const { address, alertEmail, exceptions, hours, name, pickup, stores } =
    withIsoDays(location);
  return {
    name,
    address: {
      line1: address?.line1 ?? "",
      line2: address?.line2 ?? "",
      postalCode: address?.postalCode ?? "",
      city: address?.city ?? "",
      country: address?.country ?? "FR",
    },
    alertEmail: alertEmail ?? "",
    collects: pickup !== null,
    ...readyFields(pickup?.readyMinutes ?? USUAL_READY_MINUTES),
    instructions: pickup?.instructions ?? "",
    shown: hours !== null,
    stores,
    timeZone: hours?.timeZone ?? SHOP_TIME_ZONE,
    week: hours?.week ?? CLOSED_WEEK,
    exceptions: exceptions.map((exception) => ({
      ...exception,
      label: exception.label ?? "",
    })),
  };
}

export function addressOf({
  address,
}: Pick<LocationDraft, "address">): LocationModel.address | null {
  const line1 = address.line1.trim();
  const line2 = address.line2.trim();
  const postalCode = address.postalCode.trim();
  const city = address.city.trim();
  return line1 || line2 || postalCode || city
    ? {
        line1,
        ...(line2 ? { line2 } : {}),
        postalCode,
        city,
        country: address.country,
      }
    : null;
}

export const pickupOf = ({
  collects,
  instructions,
  readyTime,
  readyUnit,
  shown,
}: Pick<
  LocationDraft,
  "collects" | "instructions" | "readyTime" | "readyUnit" | "shown"
>): LocationModel.pickup | null =>
  collects && shown
    ? {
        readyMinutes: Number(readyTime) * UNIT_MINUTES[readyUnit],
        instructions: instructions.trim() || null,
      }
    : null;

const periodOf = ({ endsOn, label, ranges, startsOn }: PeriodDraft) => ({
  startsOn,
  endsOn,
  label: label.trim() || null,
  ranges,
});

export function editsOf(
  location: LocationModel.locationResult,
  draft: LocationDraft,
): LocationModel.patchBody {
  const saved = withIsoDays(location);
  const name = draft.name.trim();
  const address = addressOf(draft);
  const hours = draft.shown
    ? { timeZone: draft.timeZone, week: draft.week }
    : null;
  const pickup = pickupOf(draft);
  const alertEmail = draft.alertEmail.trim() || null;
  const before = new Map(
    saved.exceptions.map((exception) => [exception.id, exception]),
  );
  const kept = new Set(draft.exceptions.map(({ id }) => id));
  const exceptions = {
    create: draft.exceptions.filter(({ id }) => !id).map(periodOf),
    update: draft.exceptions.flatMap((period) => {
      const { id } = period;
      const after = id && { id, ...periodOf(period) };
      return after && !Value.Equal(before.get(id), after) ? [after] : [];
    }),
    delete: [...before.keys()].filter((id) => !kept.has(id)),
  };
  const add = draft.stores.filter((id) => !saved.stores.includes(id));
  const remove = saved.stores.filter((id) => !draft.stores.includes(id));
  return {
    ...(name === saved.name ? {} : { name }),
    ...(Value.Equal(address, saved.address) ? {} : { address }),
    ...(Value.Equal(hours, saved.hours) ? {} : { hours }),
    ...(Value.Equal(pickup, saved.pickup) ? {} : { pickup }),
    ...(alertEmail === saved.alertEmail ? {} : { alertEmail }),
    ...(hours && Object.values(exceptions).some((edits) => edits.length)
      ? { exceptions }
      : {}),
    ...(add.length || remove.length ? { stores: { add, remove } } : {}),
  };
}

const rangesProblem = (ranges: LocationModel.range[]) => {
  if (ranges.some(({ opens, closes }) => !(opens && closes))) {
    return m.locations_times_missing();
  }
  return inOrder(ranges) ? undefined : m.locations_times_order();
};

const addressProblems = (draft: LocationDraft) => {
  const address = addressOf(draft);
  return address
    ? {
        "address.line1": address.line1
          ? undefined
          : m.locations_street_missing(),
        "address.postalCode": new RegExp(
          postalCodePattern(address.country),
          "u",
        ).test(address.postalCode)
          ? undefined
          : m.locations_postal_code_wrong(),
        "address.city": address.city ? undefined : m.locations_city_missing(),
      }
    : {};
};

const pickupProblems = (draft: LocationDraft) => {
  const pickup = pickupOf(draft);
  if (!pickup) {
    return {};
  }
  const { instructions, readyMinutes } = pickup;
  return {
    ...(addressOf(draft)
      ? {}
      : { "address.line1": m.locations_address_needed() }),
    readyTime:
      WHOLE.test(draft.readyTime.trim()) &&
      readyMinutes >= MIN_READY_MINUTES &&
      readyMinutes <= MAX_READY_MINUTES
        ? undefined
        : m.locations_ready_wrong({
            least: MIN_READY_MINUTES,
            most: MAX_READY_DAYS,
          }),
    instructions:
      (instructions?.length ?? 0) <= MAX_PICKUP_INSTRUCTIONS
        ? undefined
        : m.locations_instructions_long({ max: MAX_PICKUP_INSTRUCTIONS }),
  };
};

const periodProblem = (
  { endsOn, label, ranges, startsOn }: PeriodDraft,
  others: PeriodDraft[],
) => {
  if (!(startsOn && endsOn)) {
    return m.locations_dates_missing();
  }
  if (endsOn < startsOn) {
    return m.locations_dates_order();
  }
  if (!isWorded(label.trim())) {
    return m.locations_note_worded();
  }
  if (label.trim().length > MAX_EXCEPTION_LABEL) {
    return m.locations_note_long({ max: MAX_EXCEPTION_LABEL });
  }
  if (
    others.some((other) => other.startsOn <= endsOn && startsOn <= other.endsOn)
  ) {
    return m.locations_dates_overlap();
  }
  return rangesProblem(ranges);
};

const storesProblem = (draft: LocationDraft, onlyHere: StoreName[]) => {
  const stuck = onlyHere.filter(({ id }) => !draft.stores.includes(id));
  return stuck.length
    ? m.locations_stores_stuck({
        count: stuck.length,
        stores: formatList(stuck.map(({ name }) => name)),
      })
    : undefined;
};

const isEmail = (email: string) =>
  Value.Check(StoreModel.contactForm, { contactEmail: email });

export function problemsOf(draft: LocationDraft, onlyHere: StoreName[]) {
  const name = draft.name.trim();
  const alertEmail = draft.alertEmail.trim();
  const problems: Record<string, string | undefined> = {
    name:
      name && name.length <= MAX_LOCATION_NAME
        ? undefined
        : m.rules_location_name({ max: MAX_LOCATION_NAME }),
    ...addressProblems(draft),
    ...pickupProblems(draft),
    alertEmail:
      !alertEmail || isEmail(alertEmail)
        ? undefined
        : m.locations_email_wrong(),
    stores: storesProblem(draft, onlyHere),
  };
  if (draft.shown) {
    for (const day of WEEKDAYS) {
      problems[`week.${day}`] = rangesProblem(draft.week[day]);
    }
    for (const [index, period] of draft.exceptions.entries()) {
      problems[`exceptions[${index}]`] = periodProblem(
        period,
        draft.exceptions.toSpliced(index, 1),
      );
    }
  }
  const fields = Object.fromEntries(
    Object.entries(problems).flatMap(([field, message]) =>
      message ? [[field, { message }] as const] : [],
    ),
  );
  return Object.keys(fields).length ? { fields } : undefined;
}

const byDate = (a: PeriodDraft, b: PeriodDraft) =>
  a.startsOn.localeCompare(b.startsOn);

const HOURS_FIELDS = new Set(["timeZone", "week", "exceptions"]);
const DELAY_FIELDS = new Set(["readyTime", "readyUnit"]);

export function rebased(
  saved: LocationDraft,
  sent: LocationDraft,
  current: LocationDraft,
): LocationDraft {
  const reopened = current.shown && !saved.shown;
  const delayed =
    current.readyTime !== sent.readyTime ||
    current.readyUnit !== sent.readyUnit;
  const later = Object.entries(current).filter(
    ([field, value]) =>
      (reopened && HOURS_FIELDS.has(field)) ||
      (delayed && DELAY_FIELDS.has(field)) ||
      !Value.Equal(value, sent[field as keyof LocationDraft]),
  );
  const next: LocationDraft = {
    ...saved,
    ...Object.fromEntries(later),
    stores: [
      ...saved.stores.filter(
        (id) => current.stores.includes(id) || !sent.stores.includes(id),
      ),
      ...current.stores.filter(
        (id) => !(sent.stores.includes(id) || saved.stores.includes(id)),
      ),
    ],
  };
  const ids = new Set(saved.exceptions.map(({ id }) => id));
  return {
    ...next,
    exceptions: next.exceptions.map(({ id, ...period }) =>
      ids.has(id) ? { id, ...period } : period,
    ),
  };
}

export const withPeriod = (
  periods: PeriodDraft[],
  added: PeriodDraft,
  today: string,
) =>
  [
    ...periods.flatMap((period) => {
      if (period.endsOn < added.startsOn || added.endsOn < period.startsOn) {
        return [period];
      }
      const { id, ...copy } = period;
      const before = period.startsOn < added.startsOn && today < added.startsOn;
      return [
        ...(before ? [{ ...period, endsOn: addDays(added.startsOn, -1) }] : []),
        ...(added.endsOn < period.endsOn
          ? [
              {
                ...copy,
                ...(id && !before ? { id } : {}),
                startsOn: addDays(added.endsOn, 1),
              },
            ]
          : []),
      ];
    }),
    added,
  ].toSorted(byDate);
