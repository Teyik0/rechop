import type { UnwrapSchema } from "elysia";

import { t, uuid } from "../shared";
import { MAX_STORES, postalCodePattern } from "../stores/constants";
import { country, emailAddress } from "../stores/model";
import {
  MAX_DAY_RANGES,
  MAX_EXCEPTION_LABEL,
  MAX_EXCEPTIONS,
  MAX_LOCATION_NAME,
  MAX_LOCATIONS,
  MAX_MISSED_PICKUPS,
  MAX_PICKUP_INSTRUCTIONS,
  MAX_READY_MINUTES,
  MIN_READY_MINUTES,
} from "./constants";

const name = t.String({ minLength: 1, maxLength: MAX_LOCATION_NAME });

const addressLine = t.String({
  minLength: 1,
  maxLength: 200,
  error: "Enter 1 to 200 characters.",
});

export const address = t.Refine(
  t.ObjectClosed(
    {
      line1: addressLine,
      line2: t.Optional(addressLine),
      postalCode: t.String({
        maxLength: 16,
        description: "Empty only for a country without postal codes.",
      }),
      city: addressLine,
      country,
    },
    { description: "Where customers find the place, shown to them." },
  ),
  ({ country: at, postalCode }) =>
    new RegExp(postalCodePattern(at), "u").test(postalCode),
  ({ country: at }) => `This postal code is not one of ${at}.`,
);
export type address = UnwrapSchema<typeof address>;

export const range = t.ObjectClosed({
  opens: t.String({
    pattern: "^(?:[01][0-9]|2[0-3]):[0-5][0-9]$",
    error: "Enter a time such as 09:30.",
  }),
  closes: t.String({
    pattern: "^(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00)$",
    error: "Enter a time such as 19:00.",
  }),
});
export type range = UnwrapSchema<typeof range>;

export const inOrder = (times: range[]) =>
  times.every(
    ({ opens, closes }, index) =>
      opens < closes &&
      (index === 0 || (times[index - 1]?.closes ?? "") < opens),
  );

const ranges = t.Refine(
  t.Array(range, {
    maxItems: MAX_DAY_RANGES,
    description:
      'The times it is open, in order, such as [{ opens: "10:00", closes: "13:00" }, { opens: "14:30", closes: "19:00" }]; empty when closed. closes goes up to 24:00: past midnight, the rest belongs to the next day.',
  }),
  inOrder,
  () =>
    "Each range closes after it opens, and starts after the one before it closes.",
);

const isTimeZone = (timeZone: string) => {
  try {
    return Boolean(new Intl.DateTimeFormat("en", { timeZone }));
  } catch {
    return false;
  }
};

export const hours = t.ObjectClosed({
  timeZone: t.Refine(
    t.String({
      pattern: "^[A-Za-z][A-Za-z0-9_+/-]*$",
      maxLength: 64,
      description: "IANA name of the time zone of the place: Europe/Paris.",
    }),
    isTimeZone,
    () => "Use an IANA time zone, such as Europe/Paris.",
  ),
  week: t.ObjectClosed({
    mon: ranges,
    tue: ranges,
    wed: ranges,
    thu: ranges,
    fri: ranges,
    sat: ranges,
    sun: ranges,
  }),
});
export type hours = UnwrapSchema<typeof hours>;

const DATE_ALONE =
  /^\s*\d{1,4}[/\s-]\d{1,2}[/\s-]\d{2,4}(?:[\sT][\d:.+\sAPMZ-]*)?$/u;
export const isWorded = (text: string) => !DATE_ALONE.test(text);
export const WORDED = "Write the note in words: its dates already show.";

const day = t.String({
  format: "date",
  pattern: "^[1-9]",
  error: "Enter a date.",
  description: "Calendar day at the place, YYYY-MM-DD.",
});

const label = t.Nullable(
  t.Refine(
    t.String({ minLength: 1, maxLength: MAX_EXCEPTION_LABEL }),
    isWorded,
    () => WORDED,
  ),
  {
    description:
      "Why, shown to customers as written in every language; null for none.",
  },
);

const period = {
  startsOn: day,
  endsOn: day,
  label,
  ranges,
};

export const exception = t.ObjectClosed({ id: uuid, ...period });
export type exception = UnwrapSchema<typeof exception>;

const exceptions = t.Array(exception, {
  maxItems: MAX_EXCEPTIONS,
  description:
    "The current and coming periods that replace the weekly hours, holidays for example, from startsOn to endsOn, both included, by date. Closed when ranges is empty.",
});

