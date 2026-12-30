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

import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import {
  formatDateTime,
  formatPrice,
  formatShopDay,
} from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import { hasLeft, keptOf } from "./order-status";

type Order = OrderModel.orderResult;

const mark = async (id: string, handled: boolean) => {
  const { data, error } = await api.withdrawals({ id }).patch({ handled });
  if (error) {
    toastProblem(error.value);
  }
  return data;
};

const linesOf = (order: Order, { items }: withdrawalResult) =>
  items.flatMap(({ orderItemId, quantity }) =>
    order.items.flatMap((line) =>
      line.id === orderItemId ? [{ ...line, withdrawn: quantity }] : [],
    ),
  );

const paidFor = (lines: ReturnType<typeof linesOf>) =>
  lines.reduce(
    (total, { discountAmount, quantity, totalPrice, withdrawn }) =>
      total +
      Math.round(((totalPrice - discountAmount) * withdrawn) / quantity),
    0,
  );

const wholeNote = (order: Order) => {
  const amount = formatPrice(keptOf(order), order.currency);
  return order.shippingAmount
    ? m.orders_withdrawal_whole_shipping({
        amount,
        shipping: formatPrice(order.shippingAmount, order.currency),
      })
    : m.orders_withdrawal_whole({ amount });
};

const notesOf = (order: Order, withdrawal: withdrawalResult) =>
  [
    m.orders_withdrawal_refund_by({
      date: formatShopDay(withdrawal.refundBy),
    }),
    withdrawal.items.length
      ? m.orders_withdrawal_items_paid({
          amount: formatPrice(
            paidFor(linesOf(order, withdrawal)),
            order.currency,
          ),
        })
      : wholeNote(order),
    hasLeft(order) && m.orders_withdrawal_left(),
    order.refundedAmount > 0 &&
      m.orders_withdrawal_refunded({
        amount: formatPrice(order.refundedAmount, order.currency),
      }),
  ].filter((note) => typeof note === "string");

const outcomeOf = ({ handledAt }: withdrawalResult) =>
  handledAt
    ? m.orders_withdrawal_handled({ date: formatShopDay(handledAt) })
    : m.orders_withdrawal_closed();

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
        <CardTitle>{m.orders_withdrawal()}</CardTitle>
        <CardDescription>{m.orders_withdrawal_hint()}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col divide-y">
        {order.withdrawals.map((withdrawal) => {
          const { email, handledAt, id, name, open, receivedAt } = withdrawal;
          const lines = linesOf(order, withdrawal);
          return (
            <section
              className="flex flex-wrap items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
              key={id}
            >
              <div className="flex max-w-[70ch] min-w-0 flex-col gap-2">
                {lines.length ? (
                  <ul className="flex flex-col gap-1 wrap-anywhere">
                    {lines.map(
                      ({
                        children,
                        giftOf,
                        id: line,
                        productName,
                        quantity,
                        variantName,
                        withdrawn,
                      }) => (
                        <li key={line}>
                          {withdrawn} × {productName}
                          {variantName ? ` · ${variantName}` : ""}
                          {giftOf ? ` · ${m.orders_gift()}` : ""}
                          {children.length ? (
                            <span className="text-muted-foreground block text-xs">
                              {m.orders_pack_contents_list({
                                items: children
                                  .map(
                                    (child) =>
                                      `${child.quantity / quantity} × ${child.productName}${child.variantName ? ` · ${child.variantName}` : ""}`,
                                  )
                                  .join(", "),
                              })}
                            </span>
                          ) : null}
                        </li>
                      ),
                    )}
                  </ul>
                ) : (
                  <p>{m.orders_withdrawal_everything()}</p>
                )}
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
                  {open
                    ? m.orders_withdrawal_mark()
                    : m.orders_withdrawal_reopen()}
                </Button>
              ) : null}
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
