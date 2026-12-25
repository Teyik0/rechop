import { purge, tag } from "@rechop/server/lib/cdn";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";

import { VersionConflict } from "../errors";
import { currentText } from "../legal-texts/helpers/queries";
import type { languageCode } from "../locales/model";
import type { Owner } from "../payments/helpers/account";
import { SellerNotFound, SellerOwnerRequired } from "./errors";
import { isSame, publicSeller, publicText } from "./helpers/public";
import { addSeller, currentSeller } from "./helpers/queries";
import type * as SellerModel from "./model";

export const sellerService = {
  async get(organizationId: string) {
    return (
      (await withTenant(organizationId, currentSeller, SNAPSHOT)) ??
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
      const before = await currentSeller(tx);
      if (!before && expectedVersion > 0) {
        return new SellerNotFound();
      }
      if (before?.version === expectedVersion && isSame(before, body)) {
        return before;
      }
      const added =
        (before?.version ?? 0) === expectedVersion &&
        (await addSeller(tx, body, expectedVersion + 1));
      const current = await currentSeller(tx);
      return added && current
        ? current
        : new VersionConflict(
            "legal identity",
            expectedVersion,
            current?.version ?? 0,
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
        seller: await currentSeller(tx),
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
