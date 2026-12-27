import { describe, expect, test } from "bun:test";

import { PROXY_SECRET_HEADER, SHOPPER_IP_HEADER } from "@rechop/server/client";
import { like } from "drizzle-orm";

import { rateLimitTable } from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { LIMITS } = await import("@rechop/server/lib/rate-limit");
const { sentEmails } = await import("./utils/auth-services");
const { customerEmail, otherMerchant, PASSWORD, visitorOn } =
  await import("./utils/customers");
const { challengeOf, codeAsked, gmail, secretOf, tabOn } =
  await import("./utils/google");
const { proveSite } = await import("./utils/guests");

const site = await proveSite();

const network = () =>
  `2001:db8:${Array.from({ length: 2 }, () => Math.floor(Math.random() * 65_535).toString(16)).join(":")}`;

const from = (
  prefix: string,
  device = 1,
  at = { site, storeId: spiceWorldStoreId },
) =>
  visitorOn(at.site.origin, at.storeId, {
    [SHOPPER_IP_HEADER]: `${prefix}::${device.toString(16)}`,
    [PROXY_SECRET_HEADER]: PROXY_SECRET,
  });

const tabFrom = (prefix: string, device = 1) =>
  tabOn(site.origin, spiceWorldStoreId, {
    [SHOPPER_IP_HEADER]: `${prefix}::${device.toString(16)}`,
    [PROXY_SECRET_HEADER]: PROXY_SECRET,
  });

const statusesOf = (answers: { status: number }[]) =>
  Object.fromEntries(
    [...new Set(answers.map(({ status }) => status))].map((status) => [
      status,
      answers.filter((answer) => answer.status === status).length,
    ]),
  );

