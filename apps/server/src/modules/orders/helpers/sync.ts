import { sync } from "@spice-world/server/lib/sync";
import { invalidateSync } from "@teyik0/furin/sync";
import { log } from "evlog";

import { ORDER_READS, STOCK_READS } from "../constants";

export async function journalOrderChange({
  id,
  userId,
  stockMoved,
}: {
  id: string;
  userId: string;
  stockMoved: boolean;
}) {
  const provenance = { principal: userId };
  try {
    await Promise.all([
      invalidateSync(sync, "/orders/:id", { id }, provenance),
      ...[...ORDER_READS, ...(stockMoved ? STOCK_READS : [])].map((read) =>
        invalidateSync(sync, read, undefined, provenance),
      ),
    ]);
  } catch (error) {
    log.warn({ message: "Order change not journaled", id, error });
  }
}