export const pickup = t.ObjectClosed(
  {
    readyMinutes: t.Integer({
      minimum: MIN_READY_MINUTES,
      maximum: MAX_READY_MINUTES,
      error: "Enter a delay from 5 minutes to 30 days.",
      description:
        "How long an order takes to be ready there, in minutes (20, or 2880 for 48 hours). The times customers choose from follow it and the opening hours: under a day, it is counted from the opening, and an order that cannot be ready before closing is ready the next time the location opens, up to two hours after. Later openings of the same day start as long after they open too, so what is collected then is prepared then.",
    }),
    instructions: t.Nullable(
      t.String({
        minLength: 1,
        maxLength: MAX_PICKUP_INSTRUCTIONS,
        error: "Enter 500 characters at most.",
        description:
          "How to collect there, a floor or a doorbell: shown to customers as written in every language.",
      }),
    ),
  },
  {
    description:
      "Customers collect their order there for free (click & collect), in every store that sells from it. Needs an address and hours.",
  },
);
export type pickup = UnwrapSchema<typeof pickup>;

const alertEmail = t.Nullable(emailAddress, {
  description:
    "Where the merchant's own staff learns of each order to prepare there: one email per parcel, once it is paid or moved there, with the pickup time or that it ships, the name of the customer and the items. Null: no email. Customers never see it, and a connected site never receives it.",
});

export const missedPickup = t.ObjectClosed({
  orderId: uuid,
  number: t.Integer(),
  pickupAt: t.Date({ description: "The time told to the customer." }),
  timeZone: t.String({
    description: "The time zone the customer was told that time in.",
  }),
});
export type missedPickup = UnwrapSchema<typeof missedPickup>;

export const locationParams = t.Object({ locationId: uuid });
export type locationParams = UnwrapSchema<typeof locationParams>;

export const locationResult = t.ObjectClosed({
  id: uuid,
  name,
  address: t.Nullable(address),
  hours: t.Nullable(hours, {
    description:
      "The weekly opening hours; null while the location publishes none, and then no store shows it.",
  }),
  pickup: t.Nullable(pickup),
  alertEmail: t.Optional(alertEmail),
  exceptions,
  version: t.Integer({
    description:
      "Changes with every update of the location, but not when its stock moves or when a store changes its own locations: send it back as x-version to update it.",
  }),
  stores: t.Array(uuid, {
    maxItems: MAX_STORES,
    description:
      "The stores that sell what this location holds: change it with stores (update_location), or with the locations of each, which are in order (update_store).",
  }),
  holdsStock: t.Boolean({
    description: "false when the location holds no unit of any stock.",
  }),
  missedPickups: t.Array(missedPickup, {
    maxItems: MAX_MISSED_PICKUPS,
    description:
      "The paid orders customers are still to collect there at a time the location is closed, or stopped order pickup, since they ordered: the 100 soonest. Nothing moves them, since their time was told to the customer: warn the user, who opens at that time, or contacts the customer, or refunds the order.",
  }),
  createdAt: t.Date(),
  updatedAt: t.Date(),
});
export type locationResult = UnwrapSchema<typeof locationResult>;

export const locationList = t.Array(locationResult, {
  maxItems: MAX_LOCATIONS,
});

export const postBody = t.ObjectClosed({ name });
export type postBody = UnwrapSchema<typeof postBody>;

export const newException = t.ObjectClosed({
  ...period,
  label: t.Optional(label),
});
export type newException = UnwrapSchema<typeof newException>;

export const patchBody = t.ObjectClosed({
  name: t.Optional(name),
  address: t.Optional(t.Nullable(address)),
  hours: t.Optional(
    t.Nullable(hours, {
      description:
        "The whole week, replaced at once. Null publishes no hours any more and deletes the exceptions: while customers collect orders there, send pickup null with it.",
    }),
  ),
  pickup: t.Optional(
    t.Nullable(pickup, {
      description:
        "Both fields, replaced at once. Null: customers no longer collect there; orders already placed stay to pick up.",
    }),
  ),
  alertEmail: t.Optional(alertEmail),
  exceptions: t.Optional(
    t.CrudOperations(
      "Exception",
      newException,
      t.Edit({
        startsOn: t.Optional(day),
        endsOn: t.Optional(day),
        label: t.Optional(label),
        ranges: t.Optional(ranges),
      }),
      MAX_EXCEPTIONS,
      "Two exceptions of a location never share a day.",
    ),
  ),
  stores: t.Optional(t.References("Store", MAX_STORES)),
});
export type patchBody = UnwrapSchema<typeof patchBody>;

export const publicLocation = t.ObjectClosed({
  id: uuid,
  name,
  address: t.Nullable(address),
  hours,
  exceptions,
  pickup: t.Nullable(pickup),
});
export type publicLocation = UnwrapSchema<typeof publicLocation>;

export const publicLocations = t.Array(publicLocation, {
  maxItems: MAX_LOCATIONS,
});
