import { purge, tag } from "@rechop/server/lib/cdn";
import { catchConstraints, SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, count, desc, eq, exists, gt, inArray, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { status } from "elysia";

import {
  discountCodeTable,
  discountTable,
  orderDiscountTable,
  orderTable,
} from "../../../drizzle/schema";
import { patchProblem, VersionConflict } from "../errors";
import { lockLocales } from "../locales/helpers/queries";
import {
  createdTexts,
  editedTexts,
  translationProblems,
} from "../locales/helpers/translations";
import { perCurrencyTotals } from "../orders/helpers/sales";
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
import { lockRule, sameRule } from "./helpers/rule";
import { lockOfferStores, setReach } from "./helpers/stores";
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
  async get({
    organizationId,
    q,
    state: wanted,
    kind,
    automatic,
    skip,
    take,
  }: DiscountModel.getQuery & { organizationId: string }) {
    const codes = new QueryBuilder()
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
    return await withTenant(
      organizationId,
      async (tx) => {
        const rows = await tx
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
          .where(
            and(
              searched(q),
              wanted && eq(state, wanted),
              kind && eq(discountTable.kind, kind),
              automatic === undefined
                ? undefined
                : eq(discountTable.automatic, automatic),
            ),
          )
          .orderBy(desc(discountTable.createdAt), desc(discountTable.id))
          .limit(take ?? 25)
          .offset(skip ?? 0);
        const targets = Map.groupBy(
          await labeledTargets(
            tx,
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
      SNAPSHOT,
    );
  },

  async facets({
    organizationId,
    q,
  }: DiscountModel.facetsQuery & { organizationId: string }) {
    const tally = (where?: SQL) =>
      sql<number>`(count(*) filter (where ${where ?? sql`true`}))::int`;
    const is = (wanted: DiscountModel.discountState) => eq(state, wanted);
    const recent = and(
      eq(orderTable.status, "PAID"),
      gt(orderTable.createdAt, sql`now() - interval '30 days'`),
    );
    const [[counts], [orders], byCurrency] = await withTenant(
      organizationId,
      (tx) =>
        Promise.all([
          tx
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
          tx
            .select({
              redemptions: tally(
                exists(
                  tx
                    .select({ id: orderDiscountTable.orderId })
                    .from(orderDiscountTable)
                    .where(eq(orderDiscountTable.orderId, orderTable.id)),
                ),
              ),
            })
            .from(orderTable)
            .where(recent),
          tx
            .select({
              currency: orderTable.currency,
              discountGiven:
                sql<number>`sum(${orderTable.discountAmount})`.mapWith(Number),
              revenue: sql<number>`sum(${orderTable.totalAmount})`.mapWith(
                Number,
              ),
            })
            .from(orderTable)
            .where(recent)
            .groupBy(orderTable.currency),
        ]),
      SNAPSHOT,
    );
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
      ...perCurrencyTotals(byCurrency),
      endingSoon,
    };
  },

  async targets({
    organizationId,
    q,
  }: DiscountModel.targetsQuery & { organizationId: string }) {
    return (
      await withTenant(
        organizationId,
        (tx) => Promise.all(searchTargets(tx, q)),
        SNAPSHOT,
      )
    ).flat() as DiscountModel.targetResult[];
  },

  async getById({
    organizationId,
    id,
  }: uuidGuard & { organizationId: string }) {
    return (
      (await withTenant(organizationId, (tx) => find(id, tx), SNAPSHOT)) ??
      new DiscountNotFound()
    );
  },

  async codes({
    organizationId,
    ...query
  }: DiscountModel.codesQuery & uuidGuard & { organizationId: string }) {
    const [codes, [discount]] = await withTenant(
      organizationId,
      (tx) =>
        Promise.all([
          codesOf(tx, query),
          tx
            .select({ id: discountTable.id })
            .from(discountTable)
            .where(eq(discountTable.id, query.id)),
        ]),
      SNAPSHOT,
    );
    return discount ? codes : new DiscountNotFound();
  },

  async post({
    organizationId,
    amounts,
    codes,
    storeIds,
    targets = [],
    translations,
    ...discount
  }: DiscountModel.postBody & { organizationId: string }) {
    const id = Bun.randomUUIDv7();
    const name = createdTexts(translations);
    const created = await catchConstraints(
      writeFailures,
      withTenant(organizationId, async (tx) => {
        const [invalid] = translationProblems(await lockLocales(tx), {
          created: [{ field: "translations", texts: name }],
        });
        const [unknown] = invalid ? [] : await lockOfferStores(tx, storeIds);
        const gift =
          invalid ??
          unknown ??
          (await lockTargets(tx, targets)) ??
          (await giftProblem(tx, { ...discount, targets }));
        if (gift) {
          return gift;
        }
        await tx.insert(discountTable).values({ ...discount, id });
        await writeDiscountName(tx, id, name);
        await setReach(tx, id, { amounts, storeIds });
        await setTargets(tx, id, targets);
        if (codes) {
          await addCodes(tx, id, codes);
        }
        return (await find(id, tx)) as DiscountModel.discountResult;
      }),
    );
    if (created instanceof Error) {
      return created;
    }
    if (created.automatic) {
      await purge(organizationId, { stale: [tag.discounts(organizationId)] });
    }
    return status("Created", created);
  },

  async patch({
    organizationId,
    id,
    amounts,
    expectedVersion,
    percent = null,
    storeIds,
    targets = [],
    translations,
    ...discount
  }: DiscountModel.patchBody &
    uuidGuard &
    ExpectedVersion & { organizationId: string }) {
    const patched = await catchConstraints(
      writeFailures,
      withTenant(organizationId, async (tx) => {
        const names = await reviewNames(tx, id, translations);
        if (names instanceof Error) {
          return names;
        }
        const gift =
          patchProblem([...names, ...(await lockOfferStores(tx, storeIds))]) ??
          (await lockTargets(tx, targets)) ??
          (await giftProblem(tx, { ...discount, targets }));
        if (gift) {
          return gift;
        }
        const current = await lockRule(tx, id);
        if (!current) {
          return new DiscountNotFound();
        }
        if (current.version !== expectedVersion) {
          return new VersionConflict(
            "discount",
            expectedVersion,
            current.version,
          );
        }
        const columns = {
          combinable: false,
          minQuantity: 1,
          getQuantity: null,
          gift: false,
          ...discount,
          percent,
        };
        if (
          sameRule(current, {
            columns,
            amounts,
            storeIds,
            targets,
            translations,
          })
        ) {
          return (await find(id, tx)) as DiscountModel.discountResult;
        }
        await tx
          .update(discountTable)
          .set({ ...columns, version: sql`${discountTable.version} + 1` })
          .where(eq(discountTable.id, id));
        await setReach(tx, id, { amounts, storeIds });
        await setTargets(tx, id, targets);
        if (translations) {
          await writeDiscountName(tx, id, editedTexts(translations));
        }
        return (await find(id, tx)) as DiscountModel.discountResult;
      }),
    );
    if (!(patched instanceof Error) && patched.automatic) {
      await purge(organizationId, { stale: [tag.discounts(organizationId)] });
    }
    return patched;
  },

  async delete({ organizationId, id }: uuidGuard & { organizationId: string }) {
    const deleted = await catchConstraints(
      [DiscountInUse],
      withTenant(organizationId, async (tx) => {
        const [discount] = await tx
          .delete(discountTable)
          .where(eq(discountTable.id, id))
          .returning({ automatic: discountTable.automatic });
        return discount ?? new DiscountNotFound();
      }),
    );
    if (deleted instanceof Error) {
      return deleted;
    }
    if (deleted.automatic) {
      await purge(organizationId, { stale: [tag.discounts(organizationId)] });
    }
    return status("OK");
  },

  async addCodes({
    organizationId,
    id,
    ...codes
  }: DiscountModel.codesBody & uuidGuard & { organizationId: string }) {
    return await catchConstraints(
      [DiscountCodeTaken, DiscountAutomatic],
      withTenant(organizationId, async (tx) => {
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

  async deleteCode({
    organizationId,
    id,
    codeId,
  }: DiscountModel.codeParams & { organizationId: string }) {
    return await catchConstraints(
      [DiscountInUse],
      withTenant(organizationId, async (tx) => {
        const [deleted] = await tx
          .delete(discountCodeTable)
          .where(
            and(
              eq(discountCodeTable.id, codeId),
              eq(discountCodeTable.discountId, id),
              inArray(
                discountCodeTable.discountId,
                new QueryBuilder()
                  .select({ id: discountTable.id })
                  .from(discountTable)
                  .where(eq(discountTable.id, id)),
              ),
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
