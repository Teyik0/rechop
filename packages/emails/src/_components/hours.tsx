import { Text } from "react-email";

import type { Language } from "./brand";
import { paragraph } from "./layout";

interface Range {
  closes: string;
  opens: string;
}

export interface Hours {
  exceptions: {
    endsOn: string;
    label: string | null;
    ranges: Range[];
    startsOn: string;
  }[];
  week: { from: string; ranges: Range[]; to: string }[];
}

const CLOSED = { en: "closed", fr: "fermé" };
const COLON = { en: ": ", fr: "\u00a0: " };

const clock = (time: string) => (time === "24:00" ? "00:00" : time);

const MONDAY = Date.UTC(2024, 0, 1);
const DAY_MS = 86_400_000;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

const formatter = (language: Language, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(language === "en" ? "en-GB" : language, {
    ...options,
    timeZone: "UTC",
  });

const span = <T,>(from: T, to: T, show: (one: T) => string) =>
  from === to ? show(from) : `${show(from)} – ${show(to)}`;

const rangesOf = (ranges: Range[], language: Language) =>
  ranges.length
    ? ranges
        .map(({ opens, closes }) => `${clock(opens)} – ${clock(closes)}`)
        .join(", ")
    : CLOSED[language];

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function OpeningHours({
  hours: { exceptions, week },
  language,
}: {
  hours: Hours;
  language: Language;
}) {
  const weekday = formatter(language, { weekday: "long" });
  const date = formatter(language, { day: "numeric", month: "long" });
  const dayName = (day: string) =>
    weekday.format(MONDAY + DAYS.indexOf(day) * DAY_MS);
  const onDate = (day: string) => date.format(new Date(`${day}T00:00:00Z`));
  return (
    <Text className={`mt-1 ${paragraph}`}>
      {week.map(({ from, ranges, to }) => (
        <span key={from}>
          {capital(span(from, to, dayName))}
          {COLON[language]}
          {rangesOf(ranges, language)}
          <br />
        </span>
      ))}
      {exceptions.map(({ endsOn, label, ranges, startsOn }) => (
        <span key={startsOn}>
          <strong className="text-[#0d0906]">
            {span(startsOn, endsOn, onDate)}
            {COLON[language]}
            {rangesOf(ranges, language)}
            {label ? ` (${label})` : ""}
          </strong>
          <br />
        </span>
      ))}
    </Text>
  );
}
