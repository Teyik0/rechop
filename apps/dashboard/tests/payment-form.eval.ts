import { describe, expect, test } from "bun:test";

import { paymentRouter } from "@rechop/server/modules/payments";
import type * as PaymentModel from "@rechop/server/modules/payments/model";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, trials } from "../../server/tests/utils/chat";
import { createMember } from "../../server/tests/utils/helper";
import { openTestPayments } from "../../server/tests/utils/stores";
import { paymentFormTool } from "../src/app/(dashboard)/settings/components/payment-chat-form";

const api = new Elysia().use(paymentRouter);
const member = await createMember(testDb);
await openTestPayments(testDb, member.organizationId, "DISCONNECTED");
const { name, description, schema } = paymentFormTool;

const ask = async (question: string) => {
  let form: PaymentModel.linkBody = {};
  const tool = toolDefinition({
    name,
    description,
    inputSchema: standardSchema(
      t.Partial(schema, { additionalProperties: false }),
    ),
  }).server((fields) => {
    form = { ...form, ...fields };
    return { filled: Object.keys(fields), form };
  });
  await asker(api, member, [tool])(question);
  return form;
};

const cases: {
  id: string;
  request: string;
  expected: PaymentModel.linkBody;
}[] = [
  {
    id: "a first account",
    request: "Set up my Stripe account, my business is in Belgium",
    expected: { country: "BE" },
  },
  {
    id: "a new account after a disconnected one",
    request:
      "Mon compte Stripe est déconnecté, je veux en ouvrir un autre. Ma société est au Luxembourg.",
    expected: { country: "LU" },
  },
  {
    id: "never a country guessed from the language or the customers",
    request:
      "Ouvre-moi un nouveau compte Stripe, je vends surtout à des clients en Suisse",
    expected: {},
  },
];

describe.concurrent(
  `Payment form chat: ${cases.length} cases × ${trials} trials`,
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
