import { expect, test } from "bun:test";

import { Glob } from "bun";
import { Elysia } from "elysia";

interface RouteHooks {
  response?: Record<number, { anyOf?: unknown[] }>;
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
  .filter((path) => responseOf("GET", `${path}:id`, 200));

test.each(resources)(
  "%s returns the same object from POST, PATCH and GET by id",
  (path) => {
    const byId = responseOf("GET", `${path}:id`, 200);
    const views = byId?.anyOf ?? [byId];
    const written = [
      responseOf("POST", path, 201),
      responseOf("PATCH", `${path}:id`, 200),
    ].filter(Boolean);
    expect(new Set(written).size).toBe(1);
    expect(views).toContainEqual(written[0]);
  },
);
