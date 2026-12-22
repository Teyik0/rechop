import type { UnwrapSchema } from "elysia";

import { t, uuid } from "../shared";
import { postalCodePattern } from "../stores/constants";
import { country } from "../stores/model";
import {
  MAX_DAY_RANGES,
  MAX_EXCEPTION_LABEL,
  MAX_EXCEPTIONS,
  MAX_LOCATION_NAME,
  MAX_LOCATIONS,
  MAX_STOCK_POOLS,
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
  exceptions,
  version: t.Integer({
    description:
      "Changes with every update of the location, but not when its stock moves: send it back as x-version to update it.",
  }),
  pools: t.Array(uuid, {
    maxItems: MAX_STOCK_POOLS,
    description: "The stock pools that sell what this location holds.",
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
        "The whole week, replaced at once. Null publishes no hours any more and deletes the exceptions.",
    }),
  ),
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
});
export type patchBody = UnwrapSchema<typeof patchBody>;

export const publicLocation = t.ObjectClosed({
  id: uuid,
  name,
  address: t.Nullable(address),
  hours,
  exceptions,
});
export type publicLocation = UnwrapSchema<typeof publicLocation>;

export const publicLocations = t.Array(publicLocation, {
  maxItems: MAX_LOCATIONS,
});

export const stockPoolParams = t.Object({ stockPoolId: uuid });
export type stockPoolParams = UnwrapSchema<typeof stockPoolParams>;

const pooled = t.Array(uuid, {
  minItems: 1,
  maxItems: MAX_LOCATIONS,
  uniqueItems: true,
  description:
    "The locations whose stock the pool sells, by priority. An order leaves from the first one that holds all of it. Otherwise checkout aims for few split lines, then few locations: step by step, it takes the locations the order already uses, then the one that fits the most whole lines when they are placed one after the other, priority deciding a tie. Another choice could sometimes fit more, so it does not guarantee the fewest. A line is split when no location still holds it whole once the other lines are served.",
});

export const stockPoolResult = t.ObjectClosed({
  id: uuid,
  name,
  locations: pooled,
  stores: t.ArrayUnbounded(uuid, {
    description: "The stores that sell from this pool.",
  }),
  createdAt: t.Date(),
  updatedAt: t.Date(),
});
export type stockPoolResult = UnwrapSchema<typeof stockPoolResult>;

export const stockPoolList = t.Array(stockPoolResult, {
  maxItems: MAX_STOCK_POOLS,
});

export const poolPostBody = t.ObjectClosed({ name, locations: pooled });
export type poolPostBody = UnwrapSchema<typeof poolPostBody>;

export const poolPatchBody = t.ObjectClosed({
  name: t.Optional(name),
  locations: t.Optional(pooled),
});
export type poolPatchBody = UnwrapSchema<typeof poolPatchBody>;
