import type * as OrderModel from "@rechop/server/modules/orders/model";
import { TriangleAlertIcon } from "lucide-react";

import { formatPrice } from "../../../../lib/format";
import { m } from "../../../../paraglide/messages";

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
      aria-label={m.home_eu()}
      className="bg-card flex gap-3 rounded-xl border p-4 text-sm"
    >
      <TriangleAlertIcon
        aria-hidden="true"
        className="text-warning mt-0.5 size-4 shrink-0"
      />
      <div className="grid gap-1">
        <h2 className="font-semibold">
          {(sold === thisYear ? m.home_eu_this_year : m.home_eu_last_year)({
            amount: formatPrice(sold, "EUR"),
          })}
        </h2>
        <p className="text-muted-foreground max-w-prose text-pretty">
          {m.home_eu_hint({ limit: formatPrice(limit, "EUR") })}
        </p>
      </div>
    </section>
  );
}
