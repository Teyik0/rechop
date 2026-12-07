import {
  MAX_CDN_AGE_MINUTES,
  purgeOnSuccess,
  tag,
} from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import type { MultiSizeUploadData } from "@spice-world/server/lib/images";
import {
  claimUploads,
  enqueueImageCheck,
  uploadColumns,
  uploadFiles,
} from "@spice-world/server/lib/images";
import { and, asc, eq, ilike, inArray } from "drizzle-orm";
import { status } from "elysia";

import {
  attributeTable,
  attributeValueTable,
  categoryTable,
  categoryTranslationTable,
  imageTable,
} from "../../../drizzle/schema";
import {
  AttributeNameTaken,
  AttributeValueInUse,
  AttributeValueLastValue,
  AttributeValueTaken,
} from "../attributes/errors";
import {
  writeAttributeNames,
  writeAttributeValues,
} from "../attributes/helpers/translations";
import { lockLocales } from "../locales/helpers/queries";
import {
  createdTexts,
  editedTexts,
  nameTexts,
  textTaken,
  translationProblem,
} from "../locales/helpers/translations";
import { localeEntries } from "../locales/model";
import { resolveCategory } from "../locales/resolve";
import type { uuidGuard } from "../shared";
import { likePattern, uploadFileErrStatus } from "../shared";
import {
  CategoryAttributeNotFound,
  CategoryAttributeValueNotFound,
  CategoryInUse,
  CategoryNameTaken,
  CategoryNotFound,
} from "./errors";
import {
  createdAttributes,
  insertAttributes,
  insertValues,
} from "./helpers/attributes";
import { categoryEditProblem } from "./helpers/edits";
import { findCategories, localize } from "./helpers/queries";
import { writeCategoryName } from "./helpers/translations";
import type * as CategoryModel from "./model";

