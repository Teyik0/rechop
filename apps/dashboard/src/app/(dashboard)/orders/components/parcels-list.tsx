import type * as LocationModel from "@rechop/server/modules/locations/model";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@rechop/ui/components/empty";
import { useInfiniteQuery, useQuery } from "@teyik0/furin/client";
import { Link, useRouter } from "@teyik0/furin/link";
import { useEffect, useRef } from "react";

import { LoadMore } from "../../../../components/load-more";
import { RowsSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { formatAgo } from "../../../../lib/format";
import { useStores } from "../../../../lib/stores";
import type { Step } from "../constants";
import { NOTHING_AT, PAGE_SIZE } from "../constants";
import type { OrdersQuery } from "../query";
import { facetsOf, listOf, pageQuery } from "../query";
import { AlertBadges, isOverdue, ParcelState } from "./order-status";
import { ParcelBody } from "./parcel-body";
import { DeliveredTo } from "./shipping-address";
import { useOrder } from "./use-order";

type Location = LocationModel.locationResult;
type Order = OrderModel.orderResult;

export function ParcelsList({
  filtered,
  query,
  stale,
  step,
  total,
}: {
  filtered: boolean;
  query: OrdersQuery;
  stale: boolean;
  step: Step;
  total: OrderModel.facets["shipping"][Step];
}) {
  const stores = useStores();
  const listed = listOf(query);
  const { inventoryId, locationId } = listed;
  const { isNavigating } = useRouter();
  const outdated = isNavigating || stale;
  const pageAt = (index: number) =>
    api.orders.get.live({ query: pageQuery(listed, index) });
  const countsAt = () => api.orders.facets.get.live({ query: facetsOf(query) });
  const { pages, ...infinite } = useInfiniteQuery(pageAt, {
    next: (last) => last.length === PAGE_SIZE,
  });
  const { data: locations = [] } = useQuery(api.locations.get.live());
  const orders = [
    ...new Map(pages.flat().map((order) => [order.id, order])).values(),
  ];
  const reload = async () => {
    await Promise.all([
      ...pages.map((_, index) => pageAt(index)),
      countsAt(),
      api.locations.get.live(),
    ]);
  };

  return (
    <>
      {pages.length || infinite.error ? (
        <div
          aria-busy={outdated}
          className="flex flex-col gap-3 transition-opacity aria-busy:opacity-60"
          inert={outdated}
        >
          {orders.length ? (
            <ul className="bg-card divide-y overflow-hidden rounded-xl border">
              {orders.map((order) => (
                <OrderParcels
                  initial={order}
                  inventoryId={inventoryId}
                  key={order.id}
                  locationId={locationId}
                  locations={locations}
                  reload={reload}
                  step={step}
                  store={
                    stores.length > 1
                      ? stores.find(({ id }) => id === order.storeId)?.name
                      : undefined
                  }
                />
              ))}
            </ul>
          ) : null}
          {orders.length || infinite.error ? (
            <LoadMore {...infinite} loaded={orders.length} total={total} />
          ) : (
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>
                  {NOTHING_AT[query.delivery === "PICKUP" ? "PICKUP" : step]}
                </EmptyTitle>
                <EmptyDescription>
                  {filtered
                    ? "No order at this step matches the filters."
                    : "Paid orders appear here when a parcel reaches this step."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </div>
      ) : (
        <RowsSkeleton />
      )}
    </>
  );
}

interface Scope {
  inventoryId: string | undefined;
  locationId: string | undefined;
  step: Step;
}

const shownOf = (order: Order, { inventoryId, locationId, step }: Scope) => {
  const whole = !(inventoryId || locationId);
  if (order.status !== "PAID" || (whole && order.shipping !== step)) {
    return [];
  }
  return order.fulfillments.flatMap((parcel, index) =>
    whole ||
    (parcel.status === step &&
      (!locationId || parcel.location.id === locationId))
      ? [{ parcel, place: index + 1 }]
      : [],
  );
};

function OrderParcels({
  initial,
  inventoryId,
  locationId,
  locations,
  reload,
  step,
  store,
}: Scope & {
  initial: Order;
  locations: Location[];
  reload: () => Promise<void>;
  store: string | undefined;
}) {
  const scope = { inventoryId, locationId, step };
  const row = useRef<HTMLLIElement>(null);
  const toFocus = useRef<HTMLElement | null>(null);
  const changed = (next: Order) => {
    const item = row.current;
    if (shownOf(next, scope).length) {
      toFocus.current = item;
      return;
    }
    const neighbour = (item?.nextElementSibling ??
      item?.previousElementSibling) as HTMLElement | null | undefined;
    toFocus.current =
      neighbour?.querySelector<HTMLElement>("input") ?? neighbour ?? null;
  };
  const { advance, order, pending, refused, setOrder } = useOrder(initial, {
    onAdvanced: changed,
    reload,
  });
  useEffect(() => {
    if (document.activeElement === document.body) {
      toFocus.current?.focus();
    }
    toFocus.current = null;
  });
  const several = order.fulfillments.length > 1;
  const parcels = shownOf(order, scope);
  if (!parcels.length) {
    return null;
  }
  const waiting = step === "PREPARED" && order.delivery.method === "PICKUP";
  const missed =
    order.pickupAt && new Date(order.pickupAt).getTime() < Date.now();
  const late =
    step !== "SHIPPED" && !waiting && (missed ?? isOverdue(order.paidAt));

  return (
    <li
      aria-label={`Order #${order.number}`}
      className="focus-visible:bg-primary/5 grid gap-x-6 gap-y-3 px-4 py-4 text-sm outline-none @2xl/main:grid-cols-[8rem_11rem_minmax(0,1fr)]"
      ref={row}
      tabIndex={-1}
    >
      <div>
        <Link
          className="font-mono font-semibold tabular-nums hover:underline"
          params={{ id: order.id }}
          to="/orders/:id"
        >
          #{order.number}
        </Link>
        {store ? <p className="text-xs">{store}</p> : null}
        {order.paidAt ? (
          <p
            className={`text-xs ${late ? "text-warning" : "text-muted-foreground"}`}
          >
            Paid{" "}
            <time
              dateTime={new Date(order.paidAt).toISOString()}
              suppressHydrationWarning
            >
              {formatAgo(order.paidAt)}
            </time>
          </p>
        ) : null}
        <div className="mt-1 flex flex-wrap gap-1 empty:hidden">
          <AlertBadges order={order} />
        </div>
      </div>
      <DeliveredTo order={order} />
      <ul className="flex min-w-0 flex-col gap-5">
        {parcels.map(({ parcel, place }) => (
          <li className="flex flex-col gap-2" key={parcel.id}>
            {several || !locationId ? (
              <p className="text-muted-foreground flex flex-wrap items-center gap-x-3 text-xs">
                {several ? (
                  <span className="text-foreground font-medium">
                    Parcel {place} of {order.fulfillments.length}
                  </span>
                ) : null}
                {!locationId && locations.length > 1 ? (
                  <span>{parcel.location.name}</span>
                ) : null}
                {several && !locationId ? (
                  <ParcelState
                    method={order.delivery.method}
                    status={parcel.status}
                  />
                ) : null}
              </p>
            ) : null}
            <ParcelBody
              locations={locations}
              onAdvance={advance}
              onMoved={(next) => {
                changed(next);
                setOrder(next);
              }}
              onRefused={refused}
              order={order}
              parcel={parcel}
              pending={pending}
            />
          </li>
        ))}
      </ul>
    </li>
  );
}
