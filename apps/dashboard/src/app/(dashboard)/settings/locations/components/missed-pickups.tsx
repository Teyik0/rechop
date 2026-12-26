import { MAX_MISSED_PICKUPS } from "@rechop/server/modules/locations/constants";
import type * as LocationModel from "@rechop/server/modules/locations/model";
import { Link } from "@teyik0/furin/link";

import { formatPickup } from "../../../../../lib/format";

type Missed = Pick<LocationModel.locationResult, "missedPickups">;

export const missedCount = ({ missedPickups: { length } }: Missed) =>
  `${length}${length === MAX_MISSED_PICKUPS ? "+" : ""} ${length === 1 ? "order" : "orders"}`;

export function MissedPickups({ missedPickups }: Missed) {
  return missedPickups.length ? (
    <section
      aria-labelledby="missed-pickups"
      className="border-warning/40 bg-warning/10 grid gap-2 rounded-xl border px-4 py-3 text-sm"
    >
      <h2 className="font-medium" id="missed-pickups">
        {missedCount({ missedPickups })} to collect while closed for pickup
      </h2>
      <p className="text-pretty">
        These customers paid and were told these times, so nothing was moved.
        Open then, or contact them from their order.
      </p>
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
              Order #{number}
            </Link>
            <span>{formatPickup(pickupAt, timeZone)}</span>
          </li>
        ))}
      </ul>
    </section>
  ) : null;
}
