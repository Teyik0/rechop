import type { Tx } from "@rechop/server/lib/db";
import type { AnyColumn, SQL } from "drizzle-orm";
import {
  and,
  asc,
  count,
  eq,
  exists,
  inArray,
  isNotNull,
  ne,
  not,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  customerTable,
  discountAmountTable,
  discountCodeTable,
  discountStoreTable,
  discountTable,
  discountTargetTable,
  discountTranslationTable,
  orderTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import type { StorePricing } from "../../price-lists/model";
import {
  DiscountAlreadyUsed,
  DiscountCodeNotFound,
  DiscountExhausted,
  DiscountNotInStore,
} from "../errors";
import type { Offer } from "./engine";
import { liveAt, untargeted, usedBy } from "./queries";
import { targetedVariants } from "./targets";

export interface Offers {
  code: Offer | null;
  list: Offer[];
}

interface OfferQuery {
  code?: string;
  customerId?: string | null;
  guest?: boolean;
  locale: languageCode;
  releasing?: SQL;
  store: StorePricing;
  variantIds: string[];
}

const anyAmount = alias(discountAmountTable, "anyAmount");

type Seller = Pick<StorePricing, "id" | "currency">;

const amountIn = ({ currency }: Seller) =>
  and(
    eq(discountAmountTable.discountId, discountTable.id),
    eq(discountAmountTable.currency, currency),
  );

const offeredIn = (tx: Tx, store: Seller) => {
  const stores = (only?: SQL) =>
    tx
      .select({ id: discountStoreTable.storeId })
      .from(discountStoreTable)
      .where(and(eq(discountStoreTable.discountId, discountTable.id), only));
  const amounts = tx
    .select({ currency: anyAmount.currency })
    .from(anyAmount)
    .where(eq(anyAmount.discountId, discountTable.id));
  return and(
    or(
      notExists(stores()),
      exists(stores(eq(discountStoreTable.storeId, store.id))),
    ),
    or(
      isNotNull(discountAmountTable.value),
      and(
        notInArray(discountTable.kind, ["AMOUNT", "FIXED_PRICE"]),
        or(isNotNull(discountAmountTable.discountId), notExists(amounts)),
      ),
    ),
  );
};

export async function freeShippingFrom(tx: Tx, store: Seller) {
  const from = sql<number>`coalesce(${discountAmountTable.minSubtotal}, 0)`;
  const [offer] = await tx
    .select({ from })
    .from(discountTable)
    .leftJoin(discountAmountTable, amountIn(store))
    .where(
      and(
        eq(discountTable.kind, "FREE_SHIPPING"),
        eq(discountTable.automatic, true),
        eq(discountTable.appliesTo, "ORDER"),
        eq(discountTable.minQuantity, 1),
        eq(discountTable.oncePerCustomer, false),
        liveAt(sql`clock_timestamp()`),
        offeredIn(tx, store),
      ),
    )
    .orderBy(asc(from))
    .limit(1);
  return offer?.from ?? null;
}

const ruleColumns = (tx: Tx, locale: languageCode) => ({
  discountId: discountTable.id,
  name: sql<string>`(${tx
    .select({ name: discountTranslationTable.name })
    .from(discountTranslationTable)
    .where(
      and(
        eq(discountTranslationTable.discountId, discountTable.id),
        eq(discountTranslationTable.locale, locale),
      ),
    )})`,
  kind: discountTable.kind,
  value: sql<
    number | null
  >`coalesce(${discountTable.percent}, ${discountAmountTable.value})`,
  appliesTo: discountTable.appliesTo,
  combinable: discountTable.combinable,
  minSubtotal: sql<number>`coalesce(${discountAmountTable.minSubtotal}, 0)`,
  minQuantity: discountTable.minQuantity,
  getQuantity: discountTable.getQuantity,
  addsGift: discountTable.gift,
});

type Rule = Omit<Offer, "buys" | "gets" | "gift" | "code" | "codeId"> & {
  addsGift: boolean;
};

function usedByCustomer(
  tx: Tx,
  { customerId, releasing }: OfferQuery,
  discountId: AnyColumn,
) {
  if (!customerId) {
    return sql<boolean>`false`;
  }
  return sql<boolean>`${discountTable.oncePerCustomer} and ${exists(
    tx
      .select({ id: orderTable.id })
      .from(orderTable)
      .where(
        and(
          eq(orderTable.customerId, customerId),
          ne(orderTable.status, "CANCELLED"),
          usedBy(discountId),
          releasing ? not(releasing) : undefined,
        ),
      ),
  )}`;
}

async function lockOffers(
  tx: Tx,
  { code, releasing, customerId, guest }: OfferQuery,
) {
  const locked = await tx
    .select({ id: discountTable.id })
    .from(discountTable)
    .where(
      and(
        or(
          and(
            eq(discountTable.automatic, true),
            eq(discountTable.active, true),
          ),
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
      ),
    )
    .orderBy(asc(discountTable.id))
    .for("share");
  if (code || releasing) {
    await tx
      .select({ id: discountCodeTable.id })
      .from(discountCodeTable)
      .where(
        or(
          code ? eq(discountCodeTable.code, code) : undefined,
          releasing
            ? inArray(
                discountCodeTable.id,
                tx
                  .select({ id: orderTable.discountCodeId })
                  .from(orderTable)
                  .where(releasing),
              )
            : undefined,
        ),
      )
      .orderBy(asc(discountCodeTable.id))
      .for("update");
  }
  if (customerId && !guest) {
    await tx
      .select({ id: customerTable.id })
      .from(customerTable)
      .where(eq(customerTable.id, customerId))
      .for("no key update");
  }
  return locked.map(({ id }) => id);
}

export const isLiveCode = async (tx: Tx, code: string) =>
  (await tx.$count(
    discountCodeTable,
    and(
      eq(discountCodeTable.code, code),
      inArray(
        discountCodeTable.discountId,
        tx
          .select({ id: discountTable.id })
          .from(discountTable)
          .where(liveAt(sql`clock_timestamp()`)),
      ),
    ),
  )) > 0;

async function readCode(
  tx: Tx,
  query: OfferQuery & { code: string },
  locked?: string[],
) {
  const { releasing } = query;
  const released = releasing
    ? sql`(${tx
        .select({ count: count() })
        .from(orderTable)
        .where(
          and(releasing, eq(orderTable.discountCodeId, discountCodeTable.id)),
        )})`
    : sql`0`;
  const [found] = await tx
    .select({
      ...ruleColumns(tx, query.locale),
      codeId: discountCodeTable.id,
      isLive: sql<boolean>`${liveAt(sql`clock_timestamp()`)}`,
      offeredHere: sql<boolean>`${offeredIn(tx, query.store)}`,
      exhausted: sql<boolean>`${discountCodeTable.used} - ${released} >= coalesce(${discountCodeTable.usageLimit}, ${discountCodeTable.used} + 1)`,
      usedByCustomer: usedByCustomer(tx, query, discountTable.id),
    })
    .from(discountCodeTable)
    .innerJoin(
      discountTable,
      eq(discountTable.id, discountCodeTable.discountId),
    )
    .leftJoin(discountAmountTable, amountIn(query.store))
    .where(
      and(
        eq(discountCodeTable.code, query.code),
        locked ? inArray(discountTable.id, locked) : undefined,
      ),
    );
  if (!found?.isLive) {
    return new DiscountCodeNotFound();
  }
  if (!found.offeredHere) {
    return new DiscountNotInStore();
  }
  if (found.exhausted) {
    return new DiscountExhausted();
  }
  if (found.usedByCustomer) {
    return new DiscountAlreadyUsed();
  }
  const {
    isLive,
    offeredHere,
    exhausted,
    usedByCustomer: used,
    ...rule
  } = found;
  return rule;
}

async function toOffers(
  tx: Tx,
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
        variantIds.length
          ? tx.select().from(targetedVariants(tx, ids, variantIds))
          : [],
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
  tx: Tx,
  query: OfferQuery,
  lock = false,
): Promise<
  | Offers
  | DiscountCodeNotFound
  | DiscountNotInStore
  | DiscountExhausted
  | DiscountAlreadyUsed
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
      ...ruleColumns(tx, query.locale),
      usedByCustomer: usedByCustomer(tx, query, discountTable.id),
    })
    .from(discountTable)
    .leftJoin(discountAmountTable, amountIn(query.store))
    .where(
      and(
        eq(discountTable.automatic, true),
        liveAt(sql`clock_timestamp()`),
        offeredIn(tx, query.store),
        not(untargeted),
        query.guest ? eq(discountTable.oncePerCustomer, false) : undefined,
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
