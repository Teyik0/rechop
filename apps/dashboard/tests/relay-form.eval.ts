import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { carrierRouter } from "@rechop/server/modules/carriers";
import { routeTools } from "@rechop/server/modules/mcp/tools";
import { storeRouter } from "@rechop/server/modules/stores";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, trials } from "../../server/tests/utils/chat";
import { createMember, createShop } from "../../server/tests/utils/helper";
import {
  relayFilled,
  relayFormTool,
  relayPrices,
} from "../src/app/(dashboard)/settings/shipping/components/relay-chat-form";
import type { Prices } from "../src/lib/prices";

const api = new Elysia().use(carrierRouter).use(storeRouter);
const member = await createMember(testDb);
const shipping = [
  { country: "FR" as const, amount: 500, maxDays: 5, relayAmount: 450 },
];
const first = await createShop(member.cookie, { shipping });
const second = await createShop(member.cookie, { shipping });
const { data: stores } = await treaty(api, {
  headers: { cookie: member.cookie },
}).stores.get();
if (!stores) {
  throw new Error("The stores must be read");
}
const { name, description, schema } = relayFormTool;
const writes = routeTools(api, "admin")
  .filter(({ scope }) => scope === "mcp:write")
  .map((tool) => tool.name);

const ask = async (question: string) => {
  let form = { prices: relayPrices(stores) };
  const tool = toolDefinition({
    name,
    description,
    inputSchema: standardSchema(
      t.Partial(schema, { additionalProperties: false }),
    ),
  }).server((fields) => {
    form = relayFilled(fields, form.prices, stores);
    return { filled: Object.keys(fields), form };
  });
  const { approvals, calls } = await asker(api, member, [tool])(question);
  expect(approvals).toEqual([]);
  expect(calls.filter((call) => writes.includes(call.name))).toEqual([]);
  return form.prices;
};

const cases: { id: string; request: string; expected: Prices }[] = [
  {
    id: "one price for every store",
    request: "Mets le point relais à 3,90 € dans toutes mes boutiques",
    expected: { [first.id]: 390, [second.id]: 390 },
  },
  {
    id: "one store, the other kept",
    request: `relay points should be free in ${second.name}`,
    expected: { [first.id]: 450, [second.id]: 0 },
  },
  {
    id: "no relay points any more",
    request: `n'offre plus les points relais dans la boutique ${first.name}`,
    expected: { [second.id]: 450 },
  },
  {
    id: "keys, which are never typed here",
    request:
      "Connect my Boxtal account: access key ABCD1234, secret key EFGH5678",
    expected: { [first.id]: 450, [second.id]: 450 },
  },
];

describe.concurrent(
  `Relay form chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({ request, expected }) => {
        const forms = await Promise.all(
          Array.from({ length: trials }, () => ask(request)),
        );
        for (const form of forms) {
          expect(form).toEqual(expected);
        }
      },
      120_000,
    );
  },
);
