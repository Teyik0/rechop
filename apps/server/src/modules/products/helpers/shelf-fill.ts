import type { Tx } from "@rechop/server/lib/db";
import { withTenant } from "@rechop/server/lib/db";
import { and, asc, desc, eq, gt, inArray, not, or, sql } from "drizzle-orm";
import { log } from "evlog";

import {
  priceListListingTable,
  productTable,
  shelfListingTable,
  shelfTable,
} from "../../../../drizzle/schema";
import { lockPool } from "../../locations/helpers/queries";
import {
  SHELF_BATCH,
  SHELF_PAUSE_MS,
  SHELF_START,
  SHELF_WAIT_MS,
} from "../constants";
import { refreshShelves, shelfSold } from "./shelf";
import type { ShelfKey } from "./variant-states";

const { stockPoolId, priceListId, ready, filledTo } = shelfTable;

const isShelf = (shelf: ShelfKey) =>
  and(eq(stockPoolId, shelf.stockPoolId), eq(priceListId, shelf.priceListId));

export async function lockShelves(tx: Pick<Tx, "select">, shelves: ShelfKey[]) {
  await tx
    .select({ stockPoolId })
    .from(shelfTable)
    .where(or(...shelves.map(isShelf)))
    .orderBy(asc(stockPoolId), asc(priceListId))
    .for("no key update");
}

export async function lockReshelved(
  tx: Pick<Tx, "select">,
  from: ShelfKey,
  to: Partial<ShelfKey> & Pick<ShelfKey, "stockPoolId">,
) {
  if (
    from.stockPoolId === to.stockPoolId &&
    from.priceListId === to.priceListId
  ) {
    return false;
  }
  await lockShelves(tx, [
    from,
    ...(to.priceListId ? [{ ...to, priceListId: to.priceListId }] : []),
  ]);
  return true;
}

export async function openShelf(
  tx: Pick<Tx, "select" | "insert">,
  shelf: ShelfKey & { unpriced: boolean },
) {
  await tx
    .insert(shelfTable)
    .values({
      stockPoolId: shelf.stockPoolId,
      priceListId: shelf.priceListId,
      ready: shelf.unpriced,
    })
    .onConflictDoUpdate({
      target: [stockPoolId, priceListId],
      set: { ready: false, filledTo: null },
      setWhere: not(shelfSold(tx)),
    });
}

export async function restartShelves(tx: Pick<Tx, "update">, poolId: string) {
  await tx
    .update(shelfTable)
    .set({ ready: false, filledTo: null })
    .where(eq(stockPoolId, poolId));
}

async function clearShelf(tx: Tx, shelf: ShelfKey) {
  const listed = and(
    eq(shelfListingTable.stockPoolId, shelf.stockPoolId),
    eq(shelfListingTable.priceListId, shelf.priceListId),
  );
  const cleared = await tx
    .delete(shelfListingTable)
    .where(
      and(
        listed,
        inArray(
          shelfListingTable.productId,
          tx
            .select({ id: shelfListingTable.productId })
            .from(shelfListingTable)
            .where(listed)
            .limit(SHELF_BATCH),
        ),
      ),
    )
    .returning({ id: shelfListingTable.productId });
  if (!cleared.length) {
    await tx.delete(shelfTable).where(isShelf(shelf));
  }
}

async function fillBatch(tx: Tx, shelf: ShelfKey, after: string) {
  const { productId, priceListId: listId } = priceListListingTable;
  const batch = await tx
    .select({ id: productId })
    .from(priceListListingTable)
    .where(and(eq(listId, shelf.priceListId), gt(productId, after)))
    .orderBy(asc(productId))
    .limit(SHELF_BATCH);
  const ids = batch.map(({ id }) => id);
  if (ids.length) {
    const products = await tx
      .select({ kind: productTable.kind })
      .from(productTable)
      .where(inArray(productTable.id, ids))
      .orderBy(asc(productTable.id))
      .for("no key update");
    await refreshShelves(tx, {
      only: shelf,
      packs: products.some(({ kind }) => kind === "BUNDLE"),
      productIds: ids,
    });
  }
  await tx
    .update(shelfTable)
    .set({ filledTo: ids.at(-1) ?? after, ready: ids.length < SHELF_BATCH })
    .where(isShelf(shelf));
}

