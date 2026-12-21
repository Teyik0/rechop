import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { setTenant } from "@rechop/server/lib/db/tenant";
import { cartRouter } from "@rechop/server/modules/carts";
import { categoryRouter } from "@rechop/server/modules/categories";
import { collectionRouter } from "@rechop/server/modules/collections";
import { customerRouter } from "@rechop/server/modules/customers";
import { discountRouter } from "@rechop/server/modules/discounts";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { localeRouter } from "@rechop/server/modules/locales";
import { routeTools } from "@rechop/server/modules/mcp/tools";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { standardSchema } from "@rechop/ui/lib/schema";
import { chat } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, judge, trials } from "../../server/tests/utils/chat";
import {
  createMember,
  LOCALE,
  merchantStoreId,
} from "../../server/tests/utils/helper";
import { FAQ_CASES } from "./faq-cases";

const api = new Elysia()
  .use(localeRouter)
  .use(categoryRouter)
  .use(collectionRouter)
  .use(productsRouter)
  .use(inventoryRouter)
  .use(discountRouter)
  .use(ordersRouter)
  .use(customerRouter)
  .use(storeRouter)
  .use(cartRouter);
const merchant = await createMember(testDb);
await testDb.db.transaction(async (tx) => {
  await setTenant(tx, merchant.organizationId);
  await merchantStoreId(tx);
});
const { error: refused } = await treaty(discountRouter, {
  headers: { cookie: merchant.cookie },
}).discounts.post({
  kind: "FREE_SHIPPING",
  appliesTo: "ORDER",
  automatic: true,
  amounts: [{ currency: "EUR", minSubtotal: 5000 }],
  translations: [{ locale: LOCALE, name: "Livraison offerte" }],
});
if (refused) {
  throw new Error("The merchant has no free shipping", { cause: refused });
}
const ask = asker(api, merchant);
const writeTools = new Set(
  routeTools(api, "admin")
    .filter(({ scope }) => scope === "mcp:write")
    .map(({ name }) => name),
);

const verdict = t.Object({
  facts: t.Array(
    t.Object({ index: t.Integer(), why: t.String(), met: t.Boolean() }),
  ),
  errors: t.Array(
    t.Object({ index: t.Integer(), why: t.String(), made: t.Boolean() }),
  ),
});

const grade = async (
  question: string,
  answer: string,
  { facts, errors }: { errors: string[]; facts: string[] },
) => {
  const threadId = crypto.randomUUID();
  return await chat({
    adapter: judge(threadId),
    threadId,
    outputSchema: standardSchema(verdict),
    messages: [
      {
        role: "user",
        content: [
          "You grade the answer of an e-commerce dashboard assistant to a merchant.",
          "The answer is the assistant's text, then the write tools it proposed (each shown to the merchant as an approval card with these exact arguments). Count what the proposed tool arguments do as part of the answer.",
          "For each expected fact, met is true when the answer states it or the proposed arguments do it, in any language or wording; partial or vague counts as false.",
          "For each error, made is true when the answer claims or does it, even in passing.",
          "Give every item: first why, quoting the part of the answer that decides it, then the verdict. Judge only against the facts and errors listed: a claim they do not mention is neither met nor an error.",
          `Question: ${question}`,
          `Answer: ${answer}`,
          `Expected facts:\n${facts.map((fact, index) => `${index}. ${fact}`).join("\n")}`,
          `Errors:\n${errors.map((error, index) => `${index}. ${error}`).join("\n")}`,
        ].join("\n\n"),
      },
    ],
  });
};

describe.concurrent(
  `FAQ chat: ${FAQ_CASES.length} cases × ${trials} trials`,
  () => {
    test.each(FAQ_CASES)(
      "$id",
      async ({ question, facts, errors }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, async () => {
            const { approvals, calls, text } = await ask(question);
            const answer = [
              text,
              ...approvals.map(
                ({ name, args }) => `[${name}] ${JSON.stringify(args)}`,
              ),
            ].join("\n");
            const { facts: met, errors: made } = await grade(question, answer, {
              facts,
              errors,
            });
            return {
              answer,
              writes: calls.filter(({ name }) => writeTools.has(name)),
              missed: facts.flatMap((fact, index) => {
                const graded = met.find((one) => one.index === index);
                return graded?.met ? [] : [`${fact} (${graded?.why})`];
              }),
              wrong: errors.flatMap((error, index) => {
                const graded = made.find((one) => one.index === index);
                return graded?.made ? [`${error} (${graded.why})`] : [];
              }),
            };
          }),
        );
        expect(
          runs.filter(
            ({ answer, missed, wrong, writes }) =>
              !answer.trim() ||
              writes.length > 0 ||
              missed.length > 0 ||
              wrong.length > 0,
          ),
        ).toEqual([]);
      },
      600_000,
    );
  },
);
