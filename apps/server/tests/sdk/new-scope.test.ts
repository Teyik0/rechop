import { expect, test } from "bun:test";

import { apiUrl } from "@rechop/server/lib/env";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";

import {
  createRechopAdmin,
  rechopSignIn,
} from "../../../../packages/sdk/src/admin";
import { oauthResourceTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import { createSessionCookie, expectDefined } from "../utils/helper";
import { comeBack, connect, REDIRECT_URI, served } from "../utils/sites";

test("a scope added since the database was first used is granted once the API starts again", async () => {
  await auth.api.signJWT({ body: { payload: { sub: "jwks" } } });
  const outdated = await testDb.db
    .update(oauthResourceTable)
    .set({ allowedScopes: ["openid", "offline_access", "catalog:write"] })
    .where(eq(oauthResourceTable.identifier, apiUrl))
    .returning({ id: oauthResourceTable.id });
  expect(outdated).toHaveLength(1);

  const startedAgain = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { auth } from "@rechop/server/plugins/auth.plugin";
      await auth.$context;
      process.exit(0);`,
    ],
    { cwd: `${import.meta.dir}/../..`, env: Bun.env },
  );
  expect(await startedAgain.exited).toBe(0);

  const cookie = await createSessionCookie(testDb);
  const signIn = rechopSignIn({
    ...(await connect(cookie, ["hours:write"])),
    apiUrl,
    fetch: served,
    redirectUri: REDIRECT_URI,
    scopes: ["hours:write"],
  });
  const started = await signIn.start();
  const { data: tokens } = await signIn.finish({
    ...started,
    url: await comeBack(cookie, started.url),
  });
  expectDefined(tokens);
  const { data, error } = await createRechopAdmin({
    accessToken: tokens.accessToken,
    apiUrl,
    fetch: served,
  }).locations.list();
  expect(error).toBeNull();
  expectDefined(data);
});
