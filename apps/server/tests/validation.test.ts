import { describe, expect, it } from "bun:test";

const productionApp = `
import { Elysia } from "elysia";
import { productsRouter } from "@spice-world/server/modules/products";
import { validationPlugin } from "@spice-world/server/plugins/validation.plugin";

const app = new Elysia({ normalize: false, allowUnsafeValidationDetails: true })
  .use(validationPlugin)
  .use(productsRouter);
const [method, path, body] = JSON.parse(process.argv[1]);
const response = await app.handle(
  new Request("http://localhost" + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }),
);
console.log(JSON.stringify({
  status: response.status,
  type: response.headers.get("content-type"),
  body: await response.json(),
}));
process.exit(0);
`;

const inProduction = async (method: string, path: string, body?: unknown) => {
  const { NODE_ENV: _, ...env } = process.env;
  const child = Bun.spawn(
    ["bun", "-e", productionApp, JSON.stringify([method, path, body])],
    {
      cwd: `${import.meta.dir}/..`,
      env: { ...env, ENV: "production" },
      stdout: "pipe",
      stderr: "ignore",
    },
  );
  const lines = (await new Response(child.stdout).text()).trim().split("\n");
  return JSON.parse(lines.at(-1) ?? "null") as {
    status: number;
    type: string;
    body: Record<string, unknown>;
  };
};

describe.concurrent("validation errors in production", () => {
  it("keeps the refine message an agent can act on, without echoing the body", async () => {
    const { status, type, body } = await inProduction(
      "PATCH",
      "/products/bulk",
      {
        products: [
          {
            id: Bun.randomUUIDv7(),
            version: 1,
            translations: {
              create: [{ locale: "fr", name: "abc", description: "x" }],
              delete: ["fr"],
            },
          },
        ],
      },
    );
    expect(status).toBe(422);
    expect(type).toBe("application/problem+json");
    expect(body).toEqual({
      type: "validation",
      code: "validation",
      title: "Validation Error",
      status: 422,
      detail:
        'A language comes once across create, update and delete: "fr" is sent more than once.',
      on: "body",
      property: "/products/0/translations",
    });
  });

  it("answers a schema error message as a problem too", async () => {
    const { status, type, body } = await inProduction(
      "GET",
      "/products?locale=zz",
    );
    expect(status).toBe(422);
    expect(type).toBe("application/problem+json");
    expect(body).toMatchObject({
      code: "validation",
      on: "query",
      property: "/locale",
      detail: expect.stringContaining("Use the code of a language"),
    });
  });
});
