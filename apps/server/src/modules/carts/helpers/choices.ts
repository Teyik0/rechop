import type { Tx } from "@rechop/server/lib/db";
import { asc, inArray } from "drizzle-orm";

import { productVariantTable } from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import type { Plan } from "../../orders/helpers/bundles";
import {
  lockPicked,
  pickedVariants,
  readPlans,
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

export async function lockChoices(tx: Tx, items: OrderModel.cartItem[]) {
  const picked = new Set(pickedVariants(items));
  const variantIds = [
    ...new Set([...items.map(({ variantId }) => variantId), ...picked]),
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
  await lockPicked(
    tx,
    [
      ...new Set(
        locked.flatMap(({ id, productId }) =>
          picked.has(id) ? [productId] : [],
        ),
      ),
    ],
    { memberships: true },
  );
  return new Set(locked.map(({ id }) => id));
}

interface Reviewed {
  problems: ChoiceProblem[];
  selections: Selection[];
}

const listed = <T>(ids: string[], problem: (ids: string[]) => T) =>
  ids.length ? [problem(ids)] : [];

function reviewItem(
  { variantId, selections = [] }: OrderModel.cartItem,
  plan: Plan | undefined,
  held: boolean,
): Reviewed {
  if (!(plan && (held || plan.choice))) {
    return {
      problems: selections.length ? [new ChoiceNotExpected([variantId])] : [],
      selections: [],
    };
  }
  if (!(held || selections.length)) {
    return { problems: [new ChoiceRequired([variantId])], selections: [] };
  }
  const { unknown, missing, ineligible, unpublished, unfilled, mismatched } =
    plan.problems;
  const problems: ChoiceProblem[] = [
    ...listed(unknown, (ids) => new ChoiceOptionNotFound(ids)),
    ...listed(missing, (ids) => new ChoiceVariantMissing(ids)),
    ...listed(
      [...ineligible, ...unpublished],
      (ids) => new ChoiceVariantNotEligible(ids),
    ),
    ...listed(unfilled, (ids) => new ChoiceSlotMissing(ids)),
    ...listed(mismatched, (ids) => new ChoiceQuantityMismatch(ids)),
  ];
  return {
    problems,
    selections: problems.length
      ? []
      : plan.chosen.map((child) => {
          const picks = child.collectionId !== null;
          return {
            bundleVariantId: variantId,
            slotId: child.slotId,
            optionId: child.optionId,
            picks,
            collectionId: child.collectionId,
            productId: picks ? child.productId : null,
            variantId: picks ? child.variantId : null,
            quantity: child.perPack,
          };
        }),
  };
}

export async function reviewChoices(
  tx: Tx,
  items: OrderModel.cartItem[],
  locale: languageCode,
  { held = false }: { held?: boolean } = {},
) {
  const plans = await readPlans(
    tx,
    items.map((item, index) => ({ ...item, key: String(index) })),
    locale,
    { held, priceListId: null },
  );
  return items.map((item, index) =>
    reviewItem(item, plans.get(String(index)), held),
  );
}
