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

export type Delivery =
  | {
      pickupLocationId?: undefined;
      shippingAddress: OrderModel.shippingAddress;
    }
  | { pickupLocationId: string; shippingAddress?: undefined };

async function lastAddress(tx: Tx, held: Holder) {
  const [order] = await lastShippedTo(tx, held);
  const address = order?.shippingAddress;
  const country = COUNTRIES.find((code) => code === address?.country);
  return address && country && { ...address, country };
}

export async function deliveryOf(
  tx: Tx,
  held: Holder,
  {
    pickupLocationId,
    shippingAddress,
  }: Pick<OrderModel.checkoutBody, "pickupLocationId" | "shippingAddress">,
): Promise<Delivery | undefined> {
  if (pickupLocationId) {
    return { pickupLocationId };
  }
  const address = shippingAddress ?? (await lastAddress(tx, held));
  return address ? { shippingAddress: address } : undefined;
}

export const deliveryRefusal = (
  tx: Tx,
  storeId: string,
  { pickupLocationId, shippingAddress }: Delivery,
) =>
  shippingAddress
    ? countryRefusal(tx, storeId, shippingAddress)
    : pickupRefusal(tx, storeId, pickupLocationId);

export async function addressRefusal(
  { shippingAddress }: Delivery,
  confirmed = false,
) {
  const verdict =
    shippingAddress && (await addressValidation.check(shippingAddress));
  if (verdict === "FIX") {
    return new AddressNotFound();
  }
  return verdict === "CONFIRM" && !confirmed
    ? new AddressUnconfirmed()
    : undefined;
}

export const destinationOf = ({
  pickupLocationId,
  shippingAddress,
}: Delivery) => ({ country: shippingAddress?.country, pickupLocationId });

export async function lockDelivery(
  tx: Tx,
  storeId: string,
  to: Delivery,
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
    to.pickupLocationId ? "share" : "key share",
  );
  if (to.shippingAddress) {
    const { shippingAddress } = to;
    return {
      pricing,
      pool,
      first: pool[0],
      sent: { delivery: "HOME" as const, shippingAddress },
    };
  }
  const { pickupLocationId } = to;
  const pickup = await pickupAt(tx, pricing.stockPoolId, pickupLocationId);
  return pickup instanceof Error
    ? pickup
    : {
        pricing,
        pool,
        first: pickupLocationId,
        sent: { delivery: "PICKUP" as const, pickup },
      };
}
