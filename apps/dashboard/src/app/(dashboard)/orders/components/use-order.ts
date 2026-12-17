import type * as OrderModel from "@rechop/server/modules/orders/model";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import type { Refusal } from "./move-parcel";

type Order = OrderModel.orderResult;

const lastChange = ({ fulfillments, updatedAt }: Order) =>
  Math.max(
    ...[updatedAt, ...fulfillments.map((parcel) => parcel.updatedAt)].map(
      (date) => new Date(date).getTime(),
    ),
  );

const aboutOf = ({ fulfillments, number }: Order, fulfillmentId: string) =>
  fulfillments.length > 1
    ? `Parcel ${fulfillments.findIndex(({ id }) => id === fulfillmentId) + 1} of order #${number}`
    : `Order #${number}`;

function useLatestOrder(initial: Order) {
  const [order, setOrder] = useState(initial);
  const [loaded, setLoaded] = useState(initial);
  if (initial !== loaded) {
    setLoaded(initial);
    if (lastChange(initial) >= lastChange(order)) {
      setOrder(initial);
    }
  }
  return [order, setOrder] as const;
}

export function useOrder(
  initial: Order,
  {
    onAdvanced,
    reload,
  }: {
    onAdvanced?: (order: Order) => void;
    reload?: () => Promise<void>;
  } = {},
) {
  const [order, setOrder] = useLatestOrder(initial);
  const [pending, startTransition] = useTransition();

  const refused = ({ status, value }: Refusal) => {
    if (status === 404 || status === 409) {
      toast.error(
        `Order #${order.number} has changed since you opened it. Nothing was done.`,
      );
    } else {
      toastProblem(value);
    }
    startTransition(async () => {
      const [{ data }] = await Promise.all([
        api.orders({ id: order.id }).get(),
        reload?.(),
      ]);
      if (data) {
        setOrder(data);
      }
    });
  };

  const advance = (
    fulfillmentId: string,
    body: OrderModel.fulfillmentStep,
    done: string,
  ) =>
    startTransition(async () => {
      const { data, error } = await api
        .orders({ id: order.id })
        .fulfillments({ fulfillmentId })
        .patch(body);
      if (error) {
        refused(error);
        return;
      }
      onAdvanced?.(data);
      setOrder(data);
      toast.success(`${aboutOf(data, fulfillmentId)} ${done}`);
    });

  return { advance, order, pending, refused, setOrder, startTransition };
}
