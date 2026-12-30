import type * as OrderModel from "@rechop/server/modules/orders/model";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { REFUSALS } from "../../../../../lib/refusals";
import { m } from "../../../../../paraglide/messages";
import type { Refusal } from "./move-parcel";

type Order = OrderModel.orderResult;

const lastChange = ({ fulfillments, updatedAt }: Order) =>
  Math.max(
    ...[updatedAt, ...fulfillments.map((parcel) => parcel.updatedAt)].map(
      (date) => new Date(date).getTime(),
    ),
  );

export type Done = typeof m.orders_done_ready;

const aboutOf = ({ fulfillments, number }: Order, fulfillmentId: string) =>
  ({
    number,
    part: fulfillments.findIndex(({ id }) => id === fulfillmentId) + 1,
    what: fulfillments.length > 1 ? "parcel" : "order",
  }) as const;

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
    const isKnown = value.code !== undefined && value.code in REFUSALS;
    if ((status === 404 || status === 409) && !isKnown) {
      toast.error(m.orders_changed({ number: order.number }));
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
    done: Done,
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
      toast.success(done(aboutOf(data, fulfillmentId)));
    });

  return { advance, order, pending, refused, setOrder, startTransition };
}
