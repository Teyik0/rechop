import { withTenant } from "@rechop/server/lib/db";
import { lte, not, sql } from "drizzle-orm";

import {
  customerCodeTable,
  customerSessionTable,
} from "../../../../drizzle/schema";
import { alive } from "./sessions";

export const dropExpired = (organizationId: string) =>
  withTenant(organizationId, async (tx) => {
    await tx
      .delete(customerCodeTable)
      .where(lte(customerCodeTable.expiresAt, sql`now()`));
    await tx.delete(customerSessionTable).where(not(alive));
  });
