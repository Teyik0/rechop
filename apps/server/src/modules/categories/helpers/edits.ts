import type { LockedLocales } from "../../locales/helpers/queries";
import {
  createdTexts,
  textEditProblems,
  translationProblems,
} from "../../locales/helpers/translations";
import {
  AttributeValueLastValue,
  CategoryAttributeNotFound,
  CategoryAttributeValueNotFound,
} from "../errors";
import type * as CategoryModel from "../model";

type Edits = Pick<
  CategoryModel.patchBody,
  "attributes" | "translations" | "values"
>;

export const isEmpty = ({ translations, attributes, values }: Edits) =>
  ![translations, attributes, values].some((operations) =>
    Object.values(operations ?? {}).some((items) => items.length),
  );

export const keptAttributes = (
  current: CategoryModel.categoryResult,
  { attributes }: Edits,
) => current.attributes.filter(({ id }) => !attributes?.delete?.includes(id));

export function categoryProblems(
  current: CategoryModel.categoryResult,
  locales: LockedLocales,
  edits: Edits,
) {
  const { translations, attributes = {}, values = {} } = edits;
  const attributeIds = new Map(
    current.attributes.map((item) => [item.id, item]),
  );
  const kept = keptAttributes(current, edits);
  const keptIds = new Set(kept.map(({ id }) => id));
  const keptValues = new Map(
    kept.flatMap((attribute) =>
      attribute.values.map((value) => [value.id, value] as const),
    ),
  );
  const unknownAttributes = [
    ...(attributes.update ?? []).map(({ id }) => id),
    ...(attributes.delete ?? []),
  ].filter((id) => !attributeIds.has(id));
  const unknownOwners = [
    ...new Set((values.create ?? []).map(({ attributeId }) => attributeId)),
  ].filter((id) => !keptIds.has(id));
  const unknownValues = [
    ...(values.update ?? []).map(({ id }) => id),
    ...(values.delete ?? []),
  ].filter((id) => !keptValues.has(id));
  return [
    ...(unknownAttributes.length
      ? [new CategoryAttributeNotFound("attributes", unknownAttributes)]
      : []),
    ...(unknownOwners.length
      ? [new CategoryAttributeNotFound("values.create", unknownOwners)]
      : []),
    ...(unknownValues.length
      ? [new CategoryAttributeValueNotFound(unknownValues)]
      : []),
    ...(translations
      ? textEditProblems(
          { field: "translations", owner: "This category" },
          locales,
          current.name,
          translations,
        )
      : []),
    ...(attributes.update ?? []).flatMap(({ id, translations: names }, at) => {
      const attribute = attributeIds.get(id);
      return attribute
        ? textEditProblems(
            {
              field: `attributes.update[${at}].translations`,
              id,
              owner: `Attribute ${id}`,
            },
            locales,
            attribute.name,
            names,
          )
        : [];
    }),
    ...(values.update ?? []).flatMap(({ id, translations: texts }, at) => {
      const value = keptValues.get(id);
      return value
        ? textEditProblems(
            {
              field: `values.update[${at}].translations`,
              id,
              owner: `Attribute value ${id}`,
            },
            locales,
            value.value,
            texts,
          )
        : [];
    }),
    ...translationProblems(locales, {
      created: [
        ...(attributes.create ?? []).flatMap((attribute, at) => [
          {
            field: `attributes.create[${at}].translations`,
            texts: createdTexts(attribute.translations),
          },
          ...attribute.values.map((value, index) => ({
            field: `attributes.create[${at}].values[${index}].translations`,
            texts: createdTexts(value.translations),
          })),
        ]),
        ...(values.create ?? []).map((value, at) => ({
          field: `values.create[${at}].translations`,
          texts: createdTexts(value.translations),
        })),
      ],
    }),
  ];
}

export function emptiedAttribute(
  current: CategoryModel.categoryResult,
  edits: Edits,
) {
  const removed = new Set(edits.values?.delete);
  const emptied = keptAttributes(current, edits)
    .filter(
      ({ id, values }) =>
        values.some((value) => removed.has(value.id)) &&
        values.every((value) => removed.has(value.id)) &&
        !edits.values?.create?.some((value) => value.attributeId === id),
    )
    .map(({ id }) => id);
  return emptied.length ? new AttributeValueLastValue(emptied) : undefined;
}
