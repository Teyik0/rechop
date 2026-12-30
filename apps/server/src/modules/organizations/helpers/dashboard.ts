import type { Tx } from "@rechop/server/lib/db";
import { db } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import type { SQL } from "drizzle-orm";
import { eq } from "drizzle-orm";

import { organizationTable } from "../../../../drizzle/schema";
import { ORGANIZATION_PATH } from "../constants";

export async function dashboardOf(
  organizationId: string | SQL<string>,
  tx: Pick<Tx, "select"> = db,
) {
  const [organization] = await tx
    .select({ slug: organizationTable.slug })
    .from(organizationTable)
    .where(eq(organizationTable.id, organizationId));
  if (!organization) {
    throw new Error("No organization to open the dashboard of");
  }
  return (page: string) =>
    new URL(
      `${ORGANIZATION_PATH}/${organization.slug}${page}`,
      env.DASHBOARD_URL,
    ).href;
}
