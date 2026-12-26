import { describe, expect, test } from "bun:test";

import { inventoryRouter } from "@rechop/server/modules/inventories";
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
  insertProducts,
  insertVariant,
  LOCALE,
  merchantStoreId,
} from "../../server/tests/utils/helper";
import type { PackForm } from "../src/app/(dashboard)/products/components/pack-chat-form";
import {
  filledFrom,
  packFormTool,
  packRecap,
} from "../src/app/(dashboard)/products/components/pack-chat-form";
import type {
  FoundComponents,
  VariantDraft,
} from "../src/app/(dashboard)/products/components/pack-draft";

const api = new Elysia()
  .use(localeRouter)
  .use(productsRouter)
  .use(inventoryRouter)
  .use(storeRouter);
const components = routeTools(api, "admin").find(
  ({ name }) => name === "search_pack_components",
);
expectDefined(components);
const member = await createMember(testDb, "shop");
const storeId = await testDb.db.transaction(merchantStoreId);
const category = await createTestCategory({ testDb, name: "pack herbs" });

const variantOf = async (name: string, price: number) => {
  const [product] = await insertProducts(testDb.db, [
    {
      id: Bun.randomUUIDv7(),
      name,
      description: `${name}, sold by the jar.`,
      status: "PUBLISHED",
      categoryId: category.id,
      updatedAt: new Date(),
    },
  ]);
  expectDefined(product);
  const { id } = await insertVariant(testDb.db, {
    productId: product.id,
    price,
    stock: 50,
    sku: `${name.replaceAll(" ", "-")}-jar`,
  });
  return id;
};
const [dill, paprika, moroccanMint, greekMint, sleeve] = await Promise.all([
  variantOf("dill", 450),
  variantOf("smoked paprika", 520),
  variantOf("moroccan mint", 690),
  variantOf("greek mint", 720),
  createTestStock(testDb, { name: "gift sleeve", onHand: 80 }),
]);

const packForm = () => {
  let variants: VariantDraft[] = [];
  return toolDefinition({
    name: packFormTool.name,
    description: packFormTool.description,
    inputSchema: standardSchema(
      t.Partial(packFormTool.schema, { additionalProperties: false }),
    ),
  }).server(async (fields) => {
    if (fields.variants) {
      variants = await filledFrom(
        fields.variants,
        async (ids) =>
          (await (
            await components.call(
              { ids },
              {
                agent: { id: "eval", via: "chat" },
                organizationId: member.organizationId,
                user: member.user,
              },
            )
          ).json()) as FoundComponents,
        LOCALE,
        variants,
      );
    }
    return { filled: Object.keys(fields), form: packRecap(variants) };
  });
};
const ask = (question: string, photos: File[] = []) =>
  asker(api, member, [packForm()])(question, [], photos);

type Option = PackForm["variants"][number]["slots"][number]["options"][number];
const targetOf = (option: Option) => {
  if ("variantId" in option) {
    return option.variantId;
  }
  return "inventoryId" in option ? option.inventoryId : option.collectionId;
};

const byFirstTarget = (a: { targets: string[] }, b: { targets: string[] }) =>
  (a.targets[0] ?? "").localeCompare(b.targets[0] ?? "");

const filledPack = (calls: Call[]) => {
  const fill = calls.findLast(({ name }) => name === packFormTool.name);
  expectDefined(fill);
  const { variants = [] } = fill.args as Partial<PackForm>;
  return variants.map(({ prices, slots }) => ({
    prices,
    slots: slots
      .map(({ quantity, options }) => ({
        quantity,
        targets: options.map(targetOf).toSorted(),
      }))
      .toSorted(byFirstTarget),
  }));
};

const priced = (amount: number) => [{ storeId, amount }];
const slot = (quantity: number, ...targets: string[]) => ({
  quantity,
  targets: targets.toSorted(),
});
const sortedSlots = (...slots: ReturnType<typeof slot>[]) =>
  slots.toSorted(byFirstTarget);

const cases = [
  {
    id: "fixed items",
    request:
      '"spice duo": one variant named "small box" at 9.90 € holding one jar of dill and one jar of smoked paprika',
    expected: [
      {
        prices: priced(990),
        slots: sortedSlots(slot(1, dill), slot(1, paprika)),
      },
    ],
  },
  {
    id: "customer choice and quantity",
    request:
      '"mint trio": one variant at 14 € with two jars of smoked paprika, plus one mint the customer picks between moroccan mint and greek mint',
    expected: [
      {
        prices: priced(1400),
        slots: sortedSlots(slot(2, paprika), slot(1, moroccanMint, greekMint)),
      },
    ],
  },
  {
    id: "stock item",
    request:
      '"gift dill": one variant at 8 € holding one jar of dill and one gift sleeve taken from our stock',
    expected: [
      {
        prices: priced(800),
        slots: sortedSlots(slot(1, dill), slot(1, sleeve.id)),
      },
    ],
  },
  {
    id: "VAT by content",
    request:
      '"herb menu": one variant at 9 € holding one jar of dill and one jar of smoked paprika, its VAT split by content because the two do not have the same rate',
    taxRate: null,
    expected: [
      {
        prices: priced(900),
        slots: sortedSlots(slot(1, dill), slot(1, paprika)),
      },
    ],
  },
];

describe.concurrent(
  `Pack form chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({ request, expected, taxRate }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, () =>
            ask(`Fill the pack form: ${request}, with a short description.`),
          ),
        );
        for (const { calls } of runs) {
          expectCalls(calls, {
            expected: [
              "search_pack_components",
              "list_stores",
              packFormTool.name,
            ],
            forbid: routeTools(api, "admin")
              .filter(({ scope }) => scope === "mcp:write")
              .map((tool) => tool.name),
            maxCalls: 8,
          });
          expect(filledPack(calls)).toEqual(expected);
          if (taxRate !== undefined) {
            expect(
              calls.findLast(({ name }) => name === packFormTool.name)?.args,
            ).toMatchObject({ taxRate });
          }
        }
      },
      180_000,
    );
  },
);

test("puts an attached photo in the form", async () => {
  const photo = Bun.file(
    `${import.meta.dir}/../../server/tests/public/garlic.webp`,
  ) as unknown as File;
  const runs = await Promise.all(
    Array.from({ length: trials }, () =>
      ask(
        'Fill the pack form: "spice duo" with this photo and a short description, one variant named "small box" at 9.90 € holding one jar of dill and one jar of smoked paprika.',
        [photo],
      ),
    ),
  );
  for (const { approvals, calls } of runs) {
    expect(approvals).toEqual([]);
    expectCalls(calls, { expected: [packFormTool.name], maxCalls: 8 });
    expect(
      calls
        .filter(({ name }) => name === packFormTool.name)
        .flatMap(({ args }) => args.addPhotos ?? []),
    ).toEqual(["photo:1"]);
  }
}, 180_000);
