import { purgeOnSuccess, tag } from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import { asc, eq } from "drizzle-orm";
import { status } from "elysia";

import { localeTable } from "../../../drizzle/schema";
import { CATALOG } from "./constants";
import {
  LocaleCodeTaken,
  LocaleDisabled,
  LocaleIncomplete,
  LocaleIsDefault,
  LocaleNotFound,
} from "./errors";
import { localeColumns, untranslated } from "./helpers/queries";
import * as LocaleModel from "./model";

export const localeService = {
  async get() {
    return await db
      .select(localeColumns)
      .from(localeTable)
      .orderBy(asc(localeTable.code));
  },

  async post({ code }: LocaleModel.postBody) {
    const created = await catchConstraints(
      [LocaleCodeTaken],
      db
        .insert(localeTable)
        .values({ code, searchConfig: LocaleModel.LANGUAGES[code] })
        .returning(localeColumns),
    );
    if (created instanceof Error) {
      return created;
    }
    return purgeOnSuccess(
      status("Created", created[0] as LocaleModel.localeResult),
      { stale: [tag.locales] },
    );
  },

  async patch({
    code,
    enabled,
    isDefault,
  }: LocaleModel.localeParams & LocaleModel.patchBody) {
    const outcome = await db.transaction(async (tx) => {
      const locked = await tx
        .select(localeColumns)
        .from(localeTable)
        .orderBy(asc(localeTable.code))
        .for("no key update");
      const current = locked.find((locale) => locale.code === code);
      if (!current) {
        return new LocaleNotFound();
      }
      if (enabled === false && current.isDefault) {
        return new LocaleIsDefault();
      }
      if (isDefault && !(enabled ?? current.enabled)) {
        return new LocaleDisabled();
      }
      if (enabled && !current.enabled) {
        const missing = await untranslated(tx, code);
        if (Object.keys(missing).length) {
          return new LocaleIncomplete(missing);
        }
      }
      if (isDefault && !current.isDefault) {
        await tx
          .update(localeTable)
          .set({ isDefault: false })
          .where(eq(localeTable.isDefault, true));
      }
      const [updated] = await tx
        .update(localeTable)
        .set({ enabled, isDefault })
        .where(eq(localeTable.code, code))
        .returning(localeColumns);
      return updated as LocaleModel.localeResult;
    });
    return purgeOnSuccess(
      outcome,
      enabled === false
        ? { stale: [tag.locales, ...CATALOG], gone: [tag.locale(code)] }
        : { stale: [tag.locales, ...CATALOG, tag.locale(code)] },
    );
  },
};
