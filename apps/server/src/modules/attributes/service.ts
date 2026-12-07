import { purgeOnSuccess, tag } from "@spice-world/server/lib/cdn";
import { catchConstraints, db } from "@spice-world/server/lib/db";
import { EmptyFilter, eq } from "drizzle-orm";
import { status } from "elysia";

import { attributeTable, attributeValueTable } from "../../../drizzle/schema";
import { lockLocales } from "../locales/helpers/queries";
import {
  createdTexts,
  editedTexts,
  textEditProblem,
  translationProblem,
} from "../locales/helpers/translations";
import type { uuidGuard } from "../shared";
import {
  AttributeCategoryNotFound,
  AttributeNameTaken,
  AttributeNotFound,
  AttributeValueAttributeNotFound,
  AttributeValueInUse,
  AttributeValueLastValue,
  AttributeValueNotFound,
  AttributeValueTaken,
} from "./errors";
import {
  find,
  findOptions,
  findValue,
  localize,
  resolveAttribute,
} from "./helpers/queries";
import { attributeTags, categoryOf } from "./helpers/tags";
import {
  writeAttributeNames,
  writeAttributeValues,
} from "./helpers/translations";
import type * as AttributeModel from "./model";
import type * as AttributeValueModel from "./value-model";

export const attributeService = {
  async get({ locale, categoryId, skip, take }: AttributeModel.getQuery) {
    const attributes = await db.query.attribute.findMany({
      where: categoryId ? { categoryId } : EmptyFilter,
      offset: skip,
      limit: take,
      orderBy: { id: "asc" },
      ...findOptions,
    });
    return attributes.map((attribute) =>
      resolveAttribute(
        localize(attribute) as AttributeModel.attributeResult,
        locale,
      ),
    );
  },

  async getById({ id }: uuidGuard) {
    return (await find(id)) ?? new AttributeNotFound();
  },

  async post({ translations, categoryId, values }: AttributeModel.postBody) {
    const id = Bun.randomUUIDv7();
    const name = createdTexts(translations);
    const created = values.map((value) => createdTexts(value.translations));
    const outcome = await catchConstraints(
      [AttributeNameTaken, AttributeValueTaken, AttributeCategoryNotFound],
      db.transaction(async (tx) => {
        const untranslated = translationProblem(await lockLocales(tx), {
          created: [name, ...created],
        });
        if (untranslated) {
          return untranslated;
        }
        await tx.insert(attributeTable).values({ id, categoryId });
        await writeAttributeNames(tx, categoryId, [{ id, name }]);
        const rows = created.map((value) => ({
          id: Bun.randomUUIDv7(),
          attributeId: id,
          value,
        }));
        await tx
          .insert(attributeValueTable)
          .values(rows.map(({ value: _, ...row }) => row));
        await writeAttributeValues(tx, rows);
        return status(
          "Created",
          (await find(id, tx)) as AttributeModel.attributeResult,
        );
      }),
    );
    return purgeOnSuccess(outcome, { stale: attributeTags(categoryId) });
  },

  async count() {
    return await db.$count(attributeTable);
  },

  async patch({ id, translations }: AttributeModel.patchBody & uuidGuard) {
    const patched = await catchConstraints(
      [AttributeNameTaken],
      db.transaction(
        async (tx) => {
          const locales = await lockLocales(tx);
          const [attribute] = await tx
            .select({ categoryId: attributeTable.categoryId })
            .from(attributeTable)
            .where(eq(attributeTable.id, id))
            .for("update");
          const current = await find(id, tx);
          if (!(attribute && current)) {
            return new AttributeNotFound();
          }
          const invalid = textEditProblem(
            "This attribute",
            locales,
            current.name,
            translations,
          );
          if (invalid) {
            return invalid;
          }
          await tx
            .update(attributeTable)
            .set({ updatedAt: new Date() })
            .where(eq(attributeTable.id, id));
          await writeAttributeNames(tx, attribute.categoryId, [
            { id, name: editedTexts(translations) },
          ]);
          return (await find(id, tx)) as AttributeModel.attributeResult;
        },
        { isolationLevel: "read committed" },
      ),
    );
    return patched instanceof Error
      ? patched
      : purgeOnSuccess(patched, { stale: attributeTags(patched.category.id) });
  },

  async delete({ id }: uuidGuard) {
    const deleted = await catchConstraints(
      [AttributeValueInUse],
      db
        .delete(attributeTable)
        .where(eq(attributeTable.id, id))
        .returning({ categoryId: attributeTable.categoryId }),
    );
    if (deleted instanceof Error) {
      return deleted;
    }
    const [deletedAttribute] = deleted;

    return deletedAttribute
      ? purgeOnSuccess(status(200), {
          stale: attributeTags(deletedAttribute.categoryId),
          gone: [tag.attribute(id)],
        })
      : new AttributeNotFound();
  },
};

