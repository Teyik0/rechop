import { MAX_MISSED_PICKUPS } from "@rechop/server/modules/locations/constants";
import type * as LocationModel from "@rechop/server/modules/locations/model";

import { Link } from "../../../../../../components/link";
import { formatPickup, plural } from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";

type Missed = Pick<LocationModel.locationResult, "missedPickups">;

export const missedCount = ({ missedPickups: { length } }: Missed) =>
  plural({ count: length, more: length === MAX_MISSED_PICKUPS });

export function MissedPickups({ missedPickups }: Missed) {
  return missedPickups.length ? (
    <section
      aria-labelledby="missed-pickups"
      className="border-warning/40 bg-warning/10 grid gap-2 rounded-xl border px-4 py-3 text-sm"
    >
      <h2 className="font-medium" id="missed-pickups">
        {m.locations_missed_title(missedCount({ missedPickups }))}
      </h2>
      <p className="text-pretty">{m.locations_missed_detail()}</p>
      <ul className="max-h-64 divide-y overflow-y-auto">
        {missedPickups.map(({ number, orderId, pickupAt, timeZone }) => (
          <li
            className="flex items-center justify-between gap-4 py-1.5 tabular-nums"
            key={orderId}
          >
            <Link
              className="font-medium underline-offset-4 hover:underline"
              params={{ id: orderId }}
              to="/orders/:id"
            >
              {m.locations_order({ number })}
            </Link>
            <span>{formatPickup(pickupAt, timeZone)}</span>
          </li>
        ))}
      </ul>
    </section>
  ) : null;
}
