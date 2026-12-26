import type * as LocationModel from "@rechop/server/modules/locations/model";
import type { Place } from "@rechop/server/modules/locations/opening-hours";
import {
  localNow,
  weekLines,
} from "@rechop/server/modules/locations/opening-hours";
import { useMinute } from "@rechop/ui/hooks/use-minute";
import { Fragment } from "react";

import { countryName, formatDelay } from "../lib/format";
import {
  formatDays,
  formatPeriod,
  formatTime,
  statusOf,
} from "../lib/opening-hours";
import { m } from "../paraglide/messages";

type Location = LocationModel.publicLocation;

export function PlaceStatus({ place }: { place: Place }) {
  const now = useMinute();
  const status = now && statusOf(place, now);
  const current =
    status &&
    place.exceptions.find(
      ({ endsOn, startsOn }) =>
        startsOn <= status.today && endsOn >= status.today,
    );
  return (
    <p className="min-h-[1.6em]">
      {status ? (
        <>
          <span
            aria-hidden="true"
            className={`mr-2 inline-block size-2 rounded-full align-middle ${status.open ? "bg-emerald-400" : "bg-ash"}`}
          />
          {status.text}
          {current?.label ? ` · ${current.label}` : ""}
        </>
      ) : null}
    </p>
  );
}

export function OpeningHours({ locations }: { locations: Location[] }) {
  return locations.length ? (
    <section
      aria-labelledby="hours-title"
      className="border-ash/20 mb-6 grid gap-6 border-b pb-8"
    >
      <h2 className="text-label text-pebble uppercase" id="hours-title">
        {m.common_hours_title()}
      </h2>
      <ul className="grid gap-x-12 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
        {locations.map((location) => (
          <li key={location.id}>
            <PlaceHours location={location} />
          </li>
        ))}
      </ul>
    </section>
  ) : null;
}

const Ranges = ({ ranges }: { ranges: LocationModel.range[] }) =>
  ranges.length
    ? ranges.map(({ opens, closes }, index) => (
        <Fragment key={opens}>
          {index ? ", " : ""}
          <span className="whitespace-nowrap">
            {formatTime(opens)} – {formatTime(closes)}
          </span>
        </Fragment>
      ))
    : m.common_hours_closed();

export function Week({ place: { exceptions, hours } }: { place: Place }) {
  const now = useMinute();
  const today = now && localNow(hours.timeZone, now).date;
  const coming = exceptions.filter(({ endsOn }) => !today || endsOn >= today);
  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 tabular-nums">
        {weekLines(hours.week).map(({ from, ranges, to }) => (
          <div className="contents" key={from}>
            <dt className="first-letter:uppercase">{formatDays(from, to)}</dt>
            <dd className="opacity-80">
              <Ranges ranges={ranges} />
            </dd>
          </div>
        ))}
      </dl>
      {coming.length ? (
        <div className="grid gap-2">
          <h4 className="opacity-80">{m.common_hours_special()}</h4>
          <dl className="grid gap-2 tabular-nums">
            {coming.map((exception) => (
              <div key={exception.id}>
                <dt>{formatPeriod(exception)}</dt>
                <dd className="wrap-anywhere opacity-80">
                  <Ranges ranges={exception.ranges} />
                  {exception.label ? ` · ${exception.label}` : ""}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </>
  );
}

function PlaceHours({ location }: { location: Location }) {
  const { address, name, pickup } = location;
  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <h3 className="text-bone font-medium">{name}</h3>
        {address ? (
          <address className="not-italic">
            {address.line1}
            <br />
            {address.line2 ? (
              <>
                {address.line2}
                <br />
              </>
            ) : null}
            {`${address.postalCode} ${address.city}`.trim()},{" "}
            {countryName(address.country)}
          </address>
        ) : null}
        <div className="text-bone">
          <PlaceStatus place={location} />
        </div>
        {pickup ? (
          <p>
            {m.common_pickup_offered({
              delay: formatDelay(pickup.readyMinutes),
            })}
          </p>
        ) : null}
      </div>
      <Week place={location} />
    </div>
  );
}
