import { editProblem } from "../../locales/helpers/translations";
import type * as CategoryModel from "../model";

export function categoryEditProblem(
  current: CategoryModel.categoryResult,
  { translations, attributes }: CategoryModel.patchBody,
) {
  const renamed =
    translations && editProblem("This category", current.name, translations);
  if (renamed) {
    return renamed;
  }
  for (const { id, translations: names, values } of attributes?.update ?? []) {
    const attribute = current.attributes.find((item) => item.id === id);
    const problem =
      attribute &&
      names &&
      editProblem(`Attribute ${id}`, attribute.name, names);
    if (problem) {
      return problem;
    }
    for (const { id: valueId, translations: texts } of values?.update ?? []) {
      const value = attribute?.values.find((item) => item.id === valueId);
      const invalid =
        value && editProblem(`Attribute value ${valueId}`, value.value, texts);
      if (invalid) {
        return invalid;
      }
    }
  }
}
