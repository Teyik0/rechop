import { purge, tag } from "@rechop/server/lib/cdn";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";

import { VersionConflict } from "../errors";
import { currentText } from "../legal-texts/helpers/queries";
import type { languageCode } from "../locales/model";
import type { Owner } from "../payments/helpers/account";
import { SellerNotFound, SellerOwnerRequired } from "./errors";
import { publicSeller, publicText } from "./helpers/public";
import { readSeller, writeSeller } from "./helpers/queries";
import type * as SellerModel from "./model";

export const sellerService = {
  async get(organizationId: string) {
    return (
      (await withTenant(organizationId, readSeller, SNAPSHOT)) ??
      new SellerNotFound()
    );
  },

  async put(
    { organizationId, role }: Owner,
    body: SellerModel.putBody,
    expectedVersion: number,
  ) {
    if (role !== "owner") {
      return new SellerOwnerRequired();
    }
    const seller = await withTenant(organizationId, async (tx) => {
      const written = await writeSeller(tx, body, expectedVersion);
      const current = await readSeller(tx);
      if (!current) {
        return new SellerNotFound();
      }
      return written
        ? current
        : new VersionConflict(
            "legal identity",
            expectedVersion,
            current.version,
          );
    });
    if (!(seller instanceof Error)) {
      await purge(organizationId, { stale: [tag.seller(organizationId)] });
    }
    return seller;
  },

  async legal(
    organizationId: string,
    locale: languageCode,
  ): Promise<SellerModel.legal> {
    const { privacy, seller, terms } = await withTenant(
      organizationId,
      async (tx) => ({
        seller: await readSeller(tx),
        terms: await currentText(tx, "TERMS", locale),
        privacy: await currentText(tx, "PRIVACY", locale),
      }),
      SNAPSHOT,
    );
    return {
      seller: publicSeller(seller),
      terms: publicText(terms),
      privacy: publicText(privacy),
    };
  },
};
