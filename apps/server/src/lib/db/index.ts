import { SQL } from "bun";
import type { AnyColumn, SQLWrapper } from "drizzle-orm";
import { DrizzleQueryError, sql, TransactionRollbackError } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import type { HTTPError } from "elysia";

import { relations } from "../../../drizzle/relations";
import type { languageCode } from "../../modules/locales/model";
import type { status } from "../../modules/payments/model";
import type { sales } from "../../modules/platform/model";
import type { currency } from "../../modules/price-lists/model";
import type { plan } from "../../modules/subscriptions/model";
import { env } from "../env";
import { instrument } from "./instrumentation";
import { setTenant } from "./tenant";

const ROLE_BOUND_BY_ROW_SECURITY = "rechop_app";

export const db = drizzle({
  client: instrument(
    new SQL({
      url: env.DATABASE_URL,
      connection: {
        role: ROLE_BOUND_BY_ROW_SECURITY,
        statement_timeout: "8s",
        idle_in_transaction_session_timeout: "30s",
      },
    }),
  ),
  relations,
});

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const withTenant = <T>(
  organizationId: string,
  run: (tx: Tx) => Promise<T>,
  config?: Parameters<typeof db.transaction>[1],
) =>
  db.transaction(async (tx) => {
    await setTenant(tx, organizationId);
    return await run(tx);
  }, config);

export async function allOrNothing<T>(
  organizationId: string,
  run: (tx: Tx) => Promise<T>,
) {
  let refused: (T & Error) | undefined;
  try {
    return await withTenant(organizationId, async (tx) => {
      const result = await run(tx);
      if (result instanceof Error) {
        refused = result;
        tx.rollback();
      }
      return result;
    });
  } catch (error) {
    if (refused && error instanceof TransactionRollbackError) {
      return refused;
    }
    throw error;
  }
}

export async function storeShop(storeId: string) {
  const [store] = await db.execute<{
    organizationId: string;
    name: string;
    priceListId: string;
    currency: currency;
    locales: { code: languageCode; isDefault: boolean }[];
  }>(sql`select * from store_shop(${storeId})`);
  return store;
}

export async function storeHandleFree(handle: string) {
  const [row] = await db.execute<{ free: boolean }>(
    sql`select store_handle_free(${handle}) as free`,
  );
  return row?.free === true;
}

export async function referencedImageKeys(keys: string[]) {
  const rows = await db.execute<{ key: string }>(
    sql`select referenced_image_keys as key from referenced_image_keys(${pgArray(keys)}::text[])`,
  );
  return new Set(rows.map(({ key }) => key));
}

export async function paymentAccountTenant(stripeAccountId: string) {
  const [account] = await db.execute<{ organizationId: string; id: string }>(
    sql`select * from payment_account_tenant(${stripeAccountId})`,
  );
  return account;
}

export async function subscriptionTenant(
  customer: string | { id: string } | null,
) {
  const id = typeof customer === "string" ? customer : customer?.id;
  const [row] = await db.execute<{ tenant: string | null }>(
    sql`select subscription_tenant(${id ?? null}) as tenant`,
  );
  return row?.tenant ?? undefined;
}

export async function customerTenants(tx: Pick<Tx, "execute">, userId: string) {
  const tenants = await tx.execute<{ organizationId: string }>(
    sql`select * from customer_tenants(${userId})`,
  );
  return tenants.map(({ organizationId }) => organizationId);
}

export async function tenantsToSweep(resendHours: number) {
  const rows = await db.execute<{ organizationId: string }>(
    sql`select * from tenants_to_sweep(make_interval(hours => ${resendHours}::int))`,
  );
  return rows.map(({ organizationId }) => organizationId);
}

export async function platformMerchants(
  since: SQLWrapper,
  organizationId: string | null = null,
) {
  return await db.execute<{
    id: string;
    name: string;
    createdAt: Date;
    ownerName: string | null;
    ownerEmail: string | null;
    stores: number;
    plan: plan;
    products: number;
    priced: boolean;
    ships: boolean;
    hasTexts: boolean;
    siren: string | null;
    hasSite: boolean;
    paymentStatus: status | null;
    paymentDueBy: Date | null;
    stripeAccountId: string | null;
    firstSaleAt: Date | null;
    lastSaleAt: Date | null;
    sales: sales;
    customerAccounts: number;
  }>(sql`select * from platform_merchants(${since}, ${organizationId}::text)`);
}

export async function hostStore(host: string) {
  const [store] = await db.execute<{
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
