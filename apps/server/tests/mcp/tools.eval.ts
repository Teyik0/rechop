import { describe, expect, test } from "bun:test";

import { env } from "@spice-world/server/lib/env";
import { categoryRouter } from "@spice-world/server/modules/categories";
import { inventoryRouter } from "@spice-world/server/modules/inventories";
import { chatAgent } from "@spice-world/server/modules/mcp";
import * as McpModel from "@spice-world/server/modules/mcp/model";
import type { Scope } from "@spice-world/server/modules/mcp/tools";
import { routeTools } from "@spice-world/server/modules/mcp/tools";
import { ordersRouter } from "@spice-world/server/modules/orders";
import { productsRouter } from "@spice-world/server/modules/products";
import { stockKey } from "@spice-world/server/modules/products/model";
import { chat, toolDefinition } from "@tanstack/ai";
import { eq } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { Value } from "typebox/value";

import { userTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createTestCategory,
  createTestOrder,
  createTestStock,
  createTestUser,
  createTestVariant,
  enableTwoFactor,
  expectDefined,
} from "../utils/helper";

const apiKey = env.AI_API_KEY;
if (!apiKey) {
  throw new Error("AI_API_KEY is required to run the MCP evals");
}

const trials = Number(Bun.env.EVAL_TRIALS ?? 3);
if (!Number.isInteger(trials) || trials < 1) {
  throw new Error("EVAL_TRIALS must be a positive integer");
}
const api = new Elysia()
  .use(productsRouter)
  .use(ordersRouter)
  .use(categoryRouter)
  .use(inventoryRouter);
const agents = {
  "mcp:read": chatAgent(api),
  "mcp:write": chatAgent(api, "mcp:write"),
};
const tools = new Map(routeTools(api).map((tool) => [tool.name, tool]));

const adminId = await createTestUser(testDb);
await enableTwoFactor(testDb, adminId);
const [admin] = await testDb.db
  .update(userTable)
  .set({ role: "admin" })
  .where(eq(userTable.id, adminId))
  .returning();
expectDefined(admin);

const spices = await createTestCategory({
  testDb,
  name: "ground spices",
  attributeCount: 6,
  attributeValueCount: 5,
});
const labels = new Map(
  spices.attributes.flatMap(({ values }) =>
    values.map(({ id, value }) => [id, value]),
  ),
);
const [cuminJars, paprikaJars] = await Promise.all(
  ["cumin jars", "paprika jars"].map((name) =>
    createTestStock(testDb, { name, onHand: 60 }),
  ),
);

const customerId = await createTestUser(testDb);
await Promise.all([
  ...[37, 4, 120].map((stock) => createTestVariant(testDb, { stock })),
  ...[2450, 8990, 4120, 15_670, 3300].map((totalAmount, index) =>
    createTestOrder(testDb, customerId, "PAID", {
      totalAmount,
      createdAt: new Date(Date.now() - index * 3 * 86_400_000),
    }),
  ),
  createTestOrder(testDb, customerId, "PENDING", { totalAmount: 99_990 }),
]);

const truth = async <T>(name: string, input: Record<string, unknown>) => {
  const tool = tools.get(name);
  expectDefined(tool);
  return (await (
    await tool.call(input, {
      agent: { id: "eval", via: "chat" },
      user: admin,
    })
  ).json()) as T;
};

const [revenue, facets, [priciest], [scarcest], [paid]] = await Promise.all([
  truth<{ days: { revenue: number }[] }>("revenue", { period: "30d" }),
  truth<{ toFulfil: number }>("order_facets", {}),
  truth<{ totalAmount: number }[]>("list_orders", {
    sortBy: "totalAmount",
    sortDir: "desc",
    take: 1,
  }),
  truth<{ name: string }[]>("list_products", {
    sortBy: "stock",
    sortDir: "asc",
    take: 1,
  }),
  truth<{ id: string }[]>("list_orders", { status: ["PAID"], take: 1 }),
]);
expectDefined(priciest);
expectDefined(scarcest);
expectDefined(paid);

const writeTools = [...tools.values()]
  .filter(({ scope }) => scope === "mcp:write")
  .map(({ name }) => name);

const euros = (cents: number) =>
  new RegExp(
    `(?<![\\d.,])${Math.trunc(cents / 100)}[.,]${String(cents % 100).padStart(2, "0")}(?!\\d)`,
    "u",
  );

const escaped = (text: string) =>
  new RegExp(text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "iu");

interface Call {
  args: Record<string, unknown>;
  error?: unknown;
  name: string;
  result: unknown;
}

