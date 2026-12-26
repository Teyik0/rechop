import { addressValidation } from "@rechop/server/lib/address-validation";
import type { Tx } from "@rechop/server/lib/db";
import { overLimit } from "@rechop/server/lib/rate-limit";

import type { CustomerAt } from "../../customers/helpers/sheet";
import { lastShippedTo } from "../../customers/helpers/sheet";
import { pickupAt, pickupRefusal } from "../../locations/helpers/pickup";
import { lockSelling } from "../../locations/helpers/queries";
import { COUNTRIES } from "../../stores/constants";
import { CountryNotShipped } from "../../stores/errors";
import { countryRefusal, shippedPricing } from "../../stores/helpers/shipping";
import { AddressNotFound, AddressUnconfirmed } from "../errors";
import type * as OrderModel from "../model";
import type { ShippedPricing } from "./cart";

async function lastAddress(tx: Tx, held: CustomerAt) {
  const [order] = await lastShippedTo(tx, held);
  const address = order?.shippingAddress;
  const country = COUNTRIES.find((code) => code === address?.country);
  return address && country && { ...address, country };
}

export async function lastDelivery(
  tx: Tx,
  held: CustomerAt,
): Promise<OrderModel.deliveryChoice | undefined> {
  const address = await lastAddress(tx, held);
  return address ? { method: "HOME", address } : undefined;
}

export const deliveryRefusal = (
  tx: Tx,
  storeId: string,
  to: OrderModel.deliveryChoice,
  now: Date,
) =>
  to.method === "HOME"
    ? countryRefusal(tx, storeId, to.address)
    : pickupRefusal(tx, storeId, to, now);

export async function addressRefusal(
  to: OrderModel.deliveryChoice,
  confirmed = false,
) {
  if (to.method === "PICKUP" || (await overLimit("address-check:platform"))) {
    return;
  }
  const verdict = await addressValidation.check(to.address);
  if (verdict === "FIX") {
    return new AddressNotFound();
  }
  return verdict === "CONFIRM" && !confirmed
    ? new AddressUnconfirmed()
    : undefined;
}

export const destinationOf = (to: OrderModel.deliveryChoice) =>
  to.method === "HOME"
    ? { country: to.address.country }
    : { pickupLocationId: to.locationId };

export async function promisedFor(
  tx: Pick<Tx, "select">,
  { rate, stockPoolId }: Pick<ShippedPricing, "rate" | "stockPoolId">,
  to: OrderModel.deliveryChoice,
  now: Date,
) {
  if (to.method === "HOME") {
    return rate
      ? { maxDays: rate.maxDays }
      : new CountryNotShipped(to.address.country);
  }
  const place = await pickupAt(tx, stockPoolId, to, now);
  return place instanceof Error
    ? place
    : { pickup: { at: to.at, timeZone: place.timeZone } };
}

export async function lockDelivery(
  tx: Tx,
  storeId: string,
  to: OrderModel.deliveryChoice,
  also: string[],
  now: Date,
) {
  const pricing = await shippedPricing(tx, storeId, destinationOf(to), true);
  if (pricing instanceof Error) {
    return pricing;
  }
  const pool = await lockSelling(
    tx,
    pricing.stockPoolId,
    also,
    to.method === "PICKUP" ? "share" : "key share",
  );
  if (to.method === "HOME") {
    const { rate } = pricing;
    return rate
      ? {
          pricing,
          pool,
          first: pool[0],
          promised: { maxDays: rate.maxDays },
          sent: {
            delivery: to.method,
            shippingAddress: to.address,
            maxDays: rate.maxDays,
          },
        }
      : new CountryNotShipped(to.address.country);
  }
  const pickup = await pickupAt(tx, pricing.stockPoolId, to, now);
  return pickup instanceof Error
    ? pickup
    : {
        pricing,
        pool,
        first: to.locationId,
        promised: {},
        sent: { delivery: to.method, pickup, pickupAt: to.at },
      };
}
