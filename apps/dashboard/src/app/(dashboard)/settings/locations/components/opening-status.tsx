import type * as LocationModel from "@rechop/server/modules/locations/model";
import type { Place } from "@rechop/server/modules/locations/opening-hours";
import {
  dayHours,
  openState,
  weekLines,
} from "@rechop/server/modules/locations/opening-hours";
import { Fragment } from "react";

import { formatDay } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import type { LocationDraft } from "./location-draft";
import { addressOf, dayTitle } from "./location-draft";

const timeOf = (time: string) =>
  time === "24:00" ? m.locations_midnight() : time;

const Ranges = ({ ranges }: { ranges: LocationModel.range[] }) =>
  ranges.length
    ? ranges.map(({ opens, closes }, index) => (
        <Fragment key={opens}>
          {index ? ", " : ""}
          <span className="whitespace-nowrap">
            {timeOf(opens)} – {timeOf(closes)}
          </span>
        </Fragment>
      ))
    : m.locations_closed();

export const formatPeriod = ({
  endsOn,
  startsOn,
}: {
  endsOn: string;
  startsOn: string;
}) =>
  startsOn === endsOn
    ? formatDay(startsOn)
    : `${formatDay(startsOn)} – ${formatDay(endsOn)}`;

function statusOf(place: Place, now: Date) {
  const state = openState(place, now);
  if (state.open) {
    return {
      open: true,
      text: state.closes
        ? m.locations_open_until({ time: timeOf(state.closes) })
        : m.locations_open(),
    };
  }
  if (!state.next) {
    return { open: false, text: m.locations_closed() };
  }
  const { ahead, at, on } = state.next;
  if (ahead === 0) {
    return { open: false, text: m.locations_opens_at({ time: at }) };
  }
  return {
    open: false,
    text:
      ahead === 1
        ? m.locations_opens_tomorrow({ time: at })
        : m.locations_closed_until({ day: formatDay(on), time: at }),
  };
}

export function OpeningStatus({
  now,
  place,
}: {
  now: Date | null;
  place: Place;
}) {
  if (!now) {
    return <span className="invisible">{m.locations_closed()}</span>;
  }
  const { open, text } = statusOf(place, now);
  return (
    <span className="flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full ${open ? "bg-success" : "bg-muted-foreground"}`}
      />
      {text}
    </span>
  );
}

export function CustomerView({
  draft,
  now,
}: {
  draft: LocationDraft;
  now: Date | null;
}) {
  const address = addressOf(draft);
  const place = {
    hours: { timeZone: draft.timeZone, week: draft.week },
    exceptions: draft.exceptions.map((period, index) => ({
      ...period,
      id: period.id ?? String(index),
    })),
  };
  const today = now && openState(place, now).today;
  const reason = today && dayHours(place, today).exception?.label;
  const coming = place.exceptions
    .filter(({ endsOn }) => !today || endsOn >= today)
    .toSorted((a, b) => a.startsOn.localeCompare(b.startsOn));
  return (
    <div className="grid gap-3 text-sm">
      <div className="grid gap-0.5">
        <span className="font-medium">
          {draft.name || m.locations_location()}
        </span>
        {address ? (
          <span className="text-muted-foreground">
            {[
              address.line1,
              address.line2,
              `${address.postalCode} ${address.city}`.trim(),
            ]
              .filter(Boolean)
              .join(", ")}
          </span>
        ) : null}
        <OpeningStatus now={now} place={place} />
        {reason ? <span>{reason}</span> : null}
        {draft.collects ? (
          <span>
            {draft.readyUnit === "HOURS"
              ? m.locations_pickup_hours({ shown: draft.readyTime })
              : m.locations_pickup_minutes({ shown: draft.readyTime })}
          </span>
        ) : null}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 tabular-nums">
        {weekLines(draft.week).map(({ from, ranges, to }) => (
          <div className="contents" key={from}>
            <dt className="text-muted-foreground">
              {from === to
                ? dayTitle(from)
                : `${dayTitle(from).slice(0, 3)} – ${dayTitle(to).slice(0, 3)}`}
            </dt>
            <dd>
              <Ranges ranges={ranges} />
            </dd>
          </div>
        ))}
      </dl>
      {coming.length ? (
        <dl className="grid gap-1.5 border-t pt-3 tabular-nums">
          {coming.map((period) => (
            <div key={period.id}>
              <dt className="text-muted-foreground">
                {period.startsOn
                  ? formatPeriod(period)
                  : m.locations_new_date()}
              </dt>
              <dd className="wrap-anywhere">
                <Ranges ranges={period.ranges} />
                {period.label ? ` · ${period.label}` : ""}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
