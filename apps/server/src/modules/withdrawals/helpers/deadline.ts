import type * as OrderModel from "../../orders/model";
import { SHOP_TIME_ZONE } from "../../orders/model";
import { WITHDRAWAL_DAYS } from "../constants";

const DAY_MS = 86_400_000;
const HOLIDAYS = new Set([
  "01-01",
  "05-01",
  "05-08",
  "07-14",
  "08-15",
  "11-01",
  "11-11",
  "12-25",
]);
const HOLIDAYS_AFTER_EASTER = [1, 39, 50];

const easterOf = (year: number) => {
  const century = Math.floor(year / 100);
  const golden = year % 19;
  const epact =
    (19 * golden +
      century -
      Math.floor(century / 4) -
      Math.floor((8 * century + 13) / 25) +
      15) %
    30;
  const fullMoon =
    epact - (epact > 28 || (epact === 28 && golden > 10) ? 1 : 0);
  const moonDay = new Date(Date.UTC(year, 2, 21 + fullMoon));
  return moonDay.getTime() + (7 - moonDay.getUTCDay()) * DAY_MS;
};

const isClosed = (day: Date) =>
  day.getUTCDay() % 6 === 0 ||
  HOLIDAYS.has(day.toISOString().slice(5, 10)) ||
  HOLIDAYS_AFTER_EASTER.includes(
    (day.getTime() - easterOf(day.getUTCFullYear())) / DAY_MS,
  );

const shopDay = (at: Date) =>
  at.toLocaleDateString("en-CA", { timeZone: SHOP_TIME_ZONE });

const lastDay = (delivered: Date) => {
  const day = new Date(shopDay(delivered));
  day.setUTCDate(day.getUTCDate() + WITHDRAWAL_DAYS);
  while (isClosed(day)) {
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return day.toISOString().slice(0, 10);
};

export const isWithdrawable = ({
  fulfillments,
  items,
  status,
}: Pick<OrderModel.orderResult, "fulfillments" | "items" | "status">) => {
  if (status !== "PAID" || items.every(({ perishable }) => perishable)) {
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
