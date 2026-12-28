import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { Badge } from "@rechop/ui/components/badge";
import type { ReactNode } from "react";

import { ACCOUNT_STATUS } from "../../(dashboard)/settings/constants";
import { Panel } from "../../../components/panel";
import {
  formatAgo,
  formatCount,
  formatDate,
  formatUsed,
  label,
} from "../../../lib/format";

export function Fact({
  children,
  term,
}: {
  children: ReactNode;
  term: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm">
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="text-right" suppressHydrationWarning>
        {children}
      </dd>
    </div>
  );
}

export function Payments({
  merchant: {
    customerAccounts,
    firstSaleAt,
    lastSaleAt,
    payment,
    plan,
    products,
    stores,
  },
}: {
  merchant: PlatformModel.merchant;
}) {
  const status = payment && ACCOUNT_STATUS[payment.status];
  return (
    <Panel title="Payments">
      <dl className="divide-y">
        <Fact term="Plan">
          {label(plan)} · {formatCount(stores)}{" "}
          {stores === 1 ? "store" : "stores"}, {formatUsed(products)}{" "}
          {products === 1 ? "product" : "products"}
        </Fact>
        <Fact term="Stripe account">
          {status ? (
            <Badge variant={status.tone}>{status.label()}</Badge>
          ) : (
            "Not opened"
          )}
        </Fact>
        <Fact term="First sale">
          {firstSaleAt ? formatDate(firstSaleAt) : "None yet"}
        </Fact>
        <Fact term="Last sale">
          {lastSaleAt ? formatAgo(lastSaleAt) : "None yet"}
        </Fact>
        <Fact term="Customer accounts">
          {customerAccounts ? formatCount(customerAccounts) : "None yet"}
        </Fact>
      </dl>
    </Panel>
  );
}

export const AssistantToday = ({
  max,
  used,
}: PlatformModel.merchantSheet["assistant"]) => (
  <Panel title="Assistant Today">
    <div className="grid gap-2.5 px-4 py-3.5 text-sm">
      <p>
        <span className="font-semibold tabular-nums">{formatCount(used)}</span>{" "}
        <span className="text-muted-foreground">
          of {formatCount(max)} messages
        </span>
      </p>
      <span
        aria-hidden="true"
        className="bg-muted h-1.5 overflow-hidden rounded-full"
      >
        <span
          className="bg-primary block h-full rounded-full"
          style={{ width: `${Math.min(100, (used / max) * 100)}%` }}
        />
      </span>
    </div>
  </Panel>
);
