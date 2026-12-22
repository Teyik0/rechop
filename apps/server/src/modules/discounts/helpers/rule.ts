import type { Tx } from "@rechop/server/lib/db";
import { eq } from "drizzle-orm";

import { discountTable, discountTargetTable } from "../../../../drizzle/schema";
import type { textEdits } from "../../locales/model";
import { targetTables } from "../constants";
import type * as DiscountModel from "../model";
import { discountColumns } from "./queries";

type Scalar = Date | string | number | boolean | null | undefined;

const targetKey = ({ role = "BUY", ...target }: DiscountModel.target) =>
  [role, ...Object.entries(target).flat()].join(":");

export async function lockRule(tx: Tx, id: string) {
  const [rule] = await tx
    .select({
      ...discountColumns,
      version: discountTable.version,
    })
    .from(discountTable)
    .where(eq(discountTable.id, id))
    .for("no key update");
  if (!rule) {
    return;
  }
  const targets = await tx
    .select({
      role: discountTargetTable.role,
      ...Object.fromEntries(
        targetTables.map(([, key]) => [key, discountTargetTable[key]]),
      ),
    })
    .from(discountTargetTable)
    .where(eq(discountTargetTable.discountId, id));
  return {
    ...rule,
    targetKeys: targets.map(({ role, ...ids }) =>
      targetKey({
        role,
        ...Object.fromEntries(
          Object.entries(ids).filter(([, value]) => value !== null),
        ),
      } as DiscountModel.target),
    ),
  };
}
type LockedRule = NonNullable<Awaited<ReturnType<typeof lockRule>>>;

const plain = (value: Scalar) =>
  value instanceof Date ? value.getTime() : value;

const sameSet = (sent: string[], kept: string[]) =>
  sent.length === kept.length &&
  sent.toSorted().join() === kept.toSorted().join();

const amountKey = ({
  currency,
  value,
  minSubtotal,
}: DiscountModel.offerAmount) =>
  [currency, value ?? null, minSubtotal].join(":");

const sameNames = (
  kept: LockedRule["name"],
  { create = [], update = [], delete: removed = [] }: textEdits = {},
) =>
  !(create.length || removed.length) &&
  update.every(({ locale, name }) => kept?.[locale] === name);

export const sameRule = (
  kept: LockedRule,
  {
    columns,
    amounts = [],
    storeIds = null,
    targets,
    translations,
  }: {
    columns: Record<string, Scalar>;
    amounts?: DiscountModel.offerAmount[];
    storeIds?: string[] | null;
    targets: DiscountModel.target[];
    translations?: textEdits;
  },
) =>
  Object.entries(columns).every(
    ([key, sent]) =>
      plain(sent) === plain(kept[key as keyof LockedRule] as Scalar),
  ) &&
  sameSet(amounts.map(amountKey), kept.amounts.map(amountKey)) &&
  (storeIds === null || kept.storeIds === null
    ? storeIds === kept.storeIds
    : sameSet(storeIds, kept.storeIds)) &&
  sameSet(targets.map(targetKey), kept.targetKeys) &&
  sameNames(kept.name, translations);
