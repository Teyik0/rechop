import { WEEKDAYS } from "@rechop/server/modules/locations/constants";
import type * as LocationModel from "@rechop/server/modules/locations/model";
import type { Place } from "@rechop/server/modules/locations/opening-hours";
import { openState } from "@rechop/server/modules/locations/opening-hours";

import { m } from "../paraglide/messages";
import { formatDay, formatFullDay, formatWeekday } from "./format";

export const formatTime = (time: string) => (time === "24:00" ? "00:00" : time);

export const formatRanges = (ranges: LocationModel.range[]) =>
  ranges
    .map(
      ({ opens, closes }) =>
        `${formatTime(opens)}\u00A0–\u00A0${formatTime(closes)}`,
    )
    .join(", ") || m.common_hours_closed();

export const formatDays = (
  from: (typeof WEEKDAYS)[number],
  to: (typeof WEEKDAYS)[number],
) =>
  [...new Set([from, to])]
    .map((day) => formatWeekday(WEEKDAYS.indexOf(day)))
    .join(" – ");

export const formatPeriod = ({ endsOn, startsOn }: LocationModel.exception) =>
  [...new Set([startsOn, endsOn])].map(formatDay).join(" – ");

export function statusOf(place: Place, now: Date) {
  const state = openState(place, now);
  if (state.open) {
    return {
      open: true,
      text: m.common_hours_open_until({ time: formatTime(state.closes) }),
      today: state.today,
    };
  }
  const { next, today } = state;
  if (!next) {
    return { open: false, text: m.common_hours_closed(), today };
  }
  const time = formatTime(next.at);
  if (next.ahead === 0) {
    return { open: false, text: m.common_hours_opens_today({ time }), today };
  }
  return {
    open: false,
    text:
      next.ahead === 1
        ? m.common_hours_opens_tomorrow({ time })
        : m.common_hours_opens_on({ date: formatFullDay(next.on), time }),
    today,
  };
}

const LAST_MINUTE = "23:59";
const closing = (time: string) => (time === "24:00" ? LAST_MINUTE : time);
const ALL_DAY_CLOSED = [{ opens: "00:00", closes: "00:00" }];

const DAY_URLS = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
} as const;

export const localBusiness = (
  { address, exceptions, hours, name }: LocationModel.publicLocation,
  { storeName, url }: { storeName: string; url: string },
) =>
  address && {
    "@context": "https://schema.org",
    "@type": "Store",
    name: `${storeName} – ${name}`,
    url,
    address: {
      "@type": "PostalAddress",
      streetAddress: [address.line1, address.line2].filter(Boolean).join(", "),
      postalCode: address.postalCode || undefined,
      addressLocality: address.city,
      addressCountry: address.country,
    },
    openingHoursSpecification: WEEKDAYS.flatMap((day) =>
      hours.week[day].map(({ opens, closes }) => ({
        "@type": "OpeningHoursSpecification",
        dayOfWeek: DAY_URLS[day],
        opens,
        closes: closing(closes),
      })),
    ),
    specialOpeningHoursSpecification: exceptions.flatMap(
      ({ endsOn, ranges, startsOn }) =>
        (ranges.length ? ranges : ALL_DAY_CLOSED).map(({ opens, closes }) => ({
          "@type": "OpeningHoursSpecification",
          validFrom: startsOn,
          validThrough: endsOn,
          opens,
          closes: closing(closes),
        })),
    ),
  };