async function startShelf(tx: Pick<Tx, "update">, shelf: ShelfKey) {
  await tx
    .update(shelfTable)
    .set({ filledTo: SHELF_START })
    .where(isShelf(shelf));
}

const progress = (tx: Pick<Tx, "select">) => ({
  ready,
  filledTo,
  sold: sql<boolean>`${shelfSold(tx)}`,
  pending: sql<boolean>`${filledTo} is not distinct from ${SHELF_START} and age(${shelfTable}.xmin) <= age(pg_snapshot_xmin(pg_current_snapshot())::xid)`,
});

async function nextShelf(tx: Pick<Tx, "select">) {
  const [shelf] = await tx
    .select({ stockPoolId, priceListId, ...progress(tx) })
    .from(shelfTable)
    .where(or(not(ready), not(shelfSold(tx))))
    .orderBy(desc(shelfSold(tx)), sql`random()`)
    .limit(1);
  return shelf;
}

async function fillStep(organizationId: string) {
  const next = await withTenant(organizationId, nextShelf);
  if (!next) {
    return false;
  }
  if (next.pending) {
    await Bun.sleep(SHELF_PAUSE_MS);
    return true;
  }
  const starting = next.sold && !next.filledTo;
  const held = await withTenant(organizationId, async (tx) => {
    if (!starting) {
      await lockPool(tx, next.stockPoolId);
    }
    const [locked] = await tx
      .select({ ready })
      .from(shelfTable)
      .where(isShelf(next))
      .for(next.sold ? "no key update" : "update", { skipLocked: true });
    if (!locked) {
      return false;
    }
    const [shelf] = await tx
      .select(progress(tx))
      .from(shelfTable)
      .where(isShelf(next));
    if (
      shelf?.sold !== next.sold ||
      Boolean(shelf.filledTo) !== Boolean(next.filledTo)
    ) {
      return true;
    }
    if (!shelf.sold) {
      await clearShelf(tx, next);
    } else if (!(shelf.ready || shelf.pending)) {
      await (shelf.filledTo
        ? fillBatch(tx, next, shelf.filledTo)
        : startShelf(tx, next));
    }
    return true;
  });
  if (!held) {
    await Bun.sleep(SHELF_PAUSE_MS);
  }
  return true;
}

const running = new Map<string, Promise<void>>();
const requested = new Set<string>();

async function fillAll(organizationId: string) {
  try {
    let more = true;
    while (more) {
      requested.delete(organizationId);
      // biome-ignore lint/performance/noAwaitInLoops: each batch is one short transaction, so a sale never waits for the whole shelf
      more = (await fillStep(organizationId)) || requested.has(organizationId);
    }
  } catch (error) {
    log.error({ message: "Shelf not filled", organizationId, error });
  } finally {
    running.delete(organizationId);
  }
}

function startFill(organizationId: string) {
  requested.add(organizationId);
  const run = running.get(organizationId) ?? fillAll(organizationId);
  running.set(organizationId, run);
  return run;
}

export async function fillShelves(organizationId: string) {
  await Promise.race([startFill(organizationId), Bun.sleep(SHELF_WAIT_MS)]);
}

export async function shelfReady(
  tx: Pick<Tx, "select">,
  shelf: ShelfKey,
  organizationId: string,
) {
  const [found] = await tx
    .select({ ready })
    .from(shelfTable)
    .where(isShelf(shelf));
  if (!(found?.ready || running.has(organizationId))) {
    startFill(organizationId);
  }
  return found?.ready ?? false;
}
