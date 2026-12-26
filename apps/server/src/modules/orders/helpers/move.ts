import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import {
  fulfillmentTable,
  inventoryLevelTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
} from "../../../../drizzle/schema";
import { LocationUnknown } from "../../locations/errors";
import { moveLevels } from "../../locations/helpers/levels";
import { lockLocations } from "../../locations/helpers/queries";
import { refreshMoved } from "../../products/helpers/listing";
import { lockStock } from "../../products/helpers/stock";
import {
  FulfillmentAlreadyThere,
  FulfillmentNotFound,
  FulfillmentNotMovable,
  LocationLacksStock,
  MoveVatNotComputed,
  NotInFulfillment,
  OrderNotFound,
  OrderNotPaid,
  PickupNotMovable,
} from "../errors";
import type * as OrderModel from "../model";
import { levelDeltas } from "./parcels";
import { find } from "./queries";
import { leavesTaxed } from "./taxes";

const stockOf = (tx: Pick<Tx, "select">, fulfillmentId: string) =>
  tx
    .select({
      id: orderItemInventoryTable.id,
      inventoryId: orderItemInventoryTable.inventoryId,
      orderItemId: orderItemInventoryTable.orderItemId,
      packId: orderItemTable.parentId,
      quantity: orderItemInventoryTable.quantity,
    })
    .from(orderItemInventoryTable)
    .innerJoin(
      orderItemTable,
      eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
    )
    .where(eq(orderItemInventoryTable.fulfillmentId, fulfillmentId));

function mergeRows(rows: Awaited<ReturnType<typeof stockOf>>) {
  const merged = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const key = row.inventoryId
      ? `${row.orderItemId} ${row.inventoryId}`
      : row.id;
    const quantity = (merged.get(key)?.quantity ?? 0) + row.quantity;
    merged.set(key, { ...row, quantity });
  }
  return [...merged.values()];
}

async function missingAt(
  tx: Pick<Tx, "select">,
  locationId: string,
  needed: ReadonlyMap<string, number>,
) {
  if (!needed.size) {
    return [];
  }
  const stocks = await tx
    .select({
      inventoryId: inventoryTable.id,
      name: inventoryTable.name,
      dimension: inventoryTable.dimension,
      available:
        sql<number>`coalesce(${inventoryLevelTable.onHand} - ${inventoryLevelTable.reserved}, 0)`.mapWith(
          Number,
        ),
    })
    .from(inventoryTable)
    .leftJoin(
      inventoryLevelTable,
      and(
        eq(inventoryLevelTable.inventoryId, inventoryTable.id),
        eq(inventoryLevelTable.locationId, locationId),
      ),
    )
    .where(inArray(inventoryTable.id, [...needed.keys()]))
    .orderBy(asc(inventoryTable.name), asc(inventoryTable.id));
  return stocks.flatMap((stock) => {
    const quantity = needed.get(stock.inventoryId) ?? 0;
    return stock.available < quantity ? [{ ...stock, needed: quantity }] : [];
  });
}

async function lockTarget(
  tx: Tx,
  { taxScheme }: Pick<OrderModel.orderResult, "taxScheme">,
  from: string,
  locationId: string,
) {
  const locations = await lockLocations(tx, [from, locationId]);
  if (!locations.has(locationId)) {
    return new LocationUnknown("locationId", [locationId]);
  }
  return taxScheme === "FRANCHISE" || (await leavesTaxed(tx, locationId))
    ? undefined
    : new MoveVatNotComputed();
}

export async function moveParcel(
  tx: Tx,
  { id, fulfillmentId }: OrderModel.fulfillmentParams,
  { items, locationId }: OrderModel.moveBody,
  organizationId: string,
) {
  await tx
    .select({ id: orderTable.id })
    .from(orderTable)
    .where(eq(orderTable.id, id))
    .for("no key update");
  const order = await find({ id }, tx);
  if (!order) {
    return new OrderNotFound();
  }
  const parcel = order.fulfillments.find((one) => one.id === fulfillmentId);
  if (!parcel) {
    return new FulfillmentNotFound();
  }
  if (order.status !== "PAID") {
    return new OrderNotPaid();
  }
  if (order.delivery.method === "PICKUP") {
    return new PickupNotMovable();
  }
  if (parcel.status !== "PENDING" && parcel.status !== "PREPARED") {
    return new FulfillmentNotMovable(parcel.status);
  }
  const from = parcel.location.id;
  if (from === locationId) {
    return new FulfillmentAlreadyThere();
  }
  const entries = new Set(parcel.items.map(({ orderItemId }) => orderItemId));
  const unknown = items?.filter((item) => !entries.has(item)) ?? [];
  if (unknown.length) {
    return new NotInFulfillment(unknown);
  }
  const held = await stockOf(tx, fulfillmentId);
  const moving = items
    ? held.filter(({ orderItemId, packId }) =>
        items.includes(
          entries.has(orderItemId) ? orderItemId : (packId ?? orderItemId),
        ),
      )
    : held;
  const refused = await lockTarget(tx, order, from, locationId);
  if (refused) {
    return refused;
  }
  const needed = new Map<string, number>();
  for (const { inventoryId, quantity } of moving) {
    if (inventoryId) {
      needed.set(inventoryId, (needed.get(inventoryId) ?? 0) + quantity);
    }
  }
  await lockStock(tx, [...needed.keys()]);
  const missing = await missingAt(tx, locationId, needed);
  if (missing.length) {
    return new LocationLacksStock(missing);
  }

  const [{ alertedAt } = { alertedAt: null }] = await tx
    .select({ alertedAt: fulfillmentTable.alertedAt })
    .from(fulfillmentTable)
    .where(eq(fulfillmentTable.id, fulfillmentId));
  const joined = order.fulfillments.find(
    (one) => one.status === "PENDING" && one.location.id === locationId,
  );
  const left = { id: Bun.randomUUIDv7(), orderId: id, locationId: from };
  const target = { id: Bun.randomUUIDv7(), orderId: id, locationId };
  const staying = held.filter((row) => !moving.includes(row));
  const there = joined ? await stockOf(tx, joined.id) : [];
  await tx
    .delete(fulfillmentTable)
    .where(
      inArray(
        fulfillmentTable.id,
        joined ? [fulfillmentId, joined.id] : [fulfillmentId],
      ),
    );
  await tx.insert(fulfillmentTable).values([
    target,
    ...(staying.length
      ? [
          {
            ...left,
            status: parcel.status,
            preparedAt: parcel.preparedAt,
            createdAt: parcel.createdAt,
            alertedAt,
          },
        ]
      : []),
  ]);
  await tx.insert(orderItemInventoryTable).values([
    ...staying.map(({ packId, ...row }) => ({
      ...row,
      fulfillmentId: left.id,
    })),
    ...mergeRows([...there, ...moving]).map(({ packId, ...row }) => ({
      ...row,
      fulfillmentId: target.id,
    })),
  ]);
  const leaves = parcel.status === "PREPARED" ? "return" : "release";
  return await refreshMoved(
    tx,
    await moveLevels(
      tx,
      moving.flatMap((row) => [
        ...levelDeltas({ ...row, locationId: from }, leaves),
        ...levelDeltas({ ...row, locationId }, "reserve"),
      ]),
    ),
    organizationId,
  );
}
