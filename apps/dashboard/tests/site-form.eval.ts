import { describe, expect, test } from "bun:test";

import { organizationRouter } from "@rechop/server/modules/organizations";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, trials } from "../../server/tests/utils/chat";
import { createMember } from "../../server/tests/utils/helper";
import { siteFormTool } from "../src/app/[org]/settings/team/components/site-chat-form";

const member = await createMember(testDb);
const { name, description, schema } = siteFormTool;

interface SiteForm {
  catalog?: boolean;
  gallery?: boolean;
  hours?: boolean;
  name?: string;
  redirectUri?: string;
}

const ask = async (question: string) => {
  let form: SiteForm = {};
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
  await asker(new Elysia().use(organizationRouter), member, [tool])(question);
  return form;
};

const cases: {
  id: string;
  request: string;
  check: (form: SiteForm) => void;
}[] = [
  {
    id: "a proven site that edits the menu and the photos",
    request:
      "Connecte le back-office de mon site Indian Coffee : il revient sur https://www.indian-coffee.fr/admin/callback et gère le menu et les photos.",
    check: (form) => {
      expect(form).toMatchObject({
        redirectUri: "https://www.indian-coffee.fr/admin/callback",
        catalog: true,
        gallery: true,
      });
      expect(form.name?.toLowerCase()).toContain("indian coffee");
      expect(form.hours ?? false).toBe(false);
    },
  },
  {
    id: "a site that edits the opening hours and the holidays",
    request:
      "Connecte le back-office de mon restaurant, retour sur https://www.indian-coffee.fr/admin/callback : il change la carte, nos horaires et nos fermetures pour congés.",
    check: (form) => {
      expect(form).toMatchObject({
        redirectUri: "https://www.indian-coffee.fr/admin/callback",
        catalog: true,
        hours: true,
      });
      expect(form.gallery ?? false).toBe(false);
    },
  },
  {
    id: "a site in development for the photos only",
    request:
      "Connect my site under development, callback http://localhost:3000/admin/callback, only for the photos",
    check: (form) => {
      expect(form).toMatchObject({
        redirectUri: "http://localhost:3000/admin/callback",
        gallery: true,
      });
      expect(form.catalog ?? false).toBe(false);
    },
  },
  {
    id: "an agent, not a site",
    request: "Crée une clé API pour mon agent qui lit les commandes",
    check: (form) => expect(form).toEqual({}),
  },
];

describe.concurrent(
  `Connected site form chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({ request, check }) => {
        const forms = await Promise.all(
          Array.from({ length: trials }, () => ask(request)),
        );
        for (const form of forms) {
          check(form);
        }
      },
      120_000,
    );
  },
);
