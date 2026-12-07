import type { Tx } from "@spice-world/server/lib/db";

import {
  attributeTable,
  attributeValueTable,
} from "../../../../drizzle/schema";
import {
  writeAttributeNames,
  writeAttributeValues,
} from "../../attributes/helpers/translations";
import type { Texts } from "../../locales/helpers/translations";
import { createdTexts } from "../../locales/helpers/translations";
import type * as CategoryModel from "../model";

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

export async function insertValues(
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
