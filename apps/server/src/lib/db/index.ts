import { SQL } from "bun";
import type { AnyColumn, SQLWrapper } from "drizzle-orm";
import { DrizzleQueryError, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import type { HTTPError } from "elysia";

import { relations } from "../../../drizzle/relations";
import type { languageCode } from "../../modules/locales/model";
import { env } from "../env";
import { instrument } from "./instrumentation";
import { setTenant } from "./tenant";

export const db = drizzle({
  client: instrument(
    new SQL({
      url: env.DATABASE_URL,
      connection: { statement_timeout: "8s" },
    }),
  ),
  relations,
});

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const withTenant = <T>(
  organizationId: string,
  run: (tx: Tx) => Promise<T>,
) =>
  db.transaction(async (tx) => {
    await setTenant(tx, organizationId);
    return await run(tx);
  });

export async function storeShop(storeId: string) {
  const [store] = await db.execute<{
    organizationId: string;
    name: string;
    locales: { code: languageCode; isDefault: boolean }[];
  }>(sql`select * from store_shop(${storeId})`);
  return store;
}

export async function hostStore(host: string) {
  const [store] = await db.execute<{ id: string; organizationId: string }>(
    sql`select * from host_store(${host})`,
  );
  return store;
}

export const rowColumn = <TColumn extends AnyColumn>(
  row: "old" | "new" | "excluded",
  column: TColumn,
) =>
  sql<
    TColumn["_"]["data"]
  >`${sql.raw(row)}.${sql.identifier(column.name)}`.mapWith(column);

export const SNAPSHOT = {
  isolationLevel: "repeatable read",
  accessMode: "read only",
} as const;

export const pgArray = (values: readonly (string | number)[]) =>
  `{${values.map((value) => JSON.stringify(String(value))).join(",")}}`;

export const anyOf = (
  column: SQLWrapper,
  values: readonly string[],
  type: "uuid" | "text" = "uuid",
) => sql`${column} = any(${pgArray(values)}::${sql.raw(type)}[])`;

type ConstraintFailure = (new () => HTTPError) & {
  constraints: readonly string[];
};

export async function catchConstraints<
  T,
  const F extends readonly ConstraintFailure[],
>(failures: F, write: Promise<T>): Promise<T | InstanceType<F[number]>> {
  try {
    return await write;
  } catch (error) {
    const cause = error instanceof DrizzleQueryError ? error.cause : error;
    const Failure =
      cause instanceof SQL.PostgresError &&
      failures.find(({ constraints }) =>
        constraints.includes(`${cause.errno}:${cause.constraint}`),
      );
    if (Failure) {
      return new Failure() as InstanceType<F[number]>;
    }
    throw error;
  }
}
