import type { Tx } from "@spice-world/server/lib/db";
import { inArray } from "drizzle-orm";

import {
  attributeTable,
  attributeValueTable,
} from "../../../../drizzle/schema";
import type { Texts } from "../../locales/helpers/translations";
import { createdTexts, editedTexts } from "../../locales/helpers/translations";
import type * as CategoryModel from "../model";
import {
  writeAttributeNames,
  writeAttributeValues,
} from "./attribute-translations";

export const createdAttributes = (attributes: CategoryModel.postAttribute) =>
  attributes.map(({ translations, values }) => ({
    name: createdTexts(translations),
    values: values.map((value) => createdTexts(value.translations)),
  }));

export async function insertAttributes(
  tx: Pick<Tx, "delete" | "insert">,
  categoryId: string,
  attributes: ReturnType<typeof createdAttributes>,
) {
  const created = attributes.map(({ name, values: texts }) => ({
    id: Bun.randomUUIDv7(),
    name,
    values: texts,
  }));
  if (!created.length) {
    return;
  }
  await tx
    .insert(attributeTable)
    .values(created.map(({ id }) => ({ id, categoryId })));
  await writeAttributeNames(tx, categoryId, created);
  await insertValues(
    tx,
    created.flatMap(({ id, values: texts }) =>
      texts.map((value) => ({ attributeId: id, value })),
    ),
  );
}

async function insertValues(
  tx: Pick<Tx, "delete" | "insert">,
  created: { attributeId: string; value: Texts }[],
) {
  const rows = created.map((value) => ({ ...value, id: Bun.randomUUIDv7() }));
  if (!rows.length) {
    return;
  }
  await tx
    .insert(attributeValueTable)
    .values(rows.map(({ id, attributeId }) => ({ id, attributeId })));
  await writeAttributeValues(tx, rows);
}

export async function writeAttributeEdits(
  tx: Pick<Tx, "delete" | "insert" | "update">,
  current: CategoryModel.categoryResult,
  {
    attributes = {},
    values = {},
  }: Pick<CategoryModel.patchBody, "attributes" | "values">,
) {
  const owners = new Map(
    current.attributes.flatMap((attribute) =>
      attribute.values.map((value) => [value.id, attribute.id] as const),
    ),
  );
  const renamed = (attributes.update ?? []).map(({ id, translations }) => ({
    id,
    name: editedTexts(translations),
  }));
  const relabeled = (values.update ?? []).map(({ id, translations }) => ({
    id,
    attributeId: owners.get(id) as string,
    value: editedTexts(translations),
  }));
  if (attributes.delete?.length) {
    await tx
      .delete(attributeTable)
      .where(inArray(attributeTable.id, attributes.delete));
  }
  if (values.delete?.length) {
    await tx
      .delete(attributeValueTable)
      .where(inArray(attributeValueTable.id, values.delete));
  }
  const now = new Date();
  if (renamed.length) {
    await tx
      .update(attributeTable)
      .set({ updatedAt: now })
      .where(
        inArray(
          attributeTable.id,
          renamed.map(({ id }) => id),
        ),
      );
  }
  if (relabeled.length) {
    await tx
      .update(attributeValueTable)
      .set({ updatedAt: now })
      .where(
        inArray(
          attributeValueTable.id,
          relabeled.map(({ id }) => id),
        ),
      );
  }
  await writeAttributeNames(tx, current.id, renamed);
  await writeAttributeValues(tx, relabeled);
  await insertAttributes(
    tx,
    current.id,
    createdAttributes(attributes.create ?? []),
  );
  await insertValues(
    tx,
    (values.create ?? []).map(({ attributeId, translations }) => ({
      attributeId,
      value: createdTexts(translations),
    })),
  );
}
