import { Locale } from "typebox/system";

const english = Locale.Get();

Locale.Set((error) => {
  if (
    error.keyword !== "boolean" ||
    !error.schemaPath.endsWith("/additionalProperties")
  ) {
    return english(error);
  }
  const path = error.instancePath.split("/");
  const field = path.pop();
  const owner = path.join("/") || "the body";
  return `There is no field ${field} in ${owner}: send only the fields this route documents.`;
});
