import { addressValidation } from "@rechop/server/lib/address-validation";
import type { Tx } from "@rechop/server/lib/db";
import { overLimit } from "@rechop/server/lib/rate-limit";
import type { HTTPError } from "elysia";

import { RELAY_COUNTRY } from "../../carriers/constants";
import type { RelayShop, Searcher } from "../../carriers/helpers/points";
import { relayTo } from "../../carriers/helpers/points";
import type { CustomerAt } from "../../customers/helpers/sheet";
import { lastShippedTo } from "../../customers/helpers/sheet";
import type { publicSeller } from "../../legal/model";
import { pickupAt, storePickup } from "../../locations/helpers/pickup";
import { lockSelling } from "../../locations/helpers/queries";
import { COUNTRIES } from "../../stores/constants";
import { CountryNotShipped } from "../../stores/errors";
import type { Destination } from "../../stores/helpers/shipping";
import { shippedPricing } from "../../stores/helpers/shipping";
import { AddressNotFound, AddressUnconfirmed } from "../errors";
import type * as OrderModel from "../model";
import type { ShippedPricing } from "./cart";
import { shippingRefusal } from "./cart";
import type { Place } from "./taxes";
import { taxSchemeOf } from "./taxes";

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

type Chosen = OrderModel.deliveryChoice;

const collectedAt = ({
  address: { country, postalCode },
  locationId,
}: OrderModel.orderPickup): Place => ({
  country,
  postalCode,
  pickupId: locationId,
});

type Home = Extract<Chosen, { method: "HOME" }>;

type Checked =
  | Exclude<Chosen, { method: "RELAY" }>
  | { method: "RELAY"; relay: OrderModel.orderRelay };

export const destinationOf = (to: Chosen | Checked): Destination => {
  switch (to.method) {
    case "HOME":
      return { country: to.address.country };
    case "PICKUP":
      return { pickupLocationId: to.locationId };
    default:
      return { country: RELAY_COUNTRY, delivery: to.method };
  }
};

export async function deliveryPlace(
  tx: Tx,
  storeId: string,
  to: Chosen,
  now: Date,
) {
  if (to.method === "PICKUP") {
    const pickup = await storePickup(tx, storeId, to, now);
    return pickup instanceof Error ? pickup : collectedAt(pickup);
  }
  const pricing = await shippedPricing(tx, storeId, destinationOf(to));
  if (pricing instanceof Error) {
    return pricing;
  }
  return (
    shippingRefusal(pricing) ??
    (to.method === "HOME"
      ? to.address
      : { country: RELAY_COUNTRY, postalCode: to.point.near.postalCode })
  );
}

async function addressRefusal({ address }: Home, confirmed: boolean) {
  if (await overLimit("address-check:platform")) {
    return;
  }
  const verdict = await addressValidation.check(address);
  if (verdict === "FIX") {
    return new AddressNotFound();
  }
  return verdict === "CONFIRM" && !confirmed
    ? new AddressUnconfirmed()
    : undefined;
}

export async function checkedDelivery(
  shop: RelayShop & Searcher,
  to: Chosen,
  addressConfirmed = false,
): Promise<Checked | HTTPError> {
  switch (to.method) {
    case "HOME":
      return (await addressRefusal(to, addressConfirmed)) ?? to;
    case "PICKUP":
      return to;
    default: {
      const relay = await relayTo(shop, to.point, to.recipient);
      return relay instanceof Error ? relay : { method: to.method, relay };
    }
  }
}

export async function promisedFor(
  tx: Pick<Tx, "select">,
  {
    country,
    rate,
    stockPoolId,
  }: Pick<ShippedPricing, "country" | "rate" | "stockPoolId">,
  to: Checked,
  now: Date,
) {
  if (to.method !== "PICKUP") {
    return rate ? { maxDays: rate.maxDays } : new CountryNotShipped(country);
  }
  const place = await pickupAt(tx, stockPoolId, to, now);
  return place instanceof Error
    ? place
    : { pickup: { at: to.at, timeZone: place.timeZone } };
}

export async function lockDelivery(
  tx: Tx,
  storeId: string,
  to: Checked,
  seller: Pick<publicSeller, "vatExempt">,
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
  if (to.method !== "PICKUP") {
    const { rate } = pricing;
    if (!rate) {
      return new CountryNotShipped(pricing.country);
    }
    const place = to.method === "HOME" ? to.address : to.relay.address;
    const scheme = await taxSchemeOf(tx, storeId, seller, place);
    return scheme instanceof Error
      ? scheme
      : {
          pricing,
          pool,
          first: pool[0],
          promised: { maxDays: rate.maxDays },
          sent: {
            ...(to.method === "HOME"
              ? { delivery: to.method, shippingAddress: to.address }
              : { delivery: to.method, relay: to.relay }),
            maxDays: rate.maxDays,
            taxScheme: scheme,
          },
        };
  }
  const pickup = await pickupAt(tx, pricing.stockPoolId, to, now);
  if (pickup instanceof Error) {
    return pickup;
  }
  const taxScheme = await taxSchemeOf(tx, storeId, seller, collectedAt(pickup));
  return taxScheme instanceof Error
    ? taxScheme
    : {
        pricing,
        pool,
        first: to.locationId,
        promised: {},
        sent: { delivery: to.method, pickup, pickupAt: to.at, taxScheme },
      };
}
