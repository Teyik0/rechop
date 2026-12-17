import type * as OrderModel from "@rechop/server/modules/orders/model";

const regions = new Intl.DisplayNames(["en"], { type: "region" });
const COUNTRY_CODE = /^[A-Z]{2}$/u;
const countryName = (code: string) =>
  COUNTRY_CODE.test(code) ? regions.of(code) : code;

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
      <br />
      <span className="text-muted-foreground">
        {countryName(address.country)}
      </span>
    </address>
  ) : (
    <span className="text-muted-foreground">No address</span>
  );
}
