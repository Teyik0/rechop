import type { Tx } from "@spice-world/server/lib/db";

import { patchProblem, VersionConflict } from "../../errors";
import { lockLocales } from "../../locales/helpers/queries";
import { textEditProblems } from "../../locales/helpers/translations";
import { RELINKED } from "../../products/constants";
import {
  collectionPacks,
  lockCollections,
  offersMoved,
} from "../../products/helpers/choice";
import { lockBulk } from "../../products/helpers/stock";
import type { ExpectedVersion } from "../../shared";
import { referenced } from "../../shared";
import { CollectionNotFound } from "../errors";
import type * as CollectionModel from "../model";
import { find, membersAfter, missingProducts, moved } from "./queries";

async function lockOfferingPacks(
  tx: Tx,
  collectionId: string,
  leaving: string[],
  submitted: () => Promise<Awaited<ReturnType<typeof missingProducts>>>,
) {
  const scope = { collectionIds: [collectionId] };
  if (!leaving.length) {
    const missing = await submitted();
    await lockCollections(tx, [collectionId], "update");
    return { packs: [], missing };
  }
  const packs = await collectionPacks(tx, scope);
  if (packs.length && (await lockBulk(tx, leaving, packs)) === RELINKED) {
    return RELINKED;
  }
  const missing = await submitted();
  return (await offersMoved(tx, scope, packs)) ? RELINKED : { packs, missing };
}

export async function reviewPatch(
  tx: Tx,
  id: string,
  {
    translations,
    products,
    productIds: ordered,
    expectedVersion,
  }: CollectionModel.patchBody & ExpectedVersion,
) {
  const locales = translations ? await lockLocales(tx) : [];
  const current = await find(id, tx);
  if (!current) {
    return new CollectionNotFound();
  }
  if (current.version !== expectedVersion) {
    return new VersionConflict("collection", expectedVersion, current.version);
  }
  const locked = await lockOfferingPacks(
    tx,
    id,
    moved(current.productIds, { products, ordered }),
    async () => [
      ...(await missingProducts(tx, ordered)),
      ...(await missingProducts(tx, referenced(products), "products")),
    ],
  );
  if (locked === RELINKED) {
    return RELINKED;
  }
  const { packs, missing } = locked;
  const invalid = patchProblem([
    ...(translations
      ? textEditProblems(
          { field: "translations", owner: "This collection" },
          locales,
          current.name,
          translations,
        )
      : []),
    ...missing,
  ]);
  return (
    invalid ?? {
      current,
      packs,
      productIds: products
        ? membersAfter(current.productIds, products)
        : ordered,
    }
  );
}
