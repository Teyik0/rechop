import { SQL } from "bun";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";

import { relations } from "../drizzle/relations";
import { storeTable } from "../drizzle/schema";
import { setTenant } from "../src/lib/db/tenant";
import { HOST_TTL_MS } from "../src/modules/stores/constants";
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

if (remove && !Bun.env.STOREFRONT_SOCKET) {
  throw new Error(
    "--remove needs STOREFRONT_SOCKET and PROXY_SECRET to purge the storefront: see load/README.md",
  );
}

const db = drizzle({ client: new SQL(url), relations });
try {
  const { written, organizationId } = await db.transaction(async (tx) => {
    const [store] = await tx
      .select({ id: storeTable.id, organizationId: storeTable.organizationId })
      .from(storeTable)
      .where(eq(storeTable.handle, handle));
    if (!store) {
      throw new Error(`No store has the handle ${handle}`);
    }
    await setTenant(tx, store.organizationId);
    return {
      organizationId: store.organizationId,
      written: remove
        ? await removeDomains(tx, store.id, hosts)
        : await addDomains(tx, store.id, hosts),
    };
  });
  console.log(
    written.length > 0
      ? `✓ ${handle} ${remove ? "no longer serves" : "now serves"} ${written.join(", ")}`
      : `Nothing to change: ${handle} ${remove ? "does not serve" : "already serves"} ${hosts.join(", ")}`,
  );
  if (remove) {
    const { purge, tag } = await import("../src/lib/cdn");
    const gone = hosts.map(tag.host);
    const purged = [await purge(organizationId, { gone })];
    console.log(`Purging the storefront again in ${HOST_TTL_MS / 1000} s…`);
    await Bun.sleep(HOST_TTL_MS);
    purged.push(await purge(organizationId, { gone }));
    if (purged.includes(false)) {
      throw new Error(
        "The storefront purge failed: run the same command again to purge these domains again",
      );
    }
    console.log(`✓ The storefront no longer serves ${hosts.join(", ")}`);
  }
} finally {
  await db.$client.close();
}
