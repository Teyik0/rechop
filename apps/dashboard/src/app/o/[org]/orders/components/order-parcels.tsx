import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { useQuery } from "@teyik0/furin/client";
import { MapPinIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { api } from "../../../../../lib/api";
import { m } from "../../../../../paraglide/messages";
import { ParcelState } from "./order-status";
import { ParcelBody } from "./parcel-body";

export function Parcels({
  order,
  ...actions
}: Omit<ComponentProps<typeof ParcelBody>, "locations" | "parcel">) {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  const several = order.fulfillments.length > 1;
  return (
    <section aria-label={m.orders_parcels()} className="flex flex-col gap-4">
      {order.fulfillments.map((parcel, index) => {
        const title = several
          ? m.orders_parcel_of({
              part: index + 1,
              total: order.fulfillments.length,
            })
          : m.orders_parcel();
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
                    {m.orders_once_paid()}
                  </span>
                ) : (
                  <ParcelState
                    method={order.delivery.method}
                    status={parcel.status}
                  />
                )}
              </CardAction>
            </CardHeader>
            <CardContent>
              <ParcelBody
                {...actions}
                locations={locations}
                order={order}
                parcel={parcel}
              />
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
}
