import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { mcpResourceUrl } from "@spice-world/server/lib/env";
import type { User } from "@spice-world/server/plugins/auth.plugin";
import { delegatedUsers } from "@spice-world/server/plugins/auth.plugin";
import type { AnyElysia } from "elysia";
import { Elysia } from "elysia";

export type Scope = "mcp:read" | "mcp:write";

export const isScopeSatisfied = (
  required: string,
  granted: ReadonlySet<string>,
) =>
  granted.has(required) ||
  (required === "mcp:read" && granted.has("mcp:write"));

export const mcpPlugin = new Elysia({ name: "mcp-tools" }).macro({
  mcp: (tool: { name: string; description: string; destructive?: true }) => ({
    detail: {
      operationId: tool.name,
      description: tool.description,
      "x-mcp": { destructive: tool.destructive ?? false },
    },
  }),
});

const inputKeys = ["params", "query", "headers", "body"] as const;
type Input = (typeof inputKeys)[number];
type Arguments = Record<string, unknown>;

interface ObjectSchema {
  anyOf?: ObjectSchema[];
  items?: unknown;
  properties?: Record<string, unknown>;
  required?: string[];
}

export interface RouteTool {
  annotations: { destructiveHint: boolean; readOnlyHint: boolean };
  call: (input: Arguments, user: User) => Promise<Response>;
  description: string;
  inputSchema: StandardSchemaWithJSON<Arguments>;
  name: string;
  scope: Scope;
}

const needsFile = (schema: unknown): boolean => {
  const node = schema as (ObjectSchema & { "~kind"?: string }) | undefined;
  return (
    node?.["~kind"] === "File" ||
    (node?.items !== undefined && needsFile(node.items)) ||
    (node?.required ?? []).some((name) => needsFile(node?.properties?.[name]))
  );
};

const json = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(json);
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const schema = value as Record<string, unknown>;
  const branches = schema.anyOf ?? schema.oneOf;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, child]) => !(key.startsWith("~") || needsFile(child)))
      .filter(([key]) => key !== "nullable" || !Array.isArray(branches))
      .map(([key, child]) => [key, json(child)]),
  );
};

const validatedByRoute = (
  schema: Arguments,
): StandardSchemaWithJSON<Arguments> => ({
  "~standard": {
    version: 1,
    vendor: "elysia-route",
    validate: (value) => ({ value: value as Arguments }),
    jsonSchema: { input: () => schema, output: () => schema },
  },
});

type Route = AnyElysia["routes"][number];

const inputsOf = (route: Route) => {
  const { schemas = [], ...hooks } = route.hooks as Record<string, unknown> & {
    schemas?: Record<string, unknown>[];
  };
  return [hooks, ...schemas].flatMap((source) =>
    inputKeys.flatMap((key) => {
      const schema = source[key] as ObjectSchema | undefined;
      if (!schema) {
        return [];
      }
      const variants = schema.anyOf ?? [schema];
      if (variants.some((variant) => !variant.properties)) {
        throw new Error(`MCP ${route.path}: ${key} must be an object schema`);
      }
      const names = [
        ...new Set(
          variants.flatMap(({ properties = {} }) =>
            Object.keys(properties).filter(
              (name) => !needsFile(properties[name]),
            ),
          ),
        ),
      ];
      return [
        {
          key,
          properties: Object.fromEntries(
            names.map((name) => {
              const options = variants.flatMap(({ properties }) =>
                properties?.[name] ? [properties[name]] : [],
              );
              return [
                name,
                options.length === 1 ? options[0] : { anyOf: options },
              ];
            }),
          ),
          required: names.filter((name) =>
            variants.every(({ required = [] }) => required.includes(name)),
          ),
        },
      ];
    }),
  );
};

const locationsOf = (route: Route, inputs: ReturnType<typeof inputsOf>) => {
  const locations = new Map<string, Input>();
  for (const { key, properties } of inputs) {
    for (const name of Object.keys(properties)) {
      if ((locations.get(name) ?? key) !== key) {
        throw new Error(`MCP ${route.path}: "${name}" is in two inputs`);
      }
      locations.set(name, key);
    }
  }
  return locations;
};

const requestOf = (
  route: Route,
  locations: Map<string, Input>,
  input: Arguments,
) => {
  const url = new URL(
    route.path.replace(/:(?<name>\w+)/gu, (_, name: string) =>
      encodeURIComponent(String(input[name])),
    ),
    mcpResourceUrl,
  );
  const fields = [...locations];
  for (const [name] of fields.filter(([, key]) => key === "query")) {
    for (const value of [input[name] ?? []].flat()) {
      url.searchParams.append(name, String(value));
    }
  }
  const headers = new Headers(
    fields
      .filter(([name, key]) => key === "headers" && input[name] !== undefined)
      .map(([name]) => [name, String(input[name])]),
  );
  const body = fields.filter(([, key]) => key === "body");
  if (body.length > 0) {
    headers.set("content-type", "application/json");
  }
  return new Request(url.href, {
    method: route.method,
    headers,
    ...(body.length > 0 && {
      body: JSON.stringify(
        Object.fromEntries(body.map(([name]) => [name, input[name]])),
      ),
    }),
  });
};

const toolOf = (app: AnyElysia, route: Route) => {
  const detail = route.hooks.detail as {
    description: string;
    operationId: string;
    "x-mcp": { destructive: boolean };
  };
  const inputs = inputsOf(route);
  const locations = locationsOf(route, inputs);
  for (const { groups } of route.path.matchAll(/:(?<name>\w+)/gu)) {
    const name = String(groups?.name);
    if (locations.get(name) !== "params") {
      throw new Error(
        `MCP ${route.path}: declare the params schema of :${name}`,
      );
    }
  }

  return {
    name: detail.operationId,
    description: detail.description,
    scope: route.method === "GET" ? "mcp:read" : "mcp:write",
    annotations: {
      readOnlyHint: route.method === "GET",
      destructiveHint: route.method === "DELETE" || detail["x-mcp"].destructive,
    },
    inputSchema: validatedByRoute({
      type: "object",
      properties: Object.fromEntries(
        inputs.flatMap(({ properties }) =>
          Object.entries(properties).map(([name, property]) => [
            name,
            json(property),
          ]),
        ),
      ),
      required: [...new Set(inputs.flatMap(({ required }) => required))],
      additionalProperties: false,
    }),
    call: async (input, user) => {
      const request = requestOf(route, locations, input);
      delegatedUsers.set(request, user);
      return await app.handle(request);
    },
  } satisfies RouteTool;
};

export const routeTools = (app: AnyElysia) => {
  const tools = app.routes
    .filter(({ hooks }) => hooks.detail?.["x-mcp"])
    .map((route) => toolOf(app, route));
  const names = tools.map(({ name }) => name);
  const duplicate = names.find((name, index) => names.indexOf(name) !== index);
  if (duplicate) {
    throw new Error(`Duplicate MCP tool: ${duplicate}`);
  }
  return tools;
};
