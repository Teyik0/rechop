import { describe, expect, test } from "bun:test";

import { localeRouter } from "@rechop/server/modules/locales";
import { stockPoolRouter } from "@rechop/server/modules/locations";
import { routeTools } from "@rechop/server/modules/mcp/tools";
import { storeRouter } from "@rechop/server/modules/stores";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, expectCalls, trials } from "../../server/tests/utils/chat";
import {
  createMember,
  createShop,
  LOCALE,
} from "../../server/tests/utils/helper";
import {
  filledStore,
  storeFormSchema,
  storeFormTool,
} from "../src/app/(dashboard)/settings/stores/components/store-chat-form";
import type { StoreFields } from "../src/app/(dashboard)/settings/stores/components/store-draft";
import { startingPrices } from "../src/app/(dashboard)/settings/stores/components/store-draft";

const api = new Elysia()
  .use(localeRouter)
  .use(stockPoolRouter)
  .use(storeRouter);
const member = await createMember(testDb);
const euros = await createShop(member.cookie);
const pounds = await createShop(member.cookie, { currency: "GBP" });
const lists = [euros, pounds].map(({ id, name, currency }) => ({
  id,
  name,
  currency,
  storeIds: [id],
}));

const ask = async (question: string) => {
  let form: StoreFields = {
    name: "",
    handle: "",
    currency: "EUR",
    locales: [LOCALE],
    defaultLocale: LOCALE,
    prices: startingPrices(lists, "EUR"),
    assortment: "ALL",
    stockPoolId: euros.stockPoolId,
  };
  const tool = toolDefinition({
    name: storeFormTool.name,
    description: storeFormTool.description,
    inputSchema: standardSchema(
      t.Partial(storeFormSchema(false), { additionalProperties: false }),
    ),
  }).server((fields) => {
    form = {
      ...form,
      ...filledStore(fields, form, {
        lists,
        live: [LOCALE],
        pools: [euros.stockPoolId],
      }),
    };
    return { filled: Object.keys(fields), form };
  });
  const { calls } = await asker(api, member, [tool])(question);
  return { calls, form };
};

const cases = [
  {
    id: "shared prices",
    request: `"Épices Pro", in pounds, at the same prices as ${pounds.name}`,
    expected: {
      name: "Épices Pro",
      handle: "epices-pro",
      currency: "GBP",
      prices: { shareWith: pounds.id },
      assortment: "ALL",
    },
  },
  {
    id: "copied prices and a selection",
    request: `"Épices Rares" with the handle rares, in euros, its own prices starting from a copy of those of ${euros.name}, selling only the products I will pick`,
    expected: {
      name: "Épices Rares",
      handle: "rares",
      currency: "EUR",
      prices: { copyFrom: euros.id },
      assortment: "SELECTED",
    },
  },
  {
    id: "currency no other store sells in",
    request: '"Épices Suisse", in Swiss francs',
    expected: {
      name: "Épices Suisse",
      handle: "epices-suisse",
      currency: "CHF",
      prices: {},
      assortment: "ALL",
    },
  },
];

describe.concurrent(
  `Store form chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({ request, expected }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, () =>
            ask(`Fill the store form: ${request}.`),
          ),
        );
        for (const { calls, form } of runs) {
          expectCalls(calls, {
            expected: [storeFormTool.name],
            forbid: routeTools(api, "admin")
              .filter(({ scope }) => scope === "mcp:write")
              .map((tool) => tool.name),
            maxCalls: 5,
          });
          expect(form).toMatchObject(expected);
          expect(form.prices).toEqual(expected.prices);
        }
      },
      180_000,
    );
  },
);
