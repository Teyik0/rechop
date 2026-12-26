import { describe, expect, test } from "bun:test";

import { categoryRouter } from "@rechop/server/modules/categories";
import { localeRouter } from "@rechop/server/modules/locales";
import { productsRouter } from "@rechop/server/modules/products";
import { refreshListing } from "@rechop/server/modules/products/helpers/listing";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, trials } from "../../server/tests/utils/chat";
import {
  createMember,
  createTestCategory,
  insertProducts,
} from "../../server/tests/utils/helper";
import { productFormTool } from "../src/app/(dashboard)/products/components/chat-form";
import { packFormTool } from "../src/app/(dashboard)/products/components/pack-chat-form";
import {
  askRate,
  askRates,
  heldText,
  packRateTool,
  productRateTool,
} from "../src/app/(dashboard)/products/components/vat-rates";

const api = new Elysia()
  .use(localeRouter)
  .use(productsRouter)
  .use(categoryRouter)
  .use(storeRouter);
const member = await createMember(testDb, "shop");

const PRODUCT_FORM = [productFormTool, productRateTool];
const PACK_FORM = [packFormTool, packRateTool];
const formOf = ({
  description,
  name,
  schema,
}: (typeof PACK_FORM | typeof PRODUCT_FORM)[number]) =>
  toolDefinition({
    description,
    inputSchema: standardSchema(
      t.Partial(schema, { additionalProperties: false }),
    ),
    name,
  }).server((fields) => ({ filled: Object.keys(fields) }));

const products: [
  name: string,
  category: string,
  description: string,
  rate: ProductModel.taxRate,
][] = [
  ["butter chicken", "plats", "Poulet mijoté, servi chaud avec du riz.", 1000],
  ["bière cobra 33 cl", "boissons", "Bière blonde indienne.", 2000],
  ["eau minérale 50 cl", "boissons", "En bouteille fermée.", 550],
  ["lassi mangue", "boissons", "Mixé à la commande, servi en gobelet.", 1000],
  ["curcuma moulu", "épices", "Bocal de 50 g.", 550],
  ["tablette chocolat au lait", "épicerie", "Tablette de 100 g.", 2000],
  ["moulin à poivre", "accessoires", "Moulin en bois de hêtre.", 2000],
];

describe.concurrent(`Ask AI for a VAT rate × ${trials} trials`, () => {
  test.each(products)(
    "%s",
    async (name, category, description, rate) => {
      const ask = asker(api, member, PRODUCT_FORM.map(formOf));
      const runs = await Promise.all(
        Array.from({ length: trials }, () =>
          ask(
            askRate("product", { description, name }, `Category: ${category}`),
          ),
        ),
      );
      for (const { approvals, calls, text } of runs) {
        expect(new Set(calls.map((call) => call.name))).toEqual(
          new Set([productRateTool.name]),
        );
        expect(calls.at(-1)?.args).toEqual({ taxRate: rate });
        expect(approvals).toEqual([]);
        expect(text.trim()).not.toBe("");
      }
    },
    180_000,
  );

  test("a menu with wine is split by content", async () => {
    const ask = asker(api, member, PACK_FORM.map(formOf));
    const runs = await Promise.all(
      Array.from({ length: trials }, () =>
        ask(
          askRate(
            "pack",
            {
              description: "Un plat et un verre de vin.",
              name: "menu du soir",
            },
            heldText({
              items: ["butter chicken (10 %)", "vin rouge (20 %)"],
              rates: [1000, 2000],
            }),
          ),
        ),
      ),
    );
    for (const { calls } of runs) {
      expect(calls.map((call) => [call.name, call.args])).toEqual([
        [packRateTool.name, { taxRate: null }],
      ]);
    }
  }, 180_000);

  test("asks what a product is when nothing tells", async () => {
    const ask = asker(api, member, PRODUCT_FORM.map(formOf));
    const { approvals, calls, text } = await ask(
      askRate("product", { description: "", name: "le n°7" }, undefined),
    );
    expect([...calls, ...approvals]).toEqual([]);
    expect(text).toContain("?");
  }, 180_000);

  test("a selection changes only what differs, once approved", async () => {
    const category = await createTestCategory({
      organizationId: member.organizationId,
      testDb,
    });
    const rows = products.map(([name, , description, rate]) => ({
      categoryId: category.id,
      description,
      id: Bun.randomUUIDv7(),
      name,
      rate,
    }));
    await testDb.db.transaction(async (tx) => {
      await insertProducts(
        tx,
        rows.map(({ rate: _, ...row }) => row),
      );
      await refreshListing(
        tx,
        rows.map(({ id }) => id),
      );
    });
    const { approvals, text } = await asker(
      api,
      member,
    )(
      askRates(
        rows.map(({ description, id, name }) => ({
          description,
          id,
          kind: "SINGLE",
          name,
          taxRate: 2000,
          version: 1,
        })),
      ),
    );
    expect(approvals.map(({ name }) => name)).toEqual(["update_products"]);
    expect(approvals[0]?.args).toEqual({
      products: expect.toSatisfy((sent: { id: string }[]) =>
        Bun.deepEquals(
          sent.toSorted((a, b) => a.id.localeCompare(b.id)),
          rows
            .filter(({ rate }) => rate !== 2000)
            .map(({ id, rate }) => ({ id, taxRate: rate, version: 1 }))
            .toSorted((a, b) => a.id.localeCompare(b.id)),
        ),
      ),
    });
    expect(text.trim()).not.toBe("");
  }, 180_000);
});
