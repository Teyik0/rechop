import { boxtal } from "@rechop/server/lib/boxtal";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { seal } from "@rechop/server/lib/seal";

import type { Owner } from "../payments/helpers/account";
import { KEYS_TRIAL } from "./constants";
import {
  CarrierAccountNotFound,
  CarrierAccountOwnerRequired,
  CarrierKeysRefused,
  CarrierUnavailable,
} from "./errors";
import { dropAccount, readAccount, saveKeys } from "./helpers/account";
import type { RelayShop, Searcher } from "./helpers/points";
import { limitRelay, pointsNear } from "./helpers/points";
import type * as CarrierModel from "./model";

export const carrierService = {
  async get(organizationId: string) {
    return (
      (await withTenant(organizationId, readAccount, SNAPSHOT)) ??
      new CarrierAccountNotFound()
    );
  },

  async connect(
    { organizationId, role }: Owner,
    { accessKey, secretKey }: CarrierModel.putBody,
  ) {
    if (role !== "owner") {
      return new CarrierAccountOwnerRequired();
    }
    const tried = await boxtal.points({ accessKey, secretKey }, KEYS_TRIAL);
    if (tried === "REFUSED") {
      return new CarrierKeysRefused();
    }
    if (!tried) {
      return new CarrierUnavailable();
    }
    await withTenant(organizationId, (tx) =>
      saveKeys(tx, { accessKey, secretKey: seal(secretKey, organizationId) }),
    );
    return await this.get(organizationId);
  },

  async disconnect({ organizationId, role }: Owner) {
    if (role !== "owner") {
      return new CarrierAccountOwnerRequired();
    }
    const dropped = await withTenant(organizationId, dropAccount);
    return dropped ? undefined : new CarrierAccountNotFound();
  },

  async search({
    near,
    ip,
    userId,
    ...shop
  }: CarrierModel.relayBody & RelayShop & Searcher) {
    return (
      (await limitRelay("relay:search", {
        ip,
        storeId: shop.storeId,
        userId,
      })) ?? (await pointsNear(shop, near))
    );
  },
};
