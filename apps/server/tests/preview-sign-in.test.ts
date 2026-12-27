import { afterAll, beforeAll, expect, test } from "bun:test";

import { env } from "@rechop/server/lib/env";
import { auth } from "@rechop/server/plugins/auth.plugin";

import { testDb } from "./setup";
import { lastEmailTo } from "./utils/auth-services";
import { createSession, expectDefined } from "./utils/helper";

const OTP = /\b\d{6}\b/u;
const { NODE_ENV } = env;

beforeAll(() => {
  env.NODE_ENV = "preview";
});
afterAll(() => {
  env.NODE_ENV = NODE_ENV;
});

test("a preview opens the back office to a member marked with two-factor, with an emailed code alone", async () => {
  const { email, organizationId } = await createSession(testDb, "member", {
    twoFactor: true,
  });
  expectDefined(organizationId);
  await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  const otp = lastEmailTo(email)?.html.match(OTP)?.[0];
  expectDefined(otp);

  const { headers, response } = await auth.api.signInEmailOTP({
    body: { email, otp },
    returnHeaders: true,
  });
  const cookie = headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");

  expect(response.user.email).toBe(email);
  expect(
    await auth.api.listMembers({
      headers: new Headers({ cookie }),
      query: { organizationId },
    }),
  ).toMatchObject({ members: [{ user: { email } }] });
});
