import { boxtal } from "@rechop/server/lib/boxtal";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { networkOf } from "@rechop/server/lib/network";
import { overLimit } from "@rechop/server/lib/rate-limit";
import { unseal } from "@rechop/server/lib/seal";

import {
  RelayLimitReached,
  RelayNotOffered,
  RelayPointGone,
  RelayUnavailable,
} from "../errors";
import type * as CarrierModel from "../model";
import { refuseKeys } from "./account";
import { carrierKeys, relayPrice } from "./keys";

export interface Searcher {
  ip?: string | null;
  userId?: string | null;
}

export async function limitRelay(
  limit: "relay:checkout" | "relay:search",
  { ip, storeId, userId }: Pick<RelayShop, "storeId"> & Searcher,
) {
  const by = userId ?? (ip && networkOf(ip));
  const over = by && (await overLimit(limit, `${storeId}:${by}`));
  return over ? new RelayLimitReached(over.resetAt) : undefined;
}

export interface RelayShop {
  organizationId: string;
  storeId: string;
}

export async function pointsNear(
  { organizationId, storeId }: RelayShop,
  near: CarrierModel.relaySearch,
  networks?: CarrierModel.relayNetwork[],
) {
  const keys = await withTenant(
    organizationId,
    async (tx) =>
      (await relayPrice(tx, storeId)) === null
        ? undefined
        : await carrierKeys(tx, organizationId),
    SNAPSHOT,
  );
  const secretKey = keys && unseal(keys.secretKey, organizationId);
  if (!secretKey) {
    return new RelayNotOffered();
  }
  const found = await boxtal.points({ ...keys, secretKey }, near, networks);
  if (found === "REFUSED") {
    await withTenant(organizationId, (tx) => refuseKeys(tx, keys));
    return new RelayNotOffered();
  }
  return found ?? new RelayUnavailable();
}

const mobileOf = (phone: string) =>
  `+33${phone.replaceAll(/\D/gu, "").slice(-9)}`;

export async function relayTo(
  { ip, userId, ...shop }: RelayShop & Searcher,
  { network, code, near }: CarrierModel.relayChoice,
  { firstName, lastName, phone }: CarrierModel.recipient,
) {
  const limited = await limitRelay("relay:checkout", {
    ip,
    storeId: shop.storeId,
    userId,
  });
  if (limited) {
    return limited;
  }
  const points = await pointsNear(shop, near, [network]);
  if (points instanceof Error) {
    return points;
  }
  const point = points.find((one) => one.code === code);
  if (!point) {
    return new RelayPointGone();
  }
  const { distance, week, ...place } = point;
  return {
    ...place,
    recipient: {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      phone: mobileOf(phone),
    },
  };
}