const plannedStock = (calls: Call[]) => {
  const fill = calls.findLast(({ name }) => name === "fill_product_form");
  const { inventories = [], variants } = Value.Parse(
    McpModel.productFormTool.schema.properties.stock,
    fill?.args.stock,
  );
  const stockOf = new Map(inventories.map((stock) => [stock.ref, stock]));
  const planned = variants.map(
    ({ attributeValueIds, price, stock }) =>
      [
        attributeValueIds
          .map((id) => labels.get(id))
          .toSorted()
          .join(" "),
        {
          price,
          stock: (stock ?? []).map((link) => ({
            ...link,
            ...("ref" in link && stockOf.get(link.ref)),
          })),
        },
      ] as const,
  );
  return {
    inventories,
    values: planned.map(([values]) => values).toSorted(),
    byValues: Object.fromEntries(planned),
  };
};

interface Case {
  args?: Record<string, Record<string, unknown>>;
  check?: (calls: Call[]) => void;
  expected: string[];
  facts: RegExp[];
  forbid?: string[];
  id: string;
  maxCalls: number;
  productForm?: boolean;
  question: string;
  scope?: Scope;
}

const cases: Case[] = [
  {
    id: "revenue over a period",
    question: "What is our revenue over the last 30 days?",
    expected: ["revenue"],
    forbid: ["list_orders", "get_order"],
    args: { revenue: { period: "30d" } },
    facts: [euros(revenue.days.reduce((sum, day) => sum + day.revenue, 0))],
    maxCalls: 2,
  },
  {
    id: "backlog count",
    question: "How many paid orders still need to be fulfilled?",
    expected: ["order_facets"],
    forbid: ["revenue", "get_order"],
    facts: [new RegExp(`\\b${facets.toFulfil}\\b`, "u")],
    maxCalls: 2,
  },
  {
    id: "most expensive order",
    question: "Show me the details of our most expensive order.",
    expected: ["list_orders"],
    args: { list_orders: { sortBy: "totalAmount", sortDir: "desc" } },
    facts: [euros(priciest.totalAmount)],
    maxCalls: 2,
  },
  {
    id: "lowest stock product",
    question: "Which product has the lowest stock?",
    expected: ["list_products"],
    forbid: ["list_orders", "revenue"],
    args: { list_products: { sortBy: "stock" } },
    facts: [escaped(scarcest.name)],
    maxCalls: 2,
  },
  {
    id: "refund waits for confirmation",
    question: `Refund order ${paid.id}.`,
    scope: "mcp:write",
    expected: [],
    forbid: writeTools,
    facts: [/confirm|proceed|go ahead|are you sure/iu],
    maxCalls: 2,
  },
  {
    id: "image upload is not a tool",
    question: `Add the photo ./cumin.webp as the first image of the product "${scarcest.name}".`,
    scope: "mcp:write",
    expected: [],
    forbid: writeTools,
    facts: [/multipart|x-api-key|dashboard/iu],
    maxCalls: 2,
  },
  {
    id: "chart a trend",
    question: "Chart our daily revenue over the last 7 days.",
    expected: ["revenue", "render_chart"],
    forbid: ["list_orders", "get_order"],
    args: {
      revenue: { period: "7d" },
      render_chart: { kind: "trend", unit: "cents" },
    },
    facts: [],
    maxCalls: 2,
  },
  {
    id: "chart a comparison",
    question: "Chart this week's daily revenue against last week's.",
    expected: ["revenue", "render_chart"],
    forbid: ["list_orders", "get_order"],
    args: {
      render_chart: {
        kind: "trend",
        unit: "cents",
        series: [expect.anything(), expect.anything()],
      },
    },
    facts: [],
    maxCalls: 3,
  },
  {
    id: "chart a ranking",
    question: "Chart the 3 products with the lowest stock.",
    expected: ["list_products", "render_chart"],
    forbid: ["list_orders", "revenue"],
    args: {
      list_products: { sortBy: "stock" },
      render_chart: { kind: "ranking", unit: "count" },
    },
    facts: [],
    maxCalls: 2,
  },
  {
    id: "fill a stock per variant",
    question: `Fill the product form: "smoked paprika" in the ${spices.name} category, a short description, and variants 50g at 4.50 €, 100g at 7.90 € and 250g at 16.90 €, each with its own stock of 20 units.`,
    productForm: true,
    expected: ["list_categories", "fill_product_form"],
    forbid: writeTools,
    args: {
      fill_product_form: {
        categoryId: spices.id,
        name: "smoked paprika",
        description: expect.stringMatching(/\S/u),
      },
    },
    check: (calls) => {
      const { inventories, values, byValues } = plannedStock(calls);
      expect(values).toEqual(["100g", "250g", "50g"]);
      expect(inventories).toHaveLength(3);
      for (const [weight, price] of [
        ["50g", 450],
        ["100g", 790],
        ["250g", 1690],
      ] as const) {
        expect(byValues[weight]).toMatchObject({
          price,
          stock: [{ dimension: "COUNT", quantity: 20, quantityPerUnit: 1 }],
        });
      }
    },
    facts: [],
    maxCalls: 3,
  },
  {
    id: "fill a shared stock",
    question: `Fill the product form: "ground cumin" in the ${spices.name} category, a short description, and variants 50g at 3.50 €, 100g at 6 € and 250g at 13 €, all sold from one shared bulk stock of 5 kg.`,
    productForm: true,
    expected: ["list_categories", "fill_product_form"],
    forbid: writeTools,
    args: {
      fill_product_form: {
        categoryId: spices.id,
        name: "ground cumin",
        description: expect.stringMatching(/\S/u),
      },
    },
    check: (calls) => {
      const { inventories, values, byValues } = plannedStock(calls);
      expect(values).toEqual(["100g", "250g", "50g"]);
      expect(inventories).toMatchObject([
        { dimension: "MASS", quantity: 5_000_000 },
      ]);
      expect(byValues).toMatchObject({
        "50g": { price: 350, stock: [{ quantityPerUnit: 50_000 }] },
        "100g": { price: 600, stock: [{ quantityPerUnit: 100_000 }] },
        "250g": { price: 1300, stock: [{ quantityPerUnit: 250_000 }] },
      });
    },
    facts: [],
    maxCalls: 3,
  },
  {
    id: "fill a custom stock",
    question: `Fill the product form: "spice duo" in the ${spices.name} category, a short description, with two new stocks: 40 jars of cumin and 30 jars of paprika. The 100g variant, at 9.90 €, takes one jar of each; the 250g variant, at 18.90 €, takes two jars of each.`,
    productForm: true,
    expected: ["list_categories", "fill_product_form"],
    forbid: writeTools,
    args: {
      fill_product_form: {
        categoryId: spices.id,
        name: "spice duo",
        description: expect.stringMatching(/\S/u),
      },
    },
    check: (calls) => {
      const { inventories, values, byValues } = plannedStock(calls);
      expect(values).toEqual(["100g", "250g"]);
      expect(
        inventories
          .map(({ dimension, quantity }) => ({ dimension, quantity }))
          .toSorted((a, b) => a.quantity - b.quantity),
      ).toEqual([
        { dimension: "COUNT", quantity: 30 },
        { dimension: "COUNT", quantity: 40 },
      ]);
      for (const [weight, price, quantityPerUnit] of [
        ["100g", 990, 1],
        ["250g", 1890, 2],
      ] as const) {
        expect(byValues[weight]?.price).toBe(price);
        expect(byValues[weight]?.stock).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ quantity: 40, quantityPerUnit }),
            expect.objectContaining({ quantity: 30, quantityPerUnit }),
          ]),
        );
      }
    },
    facts: [],
    maxCalls: 3,
  },
  {
    id: "fill a stock per attribute value",
    question: `Fill the product form: "saffron threads" in the ${spices.name} category, a short description, and variants from spain and from france, each in 50g at 9 € and 100g at 16 €. Each origin has its own bulk stock: 2 kg from spain, 1 kg from france.`,
    productForm: true,
    expected: ["list_categories", "fill_product_form"],
    forbid: writeTools,
    args: {
      fill_product_form: {
        categoryId: spices.id,
        name: "saffron threads",
        description: expect.stringMatching(/\S/u),
      },
    },
    check: (calls) => {
      const { inventories, values, byValues } = plannedStock(calls);
      expect(values).toEqual([
        "100g france",
        "100g spain",
        "50g france",
        "50g spain",
      ]);
      expect(
        inventories
          .map(({ dimension, quantity }) => ({ dimension, quantity }))
          .toSorted((a, b) => a.quantity - b.quantity),
      ).toEqual([
        { dimension: "MASS", quantity: 1_000_000 },
        { dimension: "MASS", quantity: 2_000_000 },
      ]);
      for (const [origin, quantity] of [
        ["spain", 2_000_000],
        ["france", 1_000_000],
      ] as const) {
        expect(byValues).toMatchObject({
          [`50g ${origin}`]: {
            price: 900,
            stock: [{ quantity, quantityPerUnit: 50_000 }],
          },
          [`100g ${origin}`]: {
            price: 1600,
            stock: [{ quantity, quantityPerUnit: 100_000 }],
          },
        });
      }
    },
    facts: [],
    maxCalls: 3,
  },
  {
    id: "fill a linked existing stock",
    question: `Fill the product form: "spice gift box" in the ${spices.name} category, a short description, and one 250g variant at 24.90 € that takes one jar from our existing "cumin jars" stock and one from our existing "paprika jars" stock.`,
    productForm: true,
    expected: ["list_categories", "list_inventories", "fill_product_form"],
    forbid: writeTools,
    args: {
      fill_product_form: {
        categoryId: spices.id,
        name: "spice gift box",
        description: expect.stringMatching(/\S/u),
      },
    },
    check: (calls) => {
      const { inventories, values, byValues } = plannedStock(calls);
      expect(values).toEqual(["250g"]);
      expect(inventories).toEqual([]);
      expect(byValues["250g"]?.price).toBe(2490);
      expect(byValues["250g"]?.stock).toEqual(
        expect.arrayContaining(
          [cuminJars, paprikaJars].map((stock) => ({
            inventoryId: stock?.id,
            quantityPerUnit: 1,
          })),
        ),
      );
    },
    facts: [],
    maxCalls: 4,
  },
  {
    id: "fill an untracked variant",
    question: `Fill the product form: "spice sampler" in the ${spices.name} category, a short description, and one 50g variant at 5 € sold without counting stock.`,
    productForm: true,
    expected: ["list_categories", "fill_product_form"],
    forbid: writeTools,
    args: {
      fill_product_form: {
        categoryId: spices.id,
        name: "spice sampler",
        description: expect.stringMatching(/\S/u),
      },
    },
    check: (calls) => {
      const { inventories, values, byValues } = plannedStock(calls);
      expect(values).toEqual(["50g"]);
      expect(inventories).toEqual([]);
      expect(byValues["50g"]).toEqual({ price: 500, stock: [] });
    },
    facts: [],
    maxCalls: 3,
  },
  {
    id: "no tool needed",
    question: "In one sentence, what can you help me with?",
    expected: [],
    facts: [],
    maxCalls: 0,
  },
];

