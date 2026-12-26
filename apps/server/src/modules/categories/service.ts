import {
  MAX_CDN_AGE_MINUTES,
  purgeOnSuccess,
  tag,
} from "@rechop/server/lib/cdn";
import { catchConstraints, withTenant } from "@rechop/server/lib/db";
import type { MultiSizeUploadData } from "@rechop/server/lib/images";
import {
  claimUploads,
  enqueueImageCheck,
  uploadColumns,
} from "@rechop/server/lib/images";
import { and, asc, eq, ilike, sql } from "drizzle-orm";
import { status } from "elysia";

import {
  attributeTable,
  categoryTable,
  categoryTranslationTable,
  imageTable,
} from "../../../drizzle/schema";
import { patchProblem, VersionConflict } from "../errors";
import { availableLocale, lockLocales } from "../locales/helpers/queries";
import {
  createdTexts,
  editedTexts,
  nameTexts,
  textTaken,
  translationProblems,
} from "../locales/helpers/translations";
import { localeEntries } from "../locales/model";
import { resolveCategory } from "../locales/resolve";
import type { ExpectedVersion, uuidGuard } from "../shared";
import { likePattern } from "../shared";
import { uploadSources } from "../uploads";
import {
  AttributeNameTaken,
  AttributeValueInUse,
  AttributeValueTaken,
  CategoryInUse,
  CategoryNameTaken,
  CategoryNotFound,
} from "./errors";
import {
  createdAttributes,
  insertAttributes,
  writeAttributeEdits,
} from "./helpers/attributes";
import { categoryProblems, emptiedAttribute, isEmpty } from "./helpers/edits";
import { lastPosition, reordered, writeOrder } from "./helpers/order";
import { findCategories, localize, readCategory } from "./helpers/queries";
import { writeCategoryName } from "./helpers/translations";
import type * as CategoryModel from "./model";

