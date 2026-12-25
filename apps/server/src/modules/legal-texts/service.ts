import { purge, tag } from "@rechop/server/lib/cdn";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";

import { VersionConflict } from "../errors";
import type { Owner } from "../payments/helpers/account";
import { SellerOwnerRequired } from "../seller/errors";
import { LegalTextLocaleUnknown, LegalTextNotFound } from "./errors";
import {
  addVersion,
  currentText,
  currentTexts,
  hasLocale,
  missingTexts,
  readText,
} from "./helpers/queries";
import type * as LegalTextModel from "./model";

export const legalTextService = {
  async list(organizationId: string): Promise<LegalTextModel.listResult> {
    return await withTenant(
      organizationId,
      async (tx) => ({
        texts: await currentTexts(tx),
        missing: await missingTexts(tx),
      }),
      SNAPSHOT,
    );
  },

  async get(organizationId: string, id: string) {
    return (
      (await withTenant(organizationId, (tx) => readText(tx, id), SNAPSHOT)) ??
      new LegalTextNotFound()
    );
  },

  async publish(
    { organizationId, role }: Owner,
    { kind, locale, text: written }: LegalTextModel.publishBody,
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
