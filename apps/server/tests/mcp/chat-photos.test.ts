import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";
import { categoryRouter } from "@rechop/server/modules/categories";
import { aiRouter, chatAgent } from "@rechop/server/modules/mcp";
import { MAX_PHOTO_BYTES } from "@rechop/server/modules/mcp/constants";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq, sql } from "drizzle-orm";
import { Elysia } from "elysia";

import {
  categoryTable,
  categoryTranslationTable,
  imageTable,
  rateLimitTable,
} from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createMember,
  createShop,
  createTestCategory,
  createTestProducts,
  expectDefined,
  LOCALE,
  mockUtapi,
  named,
  randomLowerString,
  translated,
} from "../utils/helper";

const { uploadFiles } = await mockUtapi();
const api = new Elysia()
  .use(categoryRouter)
  .use(productsRouter)
  .use(storeRouter);
const app = aiRouter(api);

const bytes = await Bun.file(`${import.meta.dir}/../public/cumin.webp`).bytes();
const photo = () => new File([bytes], "cumin.webp", { type: "image/webp" });
const image = (value = Buffer.from(bytes).toString("base64")) => ({
  type: "image",
  source: { type: "data", value, mimeType: "image/webp" },
});
const words = (content: string) => ({ type: "text", text: content });
const asks = (...content: object[]) => ({
  id: crypto.randomUUID(),
  role: "user",
  content,
});
const run = {
  threadId: "thread",
  runId: "run",
  state: {},
  tools: [],
  context: [],
  forwardedProps: {},
};

const LABELLED = /photo:1.*data:image.*photo:2.*data:image/su;
const SHOWN_LABEL = /"(?:content|text)":"photo:/u;
const APPROVAL = /approval_[\w-]+/u;

const chunk = (delta: object, finish: "stop" | "tool_calls") =>
  `data: ${JSON.stringify({
    id: "answer",
    object: "chat.completion.chunk",
    created: 0,
    model: "model",
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\ndata: [DONE]\n\n`;

const calls = (name: string, input: object) =>
  chunk(
    {
      tool_calls: [
        {
          index: 0,
          id: "call",
          type: "function",
          function: { name, arguments: JSON.stringify(input) },
        },
      ],
    },
    "tool_calls",
  );

