import { describe, expect, test } from "bun:test";

import { categoryRouter } from "@rechop/server/modules/categories";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import type * as InventoryModel from "@rechop/server/modules/inventories/model";
import { localeRouter } from "@rechop/server/modules/locales";
import { routeTools } from "@rechop/server/modules/mcp/tools";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import type { Call } from "../../server/tests/utils/chat";
import { asker, expectCalls, trials } from "../../server/tests/utils/chat";
import {
  createMember,
  createTestCategory,
  createTestStock,
  expectDefined,
  LOCALE,
  merchantStoreId,
} from "../../server/tests/utils/helper";
import {
  filledDraft,
  formRecap,
  linkedIds,
  productFormTool,
} from "../src/app/(dashboard)/products/components/chat-form";
import {
  linkedStock,
  stockDraftOf,
} from "../src/app/(dashboard)/products/components/stock";

const api = new Elysia()
  .use(localeRouter)
  .use(productsRouter)
  .use(categoryRouter)
  .use(inventoryRouter)
  .use(storeRouter);
const getInventory = routeTools(api, "admin").find(
  ({ name }) => name === "get_inventory",
);
expectDefined(getInventory);
const member = await createMember(testDb, "shop");
const storeId = await testDb.db.transaction(merchantStoreId);
const spices = await createTestCategory({
  testDb,
  name: "ground spices",
  organizationId: member.organizationId,
  attributeCount: 6,
  attributeValueCount: 5,
});
await Promise.all(
  ["cumin jars", "paprika jars"].map((name) =>
    createTestStock(testDb, { name, onHand: 60 }),
  ),
);

const inventory = async (id: string) =>
  linkedStock(
    (await (
      await getInventory.call(
        { id },
        {
          agent: { id: "eval", via: "chat" },
          organizationId: member.organizationId,
          user: member.user,
        },
      )
    ).json()) as InventoryModel.stockResult,
  );

const SENTENCE = /\S+ \S+/u;
const TURMERIC = /curcuma|curry/iu;
const productForm = () => {
  let draft = stockDraftOf();
  const attached = new Set<string>();
  return toolDefinition({
    name: productFormTool.name,
    description: productFormTool.description,
    inputSchema: standardSchema(
      t.Partial(productFormTool.schema, { additionalProperties: false }),
    ),
  }).server(async (fields) => {
    if (fields.stock) {
      draft = filledDraft(
        fields.stock,
        draft,
        await Promise.all(linkedIds(fields.stock).map(inventory)),
        spices.attributes,
        fields.translations?.find(({ locale }) => locale === LOCALE)?.name ??
          "",
      );
    }
    for (const ref of fields.addPhotos ?? []) {
      attached.add(ref);
    }
    return {
      filled: Object.keys(fields),
      form: { images: attached.size, ...formRecap(draft, spices.attributes) },
    };
  });
};
const ask = (question: string, photos: File[] = []) =>
  asker(api, member, [productForm()])(question, [], photos);

const filledForm = (calls: Call[]) => {
  const fill = calls.findLast(({ name }) => name === productFormTool.name);
  expectDefined(fill);
  const { form } = fill.result as { form: ReturnType<typeof formRecap> };
  const stocks = new Map(form.stocks.map((stock) => [stock.name, stock]));
  const variants = form.variants.map(
    ({ values, prices, stock }) =>
      [
        values.split(" · ").toSorted().join(" "),
        {
          price: prices.find((price) => price.storeId === storeId)?.amount,
          stock: stock.map(({ name, quantityPerUnit }) => ({
            ...stocks.get(name ?? ""),
            quantityPerUnit,
          })),
        },
      ] as const,
  );
  return {
    layout: form.layout,
    stocks: form.stocks.toSorted((a, b) => a.quantity - b.quantity),
    values: variants.map(([values]) => values).toSorted(),
    variants: Object.fromEntries(variants),
  };
};

