import type { Tx } from "@rechop/server/lib/db";
import { and, eq, ne } from "drizzle-orm";

import {
  localeTable,
  memberTable,
  organizationTable,
  sessionTable,
  userTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { LANGUAGES } from "../../locales/model";
import { handleOf } from "../../stores/handle";
import {
  CONFIRMED_LOGIN_METHODS,
  LOGIN_METHOD_COOKIE,
  RESERVED_SLUGS,
} from "../constants";
import { hasUnconfirmedPassword } from "./sign-ins";

const UNNAMED = "organization";
const SLUG_ID = 8;

export const confirmedSignIn = async (request: Request, userId: string) =>
  CONFIRMED_LOGIN_METHODS.has(
    new Bun.CookieMap(request.headers.get("cookie") ?? "").get(
      LOGIN_METHOD_COOKIE,
    ) ?? "",
  ) || !(await hasUnconfirmedPassword(userId));

export async function belongsToTeam(tx: Tx, userId: string) {
  await tx
    .select({ id: userTable.id })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .for("no key update");
  return (await tx.$count(memberTable, eq(memberTable.userId, userId))) > 0;
}

export async function addOrganization(
  tx: Tx,
  {
    name,
    userId,
    sessionId,
  }: { name: string; userId: string; sessionId: string },
) {
  const id = crypto.randomUUID();
  const now = new Date();
  const named = handleOf(name) || UNNAMED;
  const suffixed = `${named}-${id.slice(0, SLUG_ID)}`;
  const slug = Object.hasOwn(RESERVED_SLUGS, named) ? suffixed : named;
  const [opened] = await tx
    .insert(organizationTable)
    .values({ id, name, slug, createdAt: now })
    .onConflictDoNothing({ target: organizationTable.slug })
    .returning({ id: organizationTable.id });
  if (!opened) {
    await tx
      .insert(organizationTable)
      .values({ id, name, slug: suffixed, createdAt: now });
  }
  await tx.insert(memberTable).values({
    id: crypto.randomUUID(),
    organizationId: id,
    userId,
    role: "owner",
    createdAt: now,
  });
  await tx
    .update(sessionTable)
    .set({ activeOrganizationId: id })
    .where(eq(sessionTable.id, sessionId));
  await tx
    .delete(sessionTable)
    .where(
      and(eq(sessionTable.userId, userId), ne(sessionTable.id, sessionId)),
    );
  return id;
}

export async function addFirstLocale(tx: Tx, code: languageCode) {
  await tx.insert(localeTable).values({
    code,
    searchConfig: LANGUAGES[code],
    enabled: true,
    isDefault: true,
  });
}
