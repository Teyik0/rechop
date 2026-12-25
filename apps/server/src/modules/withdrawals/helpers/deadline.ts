import type * as OrderModel from "../../orders/model";
import { SHOP_TIME_ZONE } from "../../orders/model";
import { WITHDRAWAL_DAYS } from "../constants";

const SATURDAY = 6;

const shopDay = (at: Date) =>
  at.toLocaleDateString("en-CA", { timeZone: SHOP_TIME_ZONE });

const lastDay = (delivered: Date) => {
  const day = new Date(shopDay(delivered));
  day.setUTCDate(day.getUTCDate() + WITHDRAWAL_DAYS);
  const weekday = day.getUTCDay();
  if (weekday === SATURDAY || weekday === 0) {
    day.setUTCDate(day.getUTCDate() + (weekday === 0 ? 1 : 2));
  }
  return day.toISOString().slice(0, 10);
};

export const isWithdrawable = ({
  fulfillments,
  status,
}: Pick<OrderModel.orderResult, "fulfillments" | "status">) => {
  if (status !== "PAID") {
    return false;
  }
  const delivered = fulfillments
    .filter((parcel) => parcel.status !== "CANCELLED")
    .map(
      ({ deliveredAt }) => deliveredAt?.getTime() ?? Number.POSITIVE_INFINITY,
    );
  const last = Math.max(...delivered);
  return (
    !Number.isFinite(last) || shopDay(new Date()) <= lastDay(new Date(last))
  );
};
