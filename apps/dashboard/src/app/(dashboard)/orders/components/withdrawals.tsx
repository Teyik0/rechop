import type * as OrderModel from "@rechop/server/modules/orders/model";
import type { withdrawalResult } from "@rechop/server/modules/withdrawals/model";
import { Button } from "@rechop/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { useTransition } from "react";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import {
  formatDateTime,
  formatPrice,
  formatShopDay,
} from "../../../../lib/format";
import { keptOf } from "./order-status";

type Order = OrderModel.orderResult;

const mark = async (id: string, handled: boolean) => {
  const { data, error } = await api.withdrawals({ id }).patch({ handled });
  if (error) {
    toastProblem(error.value);
  }
  return data;
};

const hasLeft = ({ fulfillments }: Order) =>
  fulfillments.some(({ shippedAt }) => shippedAt !== null);

const notesOf = (order: Order, { items, refundBy }: withdrawalResult) =>
  [
    `Refund by ${formatShopDay(refundBy)}, 14 days after you received it.`,
    items
      ? "Only some items: refund them from the payment in your Stripe Dashboard, then mark it as handled."
      : `Refund pays back what is left, ${formatPrice(keptOf(order), order.currency)}${order.shippingAmount ? `, shipping included (${formatPrice(order.shippingAmount, order.currency)}): a withdrawal from the whole order gives it back too.` : "."}`,
    hasLeft(order) &&
      "It already left, at least in part. Unless you offered to collect the goods, you can wait until they are back or the customer proves they sent them, whichever comes first.",
    order.refundedAmount > 0 &&
      `${formatPrice(order.refundedAmount, order.currency)} refunded so far.`,
  ].filter((note) => typeof note === "string");

const outcomeOf = ({ handledAt }: withdrawalResult) =>
  handledAt
    ? `Handled on ${formatShopDay(handledAt)}.`
    : "Closed: nothing is left to refund.";

export function OrderWithdrawals({
  onChange,
  order,
}: {
  onChange: (withdrawal: withdrawalResult) => void;
  order: Order;
}) {
  const [pending, startTransition] = useTransition();
  const set = (id: string, handled: boolean) =>
    startTransition(async () => {
      const data = await mark(id, handled);
      if (data) {
        onChange(data);
      }
    });
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Withdrawal</CardTitle>
        <CardDescription>
          Sent from the store’s public form, with the number and the email of
          this order. You decide whether it applies.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col divide-y">
        {order.withdrawals.map((withdrawal) => {
          const { email, handledAt, id, items, name, open, receivedAt } =
            withdrawal;
          return (
            <section
              className="flex flex-wrap items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
              key={id}
            >
              <div className="flex max-w-[70ch] min-w-0 flex-col gap-2">
                <p className="wrap-anywhere whitespace-pre-line">
                  {items ? `“${items}”` : "The whole order"}
                </p>
                <p className="text-muted-foreground text-xs">
                  {name} · {email} ·{" "}
                  <time
                    dateTime={new Date(receivedAt).toISOString()}
                    suppressHydrationWarning
                  >
                    {formatDateTime(receivedAt)}
                  </time>
                </p>
                {open ? (
                  <ul className="flex flex-col gap-1 text-pretty">
                    {notesOf(order, withdrawal).map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                ) : (
                  <p>{outcomeOf(withdrawal)}</p>
                )}
              </div>
              {open || handledAt ? (
                <Button
                  disabled={pending}
                  onClick={() => set(id, open)}
                  size="sm"
                  variant="outline"
                >
                  {open ? "Mark as Handled" : "Open Again"}
                </Button>
              ) : null}
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
