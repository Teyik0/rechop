import type { Tx } from "@rechop/server/lib/db";
import { withTenant } from "@rechop/server/lib/db";
import type { HostStore } from "@rechop/server/lib/hosts";
import {
  and,
  desc,
  eq,
  gt,
  isNotNull,
  lt,
  ne,
  not,
  notInArray,
  sql,
} from "drizzle-orm";

import {
  customerIdentityTable,
  customerLoginTable,
  customerSessionTable,
  customerTable,
} from "../../../../drizzle/schema";
import type { Shop } from "../../stores/helpers/queries";
import { entryOrigin } from "../../stores/helpers/site-proof";
import type { SessionVia } from "../constants";
import {
  BEARER_TOKEN,
  MAX_SESSIONS,
  MAX_USER_AGENT_LENGTH,
  SEEN_EVERY_MINUTES,
  SESSION_IDLE_DAYS,
  SESSION_MAX_DAYS,
} from "../constants";
import { newToken, tokenHash } from "./secrets";

const days = (count: number) => sql`${`${count} days`}::interval`;

export const alive = and(
  gt(customerSessionTable.expiresAt, sql`now()`),
  gt(customerSessionTable.lastSeenAt, sql`now() - ${days(SESSION_IDLE_DAYS)}`),
);

export const hasPassword = sql<boolean>`exists (select from ${customerLoginTable} where ${customerLoginTable.customerId} = ${customerTable.id})`;

export const tokenOf = (request: Request) =>
  BEARER_TOKEN.exec(request.headers.get("authorization") ?? "")?.groups?.token;

export interface Entry {
  origin: string;
  storeId: string;
  userAgent: string | null;
}

export async function openSession(
  tx: Tx,
  customerId: string,
  { origin, storeId, userAgent, via }: Entry & { via: SessionVia },
) {
  await tx
    .delete(customerSessionTable)
    .where(and(eq(customerSessionTable.customerId, customerId), not(alive)));
  const kept = tx
    .select({ id: customerSessionTable.id })
    .from(customerSessionTable)
    .where(eq(customerSessionTable.customerId, customerId))
    .orderBy(
      desc(customerSessionTable.lastSeenAt),
      desc(customerSessionTable.id),
    )
    .limit(MAX_SESSIONS - 1);
  await tx
    .delete(customerSessionTable)
    .where(
      and(
        eq(customerSessionTable.customerId, customerId),
        notInArray(customerSessionTable.id, kept),
      ),
    );
  const token = newToken();
  await tx.insert(customerSessionTable).values({
    id: Bun.randomUUIDv7(),
    customerId,
    storeId,
    origin,
    via,
    tokenHash: tokenHash(token),
    userAgent: userAgent?.slice(0, MAX_USER_AGENT_LENGTH) || null,
    expiresAt: sql`now() + ${days(SESSION_MAX_DAYS)}`,
  });
  return token;
}

export async function closeSessions(
  tx: Tx,
  customerId: string,
  only?: { id: string },
) {
  return await tx
    .delete(customerSessionTable)
    .where(
      and(
        eq(customerSessionTable.customerId, customerId),
        only && eq(customerSessionTable.id, only.id),
      ),
    )
    .returning({ id: customerSessionTable.id });
}

export async function closeGoogleSessions(
  tx: Tx,
  customerId: string,
  kept?: string,
) {
  await tx
    .delete(customerSessionTable)
    .where(
      and(
        eq(customerSessionTable.customerId, customerId),
        eq(customerSessionTable.via, "google"),
        kept ? ne(customerSessionTable.id, kept) : undefined,
      ),
    );
}

export const hasGoogle = sql<boolean>`exists (select from ${customerIdentityTable} where ${customerIdentityTable.customerId} = ${customerTable.id} and ${customerIdentityTable.provider} = 'google')`;

const SEEN_EVERY_MS = SEEN_EVERY_MINUTES * 60_000;

export async function customerOfToken(
  shop: HostStore,
  token: string,
  origin: string | null,
) {
  const session = await withTenant(shop.organizationId, async (tx) => {
    const [found] = await tx
      .select({
        sessionId: customerSessionTable.id,
        origin: customerSessionTable.origin,
        lastSeenAt: customerSessionTable.lastSeenAt,
        id: customerTable.id,
        email: customerTable.email,
        name: customerTable.name,
        hasPassword,
        google: hasGoogle,
      })
      .from(customerSessionTable)
      .innerJoin(
        customerTable,
        eq(customerTable.id, customerSessionTable.customerId),
      )
      .where(
        and(
          eq(customerSessionTable.tokenHash, tokenHash(token)),
          eq(customerSessionTable.storeId, shop.id),
          alive,
          isNotNull(customerTable.emailVerifiedAt),
        ),
      );
    const fromItsPage = !origin || origin === found?.origin;
    if (
      found &&
      fromItsPage &&
      Date.now() - found.lastSeenAt.getTime() > SEEN_EVERY_MS
    ) {
      await tx
        .update(customerSessionTable)
        .set({ lastSeenAt: sql`now()` })
        .where(
          and(
            eq(customerSessionTable.id, found.sessionId),
            lt(
              customerSessionTable.lastSeenAt,
              sql`now() - ${`${SEEN_EVERY_MINUTES} minutes`}::interval`,
            ),
          ),
        );
    }
    return found;
  });
  if (!session?.email || (origin && origin !== session.origin)) {
    return;
  }
  if (!(await entryOrigin(shop, session.origin))) {
    return;
  }
  const { email, google, hasPassword: password, id, name, sessionId } = session;
  return { id, email, name, hasPassword: password, google, sessionId };
}

export type SignedIn = NonNullable<Awaited<ReturnType<typeof customerOfToken>>>;

export interface Entering {
  entry: Entry;
  ip?: string | null;
  shop: Shop;
}

export async function accountOf(tx: Pick<Tx, "select">, customerId: string) {
  const [account] = await tx
    .select({
      id: customerTable.id,
      email: customerTable.email,
      name: customerTable.name,
      hasPassword,
      google: hasGoogle,
    })
    .from(customerTable)
    .where(eq(customerTable.id, customerId));
  if (!account?.email) {
    throw new Error("A sheet just proven has no email");
  }
  return { ...account, email: account.email };
}

const sessionColumns = {
  id: customerSessionTable.id,
  via: customerSessionTable.via,
  origin: customerSessionTable.origin,
  userAgent: customerSessionTable.userAgent,
  createdAt: customerSessionTable.createdAt,
  lastSeenAt: customerSessionTable.lastSeenAt,
};

export async function sessionsOf(tx: Pick<Tx, "select">, customer: SignedIn) {
  const sessions = await tx
    .select(sessionColumns)
    .from(customerSessionTable)
    .where(and(eq(customerSessionTable.customerId, customer.id), alive))
    .orderBy(
      desc(customerSessionTable.lastSeenAt),
      desc(customerSessionTable.id),
    );
  return sessions.map((session) => ({
    ...session,
    current: session.id === customer.sessionId,
  }));
}
