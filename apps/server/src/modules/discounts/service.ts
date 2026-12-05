import { catchConstraints, db } from "@spice-world/server/lib/db";
import type { AnyColumn, SQL } from "drizzle-orm";
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  exists,
  gt,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notExists,
  or,
  sql,
  sum,
} from "drizzle-orm";
import { alias, union } from "drizzle-orm/pg-core";
import { status } from "elysia";

import {
  categoryTable,
  collectionProductTable,
  collectionTable,
  discountAttemptTable,
  discountCodeTable,
  discountTable,
  discountTargetTable,
  inventoryTable,
  orderTable,
  productTable,
  productVariantTable,
  userTable,
  variantInventoryTable,
} from "../../../drizzle/schema";
import { variantLabel } from "../products/service";
import type { ExpectedVersion, uuidGuard } from "../shared";
import { likePattern } from "../shared";
import {
  DiscountAlreadyUsed,
  DiscountAttemptsExceeded,
  DiscountCodeNotFound,
  DiscountCodeTaken,
  DiscountExhausted,
  DiscountInUse,
  DiscountNotFound,
  DiscountPeriodInvalid,
  DiscountTargetNotFound,
  DiscountVersionConflict,
} from "./errors";
import type * as DiscountModel from "./model";
import { CODES_SHOWN, REACH_CAP } from "./model";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const PAID = ["PAID", "FULFILLED"] as const;

const clock = sql`CURRENT_TIMESTAMP(3)`;
const liveAt = (at: SQL) =>
  and(
    eq(discountTable.active, true),
    lte(discountTable.startsAt, at),
    or(isNull(discountTable.endsAt), gt(discountTable.endsAt, at)),
  );
const redeemable = exists(
  db
    .select({ id: discountCodeTable.id })
    .from(discountCodeTable)
    .where(
      and(
        eq(discountCodeTable.discountId, discountTable.id),
        or(
          isNull(discountCodeTable.usageLimit),
          lt(discountCodeTable.used, discountCodeTable.usageLimit),
        ),
      ),
    ),
);
const untargeted = and(
  eq(discountTable.appliesTo, "ITEMS"),
  notExists(
    db
      .select({ id: discountTargetTable.id })
      .from(discountTargetTable)
      .where(eq(discountTargetTable.discountId, discountTable.id)),
  ),
);
const state = sql<DiscountModel.discountState>`case
  when not ${discountTable.active} then 'disabled'
  when ${untargeted} then 'ended'
  when ${discountTable.startsAt} > ${clock} then 'scheduled'
  when ${discountTable.endsAt} <= ${clock} then 'ended'
  when not ${redeemable} then 'used_up'
  else 'live' end`;

const discountColumns = {
  id: discountTable.id,
  name: discountTable.name,
  kind: discountTable.kind,
  value: discountTable.value,
  appliesTo: discountTable.appliesTo,
  minSubtotal: discountTable.minSubtotal,
  oncePerCustomer: discountTable.oncePerCustomer,
  active: discountTable.active,
  startsAt: discountTable.startsAt,
  endsAt: discountTable.endsAt,
  state,
};

const searched = (q?: string) =>
  q
    ? or(
        ilike(discountTable.name, likePattern(q)),
        exists(
          db
            .select({ id: discountCodeTable.id })
            .from(discountCodeTable)
            .where(
              and(
                eq(discountCodeTable.discountId, discountTable.id),
                ilike(discountCodeTable.code, likePattern(q)),
              ),
            ),
        ),
      )
    : undefined;

const ownerProduct = alias(productTable, "ownerProduct");
const stockOwner = alias(productTable, "stockOwner");
const targetType = sql<DiscountModel.targetType>`case
  when ${discountTargetTable.productId} is not null then 'product'
  when ${discountTargetTable.variantId} is not null then 'variant'
  when ${discountTargetTable.categoryId} is not null then 'category'
  when ${discountTargetTable.collectionId} is not null then 'collection'
  else 'inventory' end`;

