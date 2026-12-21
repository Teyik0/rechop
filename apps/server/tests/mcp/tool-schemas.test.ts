import { describe, expect, test } from "bun:test";

import { api } from "@rechop/server/api";
import { chatAgent } from "@rechop/server/modules/mcp";
import { routeTools } from "@rechop/server/modules/mcp/tools";
import type { User } from "@rechop/server/plugins/auth.plugin";
import { convertSchemaToJsonSchema } from "@tanstack/ai";

type Node = Record<string, unknown>;

const nodes = (value: unknown): Node[] => {
  if (Array.isArray(value)) {
    return value.flatMap(nodes);
  }
  return value && typeof value === "object"
    ? [value as Node, ...Object.values(value).flatMap(nodes)]
    : [];
};

const chatTools = chatAgent(api)({
  apiKey: "unused",
  organizationId: "",
  threadId: "",
  user: {} as User,
}).tools.map((tool) => ({
  name: tool.name,
  schema: convertSchemaToJsonSchema(tool.inputSchema) as Node,
}));

const mcpTools = (["admin", "shop"] as const).flatMap((audience) =>
  routeTools(api, audience).map((tool) => ({
    name: `${audience}:${tool.name}`,
    schema: tool.inputSchema["~standard"].jsonSchema.input({
      target: "draft-2020-12",
    }) as Node,
  })),
);

const rejectedByProviderRegexEngine = (patterns: string[]) => {
  const { stdout, exitCode } = Bun.spawnSync(
    [
      "python3",
      "-c",
      `import json, re, sys
bad = []
for p in json.load(sys.stdin):
    try:
        re.compile(p)
    except re.error:
        bad.append(p)
print(json.dumps(bad))`,
    ],
    { stdin: Buffer.from(JSON.stringify(patterns)) },
  );
  expect(exitCode).toBe(0);
  return JSON.parse(stdout.toString()) as string[];
};

describe.concurrent("tool schemas", () => {
  test.each([
    ["chat", chatTools],
    ["MCP", mcpTools],
  ])("every %s tool takes an object that LLM providers accept", (_, tools) => {
    expect(tools.length).toBeGreaterThan(0);
    for (const { name, schema } of tools) {
      expect({ name, type: schema.type }).toEqual({ name, type: "object" });
      for (const keyword of ["anyOf", "oneOf", "allOf", "not", "enum"]) {
        expect({ name, keyword, root: schema[keyword] }).toEqual({
          name,
          keyword,
          root: undefined,
        });
      }
    }
    const patterns = tools.flatMap(({ schema }) =>
      nodes(schema).flatMap(({ pattern }) =>
        typeof pattern === "string" ? [pattern] : [],
      ),
    );
    expect(patterns.length).toBeGreaterThan(0);
    expect(rejectedByProviderRegexEngine([...new Set(patterns)])).toEqual([]);
  });

  test("leaves a Unicode name rule to the route and tells it in the description", () => {
    const update = chatTools.find((tool) => tool.name === "update_category");
    const translation = nodes(update?.schema).find(
      (node) =>
        (node.properties as Node | undefined)?.locale &&
        (node.properties as Node | undefined)?.name,
    );
    const { name } = (translation?.properties ?? {}) as Node;

    expect(name).not.toHaveProperty("pattern");
    expect(name).toMatchObject({
      type: "string",
      minLength: 3,
      maxLength: 100,
      description:
        "Use 3 to 100 lowercase letters, with single spaces between words.",
    });
  });
});
