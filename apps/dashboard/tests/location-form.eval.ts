import { describe, expect, test } from "bun:test";

import { locationRouter } from "@rechop/server/modules/locations";
import { localNow } from "@rechop/server/modules/locations/opening-hours";
import { standardSchema } from "@rechop/ui/lib/schema";
import { toolDefinition } from "@tanstack/ai";
import { Elysia, t } from "elysia";

import { testDb } from "../../server/tests/setup";
import { asker, trials } from "../../server/tests/utils/chat";
import { createMember } from "../../server/tests/utils/helper";
import {
  filledFrom,
  locationFormTool,
  locationRecap,
} from "../src/app/(dashboard)/settings/locations/components/location-chat-form";
import type { LocationDraft } from "../src/app/(dashboard)/settings/locations/components/location-draft";
import { draftOf } from "../src/app/(dashboard)/settings/locations/components/location-draft";

const member = await createMember(testDb);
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
  version: 1,
  stores: [],
  holdsStock: false,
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
    const filled = filledFrom(fields, draft);
    draft = { ...draft, ...filled };
    return { filled: Object.keys(filled), form: locationRecap(draft) };
  });
  await asker(new Elysia().use(locationRouter), member, [tool])(question);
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
];

describe.concurrent(
  `Location form chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({ expected, initial, request }) => {
        const start = { ...EMPTY, ...initial };
        const drafts = await Promise.all(
          Array.from({ length: trials }, () =>
            ask(
              `${locationFormTool.starter.prompt}${request}. The form holds: ${JSON.stringify(locationRecap(start))}`,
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
