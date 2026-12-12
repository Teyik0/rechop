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

export const platformDb = drizzle({
  client: instrument(
    new SQL({
      url: env.DATABASE_URL,
      connection: { statement_timeout: "8s" },
    }),
  ),
  relations,
});

export type Tx = Parameters<Parameters<typeof platformDb.transaction>[0]>[0];

export const withTenant = <T>(
  organizationId: string,
  run: (tx: Tx) => Promise<T>,
  config?: Parameters<typeof platformDb.transaction>[1],
) =>
  platformDb.transaction(async (tx) => {
    await setTenant(tx, organizationId);
    return await run(tx);
  }, config);

export async function storeShop(storeId: string) {
  const [store] = await platformDb.execute<{
    organizationId: string;
    name: string;
    locales: { code: languageCode; isDefault: boolean }[];
  }>(sql`select * from store_shop(${storeId})`);
  return store;
}

export async function referencedImageKeys(keys: string[]) {
  const rows = await platformDb.execute<{ key: string }>(
    sql`select referenced_image_keys as key from referenced_image_keys(${pgArray(keys)}::text[])`,
  );
  return new Set(rows.map(({ key }) => key));
}

export async function orderTenant(orderId: string) {
  const [order] = await platformDb.execute<{ tenant: string | null }>(
    sql`select order_tenant(${orderId}) as tenant`,
  );
  return order?.tenant ?? undefined;
}

export async function paymentTenant(paymentIntentId: string) {
  const [order] = await platformDb.execute<{ tenant: string | null }>(
    sql`select payment_tenant(${paymentIntentId}) as tenant`,
  );
  return order?.tenant ?? undefined;
}

export async function userOrderTenants(userId: string) {
  const rows = await platformDb.execute<{ tenant: string }>(
    sql`select user_order_tenants as tenant from user_order_tenants(${userId})`,
  );
  return rows.map(({ tenant }) => tenant);
}

export async function hostStore(host: string) {
  const [store] = await platformDb.execute<{
    id: string;
    organizationId: string;
  }>(sql`select * from host_store(${host})`);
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
