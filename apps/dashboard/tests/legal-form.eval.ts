import { describe, expect, test } from "bun:test";

import { sellerRouter } from "@rechop/server/modules/seller";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, trials } from "../../server/tests/utils/chat";
import { createMember } from "../../server/tests/utils/helper";
import type { LegalForm } from "../src/app/(dashboard)/settings/legal/components/legal-chat-form";
import { legalFormTool } from "../src/app/(dashboard)/settings/legal/components/legal-chat-form";

const member = await createMember(testDb);
const { name, description, schema } = legalFormTool;

const ask = async (question: string) => {
  let form: Partial<LegalForm> = {};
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
  await asker(new Elysia().use(sellerRouter), member, [tool])(question);
  return form;
};

const cases: { id: string; request: string; expected: Partial<LegalForm> }[] = [
  {
    id: "a company, its SIREN typed with spaces",
    request:
      "SASU Maison Test, capital de 1 000 €, SIREN 732 829 320, RCS Lyon, 12 rue des Épices 69001 Lyon",
    expected: {
      legalForm: "SASU",
      legalName: "Maison Test",
      shareCapital: 1000,
      siren: "732829320",
      registry: "RCS Lyon",
      address: {
        line1: "12 rue des Épices",
        postalCode: "69001",
        city: "Lyon",
      },
    },
  },
  {
    id: "only what was given",
    request: "je suis en micro-entreprise, au nom de Camille Exemple",
    expected: { legalForm: "EI", legalName: "Camille Exemple" },
  },
];

describe.concurrent(
  `Legal form chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({ request, expected }) => {
        const forms = await Promise.all(
          Array.from({ length: trials }, () =>
            ask(`Fill in my legal identity: ${request}`),
          ),
        );
        for (const form of forms) {
          expect(form).toMatchObject(expected);
          expect(form.vatNumber ?? null).toBeNull();
          if (!expected.siren) {
            expect(form.siren).toBeUndefined();
            expect(form.address ?? {}).toEqual({});
          }
          expect(form.mediator ?? {}).toEqual({});
          expect(form.vatExempt).toBeUndefined();
        }
      },
      120_000,
    );
  },
);
