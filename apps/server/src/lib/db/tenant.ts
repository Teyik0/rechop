import type { SQLWrapper } from "drizzle-orm";
import { sql } from "drizzle-orm";

export const NO_TENANT = "";

export const setTenant = async (
  tx: { execute: (query: SQLWrapper) => PromiseLike<unknown> },
  organizationId: string,
) => {
  await tx.execute(
    sql`select set_config('app.organization_id', ${organizationId}, true)`,
  );
};

export const currentTenant = sql<string>`current_setting('app.organization_id', true)`;
