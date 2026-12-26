import { describe, expect, test } from "bun:test";

import { api } from "@rechop/server/api";
import { chatAgent } from "@rechop/server/modules/mcp";
import { routeTools } from "@rechop/server/modules/mcp/tools";
import { NAME_ERROR } from "@rechop/server/modules/shared";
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
  photos: [],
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

const PERSONAL = /^(?:buyer|customer|email|phone|recipient|user)|address/iu;

const personalFields = (response: unknown) =>
  [
    ...new Set(
      nodes(response).flatMap(({ properties }) =>
        Object.keys((properties as Node | undefined) ?? {}),
      ),
    ),
  ].filter((name) => PERSONAL.test(name));

const responses = new Map(
  api.routes.map(({ hooks }) => [
    (hooks.detail as { operationId?: string } | undefined)?.operationId,
    hooks.response as unknown,
  ]),
);

describe.concurrent("tool schemas", () => {
  test("keeps every tool that returns a buyer out of the chat, and in the merchant's MCP server", () => {
    const admin = routeTools(api, "admin").map(({ name }) => name);
    const inChat = chatTools.map(({ name }) => name);

    expect(admin.filter((name) => !inChat.includes(name)).sort()).toEqual([
      "get_order",
      "list_customers",
      "list_orders",
      "move_fulfillment",
      "send_order_emails",
      "update_fulfillment",
      "update_order_status",
      "update_withdrawal",
    ]);
  });

  test("a chat tool that counts or deletes declares no answer, every other one declares what it answers", () => {
    const silent = chatTools.filter(({ name }) => {
      const answers = (responses.get(name) ?? {}) as Node;
      return !["200", "201", "OK", "Created"].some((code) => answers[code]);
    });

    expect(silent.map(({ name }) => name).sort()).toEqual([
      "count_categories",
      "count_products",
      "delete_category",
      "delete_collection",
      "delete_discount",
      "delete_inventory",
      "delete_location",
      "delete_product",
      "remove_language",
      "render_chart",
    ]);
  });

  test("a chat tool returns no personal field that BUYER_DATA does not mark, but the merchant's own", () => {
    const found = chatTools.flatMap(({ name }) => {
      const fields = personalFields(responses.get(name));
      return fields.length > 0 ? [[name, fields]] : [];
    });

    expect(personalFields(responses.get("list_orders"))).toContain("customer");
    expect(Object.fromEntries(found)).toEqual({
      create_location: ["address"],
      get_seller: ["address", "email", "phone"],
      list_locations: ["address"],
      update_location: ["address"],
    });
  });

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

  test("a provider that matches a pattern against the whole text keeps it whole", () => {
    const patterns = (name: string, property: string) =>
      nodes(chatTools.find((tool) => tool.name === name)?.schema).flatMap(
        ({ properties }) => {
          const { pattern } = ((properties as Node | undefined)?.[property] ??
            {}) as Node;
          return typeof pattern === "string" ? [pattern] : [];
        },
      );
    const whole = (pattern: string, text: string) =>
      new RegExp(`^(?:${pattern})$`, "u").test(text);

    const descriptions = patterns("create_product", "description");
    const links = patterns("create_product", "url");
    expect(descriptions).not.toBeEmpty();
    expect(links).not.toBeEmpty();
    for (const pattern of descriptions) {
      expect(whole(pattern, "ground turmeric,\nfor curries")).toBe(true);
      expect(whole(pattern, " \n")).toBe(false);
    }
    for (const pattern of links) {
      expect(whole(pattern, "https://example.com/turmeric.jpg")).toBe(true);
      expect(whole(pattern, "http://example.com/turmeric.jpg")).toBe(false);
    }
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
      minLength: 2,
      maxLength: 100,
      description: NAME_ERROR,
    });
  });
});