export const categoryService = {
  async get({
    organizationId,
    locale,
    skip,
    take,
    name,
  }: CategoryModel.getQuery & { organizationId: string }) {
    const translation = categoryTranslationTable;
    const found = await withTenant(organizationId, async (tx) => {
      const unavailable = await availableLocale(tx, locale);
      if (unavailable) {
        return unavailable;
      }
      const page = await tx
        .select({ id: translation.categoryId })
        .from(translation)
        .innerJoin(categoryTable, eq(categoryTable.id, translation.categoryId))
        .where(
          and(
            eq(translation.locale, locale),
            name ? ilike(translation.name, likePattern(name)) : undefined,
          ),
        )
        .orderBy(asc(categoryTable.position), asc(categoryTable.id))
        .limit(take ?? 25)
        .offset(skip ?? 0);
      const ids = page.map(({ id }) => id);
      return { ids, categories: await findCategories(ids, tx) };
    });
    if (found instanceof Error) {
      return found;
    }
    const { ids, categories } = found;
    const rows = new Map(categories.map((row) => [row.id, row]));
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

  async getById({
    id,
    organizationId,
  }: uuidGuard & { organizationId: string }) {
    return await withTenant(organizationId, (tx) => readCategory(tx, id));
  },

  async post({
    organizationId,
    translations,
    file,
    url,
    attributes = [],
    defaultTaxRate,
  }: CategoryModel.postBody & { organizationId: string }) {
    const name = createdTexts(translations);
    const created = createdAttributes(attributes);
    if (
      await withTenant(organizationId, (tx) =>
        textTaken(
          tx,
          categoryTranslationTable,
          categoryTranslationTable.name,
          localeEntries(name),
        ),
      )
    ) {
      return new CategoryNameTaken();
    }

    const images = await uploadSources(
      organizationId,
      Object.values(name)[0] as string,
      [{ file, url }],
    );
    if (images instanceof Error) {
      return images;
    }

    const id = Bun.randomUUIDv7();
    const imageId = Bun.randomUUIDv7();
    const category = await catchConstraints(
      [CategoryNameTaken, AttributeNameTaken, AttributeValueTaken],
      withTenant(organizationId, async (tx) => {
        const locales = await lockLocales(tx);
        const [untranslated] = translationProblems(locales, {
          created: [
            { field: "translations", texts: name },
            ...created.flatMap((attribute, at) => [
              {
                field: `attributes[${at}].translations`,
                texts: attribute.name,
              },
              ...attribute.values.map((texts, index) => ({
                field: `attributes[${at}].values[${index}].translations`,
                texts,
              })),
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
        await tx
          .insert(categoryTable)
          .values({ id, imageId, position: lastPosition, defaultTaxRate });
        await writeCategoryName(tx, id, name);
        await insertAttributes(tx, id, created);
        return await readCategory(tx, id);
      }),
    );
    if (category instanceof Error) {
      return category;
    }
    return purgeOnSuccess(
      organizationId,
      status("Created", category as CategoryModel.categoryResult),
      {
        stale: [tag.categories(organizationId)],
      },
    );
  },

  async patch({
    organizationId,
    id,
    translations,
    file,
    url,
    attributes,
    values,
    position,
    defaultTaxRate,
    expectedVersion,
  }: CategoryModel.patchBody &
    uuidGuard &
    ExpectedVersion & { organizationId: string }) {
    const name = translations && editedTexts(translations);
    const edits = { translations, attributes, values };
    let newFile: MultiSizeUploadData | null = null;

    if (file ?? url) {
      const existing = await withTenant(organizationId, (tx) =>
        tx.query.category.findFirst({
          where: { id },
          columns: { id: true, version: true },
          with: { translations: nameTexts },
        }),
      );
      if (!existing) {
        return new CategoryNotFound();
      }
      if (existing.version !== expectedVersion) {
        return new VersionConflict(
          "category",
          expectedVersion,
          existing.version,
        );
      }
      const images = await uploadSources(
        organizationId,
        [
          ...Object.values(name ?? {}),
          ...existing.translations.map((row) => row.name),
        ].find(Boolean) as string,
        [{ file, url }],
      );
      if (images instanceof Error) {
        return images;
      }
      newFile = images[0] as MultiSizeUploadData;
    }

    const imageUpdate = newFile && uploadColumns(newFile);
    const translates = [
      translations,
      attributes?.create,
      attributes?.update,
      values?.create,
      values?.update,
    ].some((written) => Object.keys(written ?? {}).length);
    const outcome = await catchConstraints(
      [
        CategoryNameTaken,
        AttributeNameTaken,
        AttributeValueTaken,
        AttributeValueInUse,
      ],
      withTenant(
        organizationId,
        async (tx) => {
          const locales = translates ? await lockLocales(tx) : [];
          const order = await reordered(tx, id, position);
          const [locked] = await tx
            .select({ version: categoryTable.version })
            .from(categoryTable)
            .where(eq(categoryTable.id, id))
            .for("update");
          if (!locked) {
            return new CategoryNotFound();
          }
          if (locked.version !== expectedVersion) {
            return new VersionConflict(
              "category",
              expectedVersion,
              locked.version,
            );
          }
          await tx
            .select({ id: attributeTable.id })
            .from(attributeTable)
            .where(eq(attributeTable.categoryId, id))
            .orderBy(attributeTable.id)
            .for("update");

          const current = await readCategory(tx, id);
          if (current instanceof Error) {
            return current;
          }
          const invalid =
            patchProblem(categoryProblems(current, locales, edits)) ??
            emptiedAttribute(current, edits);
          if (invalid) {
            return invalid;
          }
          const sameRate =
            (defaultTaxRate ?? current.defaultTaxRate) ===
            current.defaultTaxRate;
          if (!(imageUpdate || order) && sameRate && isEmpty(edits)) {
            return current;
          }

          await tx
            .update(categoryTable)
            .set({
              defaultTaxRate,
              updatedAt: new Date(),
              version: sql`${categoryTable.version} + 1`,
            })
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
            await tx
              .update(imageTable)
              .set(imageUpdate)
              .where(eq(imageTable.id, current.image.id));
          }
          if (name) {
            await writeCategoryName(tx, id, name);
          }
          await writeAttributeEdits(tx, current, edits);
          await writeOrder(tx, order);

          return await readCategory(tx, id);
        },
        { isolationLevel: "read committed" },
      ),
    );
    return purgeOnSuccess(organizationId, outcome, {
      stale: [
        tag.categories(organizationId),
        tag.category(id),
        ...(name === undefined ? [] : [tag.products(organizationId)]),
      ],
    });
  },

  async delete({ id, organizationId }: uuidGuard & { organizationId: string }) {
    const deleted = await catchConstraints(
      [CategoryInUse],
      withTenant(organizationId, async (tx) => {
        const [deletedCategory] = await tx
          .delete(categoryTable)
          .where(eq(categoryTable.id, id))
          .returning({ imageId: categoryTable.imageId });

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
    return purgeOnSuccess(organizationId, deleted, {
      stale: [tag.categories(organizationId)],
      gone: [tag.category(id)],
    });
  },

  async count({ organizationId }: { organizationId: string }) {
    return await withTenant(organizationId, (tx) => tx.$count(categoryTable));
  },
};
