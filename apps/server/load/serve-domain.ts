import { SQL } from "bun";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";

import { relations } from "../drizzle/relations";
import { storeTable } from "../drizzle/schema";
import { setTenant } from "../src/lib/tenant";
import {
  addDomains,
  removeDomains,
} from "../src/modules/stores/helpers/writes";

const args = Bun.argv.slice(2);
const remove = args[0] === "--remove";
const [handle, ...hosts] = remove ? args.slice(1) : args;
const url = Bun.env.DATABASE_URL;
if (!(url && handle && hosts.length > 0)) {
  throw new Error(
    "Usage: DATABASE_URL=<url> bun load/serve-domain.ts [--remove] <store handle> <host>...",
  );
}

const db = drizzle({ client: new SQL(url), relations });
try {
  const written = await db.transaction(async (tx) => {
    const [store] = await tx
      .select({ id: storeTable.id, organizationId: storeTable.organizationId })
      .from(storeTable)
      .where(eq(storeTable.handle, handle));
    if (!store) {
      throw new Error(`No store has the handle ${handle}`);
    }
    await setTenant(tx, store.organizationId);
    return remove
      ? await removeDomains(tx, store.id, hosts)
      : await addDomains(tx, store.id, hosts);
  });
  console.log(
    written.length > 0
      ? `✓ ${handle} ${remove ? "no longer serves" : "now serves"} ${written.join(", ")}`
      : `Nothing to change: ${handle} ${remove ? "does not serve" : "already serves"} ${hosts.join(", ")}`,
  );
} finally {
  await db.$client.close();
}
