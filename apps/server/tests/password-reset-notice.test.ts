import { afterAll, describe, expect, spyOn, test } from "bun:test";

import { env } from "@rechop/server/lib/env";
import { authHandler } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";
import { log } from "evlog";

import { userTable } from "../drizzle/schema";
import { testDb } from "./setup";
import { lastEmailTo, UNREACHABLE_DOMAIN } from "./utils/auth-services";
import {
  createSession,
  expectDefined,
  randomLowerString,
} from "./utils/helper";

const RESET_LINK = /reset-password\/(?<token>[^?"&/]+)/u;

// One global spy: the tests of this file share it.
const logged = spyOn(log, "error");
afterAll(() => logged.mockRestore());

let caller = 0;
const post = async (path: string, body: object) => {
  caller += 1;
  const response = await authHandler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: env.DASHBOARD_URL,
        "x-forwarded-for": `198.18.7.${caller}`,
      },
      body: JSON.stringify(body),
    }),
  );
  return response.status;
};

const resetToken = async () => {
  const { userId } = await createSession(testDb, "customer");
  const [user] = await testDb.db
    .select({ email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, userId));
  expectDefined(user);
  const { email } = user;
  expect(
    await post("/request-password-reset", {
      email,
      redirectTo: `${env.DASHBOARD_URL}/reset-password`,
    }),
  ).toBe(200);
  const token = lastEmailTo(email)?.html.match(RESET_LINK)?.groups?.token;
  expectDefined(token);
  return { email, token, userId };
};

describe("password reset notice", () => {
  test("tells the account owner that the password changed", async () => {
    const { email, token } = await resetToken();

    expect(
      await post("/reset-password", {
        token,
        newPassword: "another-long-test-passphrase",
      }),
    ).toBe(200);

    expect(lastEmailTo(email)?.subject).toBe(
      "Rechop - Your password was reset",
    );
  });

  test("logs an error when the notice cannot be sent, the reset still done", async () => {
    const { token, userId } = await resetToken();
    await testDb.db
      .update(userTable)
      .set({ email: `${randomLowerString()}@${UNREACHABLE_DOMAIN}` })
      .where(eq(userTable.id, userId));

    expect(
      await post("/reset-password", {
        token,
        newPassword: "another-long-test-passphrase",
      }),
    ).toBe(200);

    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ action: "password_reset_notice", userId }),
    );
  });
});