interface Case {
  check: (form: ReturnType<typeof filledForm>) => void;
  expected?: string[];
  id: string;
  maxCalls?: number;
  name: string;
  perishable?: boolean;
  request: string;
  taxRate?: number;
  values: string[];
}

const cases: Case[] = [
  {
    id: "stock per variant",
    name: "smoked paprika",
    request:
      "variants 50g at 4.50 €, 100g at 7.90 € and 250g at 16.90 €, each with its own stock of 20 units",
    values: ["100g", "250g", "50g"],
    check: ({ layout, variants }) => {
      expect(layout).toBe("VARIANT");
      for (const [weight, price] of [
        ["50g", 450],
        ["100g", 790],
        ["250g", 1690],
      ] as const) {
        expect(variants[weight]).toMatchObject({
          price,
          stock: [{ dimension: "COUNT", quantity: 20, quantityPerUnit: 1 }],
        });
      }
    },
  },
  {
    id: "shared stock",
    name: "ground cumin",
    request:
      "variants 50g at 3.50 €, 100g at 6 € and 250g at 13 €, all sold from one shared bulk stock of 5 kg",
    values: ["100g", "250g", "50g"],
    check: ({ layout, stocks, variants }) => {
      expect(layout).toBe("SHARED");
      expect(stocks).toMatchObject([
        { dimension: "MASS", quantity: 5_000_000 },
      ]);
      expect(variants).toMatchObject({
        "50g": { price: 350, stock: [{ quantityPerUnit: 50_000 }] },
        "100g": { price: 600, stock: [{ quantityPerUnit: 100_000 }] },
        "250g": { price: 1300, stock: [{ quantityPerUnit: 250_000 }] },
      });
    },
  },
  {
    id: "stock per attribute value",
    name: "saffron threads",
    request:
      "variants from spain and from france, each in 50g at 9 € and 100g at 16 €. Each origin has its own bulk stock: 2 kg from spain, 1 kg from france",
    values: ["100g france", "100g spain", "50g france", "50g spain"],
    check: ({ layout, stocks, variants }) => {
      expect(layout).toBe("ATTRIBUTE");
      expect(stocks).toMatchObject([
        { dimension: "MASS", quantity: 1_000_000 },
        { dimension: "MASS", quantity: 2_000_000 },
      ]);
      for (const [origin, quantity] of [
        ["spain", 2_000_000],
        ["france", 1_000_000],
      ] as const) {
        expect(variants).toMatchObject({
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
  },
  {
    id: "custom stock",
    name: "spice duo",
    request:
      "two new stocks: 40 jars of cumin and 30 jars of paprika. The 100g variant, at 9.90 €, takes one jar of each; the 250g variant, at 18.90 €, takes two jars of each",
    values: ["100g", "250g"],
    check: ({ layout, stocks, variants }) => {
      expect(layout).toBe("CUSTOM");
      expect(stocks).toMatchObject([
        { dimension: "COUNT", quantity: 30 },
        { dimension: "COUNT", quantity: 40 },
      ]);
      for (const [weight, price, quantityPerUnit] of [
        ["100g", 990, 1],
        ["250g", 1890, 2],
      ] as const) {
        expect(variants[weight]?.price).toBe(price);
        expect(variants[weight]?.stock).toHaveLength(2);
        expect(variants[weight]?.stock).toEqual(
          expect.arrayContaining(
            [30, 40].map((quantity) =>
              expect.objectContaining({ quantity, quantityPerUnit }),
            ),
          ),
        );
      }
    },
  },
  {
    id: "linked existing stock",
    name: "spice gift box",
    request:
      'one 250g variant at 24.90 € that takes one jar from our existing "cumin jars" stock and one from our existing "paprika jars" stock',
    values: ["250g"],
    expected: ["list_inventories"],
    check: ({ layout, stocks, variants }) => {
      expect(layout).toBe("CUSTOM");
      expect(stocks.map(({ name }) => name).toSorted()).toEqual([
        "cumin jars",
        "paprika jars",
      ]);
      expect(variants["250g"]?.price).toBe(2490);
      expect(variants["250g"]?.stock).toHaveLength(2);
      expect(variants["250g"]?.stock).toEqual(
        expect.arrayContaining(
          ["cumin jars", "paprika jars"].map((name) =>
            expect.objectContaining({ name, quantityPerUnit: 1 }),
          ),
        ),
      );
    },
  },
  {
    id: "untracked variant",
    name: "spice sampler",
    request: "one 50g variant at 5 € sold without counting stock",
    values: ["50g"],
    check: ({ layout, variants }) => {
      expect(layout).toBe("CUSTOM");
      expect(variants["50g"]).toEqual({ price: 500, stock: [] });
    },
  },
  {
    id: "VAT rate",
    name: "ground sumac",
    request:
      "one 50g variant at 3 € sold without counting stock, with a VAT of 5.5 %",
    taxRate: 550,
    values: ["50g"],
    check: ({ variants }) => {
      expect(variants["50g"]).toEqual({ price: 300, stock: [] });
    },
  },
  {
    id: "perishable product",
    name: "fresh spice paste",
    request:
      "one 250g variant at 12.90 € sold without counting stock. It is made fresh and spoils within two days, so customers cannot send it back",
    values: ["250g"],
    perishable: true,
    check: ({ variants }) => {
      expect(variants["250g"]).toEqual({ price: 1290, stock: [] });
    },
  },
];

describe.concurrent(
  `Product form chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({
        check,
        expected = [],
        maxCalls = 8,
        name,
        perishable = false,
        request,
        taxRate,
        values,
      }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, () =>
            ask(
              `In ${LOCALE}, fill the product form: "${name}" in the ${spices.name} category, a short description, and ${request}.`,
            ),
          ),
        );
        for (const { calls } of runs) {
          expectCalls(calls, {
            expected: [
              "list_categories",
              "list_stores",
              ...expected,
              productFormTool.name,
            ],
            forbid: routeTools(api, "admin")
              .filter(({ scope }) => scope === "mcp:write")
              .map((tool) => tool.name),
            maxCalls,
          });
          const filled = Object.assign(
            {},
            ...calls
              .filter((call) => call.name === productFormTool.name)
              .map(({ args }) => args),
          );
          expect(filled.perishable ?? false).toBe(perishable);
          expect(filled).toMatchObject({
            categoryId: spices.id,
            translations: expect.arrayContaining([
              expect.objectContaining({
                locale: LOCALE,
                description: expect.stringMatching(SENTENCE),
              }),
            ]),
            ...(taxRate && { taxRate }),
          });
          const form = filledForm(calls);
          expect(form.values).toEqual(values);
          check(form);
        }
      },
      180_000,
    );
  },
);

test("reads an attached photo and puts it in the form", async () => {
  const photo = Bun.file(
    `${import.meta.dir}/../../server/tests/public/curcuma.jpg`,
  ) as unknown as File;
  const runs = await Promise.all(
    Array.from({ length: trials }, () =>
      ask(
        `In ${LOCALE}, fill the product form from this photo, in the ${spices.name} category, one variant without attributes at 4.50 €, stock not counted. Choose the name and a short description yourself.`,
        [photo],
      ),
    ),
  );
  for (const { approvals, calls } of runs) {
    expect(approvals).toEqual([]);
    expectCalls(calls, { expected: [productFormTool.name], maxCalls: 8 });
    const fills = calls.filter(({ name }) => name === productFormTool.name);
    expect([
      ...new Set(fills.flatMap(({ args }) => args.addPhotos ?? [])),
    ]).toEqual(["photo:1"]);
    expect(JSON.stringify(fills)).toMatch(TURMERIC);
  }
}, 180_000);
