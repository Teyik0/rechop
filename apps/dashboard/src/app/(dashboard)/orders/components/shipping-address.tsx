import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Badge } from "@rechop/ui/components/badge";
import { StoreIcon } from "lucide-react";

import { countryName, customerName } from "../../../../lib/format";

function PickupPlace({
  name,
  pickup,
}: {
  name: string;
  pickup: OrderModel.orderPickup;
}) {
  return (
    <div className="grid content-start justify-items-start gap-1 leading-relaxed">
      <Badge variant="secondary">
        <StoreIcon data-icon="inline-start" />
        Pickup
      </Badge>
      <span>{pickup.name}</span>
      <span className="text-muted-foreground">for {name}</span>
    </div>
  );
}

export function DeliveredTo({
  order: { customer, delivery },
}: {
  order: OrderModel.orderResult;
}) {
  return delivery.method === "PICKUP" ? (
    <PickupPlace name={customerName(customer)} pickup={delivery} />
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
    <span className="text-muted-foreground">No address</span>
  );
}