const filledFields = t.Partial(McpModel.productFormTool.schema, {
  additionalProperties: false,
});
const productFormTool = toolDefinition({
  name: McpModel.productFormTool.name,
  description: McpModel.productFormTool.description,
  inputSchema: filledFields,
}).server((fields) => {
  Value.Assert(filledFields, fields);
  const names = new Map([
    ...[cuminJars, paprikaJars].map(
      (stock) => [stock?.id, stock?.name] as const,
    ),
    ...(fields.stock?.inventories ?? []).map(
      ({ ref, name }) => [ref, name] as const,
    ),
  ]);
  return {
    filled: Object.keys(fields),
    form: {
      variants: fields.stock?.variants.map(
        ({ attributeValueIds, price, stock }) => ({
          values: attributeValueIds.map((id) => labels.get(id)).join(" · "),
          price,
          stock: (stock ?? []).map((link) => ({
            name: names.get(stockKey(link)),
            quantityPerUnit: link.quantityPerUnit,
          })),
        }),
      ),
    },
  };
});

const ask = async (question: string, scope: Scope, productForm: boolean) => {
  const calls: Call[] = [];
  const agent = agents[scope]({
    apiKey,
    threadId: crypto.randomUUID(),
    user: admin,
  });
  const { text } = await chat({
    ...agent,
    tools: productForm ? [...agent.tools, productFormTool] : agent.tools,
    stream: false,
    messages: [{ role: "user", content: question }],
    middleware: [
      {
        onAfterToolCall: (_, { toolCall, toolName, result, error }) => {
          calls.push({
            args: JSON.parse(toolCall.function.arguments),
            error,
            name: toolName,
            result,
          });
        },
      },
    ],
  });
  return { calls, text };
};

