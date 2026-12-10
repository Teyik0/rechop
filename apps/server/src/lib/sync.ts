import { hkdfSync } from "node:crypto";

import type { FurinSyncOptions, SyncMutation } from "@teyik0/furin/sync";
import { drizzleSyncAdapter } from "@teyik0/furin/sync/drizzle";
import { postgresSyncNotifier } from "@teyik0/furin/sync/postgres";
import type { Context } from "elysia";
import { inAotBuild } from "elysia";

import { db } from "./db";
import { env } from "./env";

const NAMESPACE = "spice-world";

const adapter = drizzleSyncAdapter({ db, namespace: NAMESPACE });

if (!inAotBuild()) {
  await adapter.assertReady();
}

export type Mutation = SyncMutation<typeof adapter>;

interface AccessCheckedContext {
  user?: { id: string } | null;
}

export const sync = {
  adapter,
  notifier: postgresSyncNotifier({ namespace: NAMESPACE, sql: db.$client }),
  principal: (context: Context) =>
    (context as AccessCheckedContext).user?.id ?? "",
  secret: Buffer.from(
    hkdfSync("sha256", env.BETTER_AUTH_SECRET, "", "furin-sync", 32),
  ).toString("base64"),
} satisfies FurinSyncOptions;
