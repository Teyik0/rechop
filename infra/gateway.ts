import { mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { Elysia } from "elysia";

import { env } from "./env";

interface MountedApp {
  handle: (request: Request) => Response | Promise<Response>;
  listen: (options: { unix: string }) => unknown;
  modules: Promise<void>;
}

const root = resolve(import.meta.dir, "..");

const loadApp = async (path: string): Promise<MountedApp> => {
  const module: { default?: MountedApp; app?: MountedApp } = await import(
    pathToFileURL(resolve(root, path)).href
  );
  const entry = module.default ?? module.app;
  if (!entry) {
    throw new Error(`No Elysia app exported by ${path}`);
  }
  return entry;
};

const prepareSocket = (path: string) => {
  mkdirSync(dirname(path), { recursive: true });
  rmSync(path, { force: true });
};

const [dashboard, storefront, api] = await Promise.all([
  loadApp("apps/dashboard/.furin/build/bun/app.js"),
  loadApp("apps/storefront/.furin/build/bun/app.js"),
  loadApp("apps/server/dist/app.js"),
]);

await Promise.all([dashboard.modules, storefront.modules, api.modules]);

const targets = new Map<string, MountedApp>([
  [env.DASHBOARD_HOST, dashboard],
  [env.STOREFRONT_HOST, storefront],
]);

prepareSocket(env.SOCKET_PATH);
prepareSocket(env.API_SOCKET);

api.listen({ unix: env.API_SOCKET });

const gateway = new Elysia({ serve: { unix: env.SOCKET_PATH } }).all(
  "/*",
  ({ request }) => {
    const target = targets.get(new URL(request.url).hostname);
    if (!target) {
      return new Response("Not Found", { status: 404 });
    }
    return target.handle(request);
  },
);

gateway.listen({});

console.info(
  `Rechop gateway: unix:${env.SOCKET_PATH} (API unix:${env.API_SOCKET})`,
);
