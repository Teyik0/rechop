import type { StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { apiUrl, mcpResourceUrl } from "@rechop/server/lib/env";
import { agentCalls } from "@rechop/server/lib/shopper-ip";
import type { Delegation } from "@rechop/server/plugins/auth.plugin";
import { delegatedUsers } from "@rechop/server/plugins/auth.plugin";
import type { AnyElysia } from "elysia";
import { Elysia } from "elysia";

import {
  ANY_TEXT,
  BUYER_DATA,
  PATTERN_ONLY_ECMASCRIPT_COMPILES,
} from "./constants";

export type Audience = "admin" | "shop";
export type Scope = "mcp:read" | "mcp:write";

export interface ShopCall {
  ip: string | undefined;
  origin: string;
  storeId: string;
}

export const isScopeSatisfied = (
  required: string,
  granted: ReadonlySet<string>,
) =>
  granted.has(required) ||
  (required === "mcp:read" && granted.has("mcp:write"));

export const mcpPlugin = new Elysia({
  normalize: false,
  name: "mcp-tools",
}).macro({
  mcp: (tool: {
    name: string;
    description: string;
    destructive?: true;
    audience?: Audience[];
    hidden?: string[];
    pages?: Record<string, string>;
    publicDescription?: string;
    readOnly?: true;
    required?: string[];
  }) => ({
    detail: {
      operationId: tool.name,
      description: tool.description,
      "x-mcp": {
        destructive: tool.destructive ?? false,
        audience: tool.audience ?? ["admin"],
        hidden: tool.hidden ?? [],
        pages: tool.pages ?? {},
        readOnly: tool.readOnly ?? false,
        required: tool.required ?? [],
      },
      "x-public-description": tool.publicDescription,
    },
  }),
});

const inputKeys = ["params", "query", "headers", "body"] as const;
const SHOP_PARAM = "storeId";
type Input = (typeof inputKeys)[number];
type Arguments = Record<string, unknown>;

interface ObjectSchema {
  anyOf?: ObjectSchema[];
  items?: unknown;
  properties?: Record<string, unknown>;
  required?: string[];
}

export interface McpTool<Caller> {
  annotations: { destructiveHint: boolean; readOnlyHint: boolean };
  call: (input: Arguments, caller: Caller) => Promise<Response>;
  description: string;
  inputSchema: StandardSchemaWithJSON<Arguments>;
  name: string;
  returnsBuyer: boolean;
}

export interface RouteTool extends McpTool<Delegation> {
  scope: Scope;
}

export type ShopTool = McpTool<ShopCall>;

const needsFile = (schema: unknown): boolean => {
  const node = schema as (ObjectSchema & { "~kind"?: string }) | undefined;
  return (
    node?.["~kind"] === "File" ||
    (node?.items !== undefined && needsFile(node.items)) ||
    (Array.isArray(node?.anyOf) && node.anyOf.every(needsFile)) ||
    (Array.isArray(node?.required) &&
      node.required.some((name) => needsFile(node.properties?.[name])))
  );
};

const fileFields = (schema: unknown, path: string): string[] => {
  const node = schema as (ObjectSchema & { "~kind"?: string }) | undefined;
  return node?.["~kind"] === "File"
    ? [path]
    : [
        ...(node?.anyOf ?? []).flatMap((branch) => fileFields(branch, path)),
        ...(node?.items === undefined
          ? []
          : fileFields(node.items, `${path}[]`)),
        ...Object.entries(node?.properties ?? {}).flatMap(([name, child]) =>
          fileFields(child, `${path}.${name}`),
        ),
      ];
};

const withoutFiles = (schema: Record<string, unknown>) => {
  const { anyOf, ...rest } = schema;
  if (!Array.isArray(anyOf)) {
    return schema;
  }
  const branches = anyOf.filter((branch) => !needsFile(branch));
  return branches.length === 1 && branches.length < anyOf.length
    ? { ...rest, ...branches[0] }
    : { ...rest, anyOf: branches };
};

const holdsBuyer = (schema: unknown): boolean =>
  typeof schema === "object" &&
  schema !== null &&
  (Object.keys(BUYER_DATA).some((mark) => mark in schema) ||
    Object.values(schema).some(holdsBuyer));

const returnsBuyer = (route: Route) => {
  const { schemas = [], response } = route.hooks as {
    response?: unknown;
    schemas?: { response?: unknown }[];
  };
  return holdsBuyer([response, ...schemas.map((schema) => schema.response)]);
};

export const wholePattern = (pattern: string) =>
  `${pattern.startsWith("^") ? "" : ANY_TEXT}${pattern}${pattern.endsWith("$") ? "" : ANY_TEXT}`;

export const portable = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(portable);
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const schema = withoutFiles(value as Record<string, unknown>);
  const branches = schema.anyOf ?? schema.oneOf;
  const unportable =
    typeof schema.pattern === "string" &&
    PATTERN_ONLY_ECMASCRIPT_COMPILES.test(schema.pattern);
  const rule = unportable
    ? [schema.description, schema.error]
        .filter((text) => typeof text === "string")
        .join(" ")
    : "";
  return Object.fromEntries(
    Object.entries({ ...schema, ...(rule && { description: rule }) })
      .filter(([key, child]) => !(key.startsWith("~") || needsFile(child)))
      .filter(([key]) => key !== "nullable" || !Array.isArray(branches))
      .filter(([key]) => !(unportable && key === "pattern"))
      .map(([key, child]) => [
        key,
        key === "pattern" && typeof child === "string"
          ? wholePattern(child)
          : portable(child),
      ]),
  );
};

