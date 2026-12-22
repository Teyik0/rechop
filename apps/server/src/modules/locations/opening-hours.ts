import { WEEKDAYS } from "./constants";
import type * as LocationModel from "./model";

const DAY_MS = 86_400_000;
const LONGEST_SEARCH_DAYS = 366;

export type Place = Pick<LocationModel.publicLocation, "exceptions" | "hours">;

const midnight = (date: string) => new Date(`${date}T00:00:00Z`).getTime();

export const isoDay = (day: Date | string) =>
  typeof day === "string" ? day : day.toISOString().slice(0, 10);

export const withIsoDays = <
  Dated extends { exceptions: LocationModel.exception[] },
>(
  place: Dated,
): Dated => ({
  ...place,
  exceptions: place.exceptions.map((exception) => ({
    ...exception,
    startsOn: isoDay(exception.startsOn),
    endsOn: isoDay(exception.endsOn),
  })),
});

export const addDays = (date: string, days: number) =>
  isoDay(new Date(midnight(date) + days * DAY_MS));

export const weekdayOf = (date: string) =>
  WEEKDAYS[(new Date(midnight(date)).getUTCDay() + 6) % 7] ?? "mon";

export function localNow(timeZone: string, now: Date) {
  const local = new Intl.DateTimeFormat("sv-SE", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone,
  }).format(now);
  return { date: local.slice(0, 10), time: local.slice(11) };
}

export function dayHours({ exceptions, hours }: Place, date: string) {
  const exception = exceptions.find(
    ({ startsOn, endsOn }) => startsOn <= date && date <= endsOn,
  );
  return {
    exception,
    ranges: exception?.ranges ?? hours.week[weekdayOf(date)],
  };
}

function closingTime(place: Place, date: string, closes: string) {
  if (closes !== "24:00") {
    return closes;
  }
  const night = dayHours(place, addDays(date, 1)).ranges.find(
    ({ opens }) => opens === "00:00",
  );
  if (!night) {
    return closes;
  }
  return night.closes === "24:00" ? undefined : night.closes;
}

export function openState(place: Place, now: Date) {
  const { date, time } = localNow(place.hours.timeZone, now);
  const today = dayHours(place, date);
  const current = today.ranges.find(
    ({ opens, closes }) => opens <= time && time < closes,
  );
  if (current) {
    return {
      open: true as const,
      closes: closingTime(place, date, current.closes),
      today: date,
    };
  }
  for (let ahead = 0; ahead <= LONGEST_SEARCH_DAYS; ahead += 1) {
    const on = addDays(date, ahead);
    const next = dayHours(place, on).ranges.find(
      ({ opens }) => ahead > 0 || opens > time,
    );
    if (next) {
      return {
        open: false as const,
        next: { ahead, at: next.opens, on },
        today: date,
      };
    }
  }
  return { open: false as const, next: undefined, today: date };
}

export function weekLines(week: LocationModel.hours["week"]) {
  const lines: {
    from: (typeof WEEKDAYS)[number];
    ranges: LocationModel.range[];
    to: (typeof WEEKDAYS)[number];
  }[] = [];
  for (const day of WEEKDAYS) {
    const last = lines.at(-1);
    if (last && JSON.stringify(last.ranges) === JSON.stringify(week[day])) {
      last.to = day;
    } else {
      lines.push({ from: day, to: day, ranges: week[day] });
    }
  }
  return lines;
}
