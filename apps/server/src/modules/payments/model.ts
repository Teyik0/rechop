import type { UnwrapSchema } from "elysia";

import { t } from "../shared";
import { country } from "../stores/model";
import { PAYMENT_ACCOUNT_STATUSES } from "./constants";

export const status = t.UnionEnum(PAYMENT_ACCOUNT_STATUSES, {
  description:
    "ACTIVE: the stores take card payments. ACTION_REQUIRED: Stripe waits for information, by dueBy at the latest. PENDING: Stripe checks it. REJECTED or DISCONNECTED: no payment, until an owner opens another account on Settings > Organization.",
});
export type status = UnwrapSchema<typeof status>;

export const account = t.ObjectClosed({
  status,
  dueBy: t.Nullable(
    t.Date({
      description:
        "When the information Stripe waits for is due, before payments stop.",
    }),
  ),
});
export type account = UnwrapSchema<typeof account>;

export const getQuery = t.ObjectClosed({
  refresh: t.Optional(
    t.Boolean({
      description:
        "Read the account again from Stripe first, instead of the state its last event left.",
    }),
  ),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

export const linkBody = t.ObjectClosed({
  country: t.Optional(country),
});
export type linkBody = UnwrapSchema<typeof linkBody>;

export const link = t.ObjectClosed({
  url: t.String({
    format: "uri",
    description: "A Stripe page, valid for a few minutes, to open once.",
  }),
});
export type link = UnwrapSchema<typeof link>;
