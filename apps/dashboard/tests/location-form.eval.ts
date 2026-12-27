import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { locationRouter } from "@rechop/server/modules/locations";
import { localNow } from "@rechop/server/modules/locations/opening-hours";
import { routeTools } from "@rechop/server/modules/mcp/tools";
import { storeRouter } from "@rechop/server/modules/stores";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, trials } from "../../server/tests/utils/chat";
import { createMember, createShop } from "../../server/tests/utils/helper";
import { setPlan } from "../../server/tests/utils/stores";
import {
  filledFrom,
  locationFormTool,
  locationRecap,
} from "../src/app/(dashboard)/settings/locations/components/location-chat-form";
import type { LocationDraft } from "../src/app/(dashboard)/settings/locations/components/location-draft";
import { draftOf } from "../src/app/(dashboard)/settings/locations/components/location-draft";

const api = new Elysia().use(locationRouter).use(storeRouter);
const writes = routeTools(api, "admin")
  .filter(({ scope }) => scope === "mcp:write")
  .map((tool) => tool.name);
const member = await createMember(testDb);
await setPlan(testDb, member.organizationId, "MAX");
const france = await createShop(member.cookie);
const belgium = await createShop(member.cookie);
const stores = [france, belgium];
const { locations } = treaty(api, { headers: { cookie: member.cookie } });
const placeSoldBy = async (place: string, sellers: { id: string }[]) => {
  const { data: created, error } = await locations.post({ name: place });
  if (error) {
    throw new Error(`No location: ${error.status}`);
  }
  const { error: refused } = await locations({ locationId: created.id }).patch(
    { stores: { add: sellers.map(({ id }) => id) } },
    { headers: { "x-version": created.version } },
  );
  if (refused) {
    throw new Error(`No store sells from it: ${refused.status}`);
  }
};
await placeSoldBy("Boutique", [france]);
await placeSoldBy("Atelier", stores);
const { name, description, schema } = locationFormTool;
const CLOSED: LocationDraft["week"] = {
  mon: [],
  tue: [],
  wed: [],
  thu: [],
  fri: [],
  sat: [],
  sun: [],
};
const EMPTY = draftOf({
  id: Bun.randomUUIDv7(),
  name: "Boutique",
  address: null,
  hours: null,
  exceptions: [],
  pickup: null,
  alertEmail: null,
  version: 1,
  stores: [],
  holdsStock: false,
  missedPickups: [],
  createdAt: new Date(),
  updatedAt: new Date(),
});

const ask = async (question: string, initial: LocationDraft) => {
  let draft = initial;
  const tool = toolDefinition({
    name,
    description,
    inputSchema: standardSchema(
      t.Partial(schema, { additionalProperties: false }),
    ),
  }).server((fields) => {
    const filled = filledFrom(fields, draft, stores);
    draft = { ...draft, ...filled };
    return { filled: Object.keys(filled), form: locationRecap(draft, stores) };
  });
  const { approvals, calls } = await asker(api, member, [tool])(question);
  expect(calls.filter((call) => writes.includes(call.name))).toEqual([]);
  expect(approvals).toEqual([]);
  return draft;
};

const { date: today } = localNow("Europe/Paris", new Date());
const thisYear = Number(today.slice(0, 4));
const holidayYear = `${thisYear}-08-02` >= today ? thisYear : thisYear + 1;

