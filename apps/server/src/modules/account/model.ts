import type { UnwrapSchema } from "elysia";

import { t } from "../shared";

export const sessionItem = t.ObjectClosed({
  id: t.String(),
  ipAddress: t.Nullable(t.String()),
  userAgent: t.Nullable(t.String()),
  updatedAt: t.Date(),
});
export type sessionItem = UnwrapSchema<typeof sessionItem>;

export const appItem = t.ObjectClosed({
  clientId: t.String(),
  name: t.Nullable(t.String()),
  scopes: t.ArrayUnbounded(t.String()),
  createdAt: t.Date(),
});
export type appItem = UnwrapSchema<typeof appItem>;

export const exported = t.ObjectClosed({
  exportedAt: t.Date(),
  account: t.ObjectClosed({
    id: t.String(),
    name: t.String(),
    email: t.String(),
    emailVerified: t.Boolean(),
    image: t.Nullable(t.String()),
    twoFactorEnabled: t.Boolean(),
    lastLoginMethod: t.Nullable(t.String()),
    createdAt: t.Date(),
    updatedAt: t.Date(),
  }),
  signInMethods: t.ArrayUnbounded(
    t.ObjectClosed({
      provider: t.String(),
      accountId: t.String(),
      createdAt: t.Date(),
    }),
  ),
  passkeys: t.ArrayUnbounded(
    t.ObjectClosed({
      name: t.Nullable(t.String()),
      createdAt: t.Nullable(t.Date()),
    }),
  ),
  sessions: t.ArrayUnbounded(sessionItem),
  apps: t.ArrayUnbounded(appItem),
  teams: t.ArrayUnbounded(
    t.ObjectClosed({ name: t.String(), role: t.String(), since: t.Date() }),
  ),
  termsAccepted: t.ArrayUnbounded(
    t.ObjectClosed({
      organization: t.String(),
      version: t.Integer(),
      acceptedAt: t.Date(),
    }),
  ),
  invitations: t.ArrayUnbounded(
    t.ObjectClosed({
      name: t.String(),
      role: t.String(),
      status: t.String(),
      createdAt: t.Date(),
    }),
  ),
});
export type exported = UnwrapSchema<typeof exported>;
