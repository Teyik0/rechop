import type { UnwrapSchema } from "elysia";

import { memberRole, teamInvitation, teamMember } from "../organizations/model";
import * as PaymentModel from "../payments/model";
import { currency } from "../price-lists/model";
import { SKIP_MAX, t, uuid } from "../shared";
import { CONTACT_EMAIL, MAX_EMAIL_LENGTH } from "../stores/constants";
import * as SubscriptionModel from "../subscriptions/model";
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
  plan: SubscriptionModel.plan,
  stores: t.Integer(),
  products: t.Integer({
    description: `Whatever their status, packs included, counted up to ${SKIP_MAX}.`,
  }),
  payment: t.Nullable(PaymentModel.account),
  sales,
  firstSaleAt: t.Nullable(t.Date()),
  lastSaleAt: t.Nullable(t.Date()),
  customerAccounts: t.Integer({
    description:
      "Customers who opened an account on the merchant's sites: a count, never who.",
  }),
});
export type merchant = UnwrapSchema<typeof merchant>;

export const merchantStore = t.ObjectClosed({
  id: uuid,
  name: t.String(),
  hosts: t.ArrayUnbounded(t.String()),
  sales,
});
export type merchantStore = UnwrapSchema<typeof merchantStore>;

const { id, userId, name, email, role, twoFactorEnabled } =
  teamMember.properties;
const admin = t.Boolean({ description: "Belongs to the Rechop team." });
export const merchantMember = t.ObjectClosed({
  id,
  userId,
  name,
  email,
  role,
  twoFactorEnabled,
  admin,
});
export type merchantMember = UnwrapSchema<typeof merchantMember>;

export const merchantInvitation = t.ObjectClosed({
  ...teamInvitation.properties,
  admin,
});

export const merchantSheet = t.ObjectClosed({
  merchant,
  stores: t.ArrayUnbounded(merchantStore),
  members: t.ArrayUnbounded(merchantMember),
  invitations: t.ArrayUnbounded(merchantInvitation),
  assistant: t.ObjectClosed({ used: t.Integer(), max: t.Integer() }),
  stripeUrl: t.Nullable(t.String({ format: "uri" })),
});
export type merchantSheet = UnwrapSchema<typeof merchantSheet>;

export const organization = t.ObjectClosed({
  id: t.String(),
  name: t.String(),
});
export type organization = UnwrapSchema<typeof organization>;

export const user = t.ObjectClosed({
  id: t.String(),
  name: t.String(),
  email: t.String(),
  emailVerified: t.Boolean(),
  twoFactorEnabled: t.Boolean(),
  admin,
  blocked: t.Boolean(),
  organizations: t.ArrayUnbounded(
    t.ObjectClosed({ ...organization.properties, role: memberRole }),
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
    description:
      "Names of the organizations whose other owners, if any, are blocked.",
  }),
  lastOwnerOf: t.ArrayUnbounded(t.String(), {
    description:
      "Ids of the organizations that have no other owner at all: this one can neither leave them nor become a member.",
  }),
  invitations: t.ArrayUnbounded(
    t.ObjectClosed({
      id: t.String(),
      organization,
      role: memberRole,
      expiresAt: t.Date(),
    }),
    { description: "Waiting for this person to accept." },
  ),
  joinable: t.ArrayUnbounded(organization, {
    description:
      "The organizations this person can be invited to: none for the Rechop team or a blocked account.",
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

export const invitationBody = t.ObjectClosed({
  ...reasonBody.properties,
  email: t.String({
    format: "email",
    pattern: CONTACT_EMAIL.source,
    maxLength: MAX_EMAIL_LENGTH,
    error: "Enter an email address, such as lea@example.com.",
  }),
  role: memberRole,
});
export type invitationBody = UnwrapSchema<typeof invitationBody>;

export const roleBody = t.ObjectClosed({
  ...reasonBody.properties,
  role: memberRole,
});
export type roleBody = UnwrapSchema<typeof roleBody>;

const ownersEmailed = t.Boolean({
  description: "False when the email that tells the owners did not leave.",
});

export const invited = t.ObjectClosed({
  id: t.String(),
  emailed: t.Boolean({
    description:
      "False when the invitation did not leave: it waits until it is sent again.",
  }),
  ownersEmailed,
});

export const teamChanged = t.ObjectClosed({ ownersEmailed });

export const cancelledInvitation = t.ObjectClosed({ id: t.String() });

export const twoFactorReset = t.ObjectClosed({
  emailed: t.Boolean({
    description: "False when the email that tells the account did not leave.",
  }),
});

export const changedUser = t.ObjectClosed({ id: t.String() });

export const idParams = t.Object({ id: t.String({ minLength: 1 }) });

export const memberParams = t.Object({
  ...idParams.properties,
  userId: t.String({ minLength: 1 }),
});

export const invitationParams = t.Object({
  ...idParams.properties,
  invitationId: t.String({ minLength: 1 }),
});