const SPLIT = [
  { opens: "10:00", closes: "13:00" },
  { opens: "14:30", closes: "19:00" },
];
const cases: {
  expected: Partial<LocationDraft>;
  id: string;
  initial?: Partial<LocationDraft>;
  prompt?: string;
  request: string;
}[] = [
  {
    id: "a split week",
    request:
      "ouvert du mardi au vendredi 10h-13h et 14h30-19h, le samedi 10h-19h sans pause",
    expected: {
      shown: true,
      address: EMPTY.address,
      week: {
        ...CLOSED,
        tue: SPLIT,
        wed: SPLIT,
        thu: SPLIT,
        fri: SPLIT,
        sat: [{ opens: "10:00", closes: "19:00" }],
      },
      exceptions: [],
    },
  },
  {
    id: "holidays with one open day in the middle",
    request:
      "vacances du 2 au 15 août, mais on ouvre exceptionnellement le 10 août de 10h à 16h",
    initial: { shown: true, week: { ...CLOSED, mon: SPLIT } },
    expected: {
      week: { ...CLOSED, mon: SPLIT },
      exceptions: [
        ["08-02", "08-09", []],
        ["08-10", "08-10", [{ opens: "10:00", closes: "16:00" }]],
        ["08-11", "08-15", []],
      ].map(([startsOn, endsOn, ranges]) =>
        expect.objectContaining({
          startsOn: `${holidayYear}-${startsOn}`,
          endsOn: `${holidayYear}-${endsOn}`,
          ranges,
        }),
      ),
    },
  },
  {
    id: "a single day where no hours were published",
    request: "on ouvre seulement le mardi de 9h à 12h",
    expected: {
      shown: true,
      week: { ...CLOSED, tue: [{ opens: "09:00", closes: "12:00" }] },
    },
  },
  {
    id: "one day of an existing week",
    request: "finalement on ferme à 18h le lundi, le reste ne change pas",
    initial: { shown: true, week: { ...CLOSED, mon: SPLIT, tue: SPLIT } },
    expected: {
      week: {
        ...CLOSED,
        mon: [
          { opens: "10:00", closes: "13:00" },
          { opens: "14:30", closes: "18:00" },
        ],
        tue: SPLIT,
      },
    },
  },
  {
    id: "a store that starts selling from it",
    prompt: "In the location form open now: ",
    request: `${belgium.name} doit aussi vendre le stock de ce lieu`,
    initial: { stores: [france.id] },
    expected: { stores: [france.id, belgium.id], shown: false },
  },
  {
    id: "a store that stops selling from it",
    prompt: "In the location form open now: ",
    request: `${france.name} ne vend plus le stock d'ici, et on ouvre le lundi de 9h à 12h`,
    initial: { name: "Atelier", stores: [france.id, belgium.id] },
    expected: {
      stores: [belgium.id],
      shown: true,
      week: { ...CLOSED, mon: [{ opens: "09:00", closes: "12:00" }] },
    },
  },
  {
    id: "order pickup",
    prompt: "In the location form open now: ",
    request:
      "les clients peuvent venir chercher leur commande ici, elle est prête sous 2 jours, il faut sonner à l'interphone",
    initial: {
      shown: true,
      week: { ...CLOSED, mon: SPLIT },
      address: {
        line1: "12 rue des Halles",
        line2: "",
        postalCode: "75001",
        city: "Paris",
        country: "FR",
      },
    },
    expected: {
      collects: true,
      readyTime: "48",
      readyUnit: "HOURS",
      instructions: expect.stringMatching(/interphone|intercom/iu),
      shown: true,
      week: { ...CLOSED, mon: SPLIT },
    },
  },
  {
    id: "a kitchen ready in minutes",
    prompt: "In the location form open now: ",
    request: "une commande à emporter est prête en 20 minutes",
    initial: {
      collects: true,
      shown: true,
      week: { ...CLOSED, mon: SPLIT },
    },
    expected: { collects: true, readyTime: "20", readyUnit: "MINUTES" },
  },
  {
    id: "no more order pickup",
    prompt: "In the location form open now: ",
    request: "on arrête le retrait des commandes ici",
    initial: {
      collects: true,
      shown: true,
      week: { ...CLOSED, mon: SPLIT },
    },
    expected: { collects: false, shown: true, week: { ...CLOSED, mon: SPLIT } },
  },
  {
    id: "an email for the new orders",
    prompt: "In the location form open now: ",
    request: "préviens cuisine@boutique.example à chaque nouvelle commande",
    expected: { alertEmail: "cuisine@boutique.example", shown: false },
  },
  {
    id: "no more email for the new orders",
    prompt: "In the location form open now: ",
    request: "arrête d'envoyer les nouvelles commandes par e-mail",
    initial: { alertEmail: "cuisine@boutique.example" },
    expected: { alertEmail: "", shown: false },
  },
];

describe.concurrent(
  `Location form chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({
        expected,
        initial,
        prompt = locationFormTool.starter.prompt(),
        request,
      }) => {
        const start = { ...EMPTY, ...initial };
        const drafts = await Promise.all(
          Array.from({ length: trials }, () =>
            ask(
              `${prompt}${request}. The form holds: ${JSON.stringify(locationRecap(start, stores))}`,
              start,
            ),
          ),
        );
        for (const draft of drafts) {
          expect(draft).toMatchObject(expected);
        }
      },
      120_000,
    );
  },
);
