import type { TValidationError } from "typebox/error";
import { Locale } from "typebox/system";

const english = Locale.Get();

const unknownField = ({ instancePath }: TValidationError) => {
  const path = instancePath.split("/");
  const field = path.pop();
  const owner = path.join("/") || "the body";
  return `There is no field ${field} in ${owner}: send only the fields this route documents.`;
};

Locale.Set((error) => {
  if (error.keyword === "enum") {
    return `Use one of ${error.params.allowedValues.join(", ")}.`;
  }
  if (
    error.keyword === "boolean" &&
    error.schemaPath.endsWith("/additionalProperties")
  ) {
    return unknownField(error);
  }
  return english(error);
});