const isNullable = (schema: unknown): boolean => {
  const { anyOf, type } = (schema ?? {}) as { anyOf?: unknown; type?: unknown };
  return (
    [type].flat().includes("null") ||
    (Array.isArray(anyOf) && anyOf.some(isNullable))
  );
};

const mayOmitNullable = (schema: unknown): boolean => {
  if (typeof schema !== "object" || schema === null) {
    return false;
  }
  const { properties = {}, required = [] } = schema as ObjectSchema;
  return (
    Object.entries(properties).some(
      ([name, child]) => !required.includes(name) && isNullable(child),
    ) || Object.values(schema).some(mayOmitNullable)
  );
};

export const keepingOmissions = (schema: Arguments) =>
  mayOmitNullable(schema) ? { ...schema, $defs: {} } : schema;

export const validatedByRoute = (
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

export const inputsOf = (route: Route) => {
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
      const argument = (name: string) =>
        key === "headers" ? name.replaceAll("-", "_") : name;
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
          files: variants.flatMap(({ properties = {} }) =>
            Object.entries(properties).flatMap(([name, child]) =>
              fileFields(child, name),
            ),
          ),
          properties: Object.fromEntries(
            names.map((name) => {
              const options = [
                ...new Set(
                  variants.flatMap(
                    ({ properties }) => properties?.[name] ?? [],
                  ),
                ),
              ];
              return [
                argument(name),
                options.length === 1 ? options[0] : { anyOf: options },
              ];
            }),
          ),
          required: names
            .filter((name) =>
              variants.every(({ required = [] }) => required.includes(name)),
            )
            .map(argument),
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

const filesIn = (value: unknown, path = ""): (readonly [string, File])[] => {
  if (value instanceof File) {
    return [[path, value]];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => filesIn(item, `${path}[${index}]`));
  }
  return typeof value === "object" && value !== null
    ? Object.entries(value).flatMap(([key, child]) =>
        filesIn(child, path ? `${path}.${key}` : key),
      )
    : [];
};

const formOf = (body: Arguments, files: ReturnType<typeof filesIn>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(body)) {
    if (value !== undefined && !(value instanceof File)) {
      form.append(
        name,
        typeof value === "string"
          ? value
          : JSON.stringify(value, (_, child: unknown) =>
              child instanceof File ? undefined : child,
            ),
      );
    }
  }
  for (const [path, file] of files) {
    form.append(path, file);
  }
  return form;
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
      .map(([name]) => [name.replaceAll("_", "-"), String(input[name])]),
  );
  const body = Object.fromEntries([
    ...fields
      .filter(([, key]) => key === "body")
      .map(([name]) => [name, input[name]] as const),
    ...Object.entries(input).filter(([, value]) => value instanceof File),
  ]);
  const files = filesIn(body);
  const hasBody = Object.keys(body).length > 0;
  if (hasBody && files.length === 0) {
    headers.set("content-type", "application/json");
  }
  return new Request(url.href, {
    method: route.method,
    headers,
    ...(hasBody && {
      body: files.length > 0 ? formOf(body, files) : JSON.stringify(body),
    }),
  });
};