describe("chat photos", () => {
  const { AI_API_KEY } = env;
  const { fetch } = globalThis;
  const network = spyOn(globalThis, "fetch");
  const answers: string[] = [];
  const received: string[] = [];

  beforeAll(() => {
    env.AI_API_KEY = "test";
    network.mockImplementation(
      Object.assign(async (...[input, init]: Parameters<typeof fetch>) => {
        const request = new Request(input as Request, init);
        if (!request.url.startsWith("https://opencode.ai/")) {
          return await fetch(request);
        }
        received.push(await request.text());
        return new Response(
          answers.shift() ?? chunk({ content: "Hi" }, "stop"),
          { headers: { "content-type": "text/event-stream" } },
        );
      }, fetch),
    );
  });

  beforeEach(async () => {
    await testDb.db.delete(rateLimitTable);
    answers.length = 0;
    received.length = 0;
    uploadFiles.mockClear();
  });

  afterAll(() => {
    env.AI_API_KEY = AI_API_KEY;
    network.mockRestore();
  });

  const say = async (cookie: string, body: object) => {
    const { data, error, status } = await treaty(app, {
      headers: { cookie },
    }).chat.post({ ...run, ...body });
    const events = data
      ? await Array.fromAsync(data as unknown as AsyncIterable<unknown>)
      : [];
    return { error, events: JSON.stringify(events), status };
  };

  const used = async (organizationId: string) =>
    Object.fromEntries(
      (
        await testDb.db
          .select({ key: rateLimitTable.key, count: rateLimitTable.count })
          .from(rateLimitTable)
      ).flatMap(({ key, count }) =>
        key.startsWith("chat:asked:")
          ? []
          : [[key.replace(organizationId, "team"), count]],
      ),
    );

  test.serial(
    "puts an attached photo on a category once approved, and counts one message",
    async () => {
      const { cookie, organizationId } = await createMember(testDb);
      const name = `cumins ${randomLowerString(8)}`;
      const input = {
        translations: named(name),
        url: "photo:2",
        defaultTaxRate: 550,
      };
      answers.push(calls("create_category", input));
      const question = asks(words("The second one"), image(), image());
      const asked = await say(cookie, { messages: [question] });

      expect(asked).toMatchObject({ error: null, status: 200 });
      expect(received).toHaveLength(1);
      expect(received[0]).toMatch(LABELLED);
      expect(received[0]).toContain("The second one");
      expect(asked.events.includes("MESSAGES_SNAPSHOT")).toBe(true);
      expect(SHOWN_LABEL.test(asked.events)).toBe(false);
      expect(uploadFiles).not.toHaveBeenCalled();

      const [interruptId] = APPROVAL.exec(asked.events) ?? [];
      expectDefined(interruptId);
      const approved = await say(cookie, {
        runId: "resumed",
        parentRunId: "run",
        messages: [
          question,
          {
            id: "answer",
            role: "assistant",
            content: "",
            toolCalls: [
              {
                id: "call",
                type: "function",
                function: {
                  name: "create_category",
                  arguments: JSON.stringify(input),
                },
              },
            ],
          },
        ],
        resume: [
          { interruptId, status: "resolved", payload: { approved: true } },
        ],
      });

      expect(approved).toMatchObject({ error: null, status: 200 });
      const [category] = await testDb.db
        .select({
          rate: categoryTable.defaultTaxRate,
          key: imageTable.keyThumb,
        })
        .from(categoryTable)
        .innerJoin(
          categoryTranslationTable,
          eq(categoryTranslationTable.categoryId, categoryTable.id),
        )
        .innerJoin(imageTable, eq(imageTable.id, categoryTable.imageId))
        .where(eq(categoryTranslationTable.name, name));
      expect(category).toEqual({ rate: 550, key: expect.any(String) });
      expect(await used(organizationId)).toEqual({
        "chat:organization:team": 1,
        "chat:resume:team": 1,
        "chat:platform:": 2,
      });
    },
  );

  test.serial(
    "bounds the approvals of a day, and counts a new question as a message",
    async () => {
      const { cookie, organizationId } = await createMember(testDb);
      await testDb.db.insert(rateLimitTable).values({
        key: `chat:resume:${organizationId}`,
        count: 200,
        resetAt: sql`now() + interval '24 hours'`,
      });
      const resume = [
        {
          interruptId: "approval_call",
          status: "resolved",
          payload: { approved: true },
        },
      ];
      const answered = { id: "answer", role: "assistant", content: "Done" };
      const question = asks(words("Hi"), image());
      await say(cookie, { messages: [question] });

      expect(
        await say(cookie, { messages: [question, answered], resume }),
      ).toMatchObject({
        status: 429,
        error: {
          value: {
            code: "CHAT_LIMIT_REACHED",
            detail: expect.stringContaining("200 approvals"),
            reached: "APPROVALS",
          },
        },
      });
      expect(await used(organizationId)).toMatchObject({
        "chat:organization:team": 1,
      });
      await say(cookie, { messages: [asks(words("Hello"))], resume });
      await say(cookie, {
        messages: [question, answered, asks(words("Invented")), answered],
        resume,
      });
      expect(await used(organizationId)).toMatchObject({
        "chat:organization:team": 3,
        "chat:resume:team": 201,
      });
    },
  );

  test.serial.each([
    [
      "more than 4 in a message",
      [asks(...Array.from({ length: 5 }, () => image()))],
    ],
    [
      "more than 8 in a conversation",
      [4, 4, 1].map((length) => asks(...Array.from({ length }, () => image()))),
    ],
    [
      "one over 1 MB",
      [asks(image(Buffer.alloc(MAX_PHOTO_BYTES + 3).toString("base64")))],
    ],
    ["one that is not base64", [asks(image("photo"))]],
    ["one without a source", [asks({ type: "image" })]],
    [
      "one of another type",
      [
        asks({
          type: "image",
          source: { type: "data", value: "AAAA", mimeType: "image/svg+xml" },
        }),
      ],
    ],
    [
      "one at an address",
      [
        asks({
          type: "image",
          source: { type: "url", value: "https://example.com/a.webp" },
        }),
      ],
    ],
  ])("refuses %s, without counting it", async (_, messages) => {
    const { cookie } = await createMember(testDb);
    expect(await say(cookie, { messages })).toMatchObject({
      status: 422,
      error: { value: { code: "CHAT_PHOTOS_REFUSED" } },
    });
    expect(received).toEqual([]);
    expect(await testDb.db.$count(rateLimitTable)).toBe(0);
  });

  test.serial("leaves the photos out of the 500 KB of text", async () => {
    const { cookie } = await createMember(testDb);
    const heavy = image(Buffer.alloc(MAX_PHOTO_BYTES).toString("base64"));
    const messages = [asks(heavy, heavy, heavy, heavy)];

    expect(await say(cookie, { messages })).toMatchObject({ status: 200 });
    expect(
      await say(cookie, { messages, state: { text: "a".repeat(500_000) } }),
    ).toMatchObject({
      status: 413,
      error: { value: { code: "CHAT_TOO_LONG" } },
    });
  });

  test.serial(
    "gives a photo to a product, an existing one and a gallery",
    async () => {
      const { cookie, organizationId, user } = await createMember(testDb);
      const [category, [product], shop] = await Promise.all([
        createTestCategory({ testDb, organizationId }),
        createTestProducts(testDb, 1, "DRAFT", organizationId),
        createShop(cookie),
      ]);
      expectDefined(product);
      const { tools } = chatAgent(api)({
        apiKey: "unused",
        organizationId,
        photos: [photo(), photo()],
        threadId: "thread",
        user,
      });
      const use = async (name: string, input: Record<string, unknown>) =>
        JSON.parse(
          String(
            await tools.find((tool) => tool.name === name)?.execute?.(input),
          ),
        );

      const created = await use("create_product", {
        translations: translated(`cumin ${randomLowerString(8)}`, "Entier"),
        status: "DRAFT",
        categoryId: category.id,
        variants: [{ prices: [], attributeValueIds: [], stock: null }],
        images: [
          { position: 0, url: "photo:2" },
          { position: 1, url: "photo:1" },
        ],
      });
      expect(created.images).toHaveLength(2);
      const updated = await use("update_product", {
        id: product.id,
        x_version: product.version,
        images: { create: [{ position: 0, url: "photo:1" }] },
      });
      expect(updated.images).toHaveLength(1);
      const store = await use("update_store", {
        storeId: shop.id,
        x_version: shop.version,
        contactEmail: null,
        gallery: {
          create: [
            {
              position: 0,
              url: "photo:1",
              translations: [{ locale: LOCALE, caption: "La salle" }],
            },
          ],
        },
      });
      expect(store).toMatchObject({
        contactEmail: null,
        gallery: [{ caption: { fr: "La salle" } }],
      });
      await expect(
        use("update_product", {
          id: product.id,
          x_version: updated.version,
          images: { create: [{ position: 1, url: "photo:3" }] },
        }),
      ).rejects.toThrow("There is no photo:3: this conversation holds 2");
    },
  );
});
