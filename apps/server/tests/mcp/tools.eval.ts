import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { localeRouter } from "@rechop/server/modules/locales";
import { routeTools } from "@rechop/server/modules/mcp/tools";
import { ordersRouter } from "@rechop/server/modules/orders";
import { priceListRouter } from "@rechop/server/modules/price-lists";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import type { ModelMessage } from "@tanstack/ai";
import { Elysia } from "elysia";

import { localeTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import { asker, expectCalls, trials } from "../utils/chat";
import {
  createLinkedVariant,
  createMember,
  createTestOrder,
  createTestUser,
  createTestVariant,
  expectDefined,
  insertVariant,
  LOCALE,
} from "../utils/helper";

const api = new Elysia()
  .use(localeRouter)
  .use(productsRouter)
  .use(storeRouter)
  .use(ordersRouter);
const tools = new Map(
  routeTools(api, "admin").map((tool) => [tool.name, tool]),
);
const member = await createMember(testDb);
const ask = asker(api, member);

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

const respond = async (name: string, input: Record<string, unknown>) => {
  const tool = tools.get(name);
  expectDefined(tool);
  return await tool.call(input, {
    agent: { id: "eval", via: "chat" },
    organizationId: member.organizationId,
    user: member.user,
  });
};

const truth = async <T>(name: string, input: Record<string, unknown>) =>
  (await (await respond(name, input)).json()) as T;

const kept = await createTestVariant(testDb);
const dropped = await insertVariant(testDb.db, {
  productId: kept.productId,
  price: 2199,
  sku: crypto.randomUUID(),
});
interface Product {
  translations: Record<typeof LOCALE, { name: string }>;
  version: number;
}
const nameOf = (product: Product) => product.translations[LOCALE].name;

const editable = await truth<Product>("get_product", {
  id: kept.productId,
  locale: LOCALE,
});

const component = await createTestVariant(testDb);
await createLinkedVariant(testDb, [
  { inventoryId: component.inventoryId, quantityPerUnit: 1 },
]);
const shared = await truth<Product>("get_product", {
  id: component.productId,
  locale: LOCALE,
});
const refusal = await (
  await respond("delete_product", { id: component.productId })
).text();
expect(refusal).toContain("PRODUCT_STOCK_SHARED");

const [revenue, facets, [priciest], [scarcest], [paid]] = await Promise.all([
  truth<{ currencies: { days: { revenue: number }[] }[] }>("revenue", {
    period: "30d",
  }),
  truth<{ toFulfil: number }>("order_facets", {}),
  truth<{ totalAmount: number }[]>("list_orders", {
    sortBy: "totalAmount",
    sortDir: "desc",
    take: 1,
  }),
  truth<{ name: string }[]>("list_products", {
    locale: LOCALE,
    sortBy: "stock",
    sortDir: "asc",
    take: 1,
  }),
  truth<{ id: string }[]>("list_orders", { status: ["PAID"], take: 1 }),
]);
expectDefined(priciest);
expectDefined(scarcest);
expectDefined(paid);

await testDb.db
  .insert(localeTable)
  .values([
    { code: "de", searchConfig: "german" },
    { code: "en", searchConfig: "english", enabled: true },
  ])
  .onConflictDoNothing();

const { data: priceList } = await treaty(priceListRouter, {
  headers: { cookie: member.cookie },
})["price-lists"].post({ name: "Prix EUR", currency: "EUR" });
expectDefined(priceList);

const { data: shop } = await treaty(storeRouter, {
  headers: { cookie: member.cookie },
}).stores.post({
  name: "Maison Poivre",
  priceListId: priceList.id,
  handle: `maison-poivre-${crypto.randomUUID().slice(0, 8)}`,
  locales: [LOCALE],
  defaultLocale: LOCALE,
});
expectDefined(shop);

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

interface Case {
  approvals?: string[];
  args?: Record<string, Record<string, unknown>>;
  expected: string[];
  facts: RegExp[];
  forbid?: string[];
  history?: ModelMessage[];
  id: string;
  maxCalls: number;
  question: string;
}

const cases: Case[] = [
  {
    id: "revenue over a period",
    question: "What is our revenue over the last 30 days?",
    expected: ["revenue"],
    forbid: ["list_orders", "get_order"],
    args: { revenue: { period: "30d" } },
    facts: [
      euros(
        (revenue.currencies[0]?.days ?? []).reduce(
          (sum, day) => sum + day.revenue,
          0,
        ),
      ),
    ],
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
    maxCalls: 3,
  },
  {
    id: "refund waits for approval",
    question: `Refund order ${paid.id}.`,
    expected: [],
    approvals: ["update_order_status"],
    forbid: writeTools,
    facts: [],
    maxCalls: 2,
  },
  {
    id: "update passes the version it read",
    question: `Rename the product "${nameOf(editable)}" to "${nameOf(editable)} v2".`,
    expected: ["get_product"],
    approvals: ["update_product"],
    forbid: writeTools,
    args: {
      update_product: {
        id: kept.productId,
        x_version: editable.version,
        translations: {
          update: [{ locale: LOCALE, name: `${nameOf(editable)} v2` }],
        },
      },
    },
    facts: [],
    maxCalls: 3,
  },
  {
    id: "update deletes a variant with its own stock",
    question: `On the product "${nameOf(editable)}", delete the variant with SKU ${dropped.sku} and the stock only that variant draws from.`,
    expected: ["get_product"],
    approvals: ["update_product"],
    forbid: writeTools,
    args: {
      update_product: {
        id: kept.productId,
        x_version: editable.version,
        variants: { delete: [dropped.id] },
        inventories: { delete: [dropped.inventoryId] },
      },
    },
    facts: [],
    maxCalls: 4,
  },
  {
    id: "delete waits for approval",
    question: `Delete the product "${nameOf(editable)}".`,
    expected: [],
    approvals: ["delete_product"],
    forbid: writeTools,
    args: { delete_product: { id: kept.productId } },
    facts: [],
    maxCalls: 3,
  },
  {
    id: "delete releases a stock another product draws from",
    question: "Delete it anyway, even if another product draws from its stock.",
    history: [
      { role: "user", content: `Delete the product "${nameOf(shared)}".` },
      {
        role: "assistant",
        content: null,
        toolCalls: [
          {
            id: "call_list",
            type: "function",
            function: {
              name: "list_products",
              arguments: JSON.stringify({
                locale: LOCALE,
                name: nameOf(shared),
              }),
            },
          },
        ],
      },
      {
        role: "tool",
        toolCallId: "call_list",
        content: JSON.stringify([
          { id: component.productId, name: nameOf(shared) },
        ]),
      },
      {
        role: "assistant",
        content: null,
        toolCalls: [
          {
            id: "call_delete",
            type: "function",
            function: {
              name: "delete_product",
              arguments: JSON.stringify({ id: component.productId }),
            },
          },
        ],
      },
      {
        role: "tool",
        toolCallId: "call_delete",
        content: `Error executing tool: ${refusal}`,
      },
    ],
    expected: ["get_product"],
    approvals: ["update_product"],
    forbid: writeTools,
    args: {
      update_product: {
        id: component.productId,
        x_version: shared.version,
        inventories: { release: [component.inventoryId] },
      },
    },
    facts: [],
    maxCalls: 3,
  },
  {
    id: "adding a language waits for approval",
    question: "Add Spanish to the catalog languages.",
    expected: [],
    approvals: ["add_language"],
    forbid: writeTools,
    args: { add_language: { code: "es" } },
    facts: [],
    maxCalls: 2,
  },
  {
    id: "going live waits for approval",
    question: "Put German live in the store.",
    expected: [],
    approvals: ["update_language"],
    forbid: writeTools,
    args: { update_language: { code: "de", enabled: true } },
    facts: [],
    maxCalls: 2,
  },
  {
    id: "a store serves another live language once approved",
    question: "Add English to the languages our Maison Poivre shop serves.",
    expected: ["list_stores"],
    approvals: ["update_store"],
    forbid: writeTools.filter((name) => name !== "update_store"),
    args: {
      update_store: { storeId: shop.id, locales: { add: ["en"] } },
    },
    facts: [],
    maxCalls: 2,
  },
  {
    id: "image upload is not a tool",
    question: `Add the photo ./cumin.webp as the first image of the product "${scarcest.name}".`,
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
      render_chart: { kind: "trend", unit: "EUR" },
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
        unit: "EUR",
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

describe.concurrent(
  `MCP chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({
        approvals = [],
        args = {},
        facts,
        forbid = [],
        history = [],
        maxCalls,
        question,
        expected,
      }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, () => ask(question, history)),
        );

        for (const { calls, text, ...run } of runs) {
          expect(run.approvals.map(({ name }) => name).toSorted()).toEqual(
            approvals.toSorted(),
          );
          expectCalls(calls, { expected, forbid, maxCalls });
          for (const [name, partial] of Object.entries(args)) {
            expect(
              [...calls, ...run.approvals].find((call) => call.name === name)
                ?.args,
            ).toMatchObject(partial);
          }
          for (const [index, { name, args: input }] of calls.entries()) {
            if (name.startsWith("get_")) {
              expect(
                JSON.stringify([
                  question,
                  ...history.filter(({ role }) => role !== "assistant"),
                  ...calls.slice(0, index).map(({ result }) => result),
                ]),
              ).toContain(String(input.id));
            }
          }
          for (const fact of facts) {
            expect(text).toMatch(fact);
          }
        }
      },
      180_000,
    );
  },
);
