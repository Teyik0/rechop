import { NETWORK_NAMES } from "@rechop/server/modules/carriers/constants";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Badge } from "@rechop/ui/components/badge";
import { MapPinIcon, StoreIcon } from "lucide-react";

import { Copyable } from "../../../../components/copyable";
import {
  countryName,
  customerName,
  formatPickup,
} from "../../../../lib/format";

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
        Pickup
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
      <span className="text-muted-foreground">for {name}</span>
    </div>
  );
}

function RelayPoint({
  relay: { address, code, name, network, recipient },
}: {
  relay: OrderModel.orderRelay;
}) {
  return (
    <div className="grid content-start justify-items-start gap-1 leading-relaxed">
      <Badge variant="secondary">
        <MapPinIcon data-icon="inline-start" />
        {NETWORK_NAMES[network]}
      </Badge>
      {recipient ? (
        <span>
          {recipient.firstName} {recipient.lastName}
          <br />
          {recipient.phone}
        </span>
      ) : null}
      <address className="not-italic">
        {name}
        <br />
        {address.line1}
        <br />
        {address.postalCode} {address.city}
      </address>
      <Copyable value={code}>
        <span className="text-muted-foreground text-xs">
          Point <span className="font-mono">{code}</span>
        </span>
      </Copyable>
    </div>
  );
}

export function DeliveredTo({
  order: { customer, delivery, pickupAt },
}: {
  order: OrderModel.orderResult;
}) {
  switch (delivery.method) {
    case "PICKUP":
      return (
        <PickupPlace
          at={pickupAt}
          name={customerName(customer)}
          pickup={delivery}
        />
      );
    case "RELAY":
      return <RelayPoint relay={delivery} />;
    default:
      return <ShippingAddress address={delivery.address} />;
  }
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