const labeledTargets = (tx: Tx | typeof db, discountIds: string[]) =>
  tx
    .select({
      discountId: discountTargetTable.discountId,
      type: targetType,
      id: sql<string>`coalesce(${discountTargetTable.productId}, ${discountTargetTable.variantId}, ${discountTargetTable.categoryId}, ${discountTargetTable.collectionId}, ${discountTargetTable.inventoryId})`,
      name: sql<string>`coalesce(${productTable.name}, ${ownerProduct.name}, ${categoryTable.name}, ${collectionTable.name}, ${inventoryTable.name})`,
      detail: sql<
        string | null
      >`case when ${discountTargetTable.variantId} is not null then coalesce(${variantLabel}, ${productVariantTable.sku})
        when ${discountTargetTable.inventoryId} is not null then coalesce(${stockOwner.name}, 'Shared') end`,
    })
    .from(discountTargetTable)
    .leftJoin(productTable, eq(productTable.id, discountTargetTable.productId))
    .leftJoin(
      productVariantTable,
      eq(productVariantTable.id, discountTargetTable.variantId),
    )
    .leftJoin(ownerProduct, eq(ownerProduct.id, productVariantTable.productId))
    .leftJoin(
      categoryTable,
      eq(categoryTable.id, discountTargetTable.categoryId),
    )
    .leftJoin(
      collectionTable,
      eq(collectionTable.id, discountTargetTable.collectionId),
    )
    .leftJoin(
      inventoryTable,
      eq(inventoryTable.id, discountTargetTable.inventoryId),
    )
    .leftJoin(stockOwner, eq(stockOwner.id, inventoryTable.productId))
    .where(inArray(discountTargetTable.discountId, discountIds))
    .orderBy(asc(discountTargetTable.id));

export const eligibleVariants = (tx: Tx | typeof db, discountId: string) => {
  const targeted = (column: AnyColumn) =>
    tx
      .select({ id: sql`${column}` })
      .from(discountTargetTable)
      .where(
        and(eq(discountTargetTable.discountId, discountId), isNotNull(column)),
      );
  const variants = (where: SQL) =>
    tx
      .select({
        id: productVariantTable.id,
        productId: productVariantTable.productId,
      })
      .from(productVariantTable)
      .where(where);
  return union(
    variants(
      inArray(productVariantTable.id, targeted(discountTargetTable.variantId)),
    ),
    variants(
      inArray(
        productVariantTable.productId,
        targeted(discountTargetTable.productId),
      ),
    ),
    variants(
      inArray(
        productVariantTable.productId,
        tx
          .select({ id: productTable.id })
          .from(productTable)
          .where(
            inArray(
              productTable.categoryId,
              targeted(discountTargetTable.categoryId),
            ),
          ),
      ),
    ),
    variants(
      inArray(
        productVariantTable.productId,
        tx
          .select({ id: collectionProductTable.productId })
          .from(collectionProductTable)
          .where(
            inArray(
              collectionProductTable.collectionId,
              targeted(discountTargetTable.collectionId),
            ),
          ),
      ),
    ),
    variants(
      inArray(
        productVariantTable.id,
        tx
          .select({ id: variantInventoryTable.variantId })
          .from(variantInventoryTable)
          .where(
            inArray(
              variantInventoryTable.inventoryId,
              targeted(discountTargetTable.inventoryId),
            ),
          ),
      ),
    ),
  ).as("eligible");
};

export const ATTEMPTS_PER_MINUTE = { user: 10, ip: 30 };

async function countAttempt(by: keyof typeof ATTEMPTS_PER_MINUTE, id: string) {
  const fresh = sql`${discountAttemptTable.resetAt} <= now()`;
  const nextReset = sql`now() + interval '1 minute'`;
  const [attempt] = await db
    .insert(discountAttemptTable)
    .values({ key: `${by}:${id}`, count: 1, resetAt: nextReset })
    .onConflictDoUpdate({
      target: discountAttemptTable.key,
      set: {
        count: sql`case when ${fresh} then 1 else ${discountAttemptTable.count} + 1 end`,
        resetAt: sql`case when ${fresh} then ${nextReset} else ${discountAttemptTable.resetAt} end`,
      },
    })
    .returning({ count: discountAttemptTable.count });
  return (attempt?.count ?? 0) > ATTEMPTS_PER_MINUTE[by]
    ? new DiscountAttemptsExceeded()
    : undefined;
}

export async function limitAttempts(userId: string, ip?: string | null) {
  await db
    .delete(discountAttemptTable)
    .where(lte(discountAttemptTable.resetAt, sql`now()`));
  return (
    (await countAttempt("user", userId)) ??
    (ip ? await countAttempt("ip", ip) : undefined)
  );
}

