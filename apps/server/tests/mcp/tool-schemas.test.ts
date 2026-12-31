import { describe, expect, test } from "bun:test";

import { api } from "@rechop/server/api";
import { chatAgent } from "@rechop/server/modules/mcp";
import { asksAnyway } from "@rechop/server/modules/mcp/approvals";
import { routeTools, shopTools } from "@rechop/server/modules/mcp/tools";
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
  changes: "needsApproval" in tool && tool.needsApproval === true,
  name: tool.name,
  schema: convertSchemaToJsonSchema(tool.inputSchema) as Node,
}));

const sample = (schema: Node): unknown => {
  const [branch] = ["anyOf", "oneOf"].flatMap(
    (keyword) => (schema[keyword] as Node[] | undefined) ?? [],
  );
  if (branch) {
    return sample(branch);
  }
  if (schema.type === "null") {
    return null;
  }
  if (schema.type === "array") {
    return [sample(schema.items as Node)];
  }
  return schema.type === "object"
    ? Object.fromEntries(
        Object.entries(
          (schema.properties as Record<string, Node> | undefined) ?? {},
        )
          .filter(([name]) =>
            (schema.required as string[] | undefined)?.includes(name),
          )
          .map(([name, child]) => [name, sample(child)]),
      )
    : "00000000-0000-4000-8000-000000000000";
};

interface Edit {
  args: unknown;
  path: string;
  schema: Node;
}

const editsOf = (schema: Node, path: string[] = []): Edit[] => [
  ...["anyOf", "oneOf"].flatMap((keyword) =>
    ((schema[keyword] as Node[] | undefined) ?? []).flatMap((branch) =>
      editsOf(branch, path),
    ),
  ),
  ...Object.entries(
    (schema.properties as Record<string, Node> | undefined) ?? {},
  ).flatMap(([name, child]) =>
    editsOf(child, [...path, name]).map((edit) => ({
      ...edit,
      args: { [name]: edit.args },
    })),
  ),
  ...(schema.type === "array"
    ? editsOf(schema.items as Node, [...path, "[]"]).map((edit) => ({
        ...edit,
        args: [edit.args],
      }))
    : []),
  { args: sample(schema), path: path.join("."), schema },
];

const REPLACED_WITHOUT_LOSS =
  /^(?:products|hours\.week\.\w+|exceptions\.update\.\[\]\.ranges)$/u;
const IN_A_CREATION = /(?:^|\.)create(?:\.|$)/u;
const REPLACED_PHOTO = /(?:^|\.)url$/u;
const OPERATION = /(?:^|\.)(?:create|update|add|release)$/u;
const REMOVAL = /(?:^|\.)(?:delete|remove)$/u;

