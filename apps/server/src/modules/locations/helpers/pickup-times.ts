import type { Place } from "../opening-hours";
import { addDays, dayHours, localNow } from "../opening-hours";

const MINUTE_MS = 60_000;
const DAY_MS = 1440 * MINUTE_MS;
const STEP_MS = 15 * MINUTE_MS;
const RESUMED_MS = 120 * MINUTE_MS;
const OFFERED = { closedDays: 7, searched: 14 };
const KEPT = { closedDays: 90, searched: 90 };

export type Collected = Place & { readyMinutes: number };

const instantOf = (timeZone: string, date: string, time: string) =>
  time === "24:00"
    ? Temporal.PlainDate.from(date).add({ days: 1 }).toZonedDateTime(timeZone)
        .epochMilliseconds
    : Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime(timeZone)
        .epochMilliseconds;

const quarterFrom = (at: number) => Math.ceil(at / STEP_MS) * STEP_MS;

const saidTwice = (timeZone: string, at: number) =>
  Temporal.Instant.fromEpochMilliseconds(at)
    .toZonedDateTimeISO(timeZone)
    .toPlainDateTime()
    .toZonedDateTime(timeZone).epochMilliseconds !== at;

function openings(place: Place, from: number, aheadDays: number) {
  const { timeZone } = place.hours;
  const { date } = localNow(timeZone, new Date(from));
  const open: { closes: number; opens: number }[] = [];
  for (let ahead = -1; ahead <= aheadDays; ahead += 1) {
    const day = addDays(date, ahead);
    for (const range of dayHours(place, day).ranges) {
      const opens = instantOf(timeZone, day, range.opens);
      const closes = instantOf(timeZone, day, range.closes);
      const last = open.at(-1);
      if (last?.closes === opens) {
        last.closes = closes;
      } else {
        open.push({ opens, closes });
      }
    }
  }
  return open.filter(({ closes }) => closes > from);
}

function* quarters(
  place: Collected,
  now: Date,
  { closedDays, searched }: { closedDays: number; searched: number },
) {
  const time = place.readyMinutes * MINUTE_MS;
  const long = time >= DAY_MS;
  const from = now.getTime() + (long ? time : 0);
  const open = openings(place, from, searched);
  const [first] = open;
  if (!first) {
    return;
  }
  const start = Math.max(from, first.opens);
  const done = long ? from : start + time;
  const resumed = long ? 0 : Math.min(time, RESUMED_MS);
  let closedSince = from;
  for (const { closes, opens } of open) {
    if (opens - closedSince > closedDays * DAY_MS) {
      return;
    }
    closedSince = closes;
    const again = opens > start ? opens + resumed : opens;
    const ready = Math.max(done, opens, Math.min(again, closes - STEP_MS));
    for (let at = quarterFrom(ready); at < closes; at += STEP_MS) {
      if (!saidTwice(place.hours.timeZone, at)) {
        yield new Date(at);
      }
    }
  }
}

export function pickupTimes(place: Collected, now: Date) {
  const { timeZone } = place.hours;
  const times: Date[] = [];
  let midnight: number | undefined;
  for (const at of quarters(place, now, OFFERED)) {
    midnight ??= instantOf(timeZone, localNow(timeZone, at).date, "24:00");
    if (at.getTime() >= midnight) {
      break;
    }
    times.push(at);
  }
  return times;
}

export function keptPickup(
  place: Collected,
  chosen: { at: Date; orderedAt: Date; readyMinutes: number },
  now: Date,
) {
  const at = chosen.at.getTime();
  const delays =
    at < now.getTime() ? [] : [chosen.readyMinutes, place.readyMinutes];
  for (const readyMinutes of delays) {
    const long = readyMinutes * MINUTE_MS >= DAY_MS;
    const counted = long ? chosen.orderedAt : now;
    const since = new Date(counted.getTime() - STEP_MS);
    for (const time of quarters({ ...place, readyMinutes }, since, KEPT)) {
      if (time.getTime() === at) {
        return chosen.at;
      }
      if (time.getTime() > at) {
        break;
      }
    }
  }
  for (const time of quarters(place, now, KEPT)) {
    if (time.getTime() > at) {
      return time;
    }
  }
  return chosen.at;
}
