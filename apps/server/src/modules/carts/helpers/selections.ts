import type { Tx } from "@spice-world/server/lib/db";
import { rowColumn } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";

import {
  cartItemSelectionTable,
  cartItemTable,
  cartTable,
} from "../../../../drizzle/schema";
import { MAX_QUANTITY } from "../../orders/constants";
import { configKey } from "../../orders/helpers/bundles";
import type { Selection } from "./choices";

export interface CartLineWrite {
  quantity: number;
  selections: Selection[];
  variantId: string;
}

export interface ChoiceDrop {
  bundleVariantIds?: string[];
  memberships?: { collectionId: string; productId: string }[];
  optionIds?: string[];
  slotIds?: string[];
  variantIds?: string[];
}

const capped = (quantity: number) => Math.min(quantity, MAX_QUANTITY);

const pgArray = (values: (string | number)[]) =>
  `{${values.map((value) => JSON.stringify(String(value))).join(",")}}`;

const dropped = ({
  bundleVariantIds = [],
  optionIds = [],
  slotIds = [],
  variantIds = [],
  memberships = [],
}: ChoiceDrop) => {
  const {
    bundleVariantId,
    optionId,
    slotId,
    variantId,
    collectionId,
    productId,
  } = cartItemSelectionTable;
  return or(
    bundleVariantIds.length
      ? inArray(bundleVariantId, bundleVariantIds)
      : undefined,
    optionIds.length ? inArray(optionId, optionIds) : undefined,
    slotIds.length ? inArray(slotId, slotIds) : undefined,
    variantIds.length ? inArray(variantId, variantIds) : undefined,
    ...memberships.map((member) =>
      and(
        eq(collectionId, member.collectionId),
        eq(productId, member.productId),
      ),
    ),
  );
};

export async function writeCartSelections(
  tx: Tx,
  {
    set,
    drop,
  }: {
    drop?: ChoiceDrop;
    set?: {
      addedBy?: string | null;
      combine: "add" | "max";
      lines: CartLineWrite[];
      userId: string;
    };
  },
) {
  if (set?.lines.length) {
    const { userId, addedBy, combine } = set;
    const grouped = new Map<string, CartLineWrite & { configKey: string }>();
    for (const line of set.lines) {
      const key = configKey(line.selections);
      const at = `${line.variantId}/${key}`;
      const held = grouped.get(at);
      grouped.set(at, {
        ...line,
        configKey: key,
        quantity: capped((held?.quantity ?? 0) + line.quantity),
      });
    }
    const rows = [...grouped.values()].map((line) => ({
      ...line,
      id: Bun.randomUUIDv7(),
    }));
    const held = rowColumn("excluded", cartItemTable.quantity);
    const written = await tx
      .insert(cartItemTable)
      .values(
        rows.map((row) => ({
          id: row.id,
          userId,
          variantId: row.variantId,
          configKey: row.configKey,
          quantity: row.quantity,
          addedBy,
        })),
      )
      .onConflictDoUpdate({
        target: [
          cartItemTable.userId,
          cartItemTable.variantId,
          cartItemTable.configKey,
        ],
        set: {
          quantity:
            combine === "add"
              ? sql`least(${cartItemTable.quantity} + ${held}, ${MAX_QUANTITY}::int)`
              : sql`greatest(${cartItemTable.quantity}, ${held})`,
          ...(addedBy === undefined
            ? {}
            : { addedBy: rowColumn("excluded", cartItemTable.addedBy) }),
        },
      })
      .returning({ id: cartItemTable.id });
    const created = new Set(written.map(({ id }) => id));
    const selections = rows.flatMap(({ id, selections: chosen }) =>
      created.has(id)
        ? chosen.map((selection) => ({ ...selection, cartItemId: id }))
        : [],
    );
    if (selections.length) {
      await tx.insert(cartItemSelectionTable).values(selections);
    }
  }
  const where = drop && dropped(drop);
  if (!where) {
    return;
  }
  const holders = await tx
    .selectDistinct({ userId: cartItemTable.userId })
    .from(cartItemSelectionTable)
    .innerJoin(
      cartItemTable,
      eq(cartItemTable.id, cartItemSelectionTable.cartItemId),
    )
    .where(where);
  if (!holders.length) {
    return;
  }
  await tx
    .select({ userId: cartTable.userId })
    .from(cartTable)
    .where(
      inArray(
        cartTable.userId,
        holders.map(({ userId }) => userId),
      ),
    )
    .orderBy(asc(cartTable.userId))
    .for("no key update");
  const removed = await tx
    .delete(cartItemSelectionTable)
    .where(where)
    .returning({ cartItemId: cartItemSelectionTable.cartItemId });
  const touched = await tx
    .selectDistinct({
      userId: cartItemTable.userId,
      variantId: cartItemTable.variantId,
    })
    .from(cartItemTable)
    .where(
      inArray(cartItemTable.id, [
        ...new Set(removed.map(({ cartItemId }) => cartItemId)),
      ]),
    );
  const lines = await tx
    .select({
      id: cartItemTable.id,
      userId: cartItemTable.userId,
      variantId: cartItemTable.variantId,
      configKey: cartItemTable.configKey,
      quantity: cartItemTable.quantity,
    })
    .from(cartItemTable)
    .where(
      sql`(${cartItemTable.userId}, ${cartItemTable.variantId}) in (select * from unnest(${pgArray(touched.map(({ userId }) => userId))}::text[], ${pgArray(touched.map(({ variantId }) => variantId))}::uuid[]))`,
    )
    .orderBy(asc(cartItemTable.createdAt), asc(cartItemTable.id));
  const kept = await tx
    .select({
      cartItemId: cartItemSelectionTable.cartItemId,
      slotId: cartItemSelectionTable.slotId,
      optionId: cartItemSelectionTable.optionId,
      variantId: cartItemSelectionTable.variantId,
      quantity: cartItemSelectionTable.quantity,
    })
    .from(cartItemSelectionTable)
    .where(
      inArray(
        cartItemSelectionTable.cartItemId,
        lines.map(({ id }) => id),
      ),
    );
  const selectionsOf = Map.groupBy(kept, ({ cartItemId }) => cartItemId);
  const groups = Map.groupBy(
    lines.map((line) => ({
      ...line,
      next: configKey(selectionsOf.get(line.id) ?? []),
    })),
    ({ userId, variantId, next }) => `${userId}/${variantId}/${next}`,
  );
  const losers = [...groups.values()].flatMap(([, ...rest]) =>
    rest.map(({ id }) => id),
  );
  if (losers.length) {
    await tx.delete(cartItemTable).where(inArray(cartItemTable.id, losers));
  }
  const updates = [...groups.values()].flatMap((group) => {
    const [first] = group as [(typeof group)[number]];
    const quantity = capped(
      group.reduce((sum, line) => sum + line.quantity, 0),
    );
    return first.next === first.configKey && quantity === first.quantity
      ? []
      : [{ id: first.id, configKey: first.next, quantity }];
  });
  if (updates.length) {
    const ids = updates.map(({ id }) => id);
    await tx
      .update(cartItemTable)
      .set({
        configKey: sql`changed.key`,
        quantity: sql`changed.quantity`,
      })
      .from(
        sql`unnest(${pgArray(ids)}::uuid[], ${pgArray(updates.map((update) => update.configKey))}::text[], ${pgArray(updates.map(({ quantity }) => quantity))}::int[]) as changed(id, key, quantity)`,
      )
      .where(
        and(
          inArray(cartItemTable.id, ids),
          eq(cartItemTable.id, sql`changed.id`),
        ),
      );
  }
}
