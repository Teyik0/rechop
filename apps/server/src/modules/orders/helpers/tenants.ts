import type { Tx } from "@rechop/server/lib/db";
import {
  orderTenant,
  paymentTenant,
  SNAPSHOT,
  withTenant,
} from "@rechop/server/lib/db";

import { find } from "./queries";

type Config = Parameters<typeof withTenant>[2];

const inTenant = async <T>(
  organizationId: string | undefined,
  run: (tx: Tx, organizationId: string) => Promise<T>,
  config?: Config,
) =>
  organizationId
    ? await withTenant(organizationId, (tx) => run(tx, organizationId), config)
    : undefined;

export const withOrderTenant = async <T>(
  orderId: string,
  run: (tx: Tx, organizationId: string) => Promise<T>,
  config?: Config,
) => await inTenant(await orderTenant(orderId), run, config);

export const withPaymentTenant = async <T>(
  paymentIntentId: string,
  run: (tx: Tx, organizationId: string) => Promise<T>,
  config?: Config,
) => await inTenant(await paymentTenant(paymentIntentId), run, config);

export const findOrder = (where: Parameters<typeof find>[0]) =>
  withOrderTenant(where.id, async (tx) => await find(where, tx), SNAPSHOT);
