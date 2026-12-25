import { addressValidation } from "@rechop/server/lib/address-validation";
import type { Tx } from "@rechop/server/lib/db";

import { lastShippedTo } from "../../customers/helpers/sheet";
import { pickupAt, pickupRefusal } from "../../locations/helpers/pickup";
import { lockSelling } from "../../locations/helpers/queries";
import { COUNTRIES } from "../../stores/constants";
import { countryRefusal, shippedPricing } from "../../stores/helpers/shipping";
import { AddressNotFound, AddressUnconfirmed } from "../errors";
import type * as OrderModel from "../model";
import type { Holder } from "./holds";

async function lastAddress(tx: Tx, held: Holder) {
  const [order] = await lastShippedTo(tx, held);
  const address = order?.shippingAddress;
  const country = COUNTRIES.find((code) => code === address?.country);
  return address && country && { ...address, country };
}

export async function lastDelivery(
  tx: Tx,
  held: Holder,
): Promise<OrderModel.deliveryChoice | undefined> {
  const address = await lastAddress(tx, held);
  return address ? { method: "HOME", address } : undefined;
}

export const deliveryRefusal = (
  tx: Tx,
  storeId: string,
  to: OrderModel.deliveryChoice,
) =>
  to.method === "HOME"
    ? countryRefusal(tx, storeId, to.address)
    : pickupRefusal(tx, storeId, to.locationId);

export async function addressRefusal(
  to: OrderModel.deliveryChoice,
  confirmed = false,
) {
  if (to.method === "PICKUP") {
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

export async function lockDelivery(
  tx: Tx,
  storeId: string,
  to: OrderModel.deliveryChoice,
  also: string[],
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
    return {
      pricing,
      pool,
      first: pool[0],
      sent: { delivery: to.method, shippingAddress: to.address },
    };
  }
  const pickup = await pickupAt(tx, pricing.stockPoolId, to.locationId);
  return pickup instanceof Error
    ? pickup
    : {
        pricing,
        pool,
        first: to.locationId,
        sent: { delivery: to.method, pickup },
      };
}
