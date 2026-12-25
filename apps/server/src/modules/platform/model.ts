import type { UnwrapSchema } from "elysia";

import { memberRole, teamMember } from "../organizations/model";
import * as PaymentModel from "../payments/model";
import { currency } from "../price-lists/model";
import { t, uuid } from "../shared";
import { MAX_REASON, MERCHANT_STATES, SETUP_STEPS } from "./constants";

export const setupStep = t.UnionEnum(SETUP_STEPS);
export type setupStep = UnwrapSchema<typeof setupStep>;

export const merchantState = t.UnionEnum(MERCHANT_STATES, {
  description:
    "SETTING_UP: a step is missing, so it cannot sell. SELLING: every step is done and an order was paid in the last 30 days. READY: every step is done, without a recent sale.",
});
export type merchantState = UnwrapSchema<typeof merchantState>;

export const sales = t.ArrayUnbounded(
  t.ObjectClosed({
    currency,
    amount: t.Integer({
      description: "Paid, less refunds and lost disputes.",
    }),
    orders: t.Integer(),
    fees: t.Integer({ description: "What Rechop took on these orders." }),
  }),
);
export type sales = UnwrapSchema<typeof sales>;

export const merchant = t.ObjectClosed({
  id: t.String(),
  name: t.String(),
  createdAt: t.Date(),
  owner: t.Nullable(t.ObjectClosed({ name: t.String(), email: t.String() })),
  state: merchantState,
  missing: t.ArrayUnbounded(setupStep),
  stores: t.Integer(),
  payment: t.Nullable(PaymentModel.account),
  sales,
  firstSaleAt: t.Nullable(t.Date()),
  lastSaleAt: t.Nullable(t.Date()),
});
export type merchant = UnwrapSchema<typeof merchant>;

export const merchantStore = t.ObjectClosed({
  id: uuid,
  name: t.String(),
  hosts: t.ArrayUnbounded(t.String()),
  sales,
});
export type merchantStore = UnwrapSchema<typeof merchantStore>;

export const merchantSheet = t.ObjectClosed({
  merchant,
  stores: t.ArrayUnbounded(merchantStore),
  members: t.ArrayUnbounded(
    t.Pick(
      teamMember,
      ["id", "userId", "name", "email", "role", "twoFactorEnabled"],
      { additionalProperties: false },
    ),
  ),
  assistant: t.ObjectClosed({ used: t.Integer(), max: t.Integer() }),
  stripeUrl: t.Nullable(t.String({ format: "uri" })),
});
export type merchantSheet = UnwrapSchema<typeof merchantSheet>;

export const user = t.ObjectClosed({
  id: t.String(),
  name: t.String(),
  email: t.String(),
  emailVerified: t.Boolean(),
  twoFactorEnabled: t.Boolean(),
  admin: t.Boolean({ description: "Belongs to the Rechop team." }),
  blocked: t.Boolean(),
  organizations: t.ArrayUnbounded(
    t.ObjectClosed({ id: t.String(), name: t.String(), role: memberRole }),
  ),
  lastSeenAt: t.Nullable(
    t.Date({
      description:
        "When its latest open session was opened or renewed, or it last used an organization. Renewed once a day at most.",
    }),
  ),
  createdAt: t.Date(),
});
export type user = UnwrapSchema<typeof user>;

export const userSheet = t.ObjectClosed({
  user,
  blockReason: t.Nullable(t.String()),
  fromDashboard: t.Boolean({
    description:
      "Signed up from the dashboard. False too for an account older than this fact.",
  }),
  lastLoginMethod: t.Nullable(t.String()),
  onlyOwnerOf: t.ArrayUnbounded(t.String(), {
    description: "Names of the organizations that have no other owner.",
  }),
});
export type userSheet = UnwrapSchema<typeof userSheet>;

export const reasonBody = t.ObjectClosed({
  reason: t.String({
    pattern: "^[^\\u0000]*[^\\s\\u0000][^\\u0000]*$",
    maxLength: MAX_REASON,
    description: "Why, kept in the logs with who did it.",
    error: `Say why, in up to ${MAX_REASON} characters.`,
  }),
});
export type reasonBody = UnwrapSchema<typeof reasonBody>;

export const twoFactorReset = t.ObjectClosed({
  emailed: t.Boolean({
    description: "False when the email that tells the account did not leave.",
  }),
});

export const changedUser = t.ObjectClosed({ id: t.String() });

export const idParams = t.Object({ id: t.String({ minLength: 1 }) });
