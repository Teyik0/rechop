import type * as LocationModel from "@rechop/server/modules/locations/model";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Button } from "@rechop/ui/components/button";
import { FieldLabel } from "@rechop/ui/components/field";
import { Input } from "@rechop/ui/components/input";
import { Spinner } from "@rechop/ui/components/spinner";
import { CheckIcon, PackageCheckIcon, TruckIcon } from "lucide-react";
import type { MouseEvent } from "react";

import { Copyable } from "../../../../../components/copyable";
import { formatDateTime } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import type { Refusal } from "./move-parcel";
import { MoveParcel } from "./move-parcel";
import { ParcelItem } from "./parcel-item";
import { Timed } from "./timed";
import type { Done } from "./use-order";

type Order = OrderModel.orderResult;
type Parcel = Order["fulfillments"][number];

const MOVABLE: OrderModel.FulfillmentStatus[] = ["PENDING", "PREPARED"];

const reachedAt = (
  { deliveredAt, preparedAt, shippedAt, status }: Parcel,
  { closedAt, delivery }: Order,
) => {
  if (status === "CANCELLED") {
    return closedAt && ([m.orders_at_cancelled, closedAt] as const);
  }
  if (deliveredAt) {
    return [
      delivery.method === "PICKUP"
        ? m.orders_at_picked_up
        : m.orders_at_delivered,
      deliveredAt,
    ] as const;
  }
  if (shippedAt) {
    return [m.orders_at_shipped, shippedAt] as const;
  }
  return preparedAt && ([m.orders_at_ready, preparedAt] as const);
};

const onFirstClick = (run: () => void) => (event: MouseEvent) => {
  if (event.detail < 2) {
    run();
  }
};

export function ParcelBody({
  locations,
  onAdvance,
  onMoved,
  onRefused,
  order,
  parcel,
  pending,
}: {
  locations: LocationModel.locationResult[];
  onAdvance: (id: string, body: OrderModel.fulfillmentStep, done: Done) => void;
  onMoved: (order: Order) => void;
  onRefused: (error: Refusal) => void;
  order: Order;
  parcel: Parcel;
  pending: boolean;
}) {
  const reached = reachedAt(parcel, order);
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-1">
        {parcel.items.map((item) => (
          <li key={item.orderItemId}>
            <ParcelItem item={item} />
          </li>
        ))}
      </ul>
      {parcel.trackingNumber ? (
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="text-muted-foreground text-xs">
            {m.orders_tracking()}
          </span>
          <Copyable value={parcel.trackingNumber}>
            <span className="truncate font-mono">{parcel.trackingNumber}</span>
          </Copyable>
        </div>
      ) : null}
      {reached ? (
        <p className="text-muted-foreground text-xs">
          <Timed
            at={reached[1]}
            message={reached[0]}
            when={formatDateTime(reached[1])}
          />
        </p>
      ) : null}
      {order.status === "PAID" ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <NextStep
            onAdvance={(step, done) => onAdvance(parcel.id, step, done)}
            parcel={parcel}
            pending={pending}
            pickup={order.delivery.method === "PICKUP"}
          />
          {locations.length > 1 &&
          order.delivery.method === "HOME" &&
          MOVABLE.includes(parcel.status) ? (
            <MoveParcel
              disabled={pending}
              locations={locations}
              onMoved={onMoved}
              onRefused={onRefused}
              order={order}
              parcel={parcel}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function NextStep({
  onAdvance,
  parcel,
  pending,
  pickup,
}: {
  onAdvance: (body: OrderModel.fulfillmentStep, done: Done) => void;
  parcel: Parcel;
  pending: boolean;
  pickup: boolean;
}) {
  if (parcel.status === "PENDING") {
    return (
      <Button
        className="self-start"
        disabled={pending}
        onClick={onFirstClick(() =>
          onAdvance(
            { status: "PREPARED" },
            pickup ? m.orders_done_ready_pickup : m.orders_done_ready,
          ),
        )}
      >
        {pending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <CheckIcon data-icon="inline-start" />
        )}
        {m.orders_mark_ready()}
      </Button>
    );
  }
  if (parcel.status === "PREPARED" && pickup) {
    return (
      <Button
        className="self-start"
        disabled={pending}
        onClick={onFirstClick(() =>
          onAdvance({ status: "DELIVERED" }, m.orders_done_picked_up),
        )}
      >
        <PackageCheckIcon data-icon="inline-start" />
        {m.orders_mark_picked_up()}
      </Button>
    );
  }
  if (parcel.status === "PREPARED") {
    const field = `tracking-${parcel.id}`;
    return (
      <form
        className="flex max-w-md flex-1 basis-60 flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const trackingNumber = String(
            new FormData(e.currentTarget).get("trackingNumber"),
          ).trim();
          onAdvance(
            { status: "SHIPPED", trackingNumber },
            m.orders_done_shipped,
          );
        }}
      >
        <FieldLabel htmlFor={field} required>
          {m.orders_tracking()}
        </FieldLabel>
        <div className="flex gap-2">
          <Input
            autoComplete="off"
            className="font-mono"
            id={field}
            maxLength={100}
            name="trackingNumber"
            pattern=".*\S.*"
            placeholder="6A12345678901…"
            required
            spellCheck={false}
            title={m.orders_tracking_hint()}
          />
          <Button disabled={pending} type="submit">
            <TruckIcon data-icon="inline-start" />
            {m.orders_ship()}
          </Button>
        </div>
      </form>
    );
  }
  return parcel.status === "SHIPPED" ? (
    <Button
      className="self-start"
      disabled={pending}
      onClick={onFirstClick(() =>
        onAdvance({ status: "DELIVERED" }, m.orders_done_delivered),
      )}
      variant="outline"
    >
      <PackageCheckIcon data-icon="inline-start" />
      {m.orders_mark_delivered()}
    </Button>
  ) : null;
}
