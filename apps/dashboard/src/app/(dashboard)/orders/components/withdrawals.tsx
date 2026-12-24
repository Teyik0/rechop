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
import { useQuery } from "@teyik0/furin/client";
import { useTransition } from "react";
import { toast } from "sonner";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import {
  formatDateTime,
  formatPrice,
  formatShopDay,
} from "../../../../lib/format";
import { PAGE_SIZE } from "../constants";
import { Copyable } from "./copyable";
import { keptOf } from "./order-status";

type Order = OrderModel.orderResult;

const mark = async (id: string, handled: boolean) => {
  const { data, error } = await api.withdrawals({ id }).patch({ handled });
  if (error) {
    toastProblem(error.value);
  }
  return data;
};

function Declaration({ withdrawal }: { withdrawal: withdrawalResult }) {
  return (
    <p className="wrap-anywhere whitespace-pre-line">
      {withdrawal.items ? `“${withdrawal.items}”` : "The whole order"}
    </p>
  );
}

function Received({ at }: { at: Date }) {
  return (
    <time dateTime={new Date(at).toISOString()} suppressHydrationWarning>
      {formatDateTime(at)}
    </time>
  );
}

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
          const { email, handledAt, id, name, open, receivedAt } = withdrawal;
          return (
            <section
              className="flex flex-wrap items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
              key={id}
            >
              <div className="flex max-w-[70ch] min-w-0 flex-col gap-2">
                <Declaration withdrawal={withdrawal} />
                <p className="text-muted-foreground text-xs">
                  {name} · {email} · <Received at={receivedAt} />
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

export const UNMATCHED = { take: PAGE_SIZE };

export function UnmatchedWithdrawals({
  loaded,
}: {
  loaded: withdrawalResult[];
}) {
  const [pending, startTransition] = useTransition();
  const { data: withdrawals = loaded } = useQuery(
    api.withdrawals.get.live({ query: UNMATCHED }),
  );
  const handle = ({ id, orderNumber }: withdrawalResult) =>
    startTransition(async () => {
      if (await mark(id, true)) {
        toast.success(`Withdrawal for order #${orderNumber} handled.`, {
          action: { label: "Undo", onClick: () => mark(id, false) },
        });
      }
    });
  if (!withdrawals.length) {
    return null;
  }
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Withdrawals That Match No Order</CardTitle>
        <CardDescription>
          No paid order has both this number and this email. Search for the
          order by email or name, or write to the customer. Anyone can send this
          form: check before you refund.
          {withdrawals.length === PAGE_SIZE
            ? ` These are the ${PAGE_SIZE} oldest: handle them to see the next ones.`
            : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex max-h-72 flex-col divide-y overflow-y-auto">
        {withdrawals.map((withdrawal) => {
          const { email, id, name, notEmailed, orderNumber, receivedAt } =
            withdrawal;
          return (
            <section
              className="flex flex-wrap items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
              key={id}
            >
              <div className="flex max-w-[70ch] min-w-0 flex-col gap-1">
                <p className="font-medium">
                  <span className="font-mono tabular-nums">#{orderNumber}</span>{" "}
                  · {name}
                </p>
                <Copyable value={email}>
                  <a
                    className="truncate underline decoration-current/30 underline-offset-3 hover:decoration-current"
                    href={`mailto:${email}`}
                  >
                    {email}
                  </a>
                </Copyable>
                <Declaration withdrawal={withdrawal} />
                <p className="text-muted-foreground text-xs">
                  <Received at={receivedAt} /> · if it applies, refund by{" "}
                  {formatShopDay(withdrawal.refundBy)}
                  {notEmailed ? " · receipt not sent, write to them" : ""}
                </p>
              </div>
              <Button
                disabled={pending}
                onClick={() => handle(withdrawal)}
                size="sm"
                variant="outline"
              >
                Mark as Handled
              </Button>
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
