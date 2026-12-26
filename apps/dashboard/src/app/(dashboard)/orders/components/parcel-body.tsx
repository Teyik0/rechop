import type * as LocationModel from "@rechop/server/modules/locations/model";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Button } from "@rechop/ui/components/button";
import { Input } from "@rechop/ui/components/input";
import { Label } from "@rechop/ui/components/label";
import { Spinner } from "@rechop/ui/components/spinner";
import { CheckIcon, PackageCheckIcon, TruckIcon } from "lucide-react";
import type { MouseEvent } from "react";

import { Copyable } from "../../../../components/copyable";
import { formatDateTime } from "../../../../lib/format";
import type { Refusal } from "./move-parcel";
import { MoveParcel } from "./move-parcel";
import { ParcelItem } from "./parcel-item";

type Order = OrderModel.orderResult;
type Parcel = Order["fulfillments"][number];

const MOVABLE: OrderModel.FulfillmentStatus[] = ["PENDING", "PREPARED"];

const reachedAt = (
  { deliveredAt, preparedAt, shippedAt, status }: Parcel,
  { closedAt, delivery }: Order,
) => {
  if (status === "CANCELLED") {
    return closedAt && (["Cancelled", closedAt] as const);
  }
  if (deliveredAt) {
    return [
      delivery.method === "PICKUP" ? "Picked up" : "Delivered",
      deliveredAt,
    ] as const;
  }
  if (shippedAt) {
    return ["Shipped", shippedAt] as const;
  }
  return preparedAt && (["Ready", preparedAt] as const);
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
  onAdvance: (
    id: string,
    body: OrderModel.fulfillmentStep,
    done: string,
  ) => void;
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
          <span className="text-muted-foreground text-xs">Tracking Number</span>
          <Copyable value={parcel.trackingNumber}>
            <span className="truncate font-mono">{parcel.trackingNumber}</span>
          </Copyable>
        </div>
      ) : null}
      {reached ? (
        <p className="text-muted-foreground text-xs">
          {reached[0]}{" "}
          <time
            dateTime={new Date(reached[1]).toISOString()}
            suppressHydrationWarning
          >
            {formatDateTime(reached[1])}
          </time>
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
          order.delivery.method !== "PICKUP" &&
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
  onAdvance: (body: OrderModel.fulfillmentStep, done: string) => void;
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
            pickup
              ? "is ready. The customer gets an email."
              : "is ready to ship.",
          ),
        )}
      >
        {pending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <CheckIcon data-icon="inline-start" />
        )}
        Mark as Ready
      </Button>
    );
  }
  if (parcel.status === "PREPARED" && pickup) {
    return (
      <Button
        className="self-start"
        disabled={pending}
        onClick={onFirstClick(() =>
          onAdvance({ status: "DELIVERED" }, "picked up."),
        )}
      >
        <PackageCheckIcon data-icon="inline-start" />
        Mark as Picked Up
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
            "shipped. The customer gets an email.",
          );
        }}
      >
        <Label htmlFor={field}>Tracking Number</Label>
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
            title="The carrier’s tracking number"
          />
          <Button disabled={pending} type="submit">
            <TruckIcon data-icon="inline-start" />
            Ship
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
        onAdvance({ status: "DELIVERED" }, "delivered."),
      )}
      variant="outline"
    >
      <PackageCheckIcon data-icon="inline-start" />
      Mark as Delivered
    </Button>
  ) : null;
}
