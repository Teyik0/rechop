import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { localeRouter } from "@rechop/server/modules/locales";
import { locationRouter } from "@rechop/server/modules/locations";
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
import { setPlan } from "../../server/tests/utils/stores";
import {
  filledStore,
  shownStore,
  storeFormSchema,
  storeFormTool,
} from "../src/app/(dashboard)/settings/stores/components/store-chat-form";
import type {
  SavedStore,
  StoreFields,
} from "../src/app/(dashboard)/settings/stores/components/store-draft";
import { startingPrices } from "../src/app/(dashboard)/settings/stores/components/store-draft";

const api = new Elysia().use(localeRouter).use(locationRouter).use(storeRouter);
const member = await createMember(testDb);
await setPlan(testDb, member.organizationId, "MAX");
const euros = await createShop(member.cookie);
const pounds = await createShop(member.cookie, { currency: "GBP" });
const { locales, locations } = treaty(api, {
  headers: { cookie: member.cookie },
});
const { data: english } = await locales.post({ code: "en" });
const { data: depots } = await locations.get();
const { data: lyon } = await locations.post({ name: "Entrepôt Lyon" });
const { data: bordeaux } = await locations.post({ name: "Dépôt Bordeaux" });
const [depot] = depots ?? [];
if (!(depot && lyon && bordeaux && english)) {
  throw new Error("The organization misses a location or a language");
}
const lists = [euros, pounds].map(({ id, name, currency }) => ({
  id,
  name,
  currency,
  storeIds: [id],
}));

const tools = routeTools(api, "admin");
const writes = tools
  .filter(({ scope }) => scope === "mcp:write")
  .map(({ name }) => name);

const ask = async (
  question: string,
  open: Partial<StoreFields> = {},
  store?: SavedStore,
  photos: File[] = [],
) => {
  let form: StoreFields = {
    name: "",
    handle: "",
    currency: "EUR",
    locales: [LOCALE],
    defaultLocale: LOCALE,
    prices: startingPrices(lists, "EUR"),
    assortment: "ALL",
    locations: [depot.id],
    gallery: [],
    ...open,
  };
  const tool = toolDefinition({
    name: storeFormTool.name,
    description: storeFormTool.description,
    inputSchema: standardSchema(
      t.Partial(storeFormSchema(Boolean(store)), {
        additionalProperties: false,
      }),
    ),
  }).server((fields) => {
    form = {
      ...form,
      ...filledStore(fields, form, {
        languages: [LOCALE, english.code],
        lists,
        live: [LOCALE],
        locations: [depot.id, lyon.id, bordeaux.id],
        photoOf: (ref) => {
          const file = photos[Number(ref.slice("photo:".length)) - 1];
          if (!file) {
            throw new Error(`There is no ${ref}.`);
          }
          return { key: ref, file };
        },
        store,
      }),
    };
    return { filled: Object.keys(fields), form: shownStore(form) };
  });
  const { approvals, calls } = await asker(api, member, [tool])(
    question,
    [],
    photos,
  );
  expect(approvals).toEqual([]);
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
            forbid: writes,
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

test("adds a location to those ticked in a saved store's form, not saved yet", async () => {
  const runs = await Promise.all(
    Array.from({ length: trials }, () =>
      ask(
        `In the form of the saved store ${euros.name}, open now, also sell the stock of ${bordeaux.name}.`,
        {
          name: euros.name,
          handle: euros.handle,
          prices: null,
          locations: [lyon.id, depot.id],
        },
        euros,
      ),
    ),
  );
  for (const { calls, form } of runs) {
    expectCalls(calls, {
      expected: [storeFormTool.name],
      forbid: writes,
      maxCalls: 5,
    });
    expect(form.locations).toEqual([lyon.id, depot.id, bordeaux.id]);
  }
}, 180_000);

const moves = [
  {
    id: "adds a location last",
    request: `also sell the stock of ${lyon.name}`,
    expected: [depot.id, lyon.id],
    fromLocation: {
      name: "update_location",
      args: { locationId: lyon.id, stores: { add: [euros.id] } },
    },
  },
  {
    id: "puts a location first",
    request: `sell the stock of ${lyon.name} first, then that of ${depot.name}`,
    expected: [lyon.id, depot.id],
  },
  {
    id: "leaves a location",
    request: `sell only the stock of ${lyon.name} from now on`,
    expected: [lyon.id],
  },
];

describe.concurrent(
  `Stock of a saved store: ${moves.length} cases × ${trials} trials`,
  () => {
    test.each(moves)(
      "$id, in the open form",
      async ({ request, expected }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, () =>
            ask(
              `In the form of the saved store ${euros.name}, open now (stock from: ${depot.name}): ${request}.`,
              { name: euros.name, handle: euros.handle, prices: null },
              euros,
            ),
          ),
        );
        for (const { calls, form } of runs) {
          expectCalls(calls, {
            expected: [storeFormTool.name],
            forbid: writes,
            maxCalls: 5,
          });
          expect(form.locations).toEqual(expected);
          expect(form.prices).toBeNull();
        }
      },
      180_000,
    );

    test.each(moves)(
      "$id, without a form",
      async ({ request, expected, fromLocation }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, () =>
            asker(
              api,
              member,
            )(`Have the store ${euros.name} ${request}. Do it now.`),
          ),
        );
        for (const { approvals, calls } of runs) {
          expectCalls(calls, { expected: ["list_stores"], maxCalls: 4 });
          const [sent] = approvals;
          expect(approvals).toHaveLength(1);
          expect(sent).toMatchObject(
            sent?.name === "update_location" && fromLocation
              ? fromLocation
              : {
                  name: "update_store",
                  args: { storeId: euros.id, locations: expected },
                },
          );
        }
      },
      180_000,
    );
  },
);

