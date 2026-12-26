import { useLogger } from "@rechop/server/plugins/logger.plugin";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { Value } from "typebox/value";

import type * as CarrierModel from "../modules/carriers/model";
import { WEEKDAYS } from "../modules/locations/constants";
import { env } from "./env";
import { isLiveKey } from "./stripe-key";

export const boxtalTestMode = !isLiveKey(env.STRIPE_SECRET_KEY);

const SERVER = boxtalTestMode
  ? "https://api.boxtal.build"
  : "https://api.boxtal.com";

const SEARCHED = {
  MONDIAL_RELAY: "MONR_NETWORK",
  CHRONOPOST: "CHRP_SHOP_ONLY_NETWORK",
} as const satisfies Record<CarrierModel.relayNetwork, string>;

const NETWORKS = Object.keys(SEARCHED) as CarrierModel.relayNetwork[];

const DAYS = {
  mon: "MONDAY",
  tue: "TUESDAY",
  wed: "WEDNESDAY",
  thu: "THURSDAY",
  fri: "FRIDAY",
  sat: "SATURDAY",
  sun: "SUNDAY",
} as const satisfies Record<(typeof WEEKDAYS)[number], string>;

const FIRST_MINUTE = "00:01";
const LAST_MINUTE = "23:59";

export interface BoxtalKeys {
  accessKey: string;
  secretKey: string;
}

const times = t.Union([
  t.Array(t.Object({ closingTime: t.String(), openingTime: t.String() })),
  t.Null(),
]);
const filled = t.String({ minLength: 1 });

const boxtalPoint = t.Object({
  distanceFromSearchLocation: t.Number(),
  parcelPoint: t.Object({
    code: filled,
    compatibleNetworks: t.Array(t.String()),
    location: t.Object({
      city: filled,
      countryIsoCode: filled,
      position: t.Object({ latitude: t.Number(), longitude: t.Number() }),
      postalCode: filled,
      street: filled,
    }),
    name: filled,
    openingDays: t.Optional(
      t.Union([
        t.Partial(
          t.Object({
            MONDAY: times,
            TUESDAY: times,
            WEDNESDAY: times,
            THURSDAY: times,
            FRIDAY: times,
            SATURDAY: times,
            SUNDAY: times,
          }),
        ),
        t.Null(),
      ]),
    ),
  }),
});
export type BoxtalPoint = UnwrapSchema<typeof boxtalPoint>;
type OpeningDays = NonNullable<BoxtalPoint["parcelPoint"]["openingDays"]>;

function rangesOf(open: OpeningDays[keyof OpeningDays]) {
  const ranges: { closes: string; opens: string }[] = [];
  const sorted = (open ?? [])
    .map(({ openingTime, closingTime }) => ({
      opens: openingTime === FIRST_MINUTE ? "00:00" : openingTime,
      closes: closingTime === LAST_MINUTE ? "24:00" : closingTime,
    }))
    .toSorted((one, other) => one.opens.localeCompare(other.opens));
  for (const { opens, closes } of sorted) {
    const last = ranges.at(-1);
    if (!last || opens > last.closes) {
      ranges.push({ opens, closes });
    } else if (closes > last.closes) {
      last.closes = closes;
    }
  }
  return ranges;
}

const weekOf = (days: OpeningDays | null | undefined) =>
  Object.fromEntries(
    WEEKDAYS.map((day) => [day, rangesOf(days?.[DAYS[day]])]),
  ) as CarrierModel.relayPoint["week"];

function pointOf(
  {
    distanceFromSearchLocation,
    parcelPoint: { code, compatibleNetworks, location, name, openingDays },
  }: BoxtalPoint,
  networks: readonly CarrierModel.relayNetwork[],
): CarrierModel.relayPoint[] {
  const network = networks.find((one) =>
    compatibleNetworks.includes(SEARCHED[one]),
  );
  const { city, countryIsoCode, position, postalCode, street } = location;
  return network
    ? [
        {
          network,
          code,
          name,
          address: { line1: street, postalCode, city, country: countryIsoCode },
          position: {
            latitude: position.latitude,
            longitude: position.longitude,
          },
          distance: Math.round(distanceFromSearchLocation),
          week: weekOf(openingDays),
        },
      ]
    : [];
}

export const boxtal = {
  async points(
    { accessKey, secretKey }: BoxtalKeys,
    near: CarrierModel.relaySearch,
    networks: readonly CarrierModel.relayNetwork[] = NETWORKS,
  ): Promise<CarrierModel.relayPoint[] | "REFUSED" | null> {
    const log = useLogger();
    const query = new URLSearchParams({ countryIsoCode: "FR", ...near });
    for (const network of networks) {
      query.append("searchNetworks", SEARCHED[network]);
    }
    try {
      const response = await fetch(
        `${SERVER}/shipping/v3.2/parcel-point-by-network?${query}`,
        {
          headers: {
            authorization: `Basic ${Buffer.from(`${accessKey}:${secretKey}`).toString("base64")}`,
          },
          signal: AbortSignal.timeout(3000),
        },
      );
      if (!response.ok) {
        log.warn("Boxtal refused", { boxtal: { status: response.status } });
        return response.status === 401 ? "REFUSED" : null;
      }
      const { content } = (await response.json()) as { content: unknown[] };
      const points = content.flatMap((point) =>
        Value.Check(boxtalPoint, point) ? pointOf(point, networks) : [],
      );
      if (points.length < content.length) {
        log.warn("Boxtal sent points Rechop cannot read", {
          boxtal: { skipped: content.length - points.length },
        });
      }
      return points.toSorted((one, other) => one.distance - other.distance);
    } catch (error) {
      log.warn("Boxtal failed", {
        boxtal: {
          error: error instanceof Error ? error.message : String(error),
        },
      });
      return null;
    }
  },
};
