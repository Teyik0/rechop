import type { Tx } from "@rechop/server/lib/db";
import { and, eq, gt, lte, sql } from "drizzle-orm";

import { customerCodeTable } from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import type { CodePurpose } from "../constants";
import { CODE_ATTEMPTS, CODE_MINUTES } from "../constants";
import { codeHash, newCode, sameHash } from "./secrets";

export interface Asked {
  email: string;
  purpose: CodePurpose;
}

export async function issueCode(
  tx: Tx,
  {
    email,
    googleSubject,
    locale,
    purpose,
  }: Asked & { googleSubject?: string; locale: languageCode },
) {
  await tx
    .delete(customerCodeTable)
    .where(lte(customerCodeTable.expiresAt, sql`now()`));
  const id = Bun.randomUUIDv7();
  const code = newCode();
  await tx.insert(customerCodeTable).values({
    id,
    purpose,
    email,
    locale,
    googleSubject,
    codeHash: codeHash(id, code),
    expiresAt: sql`now() + ${`${CODE_MINUTES} minutes`}::interval`,
  });
  return { id, code };
}

const live = ({ id, email, purpose }: Asked & { id: string }) =>
  and(
    eq(customerCodeTable.id, id),
    eq(customerCodeTable.email, email),
    eq(customerCodeTable.purpose, purpose),
    gt(customerCodeTable.expiresAt, sql`now()`),
  );

export async function isRight(
  tx: Pick<Tx, "select">,
  { code, ...asked }: Asked & { code: string; id: string },
) {
  const [held] = await tx
    .select({ codeHash: customerCodeTable.codeHash })
    .from(customerCodeTable)
    .where(live(asked));
  return (
    held !== undefined && sameHash(held.codeHash, codeHash(asked.id, code))
  );
}

export async function takeCode(
  tx: Tx,
  { id, code, email, purpose }: Asked & { code: string; id: string },
) {
  const own = eq(customerCodeTable.id, id);
  const [held] = await tx
    .select({
      attempts: customerCodeTable.attempts,
      codeHash: customerCodeTable.codeHash,
      googleSubject: customerCodeTable.googleSubject,
      locale: customerCodeTable.locale,
    })
    .from(customerCodeTable)
    .where(live({ id, email, purpose }))
    .for("update");
  if (!held) {
    return;
  }
  const right = sameHash(held.codeHash, codeHash(id, code));
  if (right || held.attempts + 1 >= CODE_ATTEMPTS) {
    await tx.delete(customerCodeTable).where(own);
  } else {
    await tx
      .update(customerCodeTable)
      .set({ attempts: held.attempts + 1 })
      .where(own);
  }
  return right
    ? { googleSubject: held.googleSubject, locale: held.locale }
    : undefined;
}

export interface Typed {
  id: string;
  value: string;
}

export const tried = (
  email: string,
  purpose: CodePurpose,
  { id, value }: Typed,
) => ({
  id,
  code: value,
  email,
  purpose,
});
