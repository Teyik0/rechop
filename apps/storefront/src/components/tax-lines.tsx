import type { shopperOrder } from "@rechop/server/modules/orders/model";
import { Fragment } from "react";

import { formatPrice, formatRate } from "../lib/format";
import { m } from "../paraglide/messages";

export function TaxLines({
  className,
  currency,
  taxes,
  taxScheme,
}: Pick<shopperOrder, "currency" | "taxes"> & {
  className?: string;
  taxScheme: shopperOrder["taxScheme"] | null;
}) {
  if (taxScheme === "EXPORT") {
    return (
      <dd className={`${className} col-span-2 text-left!`}>
        {m.common_vat_export()}
      </dd>
    );
  }
  return taxes.map(({ taxAmount, taxRate }) => (
    <Fragment key={taxRate}>
      <dt className={className}>
        {m.common_vat_included({ rate: formatRate(taxRate) })}
      </dt>
      <dd className={`${className} text-right`}>
        {formatPrice(taxAmount, currency)}
      </dd>
    </Fragment>
  ));
}
