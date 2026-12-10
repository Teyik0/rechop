import { purgeOnSuccess, tag } from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import type { Mutation } from "@spice-world/server/lib/sync";
import { and, asc, eq } from "drizzle-orm";
import { status } from "elysia";

import { localeTable } from "../../../drizzle/schema";
import { CATALOG, LOCALIZED } from "./constants";
import {
  LocaleCodeTaken,
  LocaleDisabled,
  LocaleIncomplete,
  LocaleInUse,
  LocaleIsDefault,
  LocaleLive,
  LocaleNotFound,
} from "./errors";
import {
  listedColumns,
  lockLocalesForChange,
  untranslated,
} from "./helpers/queries";
import * as LocaleModel from "./model";

export const localeService = {
  async get({ live }: { live: boolean }) {
    return await db
      .select(listedColumns)
      .from(localeTable)
      .where(live ? eq(localeTable.enabled, true) : undefined)
      .orderBy(asc(localeTable.code));
  },

  async post(mutation: Mutation, { code }: LocaleModel.postBody) {
    const created = await catchConstraints(
      [LocaleCodeTaken],
      mutation(async (tx) => {
        const [row] = await tx
          .insert(localeTable)
          .values({ code, searchConfig: LocaleModel.LANGUAGES[code] })
          .returning(listedColumns);
        return status("Created", row as LocaleModel.localeResult);
      }),
    );
    return purgeOnSuccess(created, { stale: [tag.locales] });
  },

  async patch(
    mutation: Mutation,
    {
      code,
      enabled,
      isDefault,
    }: LocaleModel.localeParams & LocaleModel.patchBody,
  ) {
    const unchanged = enabled === undefined && isDefault === undefined;
    const outcome = await mutation(async (tx) => {
      const locked = await lockLocalesForChange(tx);
      const current = locked.find((locale) => locale.code === code);
      if (!current) {
        return new LocaleNotFound();
      }
      if (unchanged) {
        return {
          code,
          enabled: current.enabled,
          isDefault: current.isDefault,
        };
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
        .returning(listedColumns);
      return updated as LocaleModel.localeResult;
    });
    if (unchanged) {
      return outcome;
    }
    return purgeOnSuccess(
      outcome,
      enabled === false
        ? { stale: [tag.locales, ...CATALOG], gone: [tag.locale(code)] }
        : { stale: [tag.locales, ...CATALOG, tag.locale(code)] },
    );
  },

  async delete(mutation: Mutation, { code }: LocaleModel.localeParams) {
    const outcome = await catchConstraints(
      [LocaleInUse],
      mutation(async (tx) => {
        const locked = await lockLocalesForChange(tx);
        const current = locked.find((locale) => locale.code === code);
        if (!current) {
          return new LocaleNotFound();
        }
        if (current.enabled) {
          return new LocaleLive();
        }
        for (const table of LOCALIZED) {
          // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
          await tx.delete(table).where(eq(table.locale, code));
        }
        await tx
          .delete(localeTable)
          .where(
            and(eq(localeTable.code, code), eq(localeTable.enabled, false)),
          );
        return status(200);
      }),
    );
    return purgeOnSuccess(outcome, {
      stale: [tag.locales],
      gone: [tag.locale(code)],
    });
  },
};
