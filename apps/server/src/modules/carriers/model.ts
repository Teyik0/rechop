import type { UnwrapSchema } from "elysia";

import { WEEKDAYS } from "../locations/constants";
import { SECRET_DATA, t } from "../shared";
import { postalCodePattern } from "../stores/constants";
import {
  CARRIER_ACCOUNT_STATUSES,
  FRENCH_MOBILE,
  RELAY_COUNTRY,
  RELAY_NETWORKS,
} from "./constants";

export const carrierAccount = t.ObjectClosed({
  status: t.UnionEnum(CARRIER_ACCOUNT_STATUSES, {
    description:
      "ACTIVE: stores with a relay price deliver to relay points. REFUSED: Boxtal no longer accepts the keys, so the choice is hidden from customers until an owner connects the account again.",
  }),
  testMode: t.Boolean({
    description:
      "true while Rechop talks to the test server of Boxtal, whose keys are not those of the real one.",
  }),
});
export type carrierAccount = UnwrapSchema<typeof carrierAccount>;

const apiKey = t.String({
  pattern: "^\\S+$",
  maxLength: 200,
  error: "Paste the key as Boxtal shows it, without a space.",
});

export const putBody = t.ObjectClosed(
  { accessKey: apiKey, secretKey: apiKey },
  SECRET_DATA,
);
export type putBody = UnwrapSchema<typeof putBody>;

export const relayNetwork = t.UnionEnum(RELAY_NETWORKS);
export type relayNetwork = UnwrapSchema<typeof relayNetwork>;

const searchLine = t.String({ pattern: "\\S", maxLength: 200 });

export const relaySearch = t.ObjectClosed(
  {
    postalCode: t.String({
      pattern: postalCodePattern(RELAY_COUNTRY),
      error: "Enter the five digits of a French postal code.",
    }),
    city: t.Optional(searchLine),
    street: t.Optional(searchLine),
  },
  { description: "Where to look for relay points, in France." },
);
export type relaySearch = UnwrapSchema<typeof relaySearch>;

export const relayBody = t.ObjectClosed({ near: relaySearch });
export type relayBody = UnwrapSchema<typeof relayBody>;

const place = {
  network: relayNetwork,
  code: t.String({
    description: "The code of the point, unique in its network.",
  }),
  name: t.String(),
  address: t.ObjectClosed({
    line1: t.String(),
    postalCode: t.String(),
    city: t.String(),
    country: t.String(),
  }),
  position: t.ObjectClosed({ latitude: t.Number(), longitude: t.Number() }),
};

const ranges = t.ArrayUnbounded(
  t.ObjectClosed({ opens: t.String(), closes: t.String() }),
);
const week = t.ObjectClosed(
  Object.fromEntries(WEEKDAYS.map((day) => [day, ranges])) as Record<
    (typeof WEEKDAYS)[number],
    typeof ranges
  >,
  {
    description:
      "Opening hours, local time; a day without a range is closed. 00:00 to 24:00 is open all day, as many lockers are.",
  },
);

export const relayPoint = t.ObjectClosed({
  ...place,
  distance: t.Integer({ description: "Metres from the place searched." }),
  week,
});
export type relayPoint = UnwrapSchema<typeof relayPoint>;

export const relayPoints = t.ArrayUnbounded(relayPoint, {
  description:
    "The nearest first. Empty when nothing is near, or the postal code does not exist.",
});

export const recipient = t.ObjectClosed(
  {
    firstName: t.String({ pattern: "\\S", maxLength: 50 }),
    lastName: t.String({ pattern: "\\S", maxLength: 50 }),
    phone: t.String({
      pattern: FRENCH_MOBILE,
      maxLength: 25,
      error: "Enter a French mobile number, such as 06 12 34 56 78.",
      description:
        "A French mobile number: the carrier texts it when the parcel arrives.",
    }),
  },
  {
    description:
      "Who collects the parcel, on proof of identity: the carrier requires all three.",
  },
);
export type recipient = UnwrapSchema<typeof recipient>;

export const relayChoice = t.ObjectClosed(
  {
    network: relayNetwork,
    code: t.String({
      pattern: "^[A-Za-z0-9_-]+$",
      maxLength: 40,
      description: "The code of the point, from the search.",
    }),
    near: t.ObjectClosed(relaySearch.properties, {
      description:
        "The search that listed the point, unchanged: Rechop repeats it to check that the point is still open.",
    }),
  },
  { description: "One of the relay points of the store's search." },
);
export type relayChoice = UnwrapSchema<typeof relayChoice>;

export const relayPlace = t.ObjectClosed(place);
export type relayPlace = UnwrapSchema<typeof relayPlace>;
