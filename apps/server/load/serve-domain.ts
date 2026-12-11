import { SQL } from "bun";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";

import { relations } from "../drizzle/relations";
import { storeTable } from "../drizzle/schema";
import { addDomains } from "../src/modules/stores/helpers/writes";

const [handle, ...hosts] = Bun.argv.slice(2);
const url = Bun.env.DATABASE_URL;
if (!(url && handle && hosts.length > 0)) {
  throw new Error(
    "Usage: DATABASE_URL=<url> bun load/serve-domain.ts <store handle> <host>...",
  );
}

const db = drizzle({ client: new SQL(url), relations });
try {
  const added = await db.transaction(async (tx) => {
    const [store] = await tx
      .select({ id: storeTable.id, organizationId: storeTable.organizationId })
      .from(storeTable)
      .where(eq(storeTable.handle, handle));
    if (!store) {
      throw new Error(`No store has the handle ${handle}`);
    }
    await tx.execute(
      sql`select set_config('app.organization_id', ${store.organizationId}, true)`,
    );
    return await addDomains(tx, store.id, hosts);
  });
  console.log(
    added.length > 0
      ? `✓ ${handle} now serves ${added.join(", ")}`
      : `${handle} already serves ${hosts.join(", ")}`,
  );
} finally {
  await db.$client.close();
}