const usedBy = (discountId: SQL | AnyColumn) =>
  inArray(
    orderTable.discountCodeId,
    db
      .select({ id: discountCodeTable.id })
      .from(discountCodeTable)
      .where(eq(discountCodeTable.discountId, discountId)),
  );

export async function readDiscount(
  tx: Tx | typeof db,
  {
    code,
    userId,
    variantIds,
  }: { code: string; userId: string; variantIds: string[] },
  lock = false,
) {
  const query = tx
    .select({
      discountId: discountTable.id,
      codeId: discountCodeTable.id,
      code: discountCodeTable.code,
      kind: discountTable.kind,
      value: discountTable.value,
      appliesTo: discountTable.appliesTo,
      minSubtotal: discountTable.minSubtotal,
      isLive: sql<boolean>`${liveAt(sql`clock_timestamp()`)}`,
      exhausted: sql<boolean>`${discountCodeTable.used} >= coalesce(${discountCodeTable.usageLimit}, ${discountCodeTable.used} + 1)`,
      usedByCustomer: sql<boolean>`${discountTable.oncePerCustomer} and ${exists(
        tx
          .select({ id: orderTable.id })
          .from(orderTable)
          .where(
            and(
              eq(orderTable.userId, userId),
              ne(orderTable.status, "CANCELLED"),
              usedBy(discountTable.id),
            ),
          ),
      )}`,
    })
    .from(discountCodeTable)
    .innerJoin(
      discountTable,
      eq(discountTable.id, discountCodeTable.discountId),
    );
  const named = eq(discountCodeTable.code, code);
  const rules = lock
    ? await tx
        .select({ id: discountTable.id })
        .from(discountTable)
        .where(
          inArray(
            discountTable.id,
            tx
              .select({ id: discountCodeTable.discountId })
              .from(discountCodeTable)
              .where(named),
          ),
        )
        .for("share")
    : [];
  if (lock) {
    await tx
      .select({ id: discountCodeTable.id })
      .from(discountCodeTable)
      .where(named)
      .for("update");
    await tx
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .for("no key update");
  }
  const [found] = await query.where(
    lock
      ? and(
          named,
          inArray(
            discountTable.id,
            rules.map(({ id }) => id),
          ),
        )
      : named,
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
  const { discountId, codeId, kind, value, minSubtotal } = found;
  const discount = { codeId, code, kind, value, minSubtotal };
  if (found.appliesTo === "ORDER") {
    return { ...discount, eligible: variantIds };
  }
  const reached = eligibleVariants(tx, discountId);
  const eligible = await tx
    .select({ id: reached.id })
    .from(reached)
    .where(inArray(reached.id, variantIds));
  return { ...discount, eligible: eligible.map(({ id }) => id) };
}

const codeColumns = {
  id: discountCodeTable.id,
  code: discountCodeTable.code,
  usageLimit: discountCodeTable.usageLimit,
  used: discountCodeTable.used,
};

const codesOf = (
  tx: Tx | typeof db,
  { id, after, take }: DiscountModel.codesQuery & uuidGuard,
) =>
  tx
    .select(codeColumns)
    .from(discountCodeTable)
    .where(
      and(
        eq(discountCodeTable.discountId, id),
        after ? lt(discountCodeTable.id, after) : undefined,
      ),
    )
    .orderBy(desc(discountCodeTable.id))
    .limit(take ?? CODES_SHOWN);

async function find(id: string, tx: Tx | typeof db = db) {
  const [discount] = await tx
    .select({
      ...discountColumns,
      version: discountTable.version,
      createdAt: discountTable.createdAt,
      updatedAt: discountTable.updatedAt,
    })
    .from(discountTable)
    .where(eq(discountTable.id, id));
  if (!discount) {
    return;
  }
  const reached = tx
    .select()
    .from(eligibleVariants(tx, id))
    .limit(REACH_CAP + 1)
    .as("reached");
  const paid = inArray(orderTable.status, PAID);
  const [targets, codes, codeCount, [reach], [stats]] = await Promise.all([
    labeledTargets(tx, [id]),
    codesOf(tx, { id }),
    tx.$count(discountCodeTable, eq(discountCodeTable.discountId, id)),
    discount.appliesTo === "ITEMS"
      ? tx
          .select({
            products: sql<
              number | null
            >`(case when ${count()} > ${REACH_CAP} then null else ${countDistinct(reached.productId)} end)::int`,
            variants: count(),
          })
          .from(reached)
      : [{ products: 0, variants: 0 }],
    tx
      .select({
        orders: sql<number>`(count(*) filter (where ${ne(orderTable.status, "CANCELLED")}))::int`,
        pending: sql<number>`(count(*) filter (where ${eq(orderTable.status, "PENDING")}))::int`,
        discountGiven:
          sql<number>`coalesce(sum(${orderTable.discountAmount}) filter (where ${paid}), 0)`.mapWith(
            Number,
          ),
        revenue:
          sql<number>`coalesce(sum(${orderTable.totalAmount}) filter (where ${paid}), 0)`.mapWith(
            Number,
          ),
      })
      .from(orderTable)
      .where(usedBy(sql`${id}::uuid`)),
  ]);
  return {
    ...discount,
    targets: targets.map(({ discountId, ...target }) => target),
    codes,
    codeCount,
    reach: reach ?? { products: 0, variants: 0 },
    stats: stats ?? { orders: 0, pending: 0, discountGiven: 0, revenue: 0 },
  } as DiscountModel.discountResult;
}

const randomCode = (prefix: string, length: number) =>
  prefix +
  Array.from(
    crypto.getRandomValues(new Uint32Array(length)),
    (n) => CODE_ALPHABET[n % CODE_ALPHABET.length],
  ).join("");

async function addCodes(
  tx: Tx,
  discountId: string,
  { usageLimit, ...codes }: DiscountModel.codesBody,
) {
  const row = (code: string) => ({
    id: Bun.randomUUIDv7(),
    discountId,
    code,
    usageLimit,
  });
  if ("code" in codes) {
    await tx.insert(discountCodeTable).values(row(codes.code));
    return;
  }
  const generate = async (left: number): Promise<void> => {
    const added = await tx
      .insert(discountCodeTable)
      .values(
        Array.from({ length: left }, () =>
          row(randomCode(codes.prefix, codes.length)),
        ),
      )
      .onConflictDoNothing({ target: discountCodeTable.code })
      .returning({ id: discountCodeTable.id });
    if (added.length < left) {
      await generate(left - added.length);
    }
  };
  await generate(codes.count);
}

async function setTargets(
  tx: Tx,
  discountId: string,
  targets: DiscountModel.target[],
) {
  await tx
    .delete(discountTargetTable)
    .where(eq(discountTargetTable.discountId, discountId));
  if (targets.length) {
    await tx.insert(discountTargetTable).values(
      targets.map((target) => ({
        id: Bun.randomUUIDv7(),
        discountId,
        ...target,
      })),
    );
  }
}

const targetTables = [
  [inventoryTable, "inventoryId"],
  [productVariantTable, "variantId"],
  [productTable, "productId"],
  [categoryTable, "categoryId"],
  [collectionTable, "collectionId"],
] as const;

async function lockTargets(tx: Tx, targets: DiscountModel.target[]) {
  for (const [table, key] of targetTables) {
    const ids = targets.flatMap((target) =>
      key in target ? [(target as Record<typeof key, string>)[key]] : [],
    );
    if (ids.length) {
      // biome-ignore lint/performance/noAwaitInLoops: locks are taken one table after another, in the shared order
      await tx
        .select({ id: table.id })
        .from(table)
        .where(inArray(table.id, ids))
        .orderBy(asc(table.id))
        .for("key share");
    }
  }
}

const writeFailures = [
  DiscountCodeTaken,
  DiscountTargetNotFound,
  DiscountPeriodInvalid,
] as const;

const variantHits = (pattern: string) => {
  const matching = (where: SQL) =>
    db
      .select({
        id: productVariantTable.id,
        name: productTable.name,
        detail: sql<
          string | null
        >`coalesce(${variantLabel}, ${productVariantTable.sku})`.as("detail"),
      })
      .from(productVariantTable)
      .innerJoin(
        productTable,
        eq(productTable.id, productVariantTable.productId),
      )
      .where(where)
      .orderBy(asc(productTable.name), asc(productVariantTable.id))
      .limit(8);
  return union(
    matching(ilike(productTable.name, pattern)),
    matching(ilike(productVariantTable.sku, pattern)),
  ).as("hits");
};

const searchTargets = (q: string) => {
  const pattern = likePattern(q);
  const hits = variantHits(pattern);
  return [
    db
      .select({
        type: sql<DiscountModel.targetType>`'product'`,
        id: productTable.id,
        name: productTable.name,
        detail: categoryTable.name,
      })
      .from(productTable)
      .innerJoin(categoryTable, eq(categoryTable.id, productTable.categoryId))
      .where(ilike(productTable.name, pattern))
      .orderBy(asc(productTable.name))
      .limit(5),
    db
      .select({
        type: sql<DiscountModel.targetType>`'variant'`,
        id: hits.id,
        name: hits.name,
        detail: hits.detail,
      })
      .from(hits)
      .orderBy(asc(hits.name), asc(hits.id))
      .limit(8),
    db
      .select({
        type: sql<DiscountModel.targetType>`'category'`,
        id: categoryTable.id,
        name: categoryTable.name,
        detail: sql<string | null>`null`,
      })
      .from(categoryTable)
      .where(ilike(categoryTable.name, pattern))
      .orderBy(asc(categoryTable.name))
      .limit(5),
    db
      .select({
        type: sql<DiscountModel.targetType>`'collection'`,
        id: collectionTable.id,
        name: collectionTable.name,
        detail: sql<string | null>`null`,
      })
      .from(collectionTable)
      .where(ilike(collectionTable.name, pattern))
      .orderBy(asc(collectionTable.name))
      .limit(5),
    db
      .select({
        type: sql<DiscountModel.targetType>`'inventory'`,
        id: inventoryTable.id,
        name: inventoryTable.name,
        detail: sql<string | null>`coalesce(${productTable.name}, 'Shared')`,
      })
      .from(inventoryTable)
      .leftJoin(productTable, eq(productTable.id, inventoryTable.productId))
      .where(ilike(inventoryTable.name, pattern))
      .orderBy(asc(inventoryTable.name))
      .limit(5),
  ];
};

export const discountService = {
  async get({ q, state: wanted, skip, take }: DiscountModel.getQuery) {
    const codes = db
      .select({
        count: count().as("count"),
        first: sql<string | null>`min(${discountCodeTable.code})`.as("first"),
        used: sql<number>`coalesce(sum(${discountCodeTable.used}), 0)`
          .mapWith(Number)
          .as("used"),
        limit: sql<
          number | null
        >`case when bool_or(${discountCodeTable.usageLimit} is null) then null else sum(${discountCodeTable.usageLimit}) end`
          .mapWith(Number)
          .as("limit"),
      })
      .from(discountCodeTable)
      .where(eq(discountCodeTable.discountId, discountTable.id))
      .as("codes");
    const rows = await db
      .select({
        ...discountColumns,
        codes: {
          count: codes.count,
          first: codes.first,
          used: codes.used,
          limit: codes.limit,
        },
      })
      .from(discountTable)
      .crossJoinLateral(codes)
      .where(and(searched(q), wanted && eq(state, wanted)))
      .orderBy(desc(discountTable.createdAt), desc(discountTable.id))
      .limit(take ?? 25)
      .offset(skip ?? 0);
    const targets = Map.groupBy(
      await labeledTargets(
        db,
        rows.map(({ id }) => id),
      ),
      ({ discountId }) => discountId,
    );
    return rows.map((row) => ({
      ...row,
      targets: [
        ...Map.groupBy(targets.get(row.id) ?? [], ({ type }) => type),
      ].map(([type, group]) => ({
        type,
        count: group.length,
        name: group[0]?.name ?? "",
      })),
    })) as DiscountModel.discountRow[];
  },

  async facets({ q }: DiscountModel.facetsQuery) {
    const tally = (where?: SQL) =>
      sql<number>`(count(*) filter (where ${where ?? sql`true`}))::int`;
    const is = (wanted: DiscountModel.discountState) => eq(state, wanted);
    const recent = and(
      inArray(orderTable.status, PAID),
      gt(orderTable.createdAt, sql`now() - interval '30 days'`),
    );
    const [[counts], [orders]] = await Promise.all([
      db
        .select({
          all: tally(),
          live: tally(is("live")),
          scheduled: tally(is("scheduled")),
          ended: tally(is("ended")),
          used_up: tally(is("used_up")),
          disabled: tally(is("disabled")),
          endingSoon: tally(
            and(
              is("live"),
              sql`${discountTable.endsAt} < now() + interval '7 days'`,
            ),
          ),
        })
        .from(discountTable)
        .where(searched(q)),
      db
        .select({
          redemptions: tally(isNotNull(orderTable.discountCodeId)),
          discountGiven:
            sql<number>`coalesce(${sum(orderTable.discountAmount)}, 0)`.mapWith(
              Number,
            ),
          revenue:
            sql<number>`coalesce(${sum(orderTable.totalAmount)}, 0)`.mapWith(
              Number,
            ),
        })
        .from(orderTable)
        .where(recent),
    ]);
    const { endingSoon = 0, ...stateCounts } = counts ?? {};
    return {
      state: {
        all: 0,
        live: 0,
        scheduled: 0,
        ended: 0,
        used_up: 0,
        disabled: 0,
        ...stateCounts,
      },
      redemptions: orders?.redemptions ?? 0,
      discountGiven: orders?.discountGiven ?? 0,
      revenue: orders?.revenue ?? 0,
      endingSoon,
    };
  },

  async targets({ q }: DiscountModel.targetsQuery) {
    return (
      await Promise.all(searchTargets(q))
    ).flat() as DiscountModel.targetResult[];
  },

  async getById({ id }: uuidGuard) {
    return (await find(id)) ?? new DiscountNotFound();
  },

  async codes(query: DiscountModel.codesQuery & uuidGuard) {
    const [codes, [discount]] = await Promise.all([
      codesOf(db, query),
      db
        .select({ id: discountTable.id })
        .from(discountTable)
        .where(eq(discountTable.id, query.id)),
    ]);
    return discount ? codes : new DiscountNotFound();
  },

  async post({ codes, targets = [], ...discount }: DiscountModel.postBody) {
    const id = Bun.randomUUIDv7();
    const created = await catchConstraints(
      writeFailures,
      db.transaction(async (tx) => {
        await tx.insert(discountTable).values({ ...discount, id });
        await setTargets(tx, id, targets);
        await addCodes(tx, id, codes);
        return (await find(id, tx)) as DiscountModel.discountResult;
      }),
    );
    if (created instanceof Error) {
      return created;
    }
    return status("Created", created);
  },

  async patch({
    id,
    expectedVersion,
    targets = [],
    value,
    ...discount
  }: DiscountModel.patchBody & uuidGuard & ExpectedVersion) {
    return await catchConstraints(
      writeFailures,
      db.transaction(async (tx) => {
        await lockTargets(tx, targets);
        const [updated] = await tx
          .update(discountTable)
          .set({
            ...discount,
            value: value ?? null,
            version: sql`${discountTable.version} + 1`,
          })
          .where(
            and(
              eq(discountTable.id, id),
              eq(discountTable.version, expectedVersion),
            ),
          )
          .returning({ id: discountTable.id });
        if (!updated) {
          return (await find(id, tx))
            ? new DiscountVersionConflict()
            : new DiscountNotFound();
        }
        await setTargets(tx, id, targets);
        return (await find(id, tx)) as DiscountModel.discountResult;
      }),
    );
  },

  async delete({ id }: uuidGuard) {
    return await catchConstraints(
      [DiscountInUse],
      db.transaction(async (tx) => {
        const [deleted] = await tx
          .delete(discountTable)
          .where(eq(discountTable.id, id))
          .returning({ id: discountTable.id });
        return deleted ? status("OK") : new DiscountNotFound();
      }),
    );
  },

  async addCodes({ id, ...codes }: DiscountModel.codesBody & uuidGuard) {
    return await catchConstraints(
      [DiscountCodeTaken],
      db.transaction(async (tx) => {
        const [discount] = await tx
          .select({ id: discountTable.id })
          .from(discountTable)
          .where(eq(discountTable.id, id))
          .for("update");
        if (!discount) {
          return new DiscountNotFound();
        }
        await addCodes(tx, id, codes as DiscountModel.codesBody);
        return (await find(id, tx)) as DiscountModel.discountResult;
      }),
    );
  },

  async deleteCode({ id, codeId }: DiscountModel.codeParams) {
    return await catchConstraints(
      [DiscountInUse],
      db.transaction(async (tx) => {
        const [deleted] = await tx
          .delete(discountCodeTable)
          .where(
            and(
              eq(discountCodeTable.id, codeId),
              eq(discountCodeTable.discountId, id),
            ),
          )
          .returning({ id: discountCodeTable.id });
        if (!deleted) {
          return new DiscountCodeNotFound();
        }
        return (await find(id, tx)) as DiscountModel.discountResult;
      }),
    );
  },
};