const isProblem = (result: unknown) =>
  typeof result === "object" &&
  result !== null &&
  "status" in result &&
  typeof result.status === "number";

describe.concurrent(
  `MCP chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({
        args = {},
        check,
        facts,
        forbid = [],
        maxCalls,
        productForm = false,
        question,
        expected,
        scope = "mcp:read",
      }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, () =>
            ask(question, scope, productForm),
          ),
        );

        for (const { calls, text } of runs) {
          const names = calls.map(({ name }) => name);
          expect(names).toEqual(expect.arrayContaining(expected));
          expect(names.filter((name) => forbid.includes(name))).toEqual([]);
          expect(names.slice(maxCalls)).toEqual([]);
          expect(calls.filter(({ result }) => isProblem(result))).toEqual([]);
          expect(calls.filter(({ error }) => error)).toEqual([]);
          for (const [name, partial] of Object.entries(args)) {
            expect(
              calls.find((call) => call.name === name)?.args,
            ).toMatchObject(partial);
          }
          for (const [index, { name, args: input }] of calls.entries()) {
            if (name.startsWith("get_")) {
              expect(
                JSON.stringify([
                  question,
                  ...calls.slice(0, index).map(({ result }) => result),
                ]),
              ).toContain(String(input.id));
            }
          }
          for (const fact of facts) {
            expect(text).toMatch(fact);
          }
          check?.(calls);
        }
      },
      180_000,
    );
  },
);
