import { origins } from "@spice-world/server/lib/env";
import { sync } from "@spice-world/server/lib/sync";
import { betterAuthPlugin } from "@spice-world/server/plugins/auth.plugin";
import { furinSyncStream } from "@teyik0/furin/sync";
import { Elysia } from "elysia";

export const syncStream = new Elysia({ normalize: false, name: "sync-stream" })
  .use(betterAuthPlugin)
  .guard({ access: "login" }, (app) =>
    app.use(furinSyncStream(sync, { origins })),
  );
