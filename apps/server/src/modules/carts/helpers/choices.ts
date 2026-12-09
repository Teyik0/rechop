import type { Tx } from "@spice-world/server/lib/db";
import { asc, inArray } from "drizzle-orm";

import {
  collectionProductTable,
  productTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import type { SlotRow } from "../../orders/helpers/bundles";
import {
  readMemberships,
  readPicks,
  readSlots,
} from "../../orders/helpers/bundles";
import type * as OrderModel from "../../orders/model";
import {
  ChoiceNotExpected,
  ChoiceOptionNotFound,
  ChoiceQuantityMismatch,
  ChoiceRequired,
  ChoiceSlotMissing,
  ChoiceVariantMissing,
  ChoiceVariantNotEligible,
} from "../errors";

export interface Selection {
  bundleVariantId: string;
  collectionId: string | null;
  optionId: string;
  picks: boolean;
  productId: string | null;
  quantity: number;
  slotId: string;
  variantId: string | null;
}

export type ChoiceProblem =
  | ChoiceNotExpected
  | ChoiceOptionNotFound
  | ChoiceQuantityMismatch
  | ChoiceRequired
  | ChoiceSlotMissing
  | ChoiceVariantMissing
  | ChoiceVariantNotEligible;

const pickedIds = (items: OrderModel.cartItem[]) => [
  ...new Set(
    items.flatMap(({ selections = [] }) =>
      selections.flatMap(({ variantId }) => variantId ?? []),
    ),
  ),
];

export async function lockChoices(tx: Tx, items: OrderModel.cartItem[]) {
  const variantIds = [
    ...new Set([
      ...items.map(({ variantId }) => variantId),
      ...pickedIds(items),
    ]),
  ];
  const locked = variantIds.length
    ? await tx
        .select({
          id: productVariantTable.id,
          productId: productVariantTable.productId,
        })
        .from(productVariantTable)
        .where(inArray(productVariantTable.id, variantIds))
        .orderBy(asc(productVariantTable.id))
        .for("share")
    : [];
  const picked = new Set(pickedIds(items));
  const products = [
    ...new Set(
      locked.flatMap(({ id, productId }) =>
        picked.has(id) ? [productId] : [],
      ),
    ),
  ];
  if (products.length) {
    await tx
      .select({ id: productTable.id })
      .from(productTable)
      .where(inArray(productTable.id, products))
      .orderBy(asc(productTable.id))
      .for("key share");
    await tx
      .select({ productId: collectionProductTable.productId })
      .from(collectionProductTable)
      .where(inArray(collectionProductTable.productId, products))
      .orderBy(
        asc(collectionProductTable.collectionId),
        asc(collectionProductTable.productId),
      )
      .for("key share");
  }
  return new Set(locked.map(({ id }) => id));
}

interface Reviewed {
  problems: ChoiceProblem[];
  selections: Selection[];
}

const isChoiceSlot = (options: SlotRow[]) =>
  options.length > 1 || options.some(({ picks }) => picks);

type Eligible = (collectionId: string, variantId: string) => string | undefined;

function resolveChoices(
  variantId: string,
  selections: OrderModel.choice[],
  optionOf: Map<string, SlotRow>,
  eligible: Eligible,
) {
  const unknown: string[] = [];
  const missing: string[] = [];
  const ineligible: string[] = [];
  const rows: Selection[] = [];
  for (const { optionId, variantId: picked, quantity } of selections) {
    const option = optionOf.get(optionId);
    const productId =
      option?.picks && picked
        ? eligible(option.collectionId as string, picked)
        : undefined;
    if (!option) {
      unknown.push(optionId);
    } else if (option.picks && !picked) {
      missing.push(optionId);
    } else if (picked && !productId) {
      ineligible.push(picked);
    } else {
      rows.push({
        bundleVariantId: variantId,
        slotId: option.slotId,
        optionId,
        picks: option.picks,
        collectionId: option.collectionId,
        productId: productId ?? null,
        variantId: picked ?? null,
        quantity,
      });
    }
  }
  return {
    rows,
    problems: [
      ...(unknown.length ? [new ChoiceOptionNotFound(unknown)] : []),
      ...(missing.length ? [new ChoiceVariantMissing(missing)] : []),
      ...(ineligible.length ? [new ChoiceVariantNotEligible(ineligible)] : []),
    ],
  };
}

function slotProblems(
  choiceSlots: SlotRow[][],
  selections: OrderModel.choice[],
  optionOf: Map<string, SlotRow>,
) {
  const filled = choiceSlots.map((slot) => {
    const [{ slotId, slotQuantity }] = slot as [SlotRow, ...SlotRow[]];
    const sent = selections.filter(
      ({ optionId }) => optionOf.get(optionId)?.slotId === slotId,
    );
    return {
      slotId,
      empty: !sent.length,
      wrong:
        sent.length > 0 &&
        sent.reduce((sum, { quantity }) => sum + quantity, 0) !== slotQuantity,
    };
  });
  const unfilled = filled.flatMap(({ slotId, empty }) =>
    empty ? [slotId] : [],
  );
  const mismatched = filled.flatMap(({ slotId, wrong }) =>
    wrong ? [slotId] : [],
  );
  return [
    ...(unfilled.length ? [new ChoiceSlotMissing(unfilled)] : []),
    ...(mismatched.length ? [new ChoiceQuantityMismatch(mismatched)] : []),
  ];
}

function reviewItem(
  { variantId, selections = [] }: OrderModel.cartItem,
  options: SlotRow[],
  eligible: Eligible,
): Reviewed {
  const slots = [...Map.groupBy(options, (option) => option.slotId).values()];
  const choiceSlots = slots.filter(isChoiceSlot);
  if (!choiceSlots.length) {
    return {
      problems: selections.length ? [new ChoiceNotExpected([variantId])] : [],
      selections: [],
    };
  }
  if (!selections.length) {
    return { problems: [new ChoiceRequired([variantId])], selections: [] };
  }
  const optionOf = new Map(
    choiceSlots.flat().map((option) => [option.optionId, option]),
  );
  const resolved = resolveChoices(variantId, selections, optionOf, eligible);
  const problems: ChoiceProblem[] = [
    ...resolved.problems,
    ...slotProblems(choiceSlots, selections, optionOf),
  ];
  return { problems, selections: problems.length ? [] : resolved.rows };
}

export async function reviewChoices(
  tx: Tx,
  items: OrderModel.cartItem[],
  locale: languageCode,
) {
  const variantIds = [...new Set(items.map(({ variantId }) => variantId))];
  const slots = variantIds.length
    ? await readSlots(tx, variantIds, locale)
    : [];
  const packs = Map.groupBy(slots, (row) => row.bundleVariantId);
  const picked = pickedIds(items);
  const picks = picked.length ? await readPicks(tx, picked, locale) : [];
  const memberships = picks.length
    ? await readMemberships(
        tx,
        picks.map(({ productId }) => productId),
      )
    : [];
  const eligible = (collectionId: string, variantId: string) => {
    const pick = picks.find((one) => one.variantId === variantId);
    return pick &&
      pick.kind === "SINGLE" &&
      pick.status === "PUBLISHED" &&
      memberships.some(
        (member) =>
          member.collectionId === collectionId &&
          member.productId === pick.productId,
      )
      ? pick.productId
      : undefined;
  };
  return items.map((item) =>
    reviewItem(item, packs.get(item.variantId) ?? [], eligible),
  );
}
