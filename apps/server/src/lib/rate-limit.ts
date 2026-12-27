import { db } from "@rechop/server/lib/db";
import { and, eq, gt, lte, sql } from "drizzle-orm";

import { rateLimitTable } from "../../drizzle/schema";
import { RESUMES_PER_MESSAGE } from "../modules/mcp/constants";
import { PLANS } from "../modules/subscriptions/constants";

export const LIMITS = {
  "discount:user": { max: 10, period: "1 minute" },
  "discount:ip": { max: 30, period: "1 minute" },
  "return:session": { max: 10, period: "1 minute" },
  "address:user": { max: 200, period: "1 hour" },
  "address:platform": { max: 5000, period: "24 hours" },
  "address-check:platform": { max: 2000, period: "24 hours" },
  "checkout:guest": { max: 20, period: "1 hour" },
  "chat:organization": { max: PLANS.FREE.messages, period: "24 hours" },
  "chat:resume": {
    max: PLANS.FREE.messages * RESUMES_PER_MESSAGE,
    period: "24 hours",
  },
  "chat:asked": { max: 1, period: "24 hours" },
  "chat:platform": { max: 5000, period: "24 hours" },
  "withdrawal:ip": { max: 10, period: "1 hour" },
  "image-url:organization": { max: 1000, period: "1 hour" },
  "account-code:store": { max: 60, period: "1 hour" },
  "account-code:network": { max: 3, period: "10 minutes" },
  "account-code:network-day": { max: 10, period: "24 hours" },
  "account-code:network-all": { max: 120, period: "1 hour" },
  "account-code:platform": { max: 5000, period: "24 hours" },
  "account-code:email": { max: 30, period: "24 hours" },
  "account-code:address": { max: 60, period: "24 hours" },
  "account-password:email": { max: 10, period: "1 hour" },
  "account-password:network": { max: 30, period: "1 hour" },
} as const;

export async function countUse(
  limit: keyof typeof LIMITS,
  id = "",
  uses = 1,
  max: number = LIMITS[limit].max,
) {
  const { period } = LIMITS[limit];
  await db
    .delete(rateLimitTable)
    .where(lte(rateLimitTable.resetAt, sql`now()`));
  const ended = sql`${rateLimitTable.resetAt} <= now()`;
  const nextReset = sql`now() + ${period}::interval`;
  const [window] = await db
    .insert(rateLimitTable)
    .values({ key: `${limit}:${id}`, count: uses, resetAt: nextReset })
    .onConflictDoUpdate({
      target: rateLimitTable.key,
      set: {
        count: sql`case when ${ended} then ${uses}::int else greatest(${rateLimitTable.count}, least(${rateLimitTable.count}, ${max}::int) + ${uses}::int) end`,
        resetAt: sql`case when ${ended} then ${nextReset} else ${rateLimitTable.resetAt} end`,
      },
    })
    .returning({
      count: rateLimitTable.count,
      resetAt: rateLimitTable.resetAt,
    });
  if (!window) {
    throw new Error(`The use of ${limit} was not counted`);
  }
  return { max, over: window.count > max, ...window };
}

export async function overLimit(...counted: Parameters<typeof countUse>) {
  const { over, ...window } = await countUse(...counted);
  return over ? window : undefined;
}

export async function giveBack(
  limit: keyof typeof LIMITS,
  id: string,
  resetAt: Date,
) {
  const counted = and(
    eq(rateLimitTable.key, `${limit}:${id}`),
    eq(rateLimitTable.resetAt, resetAt),
  );
  const lowered = await db
    .update(rateLimitTable)
    .set({ count: sql`${rateLimitTable.count} - 1` })
    .where(and(counted, gt(rateLimitTable.count, 1)))
    .returning({ count: rateLimitTable.count });
  if (!lowered.length) {
    await db
      .delete(rateLimitTable)
      .where(and(counted, eq(rateLimitTable.count, 1)));
  }
}

export async function usedOf(
  limit: keyof typeof LIMITS,
  id = "",
  max: number = LIMITS[limit].max,
) {
  const [window] = await db
    .select({ count: rateLimitTable.count })
    .from(rateLimitTable)
    .where(
      and(
        eq(rateLimitTable.key, `${limit}:${id}`),
        gt(rateLimitTable.resetAt, sql`now()`),
      ),
    );
  return { used: Math.min(window?.count ?? 0, max), max };
}