export const categoryService = {
  async get({ locale, skip, take, name }: CategoryModel.getQuery) {
    const translation = categoryTranslationTable;
    const page = await db
      .select({ id: translation.categoryId })
      .from(translation)
      .where(
        and(
          eq(translation.locale, locale),
          name ? ilike(translation.name, likePattern(name)) : undefined,
        ),
      )
      .orderBy(asc(translation.name))
      .limit(take ?? 25)
      .offset(skip ?? 0);
    const ids = page.map(({ id }) => id);
    const rows = new Map(
      (await findCategories(ids)).map((row) => [row.id, row]),
    );
    return ids.flatMap((id) => {
      const row = rows.get(id);
      return row
        ? [
            resolveCategory(
              localize(row) as CategoryModel.categoryResult,
              locale,
            ),
          ]
        : [];
    });
  },

  async getById({ id }: uuidGuard, tx: Pick<typeof db, "query"> = db) {
    const [category] = await findCategories([id], tx);
    return category
      ? (localize(category) as CategoryModel.categoryResult)
      : new CategoryNotFound();
  },

  async post({ translations, file, attributes = [] }: CategoryModel.postBody) {
    const name = createdTexts(translations);
    const created = createdAttributes(attributes);
    if (
      await textTaken(
        categoryTranslationTable,
        categoryTranslationTable.name,
        localeEntries(name),
      )
    ) {
      return new CategoryNameTaken();
    }

    const { data: images, error: fileError } = await uploadFiles(
      Object.values(name)[0] as string,
      file,
    );
    if (fileError || images?.length !== 1) {
      return uploadFileErrStatus(fileError);
    }

    const id = Bun.randomUUIDv7();
    const imageId = Bun.randomUUIDv7();
    const category = await catchConstraints(
      [CategoryNameTaken, AttributeNameTaken, AttributeValueTaken],
      db.transaction(async (tx) => {
        const locales = await lockLocales(tx);
        const untranslated = translationProblem(locales, {
          created: [
            name,
            ...created.flatMap((attribute) => [
              attribute.name,
              ...attribute.values,
            ]),
          ],
        });
        if (untranslated) {
          return untranslated;
        }
        await claimUploads(tx, images);
        await tx.insert(imageTable).values({
          ...uploadColumns(images[0] as MultiSizeUploadData),
          id: imageId,
          position: 0,
        });
        await tx.insert(categoryTable).values({ id, imageId });
        await writeCategoryName(tx, id, name);
        await insertAttributes(tx, id, created);
        return await this.getById({ id }, tx);
      }),
    );
    if (category instanceof Error) {
      return category;
    }
    return purgeOnSuccess(
      status("Created", category as CategoryModel.categoryResult),
      { stale: [tag.categories, tag.attributes] },
    );
  },

  async patch({
    id,
    translations,
    file,
    attributes,
  }: CategoryModel.patchBody & uuidGuard) {
    const name = translations && editedTexts(translations);
    let newFile: MultiSizeUploadData | null = null;

    if (file) {
      const existing = await db.query.category.findFirst({
        where: { id },
        columns: { id: true },
        with: { translations: nameTexts },
      });
      if (!existing) {
        return new CategoryNotFound();
      }
      const { data: images, error: fileError } = await uploadFiles(
        [
          ...Object.values(name ?? {}),
          ...existing.translations.map((row) => row.name),
        ].find(Boolean) as string,
        file,
      );
      if (fileError || images?.length !== 1) {
        return uploadFileErrStatus(fileError);
      }
      newFile = images[0] as MultiSizeUploadData;
    }

    const imageUpdate = newFile && uploadColumns(newFile);

    const created = createdAttributes(attributes?.create ?? []);
    const updates = attributes?.update ?? [];
    const deleteIds = attributes?.delete ?? [];
    const valueUpdates = updates.flatMap(
      ({ id: attributeId, values: operations }) =>
        operations?.update?.map(({ id: valueId, translations: texts }) => ({
          id: valueId,
          attributeId,
          value: editedTexts(texts),
        })) ?? [],
    );
    const valueCreates = updates.flatMap(
      ({ id: attributeId, values: operations }) =>
        operations?.create?.map((value) => ({
          attributeId,
          value: createdTexts(value.translations),
        })) ?? [],
    );
    const nameUpdates = updates.flatMap(
      ({ id: attributeId, translations: texts }) =>
        texts ? [{ id: attributeId, name: editedTexts(texts) }] : [],
    );
    const outcome = await catchConstraints(
      [
        CategoryNameTaken,
        AttributeNameTaken,
        AttributeValueTaken,
        AttributeValueInUse,
      ],
      db.transaction(
        // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Keep validation and ordered writes together in this atomic operation.
        async (tx) => {
          const translates =
            name !== undefined ||
            created.length +
              nameUpdates.length +
              valueUpdates.length +
              valueCreates.length >
              0;
          const locales = translates ? await lockLocales(tx) : [];
          const [lockedCategory] = await tx
            .select({ id: categoryTable.id })
            .from(categoryTable)
            .where(eq(categoryTable.id, id))
            .for("update");
          if (!lockedCategory) {
            return new CategoryNotFound();
          }
          await tx
            .select({ id: attributeTable.id })
            .from(attributeTable)
            .where(eq(attributeTable.categoryId, id))
            .orderBy(attributeTable.id)
            .for("update");

          const current = await this.getById({ id }, tx);
          if (current instanceof Error) {
            return current;
          }

          const currentAttributes = new Map(
            current.attributes.map((attribute) => [attribute.id, attribute]),
          );
          for (const requestedAttributeId of [
            ...updates.map(({ id: attributeId }) => attributeId),
            ...deleteIds,
          ]) {
            if (!currentAttributes.has(requestedAttributeId)) {
              return new CategoryAttributeNotFound();
            }
          }

          for (const { id: attributeId, values: operations } of updates) {
            const attribute = currentAttributes.get(attributeId);
            if (!attribute) {
              return new CategoryAttributeNotFound();
            }
            const existingValueIds = new Set(
              attribute.values.map(({ id: valueId }) => valueId),
            );
            const valueIds = [
              ...(operations?.update?.map(({ id: valueId }) => valueId) ?? []),
              ...(operations?.delete ?? []),
            ];
            if (valueIds.some((valueId) => !existingValueIds.has(valueId))) {
              return new CategoryAttributeValueNotFound();
            }
            const remainingValues =
              attribute.values.length -
              new Set(operations?.delete ?? []).size +
              (operations?.create?.length ?? 0);
            if (operations?.delete?.length && remainingValues < 1) {
              return new AttributeValueLastValue();
            }
          }

          const untranslated =
            categoryEditProblem(current, { translations, attributes }) ??
            (translates &&
              translationProblem(locales, {
                created: [
                  ...created.flatMap((attribute) => [
                    attribute.name,
                    ...attribute.values,
                  ]),
                  ...valueCreates.map(({ value }) => value),
                ],
                edited: [
                  ...(name ? [name] : []),
                  ...nameUpdates.map((attribute) => attribute.name),
                  ...valueUpdates.map(({ value }) => value),
                ],
              }));
          if (untranslated) {
            return untranslated;
          }

          await tx
            .update(categoryTable)
            .set({ updatedAt: new Date() })
            .where(eq(categoryTable.id, id));

          if (imageUpdate) {
            await claimUploads(tx, [newFile as MultiSizeUploadData]);
            await enqueueImageCheck(
              tx,
              [
                current.image.keyThumb,
                current.image.keyMedium,
                current.image.keyLarge,
              ],
              MAX_CDN_AGE_MINUTES,
            );
          }

          if (imageUpdate) {
            await tx
              .update(imageTable)
              .set(imageUpdate)
              .where(eq(imageTable.id, current.image.id));
          }

          if (deleteIds.length) {
            await tx
              .delete(attributeTable)
              .where(inArray(attributeTable.id, deleteIds));
          }

          const valueDeleteIds = updates.flatMap(
            ({ values: operations }) => operations?.delete ?? [],
          );
          if (valueDeleteIds.length) {
            await tx
              .delete(attributeValueTable)
              .where(inArray(attributeValueTable.id, valueDeleteIds));
          }

          if (name) {
            await writeCategoryName(tx, id, name);
          }
          const now = new Date();
          if (nameUpdates.length) {
            await tx
              .update(attributeTable)
              .set({ updatedAt: now })
              .where(
                inArray(
                  attributeTable.id,
                  nameUpdates.map((attribute) => attribute.id),
                ),
              );
          }
          if (valueUpdates.length) {
            await tx
              .update(attributeValueTable)
              .set({ updatedAt: now })
              .where(
                inArray(
                  attributeValueTable.id,
                  valueUpdates.map((value) => value.id),
                ),
              );
          }
          await writeAttributeNames(tx, id, nameUpdates);
          await writeAttributeValues(tx, valueUpdates);
          await insertAttributes(tx, id, created);
          await insertValues(tx, valueCreates);

          return await this.getById({ id }, tx);
        },
        { isolationLevel: "read committed" },
      ),
    );
    return purgeOnSuccess(outcome, {
      stale: [
        tag.categories,
        tag.attributes,
        tag.category(id),
        ...(name === undefined ? [] : [tag.products]),
      ],
      gone: deleteIds.map(tag.attribute),
    });
  },

  async delete({ id }: uuidGuard) {
    const deleted = await catchConstraints(
      [CategoryInUse],
      db.transaction(async (tx) => {
        const [deletedCategory] = await tx
          .delete(categoryTable)
          .where(eq(categoryTable.id, id))
          .returning();

        if (!deletedCategory) {
          return new CategoryNotFound();
        }

        const deletedImages = await tx
          .delete(imageTable)
          .where(eq(imageTable.id, deletedCategory.imageId))
          .returning();

        await enqueueImageCheck(
          tx,
          deletedImages.flatMap((image) => [
            image.keyThumb,
            image.keyMedium,
            image.keyLarge,
          ]),
          MAX_CDN_AGE_MINUTES,
        );

        return { deletedCategory };
      }),
    );
    return purgeOnSuccess(deleted, {
      stale: [tag.categories, tag.attributes],
      gone: [tag.category(id)],
    });
  },

  async count() {
    return await db.$count(categoryTable);
  },
};