interface McpDetail {
  description: string;
  operationId: string;
  "x-mcp": {
    audience: Audience[];
    destructive: boolean;
    hidden: string[];
    pages: Record<string, string>;
    readOnly: boolean;
    required: string[];
  };
}

const omitting = (
  { properties, required, ...input }: ReturnType<typeof inputsOf>[number],
  hidden: string[],
) => ({
  ...input,
  properties: Object.fromEntries(
    Object.entries(properties).filter(([name]) => !hidden.includes(name)),
  ),
  required: required.filter((name) => !hidden.includes(name)),
});

const pagesAt = (
  pages: Record<string, string>,
  { locale }: Arguments,
  { origin }: { origin?: string },
) =>
  Object.fromEntries(
    Object.entries(pages).map(([field, path]) => [
      field,
      new URL(`/${locale}/${path}`, origin).href,
    ]),
  );

const toolOf = (route: Route, audience: Audience) => {
  const detail = route.hooks.detail as McpDetail;
  const { hidden, pages, readOnly, required } = detail["x-mcp"];
  const inputs = inputsOf(route).map((input) => omitting(input, hidden));
  const locations = locationsOf(route, inputs);
  for (const { groups } of route.path.matchAll(/:(?<name>\w+)/gu)) {
    const name = String(groups?.name);
    if (locations.get(name) !== "params") {
      throw new Error(
        `MCP ${route.path}: declare the params schema of :${name}`,
      );
    }
  }

  const files = [...new Set(inputs.flatMap((input) => input.files))];
  const shopBound =
    audience === "shop" && locations.get(SHOP_PARAM) === "params";
  const exposed = (name: string) =>
    !((shopBound && name === SHOP_PARAM) || name in pages);

  return {
    name: detail.operationId,
    description:
      files.length > 0
        ? `${detail.description} File fields are not part of this tool: ${files.join(", ")}. To send them, call ${route.method} ${apiUrl}${route.path} as multipart/form-data.`
        : detail.description,
    returnsBuyer: returnsBuyer(route),
    annotations: {
      readOnlyHint: readOnly || route.method === "GET",
      destructiveHint: route.method === "DELETE" || detail["x-mcp"].destructive,
    },
    inputSchema: validatedByRoute({
      type: "object",
      properties: Object.fromEntries(
        inputs.flatMap(({ properties }) =>
          Object.entries(properties).flatMap(([name, property]) =>
            exposed(name) ? [[name, portable(property)]] : [],
          ),
        ),
      ),
      required: [
        ...new Set([
          ...inputs.flatMap((input) => input.required.filter(exposed)),
          ...required,
        ]),
      ],
      additionalProperties: false,
    }),
    request: (input: Arguments, { origin, storeId }: Partial<ShopCall>) =>
      requestOf(route, locations, {
        ...input,
        ...(shopBound && { [SHOP_PARAM]: storeId }),
        ...pagesAt(pages, input, { origin }),
      }),
  };
};

const routesFor = (app: AnyElysia, audience: Audience) =>
  app.routes.filter(({ hooks }) =>
    (hooks.detail as McpDetail | undefined)?.["x-mcp"]?.audience.includes(
      audience,
    ),
  );

const unique = <Tool extends { name: string }>(tools: Tool[]) => {
  const names = tools.map(({ name }) => name);
  const duplicate = names.find((name, index) => names.indexOf(name) !== index);
  if (duplicate) {
    throw new Error(`Duplicate MCP tool: ${duplicate}`);
  }
  return tools;
};

export const routeTools = (app: AnyElysia): RouteTool[] =>
  unique(
    routesFor(app, "admin").map((route) => {
      const { request, ...tool } = toolOf(route, "admin");
      return {
        ...tool,
        scope: route.method === "GET" ? "mcp:read" : "mcp:write",
        call: async (input, delegation) => {
          const sent = request(input, delegation);
          delegatedUsers.set(sent, delegation);
          return await app.handle(sent);
        },
      };
    }),
  );

export const shopTools = (app: AnyElysia): ShopTool[] =>
  unique(
    routesFor(app, "shop").map((route) => {
      const { request, ...tool } = toolOf(route, "shop");
      return {
        ...tool,
        call: async (input, caller) => {
          const sent = request(input, caller);
          agentCalls.set(sent, { ip: caller.ip });
          return await app.handle(sent);
        },
      };
    }),
  );
