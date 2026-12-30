import { catchConstraints, withTenant } from "@rechop/server/lib/db";
import { and, asc, eq } from "drizzle-orm";
import { status } from "elysia";

import { localeTable } from "../../../drizzle/schema";
import { LOCALIZED } from "./constants";
import {
  LocaleCodeTaken,
  LocaleDisabled,
  LocaleIncomplete,
  LocaleInUse,
  LocaleIsDefault,
  LocaleLive,
  LocaleNotFound,
  LocaleServed,
} from "./errors";
import {
  listedColumns,
  lockLocalesForChange,
  untranslated,
} from "./helpers/queries";
import * as LocaleModel from "./model";

export const localeService = {
  async get({ organizationId }: { organizationId: string }) {
    return await withTenant(organizationId, (tx) =>
      tx.select(listedColumns).from(localeTable).orderBy(asc(localeTable.code)),
    );
  },

  async post({
    organizationId,
    code,
  }: LocaleModel.postBody & { organizationId: string }) {
    const created = await catchConstraints(
      [LocaleCodeTaken],
      withTenant(organizationId, (tx) =>
        tx
          .insert(localeTable)
          .values({ code, searchConfig: LocaleModel.LANGUAGES[code] })
          .returning(listedColumns),
      ),
    );
    if (created instanceof Error) {
      return created;
    }
    return status("Created", created[0] as LocaleModel.localeResult);
  },

  async patch({
    organizationId,
    code,
    enabled,
    isDefault,
  }: LocaleModel.localeParams &
    LocaleModel.patchBody & { organizationId: string }) {
    const unchanged = enabled === undefined && isDefault === undefined;
    const outcome = await catchConstraints(
      [LocaleServed],
      withTenant(organizationId, async (tx) => {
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
      }),
    );
    return outcome;
  },

  async delete({
    organizationId,
    code,
  }: LocaleModel.localeParams & { organizationId: string }) {
    return await catchConstraints(
      [LocaleInUse],
      withTenant(organizationId, async (tx) => {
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
          await tx
            .delete(table)
            .where(
              and(
                eq(table.locale, code),
                eq(table.organizationId, organizationId),
              ),
            );
        }
        await tx
          .delete(localeTable)
          .where(
            and(eq(localeTable.code, code), eq(localeTable.enabled, false)),
          );
        return status(200);
      }),
    );
  },
};
