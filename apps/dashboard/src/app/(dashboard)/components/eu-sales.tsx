import type * as OrderModel from "@rechop/server/modules/orders/model";
import { TriangleAlertIcon } from "lucide-react";

import { formatPrice } from "../../../lib/format";

export function EuSales({
  alertAt,
  lastYear,
  limit,
  thisYear,
}: OrderModel.euSales) {
  const sold = Math.max(lastYear, thisYear);
  if (sold < alertAt) {
    return null;
  }
  return (
    <section
      aria-label="Sales to other EU countries"
      className="bg-card flex gap-3 rounded-xl border p-4 text-sm"
    >
      <TriangleAlertIcon
        aria-hidden="true"
        className="text-warning mt-0.5 size-4 shrink-0"
      />
      <div className="grid gap-1">
        <h2 className="font-semibold">
          {formatPrice(sold, "EUR")} sold to other EU countries{" "}
          {sold === thisYear ? "this year" : "last year"}
        </h2>
        <p className="text-muted-foreground max-w-prose text-pretty">
          Above {formatPrice(limit, "EUR")} a year without VAT, all these
          countries and all your sales channels together, you owe the VAT of
          each customer’s country, declared at the European one-stop shop (OSS).
          Rechop does not compute it. Ask your accountant, or stop shipping
          there in Settings › Shipping.
        </p>
      </div>
    </section>
  );
}
