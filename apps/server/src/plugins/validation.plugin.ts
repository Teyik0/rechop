import { SECRET_DATA } from "@rechop/server/modules/shared";
import { Elysia, ValidationError } from "elysia";
import { Errors } from "typebox/value";

export const validationErrorPlugin = new Elysia({
  normalize: false,
  name: "validation-error",
}).onError("plugin", ({ error, problem }) => {
  if (!(error instanceof ValidationError) || error.type === "response") {
    return;
  }
  const details = detailsOf(error);
  if (isSecret(error.schema as Node)) {
    return problem(422, {
      ...(details ?? error.payload),
      found: undefined,
      status: undefined,
    });
  }
  if (details) {
    return problem(422, details);
  }
});

const isSecret = (schema: Node) =>
  Object.keys(SECRET_DATA).some((mark) => mark in schema);

const detailsOf = (error: ValidationError) => {
  try {
    return diagnose(error);
  } catch {
    return null;
  }
};

const diagnose = (error: ValidationError) => {
  const { status: _, ...payload } = error.payload;
  const found =
    error.type === "body" || (error.schema as Node).anyOf
      ? firstProblem(error.schema as Node, error.value)
      : undefined;
  if (found) {
    return { ...payload, ...found };
  }
  if (typeof error.customError === "string") {
    return { ...payload, detail: error.customError };
  }
};

const pointerAt = (root: unknown, pointer: string) =>
  pointer
    .split("/")
    .slice(1)
    .reduce<unknown>(
      (node, key) =>
        node && typeof node === "object"
          ? (node as Record<string, unknown>)[
              key.replaceAll("~1", "/").replaceAll("~0", "~")
            ]
          : undefined,
      root,
    );

type Node = Record<string, unknown> & {
  anyOf?: Node[];
  items?: Node | Node[];
  properties?: Record<string, Node>;
  required?: string[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const scoreOf = (branch: Node, value: unknown) => {
  if (!(isRecord(value) && branch.properties)) {
    return 0;
  }
  const { properties, required = [] } = branch;
  const declared = Object.entries(value).reduce((score, [key, field]) => {
    const property = properties[key];
    if (!property) {
      return score - 1;
    }
    return score + ("const" in property && property.const === field ? 100 : 1);
  }, 0);
  return declared - required.filter((key) => !(key in value)).length;
};

const narrow = (node: Node, value: unknown): Node => {
  if (node.anyOf?.every((branch) => branch.type === "object")) {
    const best = node.anyOf.reduce((picked, branch) =>
      scoreOf(branch, value) > scoreOf(picked, value) ? branch : picked,
    );
    return narrow(best, value);
  }
  if (node.anyOf) {
    return {
      ...node,
      anyOf: node.anyOf.map((branch) => narrow(branch, value)),
    };
  }
  if (node.properties && isRecord(value)) {
    return {
      ...node,
      properties: Object.fromEntries(
        Object.entries(node.properties).map(([key, property]) => [
          key,
          key in value ? narrow(property, value[key]) : property,
        ]),
      ),
    };
  }
  const { items } = node;
  if (items && !Array.isArray(items) && Array.isArray(value)) {
    return { ...node, items: value.map((item) => narrow(items, item)) };
  }
  return node;
};

const ANY_OF_BRANCH = /\/anyOf\/\d+$/u;

const errorAt = (schema: Node, path: string): string | undefined => {
  const node = pointerAt(schema, path);
  if (isRecord(node) && typeof node.error === "string") {
    return node.error;
  }
  const owner = path.replace(ANY_OF_BRANCH, "");
  return owner === path ? undefined : errorAt(schema, owner);
};

const firstProblem = (root: Node, value: unknown) => {
  const schema = narrow(root, value);
  const [issue] = Errors(schema, value);
  if (!issue) {
    return;
  }
  const [missing] =
    issue.keyword === "required"
      ? (issue.params as { requiredProperties: string[] }).requiredProperties
      : [];
  const custom = errorAt(
    schema,
    missing === undefined
      ? issue.schemaPath
      : `${issue.schemaPath}/properties/${missing}`,
  );
  return {
    detail: custom ?? issue.message,
    property:
      `${issue.instancePath}${missing === undefined ? "" : `/${missing}`}` ||
      "root",
  };
};
