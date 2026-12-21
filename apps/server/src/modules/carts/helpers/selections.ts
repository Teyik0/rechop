import type { Tx } from "@rechop/server/lib/db";
import { anyOf, pgArray, rowColumn } from "@rechop/server/lib/db";
import { asc, eq, or, sql } from "drizzle-orm";

import {
  cartItemSelectionTable,
  cartItemTable,
  cartTable,
} from "../../../../drizzle/schema";
import { MAX_QUANTITY } from "../../orders/constants";
import { configKey } from "../../orders/helpers/bundles";
import type { Selection } from "./choices";
import type { CartKey } from "./queries";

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
      ? anyOf(bundleVariantId, bundleVariantIds)
      : undefined,
    optionIds.length ? anyOf(optionId, optionIds) : undefined,
    slotIds.length ? anyOf(slotId, slotIds) : undefined,
    variantIds.length ? anyOf(variantId, variantIds) : undefined,
    memberships.length
      ? sql`(${collectionId}, ${productId}) in (select * from unnest(${pgArray(memberships.map((member) => member.collectionId))}::uuid[], ${pgArray(memberships.map((member) => member.productId))}::uuid[]))`
      : undefined,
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
      cart: CartKey;
      lines: CartLineWrite[];
    };
  },
) {
  if (set?.lines.length) {
    const { cart, addedBy, combine } = set;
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
          ...cart,
          variantId: row.variantId,
          configKey: row.configKey,
          quantity: row.quantity,
          addedBy,
        })),
      )
      .onConflictDoUpdate({
        target: [
          cartItemTable.storeId,
          cartItemTable.customerId,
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
    .selectDistinct({
      storeId: cartItemTable.storeId,
      customerId: cartItemTable.customerId,
    })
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
    .select({ customerId: cartTable.customerId })
    .from(cartTable)
    .where(
      sql`(${cartTable.storeId}, ${cartTable.customerId}) in (select * from unnest(${pgArray(holders.map(({ storeId }) => storeId))}::uuid[], ${pgArray(holders.map(({ customerId }) => customerId))}::uuid[]))`,
    )
    .orderBy(asc(cartTable.storeId), asc(cartTable.customerId))
    .for("no key update");
  const removed = await tx
    .delete(cartItemSelectionTable)
    .where(where)
    .returning({ cartItemId: cartItemSelectionTable.cartItemId });
  const touched = await tx
    .selectDistinct({
      storeId: cartItemTable.storeId,
      customerId: cartItemTable.customerId,
      variantId: cartItemTable.variantId,
    })
    .from(cartItemTable)
    .where(
      anyOf(cartItemTable.id, [
        ...new Set(removed.map(({ cartItemId }) => cartItemId)),
      ]),
    );
  const lines = await tx
    .select({
      id: cartItemTable.id,
      storeId: cartItemTable.storeId,
      customerId: cartItemTable.customerId,
      variantId: cartItemTable.variantId,
      configKey: cartItemTable.configKey,
      quantity: cartItemTable.quantity,
    })
    .from(cartItemTable)
    .where(
      sql`(${cartItemTable.storeId}, ${cartItemTable.customerId}, ${cartItemTable.variantId}) in (select * from unnest(${pgArray(touched.map(({ storeId }) => storeId))}::uuid[], ${pgArray(touched.map(({ customerId }) => customerId))}::uuid[], ${pgArray(touched.map(({ variantId }) => variantId))}::uuid[]))`,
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
      anyOf(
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
    ({ storeId, customerId, variantId, next }) =>
      `${storeId}/${customerId}/${variantId}/${next}`,
  );
  const losers = [...groups.values()].flatMap(([, ...rest]) =>
    rest.map(({ id }) => id),
  );
  if (losers.length) {
    await tx.delete(cartItemTable).where(anyOf(cartItemTable.id, losers));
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
      .where(eq(cartItemTable.id, sql`changed.id`));
  }
}
