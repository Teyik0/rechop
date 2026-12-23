import { describe, expect, test } from "bun:test";

import { storeRouter } from "@rechop/server/modules/stores";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, trials } from "../../server/tests/utils/chat";
import { createMember } from "../../server/tests/utils/helper";
import { organizationFormTool } from "../src/app/(dashboard)/settings/components/organization-chat-form";

const member = await createMember(testDb);
const { name, description, schema } = organizationFormTool;

const ask = async (question: string) => {
  let form: { name?: string } = {};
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
  await asker(new Elysia().use(storeRouter), member, [tool])(question);
  return form;
};

const cases: { id: string; request: string; expected: { name?: string } }[] = [
  {
    id: "the organization",
    request: "Rename my organization: Spice World Group",
    expected: { name: "Spice World Group" },
  },
  {
    id: "a store, not the organization",
    request: "renomme ma boutique en Spice World France",
    expected: {},
  },
];

describe.concurrent(
  `Organization form chat: ${cases.length} cases × ${trials} trials`,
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
