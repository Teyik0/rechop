import type { Tx } from "@spice-world/server/lib/db";
import { SNAPSHOT, withSales, withTenant } from "@spice-world/server/lib/db";
import { NO_TENANT, setTenant } from "@spice-world/server/lib/db/tenant";
import type { SQL } from "drizzle-orm";
import { eq } from "drizzle-orm";

import { orderTable } from "../../../../drizzle/schema";
import { find, findOptions } from "./queries";

type Config = Parameters<typeof withTenant>[2];

export const withOrderTenant = <T>(
  order: SQL,
  run: (tx: Tx, organizationId: string) => Promise<T>,
  config?: Config,
) =>
  withSales(async (tx) => {
    const [found] = await tx
      .select({ organizationId: orderTable.organizationId })
      .from(orderTable)
      .where(order)
      .limit(1);
    if (found) {
      await setTenant(tx, found.organizationId);
    }
    return await run(tx, found?.organizationId ?? NO_TENANT);
  }, config);

export const findOrder = (where: Parameters<typeof find>[0]) =>
  withOrderTenant(
    eq(orderTable.id, where.id),
    async (tx) => await find(where, tx),
    SNAPSHOT,
  );

export async function findOrders(
  orders: { id: string; organizationId: string }[],
) {
  const found = await Promise.all(
    [...Map.groupBy(orders, ({ organizationId }) => organizationId)].map(
      ([organizationId, group]) =>
        withTenant(
          organizationId,
          async (tx) =>
            await tx.query.order.findMany({
              where: { id: { in: group.map(({ id }) => id) } },
              ...findOptions,
            }),
          SNAPSHOT,
        ),
    ),
  );
  const byId = new Map(found.flat().map((order) => [order.id, order]));
  return orders.flatMap(({ id }) => byId.get(id) ?? []);
}