const mcpTools = (
  [
    ["admin", routeTools(api)],
    ["shop", shopTools(api)],
  ] as const
).flatMap(([audience, tools]) =>
  tools.map((tool) => ({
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

const mustAsk = ({ path, schema }: Edit) =>
  REMOVAL.test(path) ||
  (!IN_A_CREATION.test(path) &&
    (schema.type === "null" ||
      REPLACED_PHOTO.test(path) ||
      (schema.type === "array" &&
        !OPERATION.test(path) &&
        !REPLACED_WITHOUT_LOSS.test(path))));

describe.concurrent("what auto-approve never does alone", () => {
  test("every tool that changes data either asks each time, or is one the merchant may let run", () => {
    const changing = chatTools.filter(({ changes }) => changes);
    const alone = changing.filter(({ name }) => !asksAnyway(name, {}));

    expect(alone.map(({ name }) => name).sort()).toEqual([
      "add_language",
      "assemble_packs",
      "create_category",
      "create_collection",
      "create_inventory",
      "create_location",
      "create_product",
      "create_store",
      "transfer_stock",
      "update_category",
      "update_collection",
      "update_inventory",
      "update_language",
      "update_location",
      "update_product",
      "update_products",
      "update_store",
    ]);
    const destructive = routeTools(api).filter(
      ({ annotations, returnsBuyer }) =>
        annotations.destructiveHint && !returnsBuyer,
    );
    expect(destructive).not.toBeEmpty();
    for (const { name } of destructive) {
      expect({ name, asks: asksAnyway(name, {}) }).toEqual({
        name,
        asks: true,
      });
    }
  });

  test("an update that deletes, clears or replaces a whole list asks, wherever it is", () => {
    const edits = chatTools
      .filter(({ changes, name }) => changes && !asksAnyway(name, {}))
      .filter(({ name }) => name.startsWith("update_"))
      .flatMap(({ name, schema }) =>
        editsOf(schema)
          .filter(mustAsk)
          .map((edit) => ({ ...edit, name })),
      );

    expect(edits.map(({ name, path }) => `${name} ${path}`)).toEqual(
      expect.arrayContaining([
        "update_category values.delete",
        "update_collection productIds",
        "update_location hours",
        "update_product variants.update.[].prices.delete",
        "update_product variants.update.[].slots",
        "update_products products.[].collections.remove",
        "update_category url",
        "update_product images.update.[].url",
        "update_store gallery.delete",
        "update_store gallery.update.[].url",
        "update_store locations",
      ]),
    );
    expect(
      edits.flatMap(({ args, name, path }) =>
        asksAnyway(name, args) ? [] : [`${name} ${path}`],
      ),
    ).toEqual([]);
  });

  test("a price, a translation, a stock or a photo runs, even beside an empty list of deletions", () => {
    const storeId = crypto.randomUUID();
    const price = { update: [{ storeId, amount: 450 }], delete: [] };
    const runs = [
      ["update_product", { variants: { update: [{ prices: price }] } }],
      [
        "update_products",
        {
          products: [
            {
              id: storeId,
              translations: {
                create: [{ locale: "en", name: "cumin", description: "Whole" }],
              },
            },
          ],
        },
      ],
      ["update_inventory", { adjust: -3 }],
      ["update_product", { variants: { create: [{ stock: null }] } }],
      ["update_product", { images: { create: [{ url: "photo:1" }] } }],
      ["update_store", { gallery: { update: [{ id: storeId, position: 0 }] } }],
      ["create_product", { variants: [{ attributeValueIds: [] }] }],
    ] as const;

    expect(runs.filter(([name, args]) => asksAnyway(name, args))).toEqual([]);
  });

  test("a deletion sent as the text of a form field asks too", () => {
    const [first, second] = [
      { variants: JSON.stringify({ delete: [crypto.randomUUID()] }) },
      { variants: { delete: JSON.stringify([crypto.randomUUID()]) } },
    ];
    expect(asksAnyway("update_product", first)).toBe(true);
    expect(asksAnyway("update_product", second)).toBe(true);
    expect(asksAnyway("update_product", { variants: "null" })).toBe(true);
    expect(asksAnyway("update_product", JSON.stringify(first))).toBe(true);
  });

  test("an address that receives the orders or the replies of customers asks", () => {
    for (const [name, field] of [
      ["update_location", "alertEmail"],
      ["update_store", "contactEmail"],
    ] as const) {
      expect(
        nodes(chatTools.find((tool) => tool.name === name)?.schema)[0],
      ).toMatchObject({ properties: { [field]: expect.anything() } });
      expect(asksAnyway(name, { [field]: "shop@example.com" })).toBe(true);
    }
  });

  test("a change of what a store sells or at which prices asks", () => {
    for (const field of ["assortment", "currency", "prices"]) {
      expect(asksAnyway("update_store", { [field]: "ALL" })).toBe(true);
    }
  });
});

describe.concurrent("tool schemas", () => {
  test("keeps every tool that returns a buyer out of the chat, and in the merchant's MCP server", () => {
    const admin = routeTools(api).map(({ name }) => name);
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
      "search_web",
      "view_photos",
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