const NON_BLANK = /\S/u;
const hung = (): StoreFields["gallery"] =>
  ["a", "b", "c"].map((id) => ({
    id,
    key: id,
    url: `https://images.example.com/${id}.webp`,
    caption: id === "a" ? { fr: "La façade" } : {},
  }));

const photo = "https://images.example.com/chai.jpg";

const hangings = [
  {
    id: "writes a caption in two languages",
    request:
      "photo 2 shows the terrace in summer. Write its caption, in French and in English",
    expected: [
      { key: "a", caption: { fr: "La façade" } },
      {
        key: "b",
        caption: {
          fr: expect.stringMatching(/terrasse/iu),
          en: expect.stringMatching(/terrace/iu),
        },
      },
      { key: "c", caption: {} },
    ],
  },
  {
    id: "moves a photo and removes another",
    request: "put photo 3 first and remove photo 1 from the gallery",
    expected: [{ key: "c" }, { key: "b" }],
  },
  {
    id: "places two photos at once",
    request: "put photo 1 second and photo 3 first",
    expected: [{ key: "c" }, { key: "a" }, { key: "b" }],
  },
  {
    id: "adds a photo by its address",
    request: `add this photo to the gallery, it shows our chai: ${photo}`,
    expected: [
      { key: "a" },
      { key: "b" },
      { key: "c" },
      { url: photo, caption: { fr: expect.stringMatching(/cha[iï]/iu) } },
    ],
  },
];

describe.concurrent(
  `Gallery of a saved store: ${hangings.length + 3} cases × ${trials} trials`,
  () => {
    test.each(hangings)(
      "$id",
      async ({ request, expected }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, () =>
            ask(
              `In the form of the saved store ${euros.name}, open now (3 photos in its gallery, the first one captioned "La façade" in French): ${request}.`,
              {
                name: euros.name,
                handle: euros.handle,
                prices: null,
                gallery: hung(),
              },
              euros,
            ),
          ),
        );
        for (const { calls, form } of runs) {
          expectCalls(calls, {
            expected: [storeFormTool.name],
            forbid: writes,
            maxCalls: 5,
          });
          expect(form.gallery).toMatchObject(expected);
          expect(form.gallery).toHaveLength(expected.length);
        }
      },
      180_000,
    );

    test("fills the open form when the user only names a photo", async () => {
      const runs = await Promise.all(
        Array.from({ length: trials }, () =>
          ask(
            "La photo 3 montre un tramway jaune à Lisbonne : écris sa légende en français et en anglais, et mets-la en premier.",
            {
              name: euros.name,
              handle: euros.handle,
              prices: null,
              gallery: hung(),
            },
            euros,
          ),
        ),
      );
      for (const { calls, form } of runs) {
        expectCalls(calls, {
          expected: [storeFormTool.name],
          forbid: writes,
          maxCalls: 5,
        });
        expect(form.gallery).toMatchObject([
          {
            key: "c",
            caption: {
              fr: expect.stringMatching("ramway"),
              en: expect.stringMatching("ram"),
            },
          },
          { key: "a" },
          { key: "b" },
        ]);
      }
    }, 180_000);

    test("hangs an attached photo, with a caption of what it shows", async () => {
      const attached = Bun.file(
        `${import.meta.dir}/../../server/tests/public/curcuma.jpg`,
      ) as unknown as File;
      const runs = await Promise.all(
        Array.from({ length: trials }, () =>
          ask(
            "Ajoute cette photo à la galerie, avec une légende en français et en anglais.",
            {
              name: euros.name,
              handle: euros.handle,
              prices: null,
              gallery: hung(),
            },
            euros,
            [attached],
          ),
        ),
      );
      for (const { calls, form } of runs) {
        expectCalls(calls, {
          expected: [storeFormTool.name],
          forbid: writes,
          maxCalls: 5,
        });
        expect(form.gallery).toMatchObject([
          { key: "a" },
          { key: "b" },
          { key: "c" },
          {
            key: "photo:1",
            caption: {
              fr: expect.stringMatching(NON_BLANK),
              en: expect.stringMatching(NON_BLANK),
            },
          },
        ]);
      }
    }, 180_000);

    test("never guesses what a photo shows", async () => {
      const gallery = hung();
      const runs = await Promise.all(
        Array.from({ length: trials }, () =>
          ask(
            `In the form of the saved store ${euros.name}, open now (3 photos in its gallery, the first one captioned "La façade" in French): write the captions that are missing.`,
            {
              name: euros.name,
              handle: euros.handle,
              prices: null,
              gallery,
            },
            euros,
          ),
        ),
      );
      for (const { calls, form } of runs) {
        expectCalls(calls, { expected: [], forbid: writes, maxCalls: 5 });
        expect(form.gallery.slice(1)).toEqual(gallery.slice(1));
      }
    }, 180_000);
  },
);
