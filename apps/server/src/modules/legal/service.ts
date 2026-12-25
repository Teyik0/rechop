import { purge, tag } from "@rechop/server/lib/cdn";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";

import { VersionConflict } from "../errors";
import type { languageCode } from "../locales/model";
import type { Owner } from "../payments/helpers/account";
import {
  LegalTextLocaleUnknown,
  LegalTextNotFound,
  SellerNotFound,
  SellerOwnerRequired,
} from "./errors";
import { isSame, publicSeller, publicText } from "./helpers/public";
import { addSeller, currentSeller } from "./helpers/seller";
import {
  addVersion,
  currentText,
  currentTexts,
  hasLocale,
  missingTexts,
  readText,
} from "./helpers/texts";
import type * as LegalModel from "./model";

export const legalService = {
  async getSeller(organizationId: string) {
    return (
      (await withTenant(organizationId, currentSeller, SNAPSHOT)) ??
      new SellerNotFound()
    );
  },

  async putSeller(
    { organizationId, role }: Owner,
    body: LegalModel.sellerBody,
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

  async ofStore(
    organizationId: string,
    locale: languageCode,
  ): Promise<LegalModel.legal> {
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

  async listTexts(organizationId: string): Promise<LegalModel.listResult> {
    return await withTenant(
      organizationId,
      async (tx) => ({
        texts: await currentTexts(tx),
        missing: await missingTexts(tx),
      }),
      SNAPSHOT,
    );
  },

  async getText(organizationId: string, id: string) {
    return (
      (await withTenant(organizationId, (tx) => readText(tx, id), SNAPSHOT)) ??
      new LegalTextNotFound()
    );
  },

  async publishText(
    { organizationId, role }: Owner,
    { kind, locale, text: written }: LegalModel.publishBody,
    expectedVersion: number,
  ) {
    if (role !== "owner") {
      return new SellerOwnerRequired();
    }
    const text = written.replaceAll("\r\n", "\n").trim();
    const published = await withTenant(organizationId, async (tx) => {
      if (!(await hasLocale(tx, locale))) {
        return new LegalTextLocaleUnknown(locale);
      }
      const before = await currentText(tx, kind, locale);
      if (before?.version === expectedVersion && before.text === text) {
        return before;
      }
      const added =
        (before?.version ?? 0) === expectedVersion &&
        (await addVersion(tx, { kind, locale, text }, expectedVersion + 1));
      const current = await currentText(tx, kind, locale);
      return added && current
        ? current
        : new VersionConflict(
            "legal text",
            expectedVersion,
            current?.version ?? 0,
          );
    });
    if (!(published instanceof Error)) {
      await purge(organizationId, { stale: [tag.seller(organizationId)] });
    }
    return published;
  },
};
