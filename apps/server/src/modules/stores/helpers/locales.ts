import type { Tx } from "@spice-world/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";

import { storeLocaleTable } from "../../../../drizzle/schema";
import { patchProblem } from "../../errors";
import { lockLocales } from "../../locales/helpers/queries";
import type { languageCode } from "../../locales/model";
import {
  DefaultLocaleNotServed,
  StoreLocaleIsDefault,
  StoreLocaleOffline,
} from "../errors";
import type * as StoreModel from "../model";
import { setDefaultLocale } from "./writes";

export const lockLiveLocales = async (tx: Tx) =>
  new Set(
    (await lockLocales(tx)).flatMap(({ code, enabled }) =>
      enabled ? [code] : [],
    ),
  );

export function planLocales({
  current,
  live,
  add = [],
  remove = [],
  defaultLocale,
}: {
  current: StoreModel.servedLocale[];
  live: Set<string>;
  add?: languageCode[];
  remove?: languageCode[];
  defaultLocale?: languageCode;
}) {
  const served = new Set(current.map(({ code }) => code));
  const added = add.filter((code) => !served.has(code));
  const removed = remove.filter((code) => served.has(code));
  const next = new Set(
    [...served, ...added].filter((code) => !removed.includes(code)),
  );
  const previousDefault = current.find(({ isDefault }) => isDefault)?.code;
  const nextDefault = defaultLocale ?? previousDefault;
  const offline = added.filter((code) => !live.has(code));
  const problem = patchProblem([
    ...(offline.length > 0
      ? [new StoreLocaleOffline("locales.add", offline)]
      : []),
    ...(defaultLocale && !next.has(defaultLocale)
      ? [new DefaultLocaleNotServed(defaultLocale)]
      : []),
    ...(nextDefault && removed.includes(nextDefault)
      ? [new StoreLocaleIsDefault()]
      : []),
  ]);
  return { added, removed, previousDefault, nextDefault, problem };
}

export async function writeLocales(
  tx: Tx,
  storeId: string,
  {
    added,
    removed,
    previousDefault,
    nextDefault,
  }: Omit<ReturnType<typeof planLocales>, "problem">,
) {
  if (added.length > 0) {
    await tx
      .insert(storeLocaleTable)
      .values(added.map((locale) => ({ storeId, locale })));
  }
  const defaultChanged = nextDefault !== previousDefault;
  if (defaultChanged && nextDefault) {
    await setDefaultLocale(tx, storeId, nextDefault);
  }
  if (removed.length > 0) {
    await tx
      .delete(storeLocaleTable)
      .where(
        and(
          eq(storeLocaleTable.storeId, storeId),
          inArray(storeLocaleTable.locale, removed),
        ),
      );
  }
  return defaultChanged || added.length + removed.length > 0;
}
