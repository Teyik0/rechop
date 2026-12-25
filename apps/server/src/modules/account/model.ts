import type { UnwrapSchema } from "elysia";

import { shopperOrder } from "../orders/model";
import { t, uuid } from "../shared";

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

const exportedCart = t.ObjectClosed({
  storeId: uuid,
  storeName: t.String(),
  discountCode: t.Nullable(t.String()),
  updatedAt: t.Date(),
  items: t.ArrayUnbounded(
    t.ObjectClosed({
      variantId: uuid,
      productName: t.Nullable(t.String()),
      quantity: t.Integer(),
      addedBy: t.Nullable(t.String()),
      createdAt: t.Date(),
      choices: t.ArrayUnbounded(
        t.ObjectClosed({
          variantId: t.Nullable(uuid),
          productName: t.Nullable(t.String()),
          quantity: t.Integer(),
        }),
      ),
    }),
  ),
});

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
  invitations: t.ArrayUnbounded(
    t.ObjectClosed({
      name: t.String(),
      role: t.String(),
      status: t.String(),
      createdAt: t.Date(),
    }),
  ),
  merchants: t.ArrayUnbounded(
    t.ObjectClosed({
      name: t.String(),
      customerSince: t.Date(),
      carts: t.ArrayUnbounded(exportedCart),
      orders: t.ArrayUnbounded(
        t.ObjectClosed({
          ...shopperOrder.properties,
          disputed: t.Boolean(),
          lostAmount: t.Integer(),
          buyer: t.ObjectClosed({ name: t.String(), email: t.String() }),
          withdrawals: t.ArrayUnbounded(
            t.ObjectClosed({
              name: t.String(),
              email: t.String(),
              items: t.ArrayUnbounded(
                t.ObjectClosed({ orderItemId: uuid, quantity: t.Integer() }),
              ),
              receivedAt: t.Date(),
              handledAt: t.Nullable(t.Date()),
            }),
          ),
        }),
      ),
    }),
  ),
});
export type exported = UnwrapSchema<typeof exported>;
