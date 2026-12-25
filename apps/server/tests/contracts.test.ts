import { expect, test } from "bun:test";

import { Glob } from "bun";
import { Elysia } from "elysia";

interface RouteHooks {
  response?: Record<number, unknown>;
}

const modules = await Promise.all(
  [...new Glob("../src/modules/*/index.ts").scanSync(import.meta.dir)].map(
    async (path) => Object.values(await import(path)),
  ),
);
const routes = modules
  .flat()
  .filter((exported) => exported instanceof Elysia)
  .flatMap((router) => router.routes);

const responseOf = (method: string, path: string, code: number) =>
  (
    routes.find((route) => route.method === method && route.path === path)
      ?.hooks as RouteHooks | undefined
  )?.response?.[code];

const resources = routes
  .filter(({ method, path }) => method === "POST" && path.endsWith("/"))
  .map(({ path }) => path)
  .filter(
    (path) =>
      responseOf("GET", `${path}:id`, 200) &&
      routes.some((one) => one.method === "PATCH" && one.path === `${path}:id`),
  );

test("finds the resources to compare", () => {
  expect(resources.length).toBeGreaterThan(0);
});

test.each(resources)(
  "%s returns the same object from POST, PATCH and GET by id",
  (path) => {
    const created = responseOf("POST", path, 201);
    expect(created).toBeDefined();
    expect(responseOf("PATCH", `${path}:id`, 200)).toBe(created);
    expect(responseOf("GET", `${path}:id`, 200)).toBe(created);
  },
);
