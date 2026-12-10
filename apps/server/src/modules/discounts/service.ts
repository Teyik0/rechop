import { catchConstraints, db } from "@spice-world/server/lib/db";
import type { Mutation } from "@spice-world/server/lib/sync";
import type { SQL } from "drizzle-orm";
import {
  and,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  sql,
  sum,
} from "drizzle-orm";
import { status } from "elysia";

import {
  discountCodeTable,
  discountTable,
  orderDiscountTable,
  orderTable,
} from "../../../drizzle/schema";
import { VersionConflict } from "../errors";
import { lockLocales } from "../locales/helpers/queries";
import {
  createdTexts,
  editedTexts,
  translationProblems,
} from "../locales/helpers/translations";
import { PAID_STATUSES } from "../orders/constants";
import type { ExpectedVersion, uuidGuard } from "../shared";
import { writeFailures } from "./constants";
import {
  DiscountAutomatic,
  DiscountCodeNotFound,
  DiscountCodeTaken,
  DiscountInUse,
  DiscountNotFound,
} from "./errors";
import { addCodes } from "./helpers/codes";
import {
  codesOf,
  discountColumns,
  find,
  searched,
  state,
} from "./helpers/queries";
import {
  giftProblem,
  labeledTargets,
  lockTargets,
  searchTargets,
  setTargets,
} from "./helpers/targets";
import { reviewNames, writeDiscountName } from "./helpers/translations";
import type * as DiscountModel from "./model";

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
        ...Map.groupBy(
          targets.get(row.id) ?? [],
          ({ type, role }) => `${role}:${type}`,
        ).values(),
      ].map((group) => ({
        type: group[0]?.type ?? "product",
        role: group[0]?.role ?? "BUY",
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
      inArray(orderTable.status, PAID_STATUSES),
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
          redemptions: tally(
            exists(
              db
                .select({ id: orderDiscountTable.orderId })
                .from(orderDiscountTable)
                .where(eq(orderDiscountTable.orderId, orderTable.id)),
            ),
          ),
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

  async post(
    mutation: Mutation,
    { codes, targets = [], translations, ...discount }: DiscountModel.postBody,
  ) {
    const id = Bun.randomUUIDv7();
    const name = createdTexts(translations);
    return await catchConstraints(
      writeFailures,
      mutation(async (tx) => {
        const [invalid] = translationProblems(await lockLocales(tx), {
          created: [{ field: "translations", texts: name }],
        });
        const gift =
          invalid ?? (await giftProblem(tx, { ...discount, targets }));
        if (gift) {
          return gift;
        }
        await tx.insert(discountTable).values({ ...discount, id });
        await writeDiscountName(tx, id, name);
        await setTargets(tx, id, targets);
        if (codes) {
          await addCodes(tx, id, codes);
        }
        return status(
          "Created",
          (await find(id, tx)) as DiscountModel.discountResult,
        );
      }),
    );
  },

  async patch(
    mutation: Mutation,
    {
      id,
      expectedVersion,
      targets = [],
      translations,
      value,
      ...discount
    }: DiscountModel.patchBody & uuidGuard & ExpectedVersion,
  ) {
    return await catchConstraints(
      writeFailures,
      mutation(async (tx) => {
        const invalid = await reviewNames(tx, id, translations);
        if (invalid) {
          return invalid;
        }
        await lockTargets(tx, targets);
        const gift = await giftProblem(tx, { ...discount, targets });
        if (gift) {
          return gift;
        }
        const [updated] = await tx
          .update(discountTable)
          .set({
            type: "STANDARD",
            combinable: false,
            minQuantity: 1,
            getQuantity: null,
            gift: false,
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
          const current = await find(id, tx);
          return current
            ? new VersionConflict("discount", expectedVersion, current.version)
            : new DiscountNotFound();
        }
        await setTargets(tx, id, targets);
        if (translations) {
          await writeDiscountName(tx, id, editedTexts(translations));
        }
        return (await find(id, tx)) as DiscountModel.discountResult;
      }),
    );
  },

  async delete(mutation: Mutation, { id }: uuidGuard) {
    return await catchConstraints(
      [DiscountInUse],
      mutation(async (tx) => {
        const [deleted] = await tx
          .delete(discountTable)
          .where(eq(discountTable.id, id))
          .returning({ id: discountTable.id });
        return deleted ? status("OK") : new DiscountNotFound();
      }),
    );
  },

  async addCodes(
    mutation: Mutation,
    { id, ...codes }: DiscountModel.codesBody & uuidGuard,
  ) {
    return await catchConstraints(
      [DiscountCodeTaken, DiscountAutomatic],
      mutation(async (tx) => {
        const [discount] = await tx
          .select({ id: discountTable.id })
          .from(discountTable)
          .where(eq(discountTable.id, id))
          .for("key share");
        if (!discount) {
          return new DiscountNotFound();
        }
        await addCodes(tx, id, codes as DiscountModel.codesBody);
        return (await find(id, tx)) as DiscountModel.discountResult;
      }),
    );
  },

  async deleteCode(
    mutation: Mutation,
    { id, codeId }: DiscountModel.codeParams,
  ) {
    return await catchConstraints(
      [DiscountInUse],
      mutation(async (tx) => {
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
