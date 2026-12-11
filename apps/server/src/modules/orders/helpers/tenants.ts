import type { Tx } from "@spice-world/server/lib/db";
import { SNAPSHOT, withTenant } from "@spice-world/server/lib/db";
import { setTenant } from "@spice-world/server/lib/db/tenant";
import type { SQL } from "drizzle-orm";
import { eq } from "drizzle-orm";

import { orderTable } from "../../../../drizzle/schema";
import { NO_TENANT } from "../constants";
import { find, findOptions } from "./queries";

type Config = Parameters<typeof withTenant>[2];

export const withSales = <T>(run: (tx: Tx) => Promise<T>, config?: Config) =>
  withTenant(NO_TENANT, run, config);

export const withOrderTenant = <T>(
  order: SQL,
  run: (tx: Tx) => Promise<T>,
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
    return await run(tx);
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
