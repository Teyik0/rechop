import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { localeRouter } from "@rechop/server/modules/locales";
import {
  locationRouter,
  stockPoolRouter,
} from "@rechop/server/modules/locations";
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
  .use(locationRouter)
  .use(stockPoolRouter)
  .use(storeRouter);
const member = await createMember(testDb);
const euros = await createShop(member.cookie);
const pounds = await createShop(member.cookie, { currency: "GBP" });
const { data: depots } = await treaty(api, {
  headers: { cookie: member.cookie },
}).locations.get();
const [depot] = depots ?? [];
if (!depot) {
  throw new Error("An organization starts with one location");
}
const lists = [euros, pounds].map(({ id, name, currency }) => ({
  id,
  name,
  currency,
  storeIds: [id],
}));

const ask = async (question: string, open: Partial<StoreFields> = {}) => {
  let form: StoreFields = {
    name: "",
    handle: "",
    currency: "EUR",
    locales: [LOCALE],
    defaultLocale: LOCALE,
    prices: startingPrices(lists, "EUR"),
    assortment: "ALL",
    locations: [depot.id],
    ...open,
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
        locations: [depot.id],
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
      locations: [depot.id],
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
    id: "its own new location",
    request: `"Épices Lyon", in euros, which sells only the stock of a new shop called Boutique Lyon`,
    expected: {
      name: "Épices Lyon",
      currency: "EUR",
      prices: { shareWith: euros.id },
      newLocation: "Boutique Lyon",
      locations: [],
    },
  },
  {
    id: "a new location, then an existing one",
    request: `"Épices Nantes", in euros, selling the stock of a new shop called Boutique Nantes first, then of ${depot.name}`,
    expected: {
      name: "Épices Nantes",
      currency: "EUR",
      prices: { shareWith: euros.id },
      newLocation: "Boutique Nantes",
      locations: [depot.id],
    },
  },
  {
    id: "renames the new location, keeping the others",
    open: {
      name: "Épices Nice",
      handle: "epices-nice",
      newLocation: "Nice shop",
    },
    request: "the new location is called Boutique Nice, not Nice shop",
    expected: {
      name: "Épices Nice",
      newLocation: "Boutique Nice",
      prices: { shareWith: euros.id },
      locations: [depot.id],
    },
  },
  {
    id: "drops the new location",
    open: {
      name: "Épices Nice",
      handle: "epices-nice",
      newLocation: "Nice shop",
    },
    request: `in the end no new location, the store sells only the stock of ${depot.name}`,
    expected: {
      name: "Épices Nice",
      newLocation: undefined,
      prices: { shareWith: euros.id },
      locations: [depot.id],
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
      async ({ open, request, expected }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, () =>
            ask(
              open
                ? `In the store form open now (name: ${open.name}, stock from: ${depot.name}, new location: ${open.newLocation}): ${request}.`
                : `Fill the store form: ${request}.`,
              open,
            ),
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
