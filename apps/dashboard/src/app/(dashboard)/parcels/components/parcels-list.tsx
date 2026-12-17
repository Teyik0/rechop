import type * as LocationModel from "@rechop/server/modules/locations/model";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@rechop/ui/components/empty";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@rechop/ui/components/toggle-group";
import { useInfiniteQuery, useQuery } from "@teyik0/furin/client";
import { Link, useNavigate, useRouter } from "@teyik0/furin/link";
import { useEffect, useRef } from "react";

import { SearchInput, useQueryState } from "../../../../components/filters";
import { LoadMore } from "../../../../components/load-more";
import { LocationFilter } from "../../../../components/location-filter";
import { RowsSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { formatAgo, formatCount } from "../../../../lib/format";
import { isOverdue, ParcelState } from "../../orders/components/order-status";
import { ParcelBody } from "../../orders/components/parcel-body";
import { ShippingAddress } from "../../orders/components/shipping-address";
import { useOrder } from "../../orders/components/use-order";
import { NUMBER_SIGN, SHIPPING } from "../../orders/constants";
import type { Listed, Step } from "../constants";
import {
  ALL_LOCATIONS,
  EMPTY,
  LOCATION_COOKIE,
  PAGE_SIZE,
  pageQuery,
  STEPS,
} from "../constants";

type Location = LocationModel.locationResult;
type Order = OrderModel.orderResult;
type Store = Pick<StoreModel.storeResult, "id" | "name">;

interface ParcelsQuery {
  locationId?: string;
  q?: string;
  shipping?: Step;
}

const toQ = (value: string) =>
  value.trim().replace(NUMBER_SIGN, "") || undefined;

const remember = (locationId: string) =>
  cookieStore.set({
    name: LOCATION_COOKIE,
    value: locationId,
    path: "/",
    sameSite: "lax",
    expires: Date.now() + 31_536_000_000,
  });

export function ParcelsList({
  listed,
  query,
  stale,
  stores,
}: {
  listed: Listed;
  query: ParcelsQuery;
  stale: boolean;
  stores: Store[];
}) {
  const { locationId, q } = listed;
  const [step] = listed.shipping;
  const { isNavigating } = useRouter();
  const outdated = isNavigating || stale;
  const pageAt = (index: number) =>
    api.orders.get.live({ query: pageQuery(listed, index) });
  const countsAt = () =>
    api.orders.facets.get.live({ query: { locationId, q } });
  const { pages, ...infinite } = useInfiniteQuery(pageAt, {
    next: (last) => last.length === PAGE_SIZE,
  });
  const { data: facets } = useQuery(countsAt());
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
    <div className="flex flex-col gap-3">
      <Toolbar facets={facets} query={query} />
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
            <LoadMore
              {...infinite}
              loaded={orders.length}
              total={facets?.shipping[step]}
            />
          ) : (
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>{EMPTY[step]}</EmptyTitle>
                <EmptyDescription>
                  {q
                    ? `No order matches “${q}” at this step.`
                    : "Paid orders appear here when a parcel reaches this step."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </div>
      ) : (
        <RowsSkeleton />
      )}
    </div>
  );
}

function Toolbar({
  facets,
  query,
}: {
  facets: OrderModel.facets | undefined;
  query: ParcelsQuery;
}) {
  const navigate = useNavigate();
  const [current, update] = useQueryState(query, (search) =>
    navigate({ to: "/parcels", search, replace: true }),
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <LocationFilter
        onChange={async (picked) => {
          const locationId = picked ?? ALL_LOCATIONS;
          await remember(locationId);
          update({ locationId });
        }}
        value={
          current.locationId === ALL_LOCATIONS ? undefined : current.locationId
        }
      />
      <ToggleGroup
        aria-label="Step"
        className="bg-muted max-w-full overflow-x-auto p-0.5"
        onValueChange={([value]) => {
          const shipping = STEPS.find((step) => step === value);
          if (shipping) {
            update({ shipping });
          }
        }}
        spacing={0.5}
        value={[current.shipping ?? "PENDING"]}
      >
        {STEPS.map((step) => (
          <ToggleGroupItem
            className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
            key={step}
            value={step}
          >
            {SHIPPING[step]}
            {facets ? (
              <span className="text-muted-foreground text-xs tabular-nums">
                {formatCount(facets.shipping[step])}
              </span>
            ) : null}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <SearchInput
        aria-label="Search orders"
        maxLength={100}
        name="q"
        normalize={toQ}
        onSearch={(q) => update({ q })}
        placeholder="Order number, email or name…"
        value={current.q}
      />
    </div>
  );
}

const shownOf = (order: Order, step: Step, locationId: string | undefined) => {
  if (order.status !== "PAID" || (!locationId && order.shipping !== step)) {
    return [];
  }
  return order.fulfillments.flatMap((parcel, index) =>
    !locationId ||
    (parcel.location?.id === locationId && parcel.status === step)
      ? [{ parcel, place: index + 1 }]
      : [],
  );
};

function OrderParcels({
  initial,
  locationId,
  locations,
  reload,
  step,
  store,
}: {
  initial: Order;
  locationId: string | undefined;
  locations: Location[];
  reload: () => Promise<void>;
  step: Step;
  store: string | undefined;
}) {
  const row = useRef<HTMLLIElement>(null);
  const toFocus = useRef<HTMLElement | null>(null);
  const changed = (next: Order) => {
    const item = row.current;
    if (shownOf(next, step, locationId).length) {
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
  const parcels = shownOf(order, step, locationId);
  if (!parcels.length) {
    return null;
  }
  const late = step !== "SHIPPED" && isOverdue(order.paidAt);

  return (
    <li
      aria-label={`Order #${order.number}`}
      className="focus-visible:bg-primary/5 grid gap-x-6 gap-y-3 px-4 py-4 text-sm outline-none @2xl/main:grid-cols-[6rem_11rem_minmax(0,1fr)]"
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
      </div>
      <ShippingAddress address={order.shippingAddress} />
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
                  <span>{parcel.location?.name}</span>
                ) : null}
                {several && !locationId ? (
                  <ParcelState status={parcel.status} />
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
