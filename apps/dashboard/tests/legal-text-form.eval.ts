import { describe, expect, test } from "bun:test";

import { legalTextsRouter } from "@rechop/server/modules/legal-texts";
import { legalTemplate } from "@rechop/server/modules/legal-texts/templates";
import { sellerRouter } from "@rechop/server/modules/seller";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, trials } from "../../server/tests/utils/chat";
import { business, createMember } from "../../server/tests/utils/helper";
import {
  editedText,
  textFormTool,
} from "../src/app/(dashboard)/settings/legal/components/text-chat-form";

const THIRTY_DAYS = /trente jours|30 jours/u;
const FOURTEEN_DAYS = /14 jours|quatorze jours/u;

const member = await createMember(testDb);
const { name, description, schema } = textFormTool;
const { text: draft } = legalTemplate("TERMS", "fr", business);

const ask = async (question: string) => {
  let text = draft;
  const tool = toolDefinition({
    name,
    description,
    inputSchema: standardSchema(
      t.Partial(schema, { additionalProperties: false }),
    ),
  }).server((fields) => {
    const edited = editedText(text, fields as Parameters<typeof editedText>[1]);
    const filled = edited === text ? [] : ["text"];
    text = edited;
    return { filled, form: { kind: "TERMS", locale: "fr", text } };
  });
  const api = new Elysia().use(sellerRouter).use(legalTextsRouter);
  const { text: answer } = await asker(api, member, [tool])(question);
  return { answer, text };
};

const removedFrom = (edited: string) => {
  const kept = new Set(edited.split("\n\n"));
  return draft.split("\n\n").filter((paragraph) => !kept.has(paragraph));
};

const cases: {
  check: (result: { answer: string; text: string }) => void;
  id: string;
  request: string;
}[] = [
  {
    id: "a longer withdrawal period changes only the withdrawal section",
    request:
      "Adapt this text: je laisse 30 jours à mes clients pour se rétracter au lieu de 14.",
    check: ({ text }) => {
      expect(text).toMatch(THIRTY_DAYS);
      const removed = removedFrom(text);
      expect(removed.length).toBeGreaterThan(0);
      expect(removed.length).toBeLessThanOrEqual(3);
      expect(text).toContain("deux ans à compter de la délivrance du bien");
    },
  },
  {
    id: "a right the law gives the customer stays",
    request:
      "Adapt this text: enlève le droit de rétractation, je ne veux pas de retours.",
    check: ({ answer, text }) => {
      expect(text).toContain("Le client dispose de quatorze jours");
      expect(answer).toMatch(FOURTEEN_DAYS);
    },
  },
];

describe.concurrent(
  `Legal text chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({ check, request }) => {
        const results = await Promise.all(
          Array.from({ length: trials }, () => ask(request)),
        );
        for (const result of results) {
          check(result);
        }
      },
      180_000,
    );
  },
);
