import { describe, expect, test } from "bun:test";

import { PROXY_SECRET_HEADER, SHOPPER_IP_HEADER } from "@rechop/server/client";

import { spiceWorldStoreId } from "./setup";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { LIMITS } = await import("@rechop/server/lib/rate-limit");
const { sentEmails } = await import("./utils/auth-services");
const { customerEmail, PASSWORD, visitorOn } =
  await import("./utils/customers");
const { proveSite } = await import("./utils/guests");

const site = await proveSite();

const network = () =>
  `2001:db8:${Array.from({ length: 2 }, () => Math.floor(Math.random() * 65_535).toString(16)).join(":")}`;

const from = (prefix: string, device = 1) =>
  visitorOn(site.origin, spiceWorldStoreId, {
    [SHOPPER_IP_HEADER]: `${prefix}::${device.toString(16)}`,
    [PROXY_SECRET_HEADER]: PROXY_SECRET,
  });

const codesSentTo = (email: string) =>
  sentEmails.filter(({ to }) => to.includes(email)).length;

describe.concurrent("Customer account limits", () => {
  test("ten wrong passwords close the password of an email for an hour, never its codes", async () => {
    const visitor = from(network());
    const { email } = await visitor.signUp();
    const { max } = LIMITS["account-password:email"];
    const guesses = await Promise.all(
      Array.from({ length: max }, (_, guess) =>
        from(network()).account.sessions.post({
          email,
          password: `${PASSWORD} ${guess}`,
        }),
      ),
    );
    expect(guesses.map(({ status }) => status)).toEqual(
      Array.from({ length: max }, () => 401),
    );

    const closed = await visitor.account.sessions.post({
      email,
      password: PASSWORD,
    });
    expect(closed.status).toBe(429);
    expect(closed.error?.value).toMatchObject({
      code: "SIGN_IN_LIMIT_REACHED",
      resetAt: expect.any(Date),
    });
    const told = closed.error?.value as unknown as { resetAt: Date };
    expect(told.resetAt.getTime()).toBeGreaterThan(Date.now());

    const other = await from(network()).signUp();
    expect(other.token).toBeString();
    const byCode = await visitor.enterByCode(email);
    expect(byCode.customer.email).toBe(email);
  });

  test("a network gets three codes in ten minutes for an email, and the others are still served", async () => {
    const prefix = network();
    const email = customerEmail();
    const { max } = LIMITS["account-code:network"];
    const asked = await Promise.all(
      Array.from({ length: max }, (_, device) =>
        from(prefix, device + 1).account.codes.post({ email }),
      ),
    );
    expect(asked.map(({ status }) => status)).toEqual(
      Array.from({ length: max }, () => 201),
    );
    expect(codesSentTo(email)).toBe(max);

    const refused = await from(prefix, 9).account.codes.post({ email });
    expect(refused.status).toBe(429);
    expect(refused.error?.value).toMatchObject({
      code: "CODE_LIMIT_REACHED",
      resetAt: expect.any(Date),
    });
    expect(codesSentTo(email)).toBe(max);

    const [elsewhere, someoneElse] = await Promise.all([
      from(network()).account.codes.post({ email }),
      from(prefix).account.codes.post({ email: customerEmail() }),
    ]);
    expect([elsewhere.status, someoneElse.status]).toEqual([201, 201]);
  });

  test("an email gets thirty codes a day at a merchant, whatever the networks", async () => {
    const email = customerEmail();
    const { max } = LIMITS["account-code:email"];
    const asked = await Promise.all(
      Array.from({ length: max }, () =>
        from(network()).account.codes.post({ email }),
      ),
    );
    expect(asked.filter(({ status }) => status === 201)).toHaveLength(max);
    const refused = await from(network()).account.codes.post({ email });
    expect(refused.error?.value).toMatchObject({ code: "CODE_LIMIT_REACHED" });
    expect(codesSentTo(email)).toBe(max);
  });
});
