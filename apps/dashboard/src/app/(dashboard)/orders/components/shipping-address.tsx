import type * as OrderModel from "@rechop/server/modules/orders/model";

import { countryName } from "../../../../lib/format";

export function ShippingAddress({
  address,
}: {
  address: OrderModel.orderResult["shippingAddress"];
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
