import type { db, Tx } from "@spice-world/server/lib/db";
import type { AnyColumn } from "drizzle-orm";
import {
  and,
  asc,
  count,
  eq,
  exists,
  inArray,
  lt,
  ne,
  not,
  or,
  sql,
} from "drizzle-orm";

import {
  collectionProductTable,
  discountCodeTable,
  discountTable,
  discountTargetTable,
  orderTable,
  productTable,
  productVariantTable,
  userTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { HOLD_REPLACEABLE_AFTER } from "../../orders/constants";
import {
  DiscountAlreadyUsed,
  DiscountCodeNotFound,
  DiscountExhausted,
} from "../errors";
import type { Offer } from "./engine";
import { liveAt, untargeted, usedBy } from "./queries";

export interface Offers {
  code: Offer | null;
  list: Offer[];
}

interface OfferQuery {
  code?: string;
  releasable?: boolean;
  userId?: string;
  variantIds: string[];
}

const ruleColumns = {
  discountId: discountTable.id,
  name: discountTable.name,
  type: discountTable.type,
  kind: discountTable.kind,
  value: discountTable.value,
  appliesTo: discountTable.appliesTo,
  combinable: discountTable.combinable,
  minSubtotal: discountTable.minSubtotal,
  minQuantity: discountTable.minQuantity,
  getQuantity: discountTable.getQuantity,
  addsGift: discountTable.gift,
};

type Rule = Omit<Offer, "buys" | "gets" | "gift" | "code" | "codeId"> & {
  addsGift: boolean;
};

const replaceable = (userId: string) =>
  and(
    eq(orderTable.userId, userId),
    eq(orderTable.status, "PENDING"),
    lt(orderTable.createdAt, sql`now() - ${HOLD_REPLACEABLE_AFTER}::interval`),
  );

function usedByCustomer(
  tx: Tx | typeof db,
  { userId, releasable }: OfferQuery,
  discountId: AnyColumn,
) {
  if (!userId) {
    return sql<boolean>`false`;
  }
  return sql<boolean>`${discountTable.oncePerCustomer} and ${exists(
    tx
      .select({ id: orderTable.id })
      .from(orderTable)
      .where(
        and(
          eq(orderTable.userId, userId),
          ne(orderTable.status, "CANCELLED"),
          usedBy(discountId),
          releasable ? not(replaceable(userId) ?? sql`false`) : undefined,
        ),
      ),
  )}`;
}

async function lockOffers(tx: Tx | typeof db, { code, userId }: OfferQuery) {
  const locked = await tx
    .select({ id: discountTable.id })
    .from(discountTable)
    .where(
      or(
        and(eq(discountTable.automatic, true), eq(discountTable.active, true)),
        code
          ? inArray(
              discountTable.id,
              tx
                .select({ id: discountCodeTable.discountId })
                .from(discountCodeTable)
                .where(eq(discountCodeTable.code, code)),
            )
          : undefined,
      ),
    )
    .orderBy(asc(discountTable.id))
    .for("share");
  if (code) {
    await tx
      .select({ id: discountCodeTable.id })
      .from(discountCodeTable)
      .where(eq(discountCodeTable.code, code))
      .for("update");
  }
  if (userId) {
    await tx
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .for("no key update");
  }
  return locked.map(({ id }) => id);
}

async function readCode(
  tx: Tx | typeof db,
  query: OfferQuery & { code: string },
  locked?: string[],
) {
  const { userId, releasable } = query;
  const released =
    releasable && userId
      ? sql`(${tx
          .select({ count: count() })
          .from(orderTable)
          .where(
            and(
              replaceable(userId),
              eq(orderTable.discountCodeId, discountCodeTable.id),
            ),
          )})`
      : sql`0`;
  const [found] = await tx
    .select({
      ...ruleColumns,
      codeId: discountCodeTable.id,
      isLive: sql<boolean>`${liveAt(sql`clock_timestamp()`)}`,
      exhausted: sql<boolean>`${discountCodeTable.used} - ${released} >= coalesce(${discountCodeTable.usageLimit}, ${discountCodeTable.used} + 1)`,
      usedByCustomer: usedByCustomer(tx, query, discountTable.id),
    })
    .from(discountCodeTable)
    .innerJoin(
      discountTable,
      eq(discountTable.id, discountCodeTable.discountId),
    )
    .where(
      and(
        eq(discountCodeTable.code, query.code),
        locked ? inArray(discountTable.id, locked) : undefined,
      ),
    );
  if (!found?.isLive) {
    return new DiscountCodeNotFound();
  }
  if (found.exhausted) {
    return new DiscountExhausted();
  }
  if (found.usedByCustomer) {
    return new DiscountAlreadyUsed();
  }
  const { isLive, exhausted, usedByCustomer: used, ...rule } = found;
  return rule;
}

const reached = (
  tx: Tx | typeof db,
  discountIds: string[],
  variantIds: string[],
) =>
  tx
    .selectDistinct({
      discountId: discountTargetTable.discountId,
      role: discountTargetTable.role,
      variantId: productVariantTable.id,
    })
    .from(discountTargetTable)
    .innerJoin(productVariantTable, inArray(productVariantTable.id, variantIds))
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .where(
      and(
        inArray(discountTargetTable.discountId, discountIds),
        or(
          eq(discountTargetTable.variantId, productVariantTable.id),
          eq(discountTargetTable.productId, productVariantTable.productId),
          eq(discountTargetTable.categoryId, productTable.categoryId),
          exists(
            tx
              .select({ id: collectionProductTable.productId })
              .from(collectionProductTable)
              .where(
                and(
                  eq(
                    collectionProductTable.collectionId,
                    discountTargetTable.collectionId,
                  ),
                  eq(
                    collectionProductTable.productId,
                    productVariantTable.productId,
                  ),
                ),
              ),
          ),
          and(
            eq(productTable.kind, "SINGLE"),
            exists(
              tx
                .select({ id: variantInventoryTable.variantId })
                .from(variantInventoryTable)
                .where(
                  and(
                    eq(variantInventoryTable.variantId, productVariantTable.id),
                    eq(
                      variantInventoryTable.inventoryId,
                      discountTargetTable.inventoryId,
                    ),
                  ),
                ),
            ),
          ),
        ),
      ),
    );

async function toOffers(
  tx: Tx | typeof db,
  rules: (Rule & { codeId?: string; code?: string })[],
  variantIds: string[],
) {
  const ids = rules.map(({ discountId }) => discountId);
  const [targets, reach] = ids.length
    ? await Promise.all([
        tx
          .select({
            discountId: discountTargetTable.discountId,
            role: discountTargetTable.role,
            variantId: discountTargetTable.variantId,
          })
          .from(discountTargetTable)
          .where(inArray(discountTargetTable.discountId, ids)),
        variantIds.length ? reached(tx, ids, variantIds) : [],
      ])
    : [[], []];
  const targetsOf = Map.groupBy(targets, ({ discountId }) => discountId);
  const reachOf = Map.groupBy(
    reach,
    ({ discountId, role }) => `${discountId}:${role}`,
  );
  const variantsOf = (discountId: string, role: "BUY" | "GET") =>
    new Set(
      (reachOf.get(`${discountId}:${role}`) ?? []).map(
        ({ variantId }) => variantId,
      ),
    );
  return rules.map(({ codeId, code, addsGift, ...rule }): Offer => {
    const own = targetsOf.get(rule.discountId) ?? [];
    const gets = own.filter(({ role }) => role === "GET");
    const everyLine = rule.appliesTo === "ORDER";
    return {
      ...rule,
      code: code ?? null,
      codeId: codeId ?? null,
      buys: everyLine ? null : variantsOf(rule.discountId, "BUY"),
      gets: variantsOf(rule.discountId, "GET"),
      gift: addsGift ? (gets[0]?.variantId ?? null) : null,
    };
  });
}

export async function readOffers(
  tx: Tx | typeof db,
  query: OfferQuery,
  lock = false,
): Promise<
  Offers | DiscountCodeNotFound | DiscountExhausted | DiscountAlreadyUsed
> {
  const locked = lock ? await lockOffers(tx, query) : undefined;
  const { code } = query;
  const coded = code
    ? await readCode(tx, { ...query, code }, locked)
    : undefined;
  if (coded instanceof Error) {
    return coded;
  }
  const automatic = await tx
    .select({
      ...ruleColumns,
      usedByCustomer: usedByCustomer(tx, query, discountTable.id),
    })
    .from(discountTable)
    .where(
      and(
        eq(discountTable.automatic, true),
        liveAt(sql`clock_timestamp()`),
        not(untargeted),
        locked ? inArray(discountTable.id, locked) : undefined,
      ),
    )
    .orderBy(asc(discountTable.createdAt), asc(discountTable.id));
  const list = await toOffers(
    tx,
    [
      ...(coded ? [{ ...coded, code }] : []),
      ...automatic.flatMap(({ usedByCustomer: used, ...rule }) =>
        used ? [] : [rule],
      ),
    ],
    query.variantIds,
  );
  return { code: coded ? (list[0] ?? null) : null, list };
}
