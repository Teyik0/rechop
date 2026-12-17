import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Button } from "@rechop/ui/components/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { Input } from "@rechop/ui/components/input";
import { Label } from "@rechop/ui/components/label";
import { Spinner } from "@rechop/ui/components/spinner";
import { useQuery } from "@teyik0/furin/client";
import {
  CheckIcon,
  MapPinIcon,
  PackageCheckIcon,
  TruckIcon,
} from "lucide-react";

import { api } from "../../../../lib/api";
import { formatDateTime } from "../../../../lib/format";
import { Copyable } from "./copyable";
import type { Refusal } from "./move-parcel";
import { MoveParcel } from "./move-parcel";
import { ParcelState } from "./order-status";
import { ParcelItem } from "./parcel-item";

type Parcel = OrderModel.orderResult["fulfillments"][number];

const MOVABLE: OrderModel.FulfillmentStatus[] = ["PENDING", "PREPARED"];

const reachedAt = ({ deliveredAt, preparedAt, shippedAt }: Parcel) => {
  if (deliveredAt) {
    return ["Delivered", deliveredAt] as const;
  }
  if (shippedAt) {
    return ["Shipped", shippedAt] as const;
  }
  return preparedAt && (["Ready", preparedAt] as const);
};

export function Parcels({
  onAdvance,
  onMoved,
  onRefused,
  order,
  pending,
}: {
  onAdvance: (
    id: string,
    body: OrderModel.fulfillmentStep,
    done: string,
  ) => void;
  onMoved: (order: OrderModel.orderResult) => void;
  onRefused: (error: Refusal) => void;
  order: OrderModel.orderResult;
  pending: boolean;
}) {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  const several = order.fulfillments.length > 1;
  return (
    <section aria-label="Parcels" className="flex flex-col gap-4">
      {order.fulfillments.map((parcel, index) => {
        const title = several
          ? `Parcel ${index + 1} of ${order.fulfillments.length}`
          : "Parcel";
        const reached = reachedAt(parcel);
        return (
          <Card key={parcel.id} size="sm">
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {title}
                {parcel.location ? (
                  <span className="text-muted-foreground inline-flex items-center gap-1 font-normal">
                    <MapPinIcon aria-hidden="true" className="size-3.5" />
                    {parcel.location.name}
                  </span>
                ) : null}
              </CardTitle>
              <CardAction>
                {order.status === "PENDING" ? (
                  <span className="text-muted-foreground text-sm">
                    Once paid
                  </span>
                ) : (
                  <ParcelState status={parcel.status} />
                )}
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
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
                    Tracking Number
                  </span>
                  <Copyable value={parcel.trackingNumber}>
                    <span className="truncate font-mono">
                      {parcel.trackingNumber}
                    </span>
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
                    onAdvance={(body, done) => onAdvance(parcel.id, body, done)}
                    parcel={parcel}
                    pending={pending}
                  />
                  {locations.length > 1 && MOVABLE.includes(parcel.status) ? (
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
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
}

function NextStep({
  onAdvance,
  parcel,
  pending,
}: {
  onAdvance: (body: OrderModel.fulfillmentStep, done: string) => void;
  parcel: Parcel;
  pending: boolean;
}) {
  if (parcel.status === "PENDING") {
    return (
      <Button
        className="self-start"
        disabled={pending}
        onClick={() => onAdvance({ status: "PREPARED" }, "is ready to ship.")}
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
  if (parcel.status === "PREPARED") {
    const field = `tracking-${parcel.id}`;
    return (
      <form
        className="flex max-w-md flex-1 flex-col gap-2"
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
      onClick={() => onAdvance({ status: "DELIVERED" }, "delivered.")}
      variant="outline"
    >
      <PackageCheckIcon data-icon="inline-start" />
      Mark as Delivered
    </Button>
  ) : null;
}