const CODE_SUBJECT = /^\d{3} \d{3}/u;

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

  test("wrong passwords tried all at once are counted one by one, and a right one is never counted", async () => {
    const visitor = from(network());
    const { email } = await visitor.signUp();
    const { max } = LIMITS["account-password:email"];
    for (let visit = 0; visit <= max; visit += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each sign-in follows the one before
      const entered = await visitor.account.sessions.post({
        email,
        password: PASSWORD,
      });
      expect(entered.status).toBe(201);
    }
    const guesses = await Promise.all(
      Array.from({ length: max * 2 }, (_, guess) =>
        from(network()).account.sessions.post({
          email,
          password: `${PASSWORD} ${guess}`,
        }),
      ),
    );
    const answered = (status: number) =>
      guesses.filter((guess) => guess.status === status).length;
    expect([answered(401), answered(429)]).toEqual([max, max]);
  });

  test("right passwords sent all at once leave nothing counted, the ones refused meanwhile neither", async () => {
    const visitor = from(network());
    const { email } = await visitor.signUp();
    const { max } = LIMITS["account-password:email"];
    const entered = await Promise.all(
      Array.from({ length: max * 2 }, () =>
        from(network()).account.sessions.post({ email, password: PASSWORD }),
      ),
    );
    expect(Object.keys(statusesOf(entered)).toSorted()).toEqual(
      expect.arrayContaining(["201"]),
    );
    expect(
      entered.filter(({ status }) => ![201, 429].includes(status)),
    ).toEqual([]);
    const guesses = await Promise.all(
      Array.from({ length: max }, (_, guess) =>
        from(network()).account.sessions.post({
          email,
          password: `${PASSWORD} ${guess}`,
        }),
      ),
    );
    expect(statusesOf(guesses)).toEqual({ 401: max });
    const next = await visitor.account.sessions.post({
      email,
      password: PASSWORD,
    });
    expect(next.status).toBe(429);
  });

  test("a network gets thirty wrong passwords an hour in a store, and closes no account beyond", async () => {
    const prefix = network();
    const { email } = await from(network()).signUp();
    const { max } = LIMITS["account-password:network"];
    const guesses = await Promise.all(
      Array.from({ length: max + 1 }, () =>
        from(prefix).account.sessions.post({
          email: customerEmail(),
          password: PASSWORD,
        }),
      ),
    );
    expect(statusesOf(guesses)).toEqual({ 401: max, 429: 1 });
    const onOne = await Promise.all(
      Array.from({ length: LIMITS["account-password:email"].max + 1 }, () =>
        from(prefix).account.sessions.post({
          email,
          password: "a wrong guess",
        }),
      ),
    );
    expect(statusesOf(onOne)).toEqual({ 429: onOne.length });
    const theirs = await from(network()).account.sessions.post({
      email,
      password: PASSWORD,
    });
    expect(theirs.status).toBe(201);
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

  test("a network gets sixty codes an hour in a store and 120 in all, whatever the emails", async () => {
    const prefix = network();
    const [second, third] = await Promise.all([
      otherMerchant(),
      otherMerchant(),
    ]);
    const inStore = LIMITS["account-code:store"].max;
    const ask = (at?: typeof second) =>
      from(prefix, 1, at).account.codes.post({ email: customerEmail() });
    const first = await Promise.all(
      Array.from({ length: inStore + 1 }, () => ask()),
    );
    expect(statusesOf(first)).toEqual({ 201: inStore, 429: 1 });
    const next = await Promise.all(
      Array.from({ length: inStore }, () => ask(second)),
    );
    expect(statusesOf(next)).toEqual({ 201: inStore });
    expect<number>(LIMITS["account-code:network-all"].max).toBe(inStore * 2);
    const refused = await ask(third);
    expect(refused.error?.value).toMatchObject({ code: "CODE_LIMIT_REACHED" });
    const elsewhere = await from(network(), 1, third).account.codes.post({
      email: customerEmail(),
    });
    expect(elsewhere.status).toBe(201);
  });

  test("an address gets sixty codes a day over all the merchants", async () => {
    const email = customerEmail();
    const [second, third] = await Promise.all([
      otherMerchant(),
      otherMerchant(),
    ]);
    const perMerchant = LIMITS["account-code:email"].max;
    expect<number>(LIMITS["account-code:address"].max).toBe(perMerchant * 2);
    const asked = await Promise.all(
      [undefined, second].flatMap((at) =>
        Array.from({ length: perMerchant }, () =>
          from(network(), 1, at).account.codes.post({ email }),
        ),
      ),
    );
    expect(statusesOf(asked)).toEqual({ 201: perMerchant * 2 });
    const refused = await from(network(), 1, third).account.codes.post({
      email,
    });
    expect(refused.error?.value).toMatchObject({ code: "CODE_LIMIT_REACHED" });
    expect(codesSentTo(email)).toBe(perMerchant * 2);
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

  test("a network starts sixty Google sign-ins an hour in a store, and the others are still served", async () => {
    const prefix = network();
    const other = await otherMerchant();
    const { max } = LIMITS["account-google:store"];
    const challenge = challengeOf(secretOf());
    const started = await Promise.all(
      Array.from({ length: max + 1 }, (_, device) =>
        from(prefix, device + 1).account.google.post({ challenge }),
      ),
    );
    expect(statusesOf(started)).toEqual({ 201: max, 429: 1 });
    const refused = started.find(({ status }) => status === 429);
    expect(refused?.error?.value).toMatchObject({
      code: "GOOGLE_LIMIT_REACHED",
      resetAt: expect.any(Date),
    });
    const [elsewhere, inAnotherStore] = await Promise.all([
      from(network()).account.google.post({ challenge }),
      from(prefix, 1, other).account.google.post({ challenge }),
    ]);
    expect([elsewhere.status, inAnotherStore.status]).toEqual([201, 201]);
  });

  test("a Google sign-in whose address needs a code counts as a code asked, and one Google proves costs none", async () => {
    const prefix = network();
    const email = customerEmail();
    const { max } = LIMITS["account-code:network"];
    for (let visit = 0; visit < max; visit += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each return of Google follows the one before
      const asked = await tabFrom(prefix).enter(gmail({ email }));
      expect(codeAsked(asked).email).toBe(email);
    }
    expect(codesSentTo(email)).toBe(max);
    const refused = await tabFrom(prefix).enter(gmail({ email }));
    expect(refused.status).toBe(429);
    expect(refused.error?.value).toMatchObject({
      code: "CODE_LIMIT_REACHED",
      resetAt: expect.any(Date),
    });
    expect(codesSentTo(email)).toBe(max);

    const proven = gmail();
    for (let visit = 0; visit <= max; visit += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each return of Google follows the one before
      const entered = await tabFrom(prefix).enter(proven);
      expect(entered.status).toBe(201);
    }
    expect(
      sentEmails
        .filter(({ to }) => to.includes(String(proven.email)))
        .filter(({ subject }) => CODE_SUBJECT.test(subject)),
    ).toEqual([]);
  });

  test("a network gets twenty codes a day for an address over all the merchants, and leaves the others theirs", async () => {
    const prefix = network();
    const email = customerEmail();
    const other = await otherMerchant();
    const first = await from(prefix).account.codes.post({ email });
    expect(first.status).toBe(201);
    const counted = await testDb.db
      .update(rateLimitTable)
      .set({ count: LIMITS["account-code:network-address"].max })
      .where(
        like(rateLimitTable.key, `account-code:network-address:%:${prefix}`),
      )
      .returning({ key: rateLimitTable.key });
    expect(counted).toHaveLength(1);
    const refused = await from(prefix, 2, other).account.codes.post({ email });
    expect(refused.status).toBe(429);
    expect(refused.error?.value).toMatchObject({ code: "CODE_LIMIT_REACHED" });
    const [elsewhere, someoneElse] = await Promise.all([
      from(network(), 1, other).account.codes.post({ email }),
      from(prefix, 1, other).account.codes.post({ email: customerEmail() }),
    ]);
    expect([elsewhere.status, someoneElse.status]).toEqual([201, 201]);
    expect(codesSentTo(email)).toBe(2);
  });
});
