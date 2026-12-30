import { Fragment } from "react";

import { formatPrice, formatRate } from "../lib/format";
import type { Order } from "../lib/types";
import { m } from "../paraglide/messages";

export function TaxLines({
  className,
  currency,
  taxes,
  taxScheme,
}: Pick<Order, "currency" | "taxes"> & {
  className?: string;
  taxScheme: Order["taxScheme"] | null;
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
