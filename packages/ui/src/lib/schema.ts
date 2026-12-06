import type {
  StandardJSONSchemaV1,
  StandardSchemaV1,
} from "@standard-schema/spec";
import type { AnySchema, UnwrapSchema } from "elysia";
import type { TSchema } from "typebox";
import { Compile } from "typebox/compile";

const decode = (part: string) => part.replace(/~1/gu, "/").replace(/~0/gu, "~");
const pointer = (path: string) => path.split("/").slice(1).map(decode);

export function standardSchema<T extends AnySchema & TSchema>(
  schema: T,
): StandardSchemaV1<UnwrapSchema<T>> & StandardJSONSchemaV1<UnwrapSchema<T>> {
  const validator = Compile(schema);
  const jsonSchema = () => Object.fromEntries(Object.entries(schema));
  const message = (at: string[], fallback: string) => {
    const node = at.reduce<unknown>(
      (parent, key) => (parent as Record<string, unknown> | undefined)?.[key],
      schema,
    ) as { error?: unknown } | undefined;
    return typeof node?.error === "string" ? node.error : fallback;
  };
  return {
    "~standard": {
      version: 1,
      vendor: "typebox",
      jsonSchema: { input: jsonSchema, output: jsonSchema },
      validate(value) {
        if (validator.Check(value)) {
          return { value: value as UnwrapSchema<T> };
        }
        return {
          issues: validator.Errors(value).flatMap((issue) => {
            const path = pointer(issue.instancePath);
            const at = pointer(issue.schemaPath);
            if (issue.keyword !== "required") {
              return [{ message: message(at, issue.message), path }];
            }
            const { requiredProperties } = issue.params as {
              requiredProperties: string[];
            };
            return requiredProperties.map((key) => ({
              message: message(
                [...at, "properties", key],
                `must have required property ${key}`,
              ),
              path: [...path, key],
            }));
          }),
        };
      },
    },
  };
}
