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
