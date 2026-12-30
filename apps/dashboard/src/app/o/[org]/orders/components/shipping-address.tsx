import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Badge } from "@rechop/ui/components/badge";
import { StoreIcon } from "lucide-react";

import {
  countryName,
  customerName,
  formatPickup,
} from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";

function PickupPlace({
  at,
  name,
  pickup,
}: {
  at: Date | null;
  name: string;
  pickup: OrderModel.orderPickup;
}) {
  return (
    <div className="grid content-start justify-items-start gap-1 leading-relaxed">
      <Badge variant="secondary">
        <StoreIcon data-icon="inline-start" />
        {m.orders_pickup()}
      </Badge>
      {at ? (
        <time
          className="font-medium tabular-nums"
          dateTime={new Date(at).toISOString()}
        >
          {formatPickup(at, pickup.timeZone)}
        </time>
      ) : null}
      <span>{pickup.name}</span>
      <span className="text-muted-foreground">
        {m.orders_pickup_for({ name })}
      </span>
    </div>
  );
}

export function DeliveredTo({
  order: { customer, delivery, pickupAt },
}: {
  order: OrderModel.orderResult;
}) {
  return delivery.method === "PICKUP" ? (
    <PickupPlace
      at={pickupAt}
      name={customerName(customer)}
      pickup={delivery}
    />
  ) : (
    <ShippingAddress address={delivery.address} />
  );
}

function ShippingAddress({
  address,
}: {
  address: OrderModel.deliveryAddress | null;
}) {
  return address ? (
    <address className="leading-relaxed not-italic">
      {address.name}
      <br />
      {address.line1}
      {address.line2 ? (
        <>
          <br />
          {address.line2}
        </>
      ) : null}
      <br />
      {address.postalCode} {address.city}
      {address.region ? `, ${address.region}` : null}
      <br />
      <span className="text-muted-foreground">
        {countryName(address.country)}
      </span>
    </address>
  ) : (
    <span className="text-muted-foreground">{m.orders_no_address()}</span>
  );
}