export const attributeValueService = {
  async post({ id, translations }: AttributeValueModel.postBody & uuidGuard) {
    const valueId = Bun.randomUUIDv7();
    const name = createdTexts(translations);
    const inserted = await catchConstraints(
      [AttributeValueTaken, AttributeValueAttributeNotFound],
      db.transaction(async (tx) => {
        const untranslated = translationProblem(await lockLocales(tx), {
          created: [name],
        });
        if (untranslated) {
          return untranslated;
        }
        await tx
          .insert(attributeValueTable)
          .values({ id: valueId, attributeId: id });
        await writeAttributeValues(tx, [
          { id: valueId, attributeId: id, value: name },
        ]);
        return (await findValue(
          valueId,
          tx,
        )) as AttributeValueModel.attributeValueResult;
      }),
    );
    if (inserted instanceof Error) {
      return inserted;
    }
    const categoryId = await categoryOf(id);

    return purgeOnSuccess(status("Created", inserted), {
      stale: categoryId ? attributeTags(categoryId) : [],
    });
  },

  async patch({ id, translations }: AttributeValueModel.patchBody & uuidGuard) {
    const updated = await catchConstraints(
      [AttributeValueTaken],
      db.transaction(
        async (tx) => {
          const locales = await lockLocales(tx);
          const [value] = await tx
            .select({ attributeId: attributeValueTable.attributeId })
            .from(attributeValueTable)
            .where(eq(attributeValueTable.id, id))
            .for("update");
          const current = await findValue(id, tx);
          if (!(value && current)) {
            return new AttributeValueNotFound();
          }
          const invalid = textEditProblem(
            "This attribute value",
            locales,
            current.value,
            translations,
          );
          if (invalid) {
            return invalid;
          }
          await tx
            .update(attributeValueTable)
            .set({ updatedAt: new Date() })
            .where(eq(attributeValueTable.id, id));
          await writeAttributeValues(tx, [
            {
              id,
              attributeId: value.attributeId,
              value: editedTexts(translations),
            },
          ]);
          return (await findValue(
            id,
            tx,
          )) as AttributeValueModel.attributeValueResult;
        },
        { isolationLevel: "read committed" },
      ),
    );
    if (updated instanceof Error) {
      return updated;
    }
    const categoryId = await categoryOf(updated.attributeId);

    return purgeOnSuccess(updated, {
      stale: categoryId ? attributeTags(categoryId) : [],
    });
  },

  async delete({ id }: uuidGuard) {
    const deleted = await catchConstraints(
      [AttributeValueInUse],
      db.transaction(
        async (tx) => {
          const [attribute] = await tx
            .select({
              id: attributeTable.id,
              categoryId: attributeTable.categoryId,
            })
            .from(attributeTable)
            .innerJoin(
              attributeValueTable,
              eq(attributeValueTable.attributeId, attributeTable.id),
            )
            .where(eq(attributeValueTable.id, id))
            .for("update", { of: attributeTable });

          if (!attribute) {
            return new AttributeValueNotFound();
          }

          const remaining = await tx.query.attributeValue.findMany({
            where: { attributeId: attribute.id },
            columns: { id: true },
          });

          if (!remaining.some((value) => value.id === id)) {
            return new AttributeValueNotFound();
          }
          if (remaining.length <= 1) {
            return new AttributeValueLastValue();
          }

          await tx
            .delete(attributeValueTable)
            .where(eq(attributeValueTable.id, id));
          return { categoryId: attribute.categoryId };
        },
        { isolationLevel: "read committed" },
      ),
    );
    return deleted instanceof Error
      ? deleted
      : purgeOnSuccess(status(200), {
          stale: attributeTags(deleted.categoryId),
        });
  },
};
