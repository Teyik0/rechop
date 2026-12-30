import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { deployment } from "@rechop/server/lib/env";
import { LIMITS } from "@rechop/server/lib/rate-limit";
import { MAX_SESSIONS } from "@rechop/server/modules/customer-accounts/constants";
import { emailKey } from "@rechop/server/modules/customer-accounts/helpers/secrets";
import { discountRouter } from "@rechop/server/modules/discounts";
import { ordersRouter } from "@rechop/server/modules/orders";
import { eq } from "drizzle-orm";

import {
  customerCodeTable,
  customerLoginTable,
  customerSessionTable,
  customerTable,
  orderTable,
  rateLimitTable,
  storeSiteTable,
  storeTable,
} from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { COMPROMISED_PASSWORD, sentEmails } from "./utils/auth-services";
import {
  codeSentTo,
  customerEmail,
  heldOn,
  otherMerchant,
  PASSWORD,
  sheetsOf,
  visitorOn,
  wrong,
} from "./utils/customers";
import { foreignProduct } from "./utils/foreign";
import { guestAt, inFrench, orderRow, proveSite } from "./utils/guests";
import {
  bothWaiting,
  createSessionCookie,
  createShop,
  createTestVariant,
  delivery,
  expectDefined,
  expectNoDrift,
  inTurn,
  mockStripe,
  named,
  openPayments,
  payOrder,
  race,
  runBlocked,
  shopOrigin,
  termsIdOf,
} from "./utils/helper";
import { placesSearches } from "./utils/places";

const site = await proveSite();

const oneOf = ({ id }: { id: string }, quantity = 1) => [
  { quantity, variantId: id },
];

const unprove = (host: string) =>
  testDb.db
    .update(storeSiteTable)
    .set({ verifiedAt: null, checkedAt: null })
    .where(eq(storeSiteTable.host, host));

const DAY_MS = 24 * 60 * 60 * 1000;

const ago = (days: number) => new Date(Date.now() - days * DAY_MS);

const ageSession = (
  token: string,
  aged: Partial<typeof customerSessionTable.$inferInsert>,
) =>
  testDb.db
    .update(customerSessionTable)
    .set(aged)
    .where(
      eq(
        customerSessionTable.tokenHash,
        new Bun.CryptoHasher("sha256").update(token).digest("hex"),
      ),
    );

const TOKEN = /^rcs_[\w-]{43}$/u;
const SECRET = /hash|rcs_/iu;

const refusalsOf = (answers: { error: { value: unknown } | null }[]) =>
  answers.map(
    ({ error }) => (error?.value as { code?: string } | undefined)?.code,
  );

describe.concurrent("A customer account", () => {
  test("is opened with a code and a password, on the merchant's own page", async () => {
    const visitor = visitorOn(site.origin);
    const email = customerEmail();
    const code = await visitor.askCode(email.toUpperCase(), "password");
    const { sent } = codeSentTo(email);
    expect(sent.subject).toContain(
      "votre code pour choisir votre mot de passe",
    );
    expect(sent.subject).toContain("Spice World");
    expect(sent.html).not.toContain("href=");
    expect(await sheetsOf(email)).toEqual([]);

    const { data, error, status } = await visitor.account.sessions.post({
      email,
      code,
      password: PASSWORD,
      name: "  Camille Durand ",
    });
    expect(error).toBeNull();
    expect(status).toBe(201);
    expectDefined(data);
    expect(data.token).toMatch(TOKEN);
    expect(data.customer).toMatchObject({
      email,
      name: "Camille Durand",
      hasPassword: true,
    });

    const [sheet, ...others] = await sheetsOf(email);
    expectDefined(sheet);
    expect(others).toEqual([]);
    expect(sheet).toMatchObject({ id: data.customer.id });
    expect(sheet.emailVerifiedAt).toBeInstanceOf(Date);
    const [login] = await testDb.db
      .select()
      .from(customerLoginTable)
      .where(eq(customerLoginTable.customerId, sheet.id));
    expect(login?.passwordHash).not.toContain(PASSWORD);
    const [session] = await testDb.db
      .select()
      .from(customerSessionTable)
      .where(eq(customerSessionTable.customerId, sheet.id));
    expect(session).toMatchObject({ origin: site.origin, via: "code" });
    expect(session?.tokenHash).not.toContain(data.token);

    visitor.carry(data.token);
    const read = await visitor.account.get();
    expect(read.data).toEqual(data.customer);
    expect(read.response.headers.get("cache-control")).toBe(
      "private, no-store",
    );
    expect(sentEmails.filter(({ to }) => to.includes(email))).toHaveLength(1);
    await expectNoDrift(testDb);
  });

  test("signs in with its password, and says the same of a wrong password and of an unknown email", async () => {
    const { email } = await visitorOn(site.origin).signUp();
    const visitor = visitorOn(site.origin);
    const signedIn = await visitor.account.sessions.post({
      email: email.toUpperCase(),
      password: PASSWORD,
    });
    expect(signedIn.status).toBe(201);
    expect(signedIn.data?.customer.email).toBe(email);

    const [mistyped, unknown] = await Promise.all([
      visitor.account.sessions.post({ email, password: `${PASSWORD}!` }),
      visitor.account.sessions.post({
        email: customerEmail(),
        password: PASSWORD,
      }),
    ]);
    expect(mistyped.status).toBe(401);
    expect(mistyped.error?.value).toMatchObject({
      code: "INVALID_CREDENTIALS",
    });
    expect(unknown.error?.value).toEqual(mistyped.error?.value);
  });

  test("is opened without a password by a sign-in code, which a password then never opens", async () => {
    const visitor = visitorOn(site.origin);
    const { customer, email } = await visitor.enterByCode();
    expect(customer).toMatchObject({ name: null, hasPassword: false });
    expect(codeSentTo(email).sent.subject).toContain(
      "votre code pour vous connecter à Spice World",
    );
    const { error } = await visitor.account.sessions.post({
      email,
      password: PASSWORD,
    });
    expect(error?.value).toMatchObject({ code: "INVALID_CREDENTIALS" });

    const renamed = await visitor.account.patch({ name: " Léa Martin " });
    expect(renamed.data).toEqual({ ...customer, name: "Léa Martin" });
    expect((await visitor.account.get()).data?.name).toBe("Léa Martin");
  });

  describe.concurrent("A code", () => {
    test("does only what its email says", async () => {
      const visitor = visitorOn(site.origin);
      const { email } = await visitor.signUp();
      const signIn = await visitor.askCode(email);
      const asPassword = await visitor.account.sessions.post({
        email,
        code: signIn,
        password: `${PASSWORD} bis`,
      });
      expect(asPassword.status).toBe(422);
      expect(asPassword.error?.value).toMatchObject({ code: "CODE_INVALID" });
      const asDeletion = await visitor.account.deletion.post({ code: signIn });
      expect(asDeletion.error?.value).toMatchObject({ code: "CODE_INVALID" });
      const used = await visitor.account.sessions.post({ email, code: signIn });
      expect(used.status).toBe(201);
      const forPassword = await visitor.askCode(email, "password");
      const asSignIn = await visitor.account.sessions.post({
        email,
        code: forPassword,
      });
      expect(asSignIn.error?.value).toMatchObject({ code: "CODE_INVALID" });
    });

    test("works once, for its email only, and needs the id only its asker got", async () => {
      const visitor = visitorOn(site.origin);
      const email = customerEmail();
      const code = await visitor.askCode(email);
      const other = await visitor.askCode(customerEmail());
      const refusals = await Promise.all([
        visitor.account.sessions.post({ email: customerEmail(), code }),
        visitor.account.sessions.post({
          email,
          code: { id: other.id, value: code.value },
        }),
        visitor.account.sessions.post({
          email,
          code: { id: Bun.randomUUIDv7(), value: code.value },
        }),
      ]);
      expect(refusals.map(({ error }) => error?.value)).toMatchObject(
        refusals.map(() => ({ code: "CODE_INVALID" })),
      );
      expect(
        (await visitor.account.sessions.post({ email, code })).status,
      ).toBe(201);
      const again = await visitor.account.sessions.post({ email, code });
      expect(again.error?.value).toMatchObject({ code: "CODE_INVALID" });
    });

    test("is gone after five wrong tries, and one asked meanwhile still works", async () => {
      const visitor = visitorOn(site.origin);
      const email = customerEmail();
      const code = await visitor.askCode(email);
      const later = await visitor.askCode(email);
      const guess = { id: code.id, value: wrong(code.value) };
      for (let tries = 0; tries < 5; tries += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: each try follows the one before
        const { error } = await visitor.account.sessions.post({
          email,
          code: guess,
        });
        expect(error?.value).toMatchObject({ code: "CODE_INVALID" });
      }
      const late = await visitor.account.sessions.post({ email, code });
      expect(late.error?.value).toMatchObject({ code: "CODE_INVALID" });
      expect(
        (await visitor.account.sessions.post({ email, code: later })).status,
      ).toBe(201);
    });

    test("is read before the password: an unknown one is refused without looking the password up", async () => {
      const visitor = visitorOn(site.origin);
      const email = customerEmail();
      const code = await visitor.askCode(email, "password");
      const guessed = await visitor.account.sessions.post({
        email,
        code: { id: Bun.randomUUIDv7(), value: code.value },
        password: COMPROMISED_PASSWORD,
      });
      expect(guessed.status).toBe(422);
      expect(guessed.error?.value).toMatchObject({ code: "CODE_INVALID" });
      const mistyped = await visitor.account.sessions.post({
        email,
        code: { id: code.id, value: wrong(code.value) },
        password: COMPROMISED_PASSWORD,
      });
      expect(mistyped.error?.value).toMatchObject({ code: "CODE_INVALID" });
      const [tried] = await testDb.db
        .select({ attempts: customerCodeTable.attempts })
        .from(customerCodeTable)
        .where(eq(customerCodeTable.id, code.id));
      expect(tried).toEqual({ attempts: 1 });
      const typed = await visitor.account.sessions.post({
        email,
        code,
        password: COMPROMISED_PASSWORD,
      });
      expect(typed.error?.value).toMatchObject({
        code: "PASSWORD_COMPROMISED",
      });
    });

    test("ends after ten minutes", async () => {
      const visitor = visitorOn(site.origin);
      const email = customerEmail();
      const code = await visitor.askCode(email);
      await testDb.db
        .update(customerCodeTable)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(customerCodeTable.id, code.id));
      const { error } = await visitor.account.sessions.post({ email, code });
      expect(error?.value).toMatchObject({ code: "CODE_INVALID" });
    });
  });

  test("takes a new password with a code, which signs its other devices out and tells its mailbox", async () => {
    const phone = visitorOn(site.origin);
    const laptop = visitorOn(site.origin);
    const { email } = await phone.signUp();
    const before = sentEmails.filter(({ to }) => to.includes(email)).length;
    const leaked = await laptop.askCode(email, "password");
    const refused = await laptop.account.sessions.post({
      email,
      code: leaked,
      password: COMPROMISED_PASSWORD,
    });
    expect(refused.status).toBe(422);
    expect(refused.error?.value).toMatchObject({
      code: "PASSWORD_COMPROMISED",
    });
    const chosen = await laptop.account.sessions.post({
      email,
      code: leaked,
      password: `${PASSWORD} bis`,
    });
    expect(chosen.status).toBe(201);
    expect(chosen.data?.customer.name).toBe("Camille Durand");
    expect((await phone.account.get()).status).toBe(401);
    const [old, renewed] = await Promise.all([
      laptop.account.sessions.post({ email, password: PASSWORD }),
      laptop.account.sessions.post({ email, password: `${PASSWORD} bis` }),
    ]);
    expect(old.error?.value).toMatchObject({ code: "INVALID_CREDENTIALS" });
    expect(renewed.status).toBe(201);
    await Bun.sleep(50);
    const told = sentEmails
      .filter(({ to }) => to.includes(email))
      .slice(before);
    expect(told.map(({ subject }) => subject)).toEqual([
      expect.stringContaining("votre code pour choisir votre mot de passe"),
      "Spice World - Votre mot de passe a changé",
    ]);
  });

  test("lists where it is signed in and signs out there", async () => {
    const phone = visitorOn(site.origin);
    const laptop = visitorOn(site.origin, spiceWorldStoreId, {
      "user-agent": "Laptop",
    });
    const { email } = await phone.signUp();
    const { data: entered } = await laptop.account.sessions.post({
      email,
      password: PASSWORD,
    });
    laptop.carry(entered?.token);
    const { data: sessions } = await laptop.account.sessions.get();
    expect(sessions).toMatchObject([
      {
        current: true,
        via: "password",
        origin: site.origin,
        userAgent: "Laptop",
      },
      { current: false, via: "code" },
    ]);
    const other = sessions?.find(({ current }) => !current);
    expectDefined(other);
    const closed = await laptop.account.sessions({ id: other.id }).delete();
    expect(closed.data).toEqual({ id: other.id, current: false });
    expect((await phone.account.get()).status).toBe(401);
    const missing = await laptop.account.sessions({ id: other.id }).delete();
    expect(missing.status).toBe(404);
    const own = sessions?.find(({ current }) => current);
    expectDefined(own);
    const tablet = visitorOn(site.origin);
    const { data: again } = await tablet.account.sessions.post({
      email,
      password: PASSWORD,
    });
    tablet.carry(again?.token);
    const byName = await tablet.account.sessions({ id: "current" }).delete();
    expect(byName.data).toEqual({ id: expect.any(String), current: true });
    expect((await tablet.account.get()).status).toBe(401);
    const byId = await laptop.account.sessions({ id: own.id }).delete();
    expect(byId.data).toEqual({ id: own.id, current: true });
    const out = await laptop.account.get();
    expect(out.status).toBe(401);
    expect(out.error?.value).toMatchObject({ code: "SESSION_REQUIRED" });
  });

  test("opens nothing of the dashboard, and a dashboard session opens no account", async () => {
    const visitor = visitorOn(site.origin);
    const { token } = await visitor.signUp();
    const asCustomer = { headers: { authorization: `Bearer ${token}` } };
    const { orders } = treaty(ordersRouter, asCustomer);
    expect((await orders.get({ query: {} })).status).toBe(401);

    const member = visitorOn(site.origin, spiceWorldStoreId, {
      cookie: await createSessionCookie(testDb),
    });
    const read = await member.account.get();
    expect(read.status).toBe(401);
    expect(read.error?.value).toMatchObject({ code: "SESSION_REQUIRED" });
  });

  test("keeps twenty devices signed in: one more signs out the one seen longest ago", async () => {
    const first = visitorOn(site.origin);
    const { email } = await first.signUp();
    const last = visitorOn(site.origin);
    for (let device = 1; device <= MAX_SESSIONS; device += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each device signs in after the one before
      const { data } = await last.account.sessions.post({
        email,
        password: PASSWORD,
      });
      last.carry(data?.token);
    }
    expect((await first.account.get()).status).toBe(401);
    const { data: sessions } = await last.account.sessions.get();
    expect(sessions).toHaveLength(MAX_SESSIONS);
    expect(sessions?.map(({ via }) => via)).not.toContain("code");
  });

  test("is signed out after thirty days without a visit, and after 180 days whatever the visits", async () => {
    const [idle, visited, old, recent] = await Promise.all(
      [31, 29, 0, 0].map(async (days) => {
        const visitor = visitorOn(site.origin);
        const { token } = await visitor.signUp();
        await ageSession(token, { lastSeenAt: ago(days) });
        return { token, visitor };
      }),
    );
    expectDefined(idle);
    expectDefined(visited);
    expectDefined(old);
    expectDefined(recent);
    await Promise.all([
      ageSession(old.token, { expiresAt: ago(1) }),
      ageSession(recent.token, { expiresAt: ago(-1) }),
    ]);
    const answers = await Promise.all(
      [idle, visited, old, recent].map(({ visitor }) => visitor.account.get()),
    );
    expect(answers.map(({ status }) => status)).toEqual([401, 200, 401, 200]);
    const [kept] = await testDb.db
      .select({ lastSeenAt: customerSessionTable.lastSeenAt })
      .from(customerSessionTable)
      .where(
        eq(
          customerSessionTable.customerId,
          answers[1]?.data?.id ?? Bun.randomUUIDv7(),
        ),
      );
    expect(kept?.lastSeenAt.getTime()).toBeGreaterThan(ago(1).getTime());
  });

  describe.concurrent("Two requests at once", () => {
    const signedUp = async () => {
      const phone = visitorOn(site.origin);
      const laptop = visitorOn(site.origin);
      const { customer, email } = await phone.signUp();
      const code = await laptop.askCode(email, "password");
      return {
        customerId: customer.id,
        withOld: () =>
          phone.account.sessions.post({ email, password: PASSWORD }),
        change: () =>
          laptop.account.sessions.post({
            email,
            code,
            password: `${PASSWORD} bis`,
          }),
      };
    };

    test.serial(
      "a sign-in with the old password that passes before the new one is chosen is signed out by it",
      async () => {
        const { change, customerId, withOld } = await signedUp();
        const [old, changed] = await inTurn(
          testDb,
          customerTable,
          customerId,
          withOld,
          change,
        );
        expect([old.status, changed.status]).toEqual([201, 201]);
        const late = visitorOn(site.origin);
        late.carry(old.data?.token);
        expect((await late.account.get()).status).toBe(401);
        late.carry(changed.data?.token);
        expect((await late.account.get()).status).toBe(200);
      },
    );

    test.serial(
      "a sign-in with the old password that comes after the new one is chosen is refused",
      async () => {
        const { change, customerId, withOld } = await signedUp();
        const [changed, old] = await inTurn(
          testDb,
          customerTable,
          customerId,
          change,
          withOld,
        );
        expect(changed.status).toBe(201);
        expect(old.status).toBe(401);
        expect(old.error?.value).toMatchObject({ code: "INVALID_CREDENTIALS" });
        expect(await heldOn(customerId, "")).toMatchObject({ sessions: 1 });
      },
    );

    test.serial(
      "a deletion and a sign-in by code never wait for each other: the account goes, with any session opened meanwhile",
      async () => {
        const visitor = visitorOn(site.origin);
        const other = visitorOn(site.origin);
        const { customer, email } = await visitor.signUp();
        const deletion = await visitor.askCode(email, "deletion");
        const signIn = await other.askCode(email);
        const [deleted, entered] = await race(
          testDb,
          customerTable,
          customer.id,
          () => visitor.account.deletion.post({ code: deletion }),
          () => other.account.sessions.post({ email, code: signIn }),
        );
        expect(deleted.data).toEqual({ id: customer.id });
        expect([201, 422]).toContain(entered.status);
        expect(await heldOn(customer.id, email)).toEqual({
          logins: 0,
          sessions: 0,
          codes: 0,
        });
        other.carry(entered.data?.token ?? "rcs_".padEnd(47, "x"));
        expect((await other.account.get()).status).toBe(401);
      },
    );

    test.serial(
      "a name sent while the account is deleted is refused, never answered as saved",
      async () => {
        const visitor = visitorOn(site.origin);
        const { customer, email } = await visitor.signUp();
        const deletion = await visitor.askCode(email, "deletion");
        const [deleted, renamed] = await inTurn(
          testDb,
          customerCodeTable,
          deletion.id,
          () => visitor.account.deletion.post({ code: deletion }),
          () => visitor.account.patch({ name: "Léa Martin" }),
        );
        expect(deleted.data).toEqual({ id: customer.id });
        expect(renamed.status).toBe(401);
        expect(renamed.error?.value).toMatchObject({
          code: "SESSION_REQUIRED",
        });
        const [sheet] = await testDb.db
          .select({ name: customerTable.name })
          .from(customerTable)
          .where(eq(customerTable.id, customer.id));
        expect(sheet).toEqual({ name: null });
      },
    );

    test.serial(
      "a deletion and a sign-in by password never wait for each other either",
      async () => {
        const visitor = visitorOn(site.origin);
        const other = visitorOn(site.origin);
        const { customer, email } = await visitor.signUp();
        const deletion = await visitor.askCode(email, "deletion");
        const [deleted, entered] = await race(
          testDb,
          customerTable,
          customer.id,
          () => visitor.account.deletion.post({ code: deletion }),
          () => other.account.sessions.post({ email, password: PASSWORD }),
        );
        expect(deleted.data).toEqual({ id: customer.id });
        expect([201, 401]).toContain(entered.status);
        expect(await heldOn(customer.id, email)).toEqual({
          logins: 0,
          sessions: 0,
          codes: 0,
        });
      },
    );

    test.serial(
      "two sign-ups of a new email at once open one account, and the second tells its mailbox that the password changed",
      async () => {
        const first = visitorOn(site.origin);
        const second = visitorOn(site.origin);
        const email = customerEmail();
        const one = await first.askCode(email, "password");
        const two = await second.askCode(email, "password");
        const before = sentEmails.filter(({ to }) => to.includes(email)).length;
        const both = await race(
          testDb,
          storeTable,
          spiceWorldStoreId,
          () =>
            first.account.sessions.post({
              email,
              code: one,
              password: PASSWORD,
              name: "Camille Durand",
            }),
          () =>
            second.account.sessions.post({
              email,
              code: two,
              password: `${PASSWORD} bis`,
              name: "Camille Durand",
            }),
        );
        expect(both.map(({ status }) => status)).toEqual([201, 201]);
        const [sheet, ...others] = await sheetsOf(email);
        expectDefined(sheet);
        expect(others).toEqual([]);
        expect(await heldOn(sheet.id, "")).toMatchObject({
          logins: 1,
          sessions: 1,
        });
        await Bun.sleep(50);
        const told = sentEmails
          .filter(({ to }) => to.includes(email))
          .slice(before);
        expect(told.map(({ subject }) => subject)).toEqual([
          "Spice World - Votre mot de passe a changé",
        ]);
      },
    );

    test.serial(
      "a right password given back while a wrong one is counted leaves the wrong one alone counted",
      async () => {
        const visitor = visitorOn(site.origin);
        const { customer, email } = await visitor.signUp();
        const { max } = LIMITS["account-password:email"];
        const counter = `account-password:email:${testDb.shopOrganizationId}:${emailKey(email)}`;
        const guess = (tried: number) =>
          visitorOn(site.origin).account.sessions.post({
            email,
            password: `${PASSWORD} ${tried}`,
          });
        const counted = Promise.withResolvers<void>();
        const wrongOne =
          Promise.withResolvers<Awaited<ReturnType<typeof guess>>>();
        const right = await runBlocked(
          testDb,
          (tx) =>
            tx
              .select({ id: customerTable.id })
              .from(customerTable)
              .where(eq(customerTable.id, customer.id))
              .for("update"),
          () => visitor.account.sessions.post({ email, password: PASSWORD }),
          async () => {
            wrongOne.resolve(
              runBlocked(
                testDb,
                (tx) =>
                  tx
                    .select({ key: rateLimitTable.key })
                    .from(rateLimitTable)
                    .where(eq(rateLimitTable.key, counter))
                    .for("update"),
                () => guess(0),
                async (tx) => {
                  counted.resolve();
                  await bothWaiting(testDb)(tx);
                },
              ),
            );
            await counted.promise;
          },
        );
        expect(right.status).toBe(201);
        expect((await wrongOne.promise).status).toBe(401);
        const others: number[] = [];
        for (let tried = 1; tried < max; tried += 1) {
          // biome-ignore lint/performance/noAwaitInLoops: each try follows the one before
          const { status } = await guess(tried);
          others.push(status);
        }
        expect(others).toEqual(Array.from({ length: max - 1 }, () => 401));
        expect((await guess(max)).status).toBe(429);
      },
    );

    test("one code typed twice opens one session, and two codes of a new email open one account", async () => {
      const visitor = visitorOn(site.origin);
      const email = customerEmail();
      const code = await visitor.askCode(email);
      const twice = await Promise.all([
        visitor.account.sessions.post({ email, code }),
        visitor.account.sessions.post({ email, code }),
      ]);
      expect(twice.map(({ status }) => status).toSorted()).toEqual([201, 422]);

      const fresh = customerEmail();
      const one = await visitor.askCode(fresh);
      const two = await visitor.askCode(fresh);
      const both = await Promise.all([
        visitor.account.sessions.post({ email: fresh, code: one }),
        visitor.account.sessions.post({ email: fresh, code: two }),
      ]);
      expect(both.map(({ status }) => status)).toEqual([201, 201]);
      const [sheet, ...others] = await sheetsOf(fresh);
      expect(others).toEqual([]);
      expect(both.map(({ data }) => data?.customer.id)).toEqual([
        sheet?.id,
        sheet?.id,
      ]);
    });
  });

  test("belongs to one merchant: its password, its token and its codes open nothing at another", async () => {
    const here = visitorOn(site.origin);
    const [first, other] = await Promise.all([here.signUp(), otherMerchant()]);
    const { email } = first;
    const there = visitorOn(other.site.origin, other.storeId);

    const byPassword = await there.account.sessions.post({
      email,
      password: PASSWORD,
    });
    expect(byPassword.error?.value).toMatchObject({
      code: "INVALID_CREDENTIALS",
    });
    there.carry(first.token);
    const byToken = await there.account.get();
    expect(byToken.status).toBe(401);
    there.carry();
    const code = await here.askCode(email);
    const byCode = await there.account.sessions.post({ email, code });
    expect(byCode.error?.value).toMatchObject({ code: "CODE_INVALID" });

    const second = await there.signUp({ email, password: `${PASSWORD} bis` });
    expect(second.customer.id).not.toBe(first.customer.id);
    const [kept, crossed] = await Promise.all([
      here.account.sessions.post({ email, password: PASSWORD }),
      here.account.sessions.post({ email, password: `${PASSWORD} bis` }),
    ]);
    expect(kept.status).toBe(201);
    expect(crossed.error?.value).toMatchObject({ code: "INVALID_CREDENTIALS" });
    here.carry(second.token);
    expect((await here.account.get()).status).toBe(401);
    expect(
      (await sheetsOf(email)).map(({ organizationId }) => organizationId),
    ).toHaveLength(2);
  });

  describe.concurrent("The page it is entered from", () => {
    test.each([
      { name: "no page at all, like a server", origin: () => null },
      { name: "a page without an origin", origin: () => "null" },
      { name: "any other website", origin: () => "https://elsewhere.example" },
      {
        name: "another merchant's proven site",
        origin: async () => (await otherMerchant()).site.origin,
      },
      {
        name: "a site claimed but not proven",
        origin: async () => {
          const claimed = await proveSite();
          await unprove(claimed.host);
          return claimed.origin;
        },
      },
      {
        name: "a proven site over http",
        origin: () => site.origin.replace("https:", "http:"),
      },
    ])("is never $name", async ({ origin }) => {
      const visitor = visitorOn(await origin());
      const { email } = await visitorOn(site.origin).signUp();
      const sent = sentEmails.filter(({ to }) => to.includes(email)).length;
      const refusals = await Promise.all([
        visitor.account.codes.post({ email }),
        visitor.account.sessions.post({ email, password: PASSWORD }),
      ]);
      expect(refusals.map(({ status }) => status)).toEqual([403, 403]);
      expect(refusalsOf(refusals)).toEqual([
        "ORIGIN_NOT_ALLOWED",
        "ORIGIN_NOT_ALLOWED",
      ]);
      expect(sentEmails.filter(({ to }) => to.includes(email))).toHaveLength(
        sent,
      );
    });

    test.each([
      {
        name: "localhost, while the site is built",
        origin: "http://localhost:5173",
      },
      { name: "a host the platform serves for the store", origin: shopOrigin },
    ])("may be $name", async ({ origin }) => {
      const visitor = visitorOn(origin);
      const { token } = await visitor.signUp();
      expect(token).toBeString();
      expect((await visitor.account.get()).status).toBe(200);
    });

    test("keeps the token: another site, another store or a site no longer proven refuses it", async () => {
      const [home, sibling, cookie] = await Promise.all([
        proveSite(),
        proveSite(),
        createSessionCookie(testDb),
      ]);
      const visitor = visitorOn(home.origin);
      const { token } = await visitor.signUp();
      const from = (origin: string | null, storeId = spiceWorldStoreId) => {
        const page = visitorOn(origin, storeId);
        page.carry(token);
        return page.account.get();
      };
      const secondStore = await createShop(cookie);
      const [onSite, relayed, elsewhere, nextDoor] = await Promise.all([
        from(home.origin),
        from(null),
        from(sibling.origin),
        from(null, secondStore.id),
      ]);
      expect([onSite.status, relayed.status]).toEqual([200, 200]);
      expect([elsewhere.status, nextDoor.status]).toEqual([401, 401]);

      await unprove(home.host);
      expect((await from(home.origin)).status).toBe(401);
      expect((await from(null)).status).toBe(401);
    });
  });

  describe.concurrent("Its orders", () => {
    let stripe: Awaited<ReturnType<typeof mockStripe>>;

    beforeAll(async () => {
      stripe = await mockStripe();
    });

    afterAll(() => {
      stripe.restore();
    });

    test("include what its email bought before it had an account, once the mailbox is proven", async () => {
      const variant = await createTestVariant(testDb);
      const email = customerEmail();
      const bought = await guestAt().order({ email, items: oneOf(variant) });
      await payOrder(bought);
      const visitor = visitorOn(site.origin);
      const anonymous = await visitor.orders.get({ query: {} });
      expect(anonymous.status).toBe(401);
      expect(anonymous.error?.value).toMatchObject({
        code: "SESSION_REQUIRED",
      });

      const { customer } = await visitor.enterByCode(email);
      const [sheet, ...others] = await sheetsOf(email);
      expect(others).toEqual([]);
      expect(sheet?.id).toBe(customer.id);
      const { data, response } = await visitor.orders.get({ query: {} });
      expect(data).toMatchObject([{ id: bought.id, status: "PAID" }]);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      await expectNoDrift(testDb);
    });

    test("are limited to twenty an hour for an account, which a guest and the other accounts do not share", async () => {
      const variant = await createTestVariant(testDb, { stock: 10 });
      const visitor = visitorOn(site.origin);
      const { customer, email } = await visitor.signUp();
      const body = {
        ...site.pages,
        delivery,
        termsId: await termsIdOf(spiceWorldStoreId),
      };
      const account = { ...body, items: oneOf(variant) };
      const first = await visitor.checkout.post(account, inFrench);
      expect(first.status).toBe(201);
      const counted = await testDb.db
        .update(rateLimitTable)
        .set({ count: LIMITS["checkout:customer"].max })
        .where(eq(rateLimitTable.key, `checkout:customer:${customer.id}`))
        .returning({ key: rateLimitTable.key });
      expect(counted).toHaveLength(1);

      const refused = await visitor.checkout.post(account, inFrench);
      expect(refused.status).toBe(429);
      expect(refused.error?.value).toMatchObject({
        code: "CHECKOUT_LIMIT_REACHED",
      });
      expectDefined(first.data);
      expect((await orderRow(first.data.order.id)).status).toBe("PENDING");

      const other = visitorOn(site.origin);
      await other.signUp();
      const [theirs, asGuest] = await Promise.all([
        other.checkout.post(account, inFrench),
        visitor.checkout.post(
          {
            ...body,
            guest: { email, name: "Camille Durand", items: oneOf(variant) },
          },
          inFrench,
        ),
      ]);
      expect([theirs.status, asGuest.status]).toEqual([201, 201]);
    });

    test("are placed with its token: its name, its email, and the earlier unpaid one replaced", async () => {
      const variant = await createTestVariant(testDb);
      const visitor = visitorOn(site.origin);
      const { customer, email } = await visitor.signUp({ name: "Léa Martin" });
      const body = {
        ...site.pages,
        delivery,
        termsId: await termsIdOf(spiceWorldStoreId),
        items: oneOf(variant),
      };
      const first = await visitor.checkout.post(body, inFrench);
      expect(first.status).toBe(201);
      expectDefined(first.data);
      expect(await orderRow(first.data.order.id)).toMatchObject({
        buyerEmail: email,
        buyerName: "Léa Martin",
        customerId: customer.id,
        guestId: null,
        placedBy: null,
        status: "PENDING",
      });
      const second = await visitor.checkout.post(body, inFrench);
      expectDefined(second.data);
      expect((await orderRow(first.data.order.id)).status).toBe("CANCELLED");
      await payOrder(second.data.order);
      const { data: placed } = await visitor.orders.get({ query: {} });
      expect(placed).toMatchObject([{ id: second.data.order.id }]);

      const exported = await visitor.account.export.get();
      expect(exported.response.headers.get("content-disposition")).toBe(
        'attachment; filename="account-data.json"',
      );
      expect(exported.data).toMatchObject({
        merchant: expect.any(String),
        account: {
          id: customer.id,
          email,
          name: "Léa Martin",
          hasPassword: true,
        },
        sessions: [{ current: true, origin: site.origin }],
      });
      expect(
        exported.data?.orders.map(({ id, status }) => ({ id, status })),
      ).toEqual([
        { id: second.data.order.id, status: "PAID" },
        { id: first.data.order.id, status: "CANCELLED" },
      ]);
      expect(JSON.stringify(exported.data)).not.toMatch(SECRET);
      await expectNoDrift(testDb);
    });

    test("are priced by the quote as they will be: what the account alone is offered, and its own unpaid order free", async () => {
      const merchant = await foreignProduct(undefined, 1);
      await openPayments(testDb, merchant);
      const { error } = await treaty(discountRouter, {
        headers: { cookie: merchant.cookie },
      }).discounts.post({
        translations: named("bienvenue"),
        automatic: true,
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        oncePerCustomer: true,
      });
      expect(error).toBeNull();
      const home = await proveSite(merchant);
      const visitor = visitorOn(home.origin, merchant.storeId);
      const passerBy = visitorOn(home.origin, merchant.storeId);
      await visitor.signUp();
      const items = oneOf({ id: merchant.variantId });
      const quoted = () =>
        Promise.all([
          visitor.cart.quote.post({ items }, inFrench),
          passerBy.cart.quote.post({ items }, inFrench),
        ]);
      const [mine, anyone] = await quoted();
      expectDefined(mine.data);
      expect(mine.data).toMatchObject({ discountAmount: 50, blockedBy: null });
      expect(anyone.data).toMatchObject({ discountAmount: 0, blockedBy: null });
      expect(mine.response.headers.get("cache-control")).toBe(
        "private, no-store",
      );

      const body = {
        ...home.pages,
        delivery,
        termsId: await termsIdOf(merchant.storeId),
        items,
        expected: {
          total: mine.data.totalAmount,
          currency: mine.data.currency,
          maxDays: mine.data.shipping?.maxDays ?? undefined,
        },
      };
      const first = await visitor.checkout.post(body, inFrench);
      expect(first.error).toBeNull();
      expect(first.data?.order).toMatchObject({
        discountAmount: 50,
        totalAmount: mine.data.totalAmount,
      });

      const [again, held] = await quoted();
      expect(again.data).toMatchObject({
        discountAmount: 50,
        blockedBy: null,
        totalAmount: mine.data.totalAmount,
      });
      expect(held.data?.blockedBy).toBeString();
      const second = await visitor.checkout.post(body, inFrench);
      expect(second.error).toBeNull();
      expectDefined(first.data);
      expect((await orderRow(first.data.order.id)).status).toBe("CANCELLED");

      passerBy.carry("rcs_".padEnd(47, "x"));
      const stale = await passerBy.cart.quote.post({ items }, inFrench);
      expect(stale.status).toBe(401);
      expect(stale.error?.value).toMatchObject({ code: "SESSION_REQUIRED" });
      await expectNoDrift(testDb);
    });

    test("take a token to order for an account, and none to order as a guest", async () => {
      const variant = await createTestVariant(testDb);
      const visitor = visitorOn(site.origin);
      const body = {
        ...site.pages,
        delivery,
        termsId: await termsIdOf(spiceWorldStoreId),
      };
      const unsigned = await visitor.checkout.post(
        { ...body, items: oneOf(variant) },
        inFrench,
      );
      expect(unsigned.status).toBe(401);
      expect(unsigned.error?.value).toMatchObject({ code: "SESSION_REQUIRED" });

      visitor.carry("rcs_".padEnd(47, "x"));
      const email = customerEmail();
      const asGuest = await visitor.checkout.post(
        {
          ...body,
          guest: { email, name: "Camille Durand", items: oneOf(variant) },
        },
        inFrench,
      );
      expect(asGuest.status).toBe(201);
      expectDefined(asGuest.data);
      expect(await orderRow(asGuest.data.order.id)).toMatchObject({
        buyerEmail: email,
        customerId: null,
      });
    });

    test("need a name and something to buy", async () => {
      const variant = await createTestVariant(testDb);
      const visitor = visitorOn(site.origin);
      await visitor.enterByCode();
      const body = {
        ...site.pages,
        delivery,
        termsId: await termsIdOf(spiceWorldStoreId),
      };
      const [nameless, empty] = await Promise.all([
        visitor.checkout.post({ ...body, items: oneOf(variant) }, inFrench),
        visitor.checkout.post(body, inFrench),
      ]);
      expect(nameless.status).toBe(422);
      expect(refusalsOf([nameless, empty])).toEqual([
        "ACCOUNT_NAME_REQUIRED",
        "CART_EMPTY",
      ]);
      const kept = await visitor.cart.patch(
        { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
        inFrench,
      );
      expect(kept.error).toBeNull();
      const fromCart = await visitor.checkout.post(body, inFrench);
      expect(fromCart.status).toBe(422);
      expect(refusalsOf([fromCart])).toEqual(["ACCOUNT_NAME_REQUIRED"]);
      visitor.carry("rcs_".padEnd(47, "x"));
      const unknown = await visitor.checkout.post(
        { ...body, items: oneOf(variant) },
        inFrench,
      );
      expect(unknown.status).toBe(401);
    });

    test.serial(
      "a deletion and an order of the account follow each other: never an order awaiting its payment on an account gone",
      async () => {
        const variant = await createTestVariant(testDb);
        const body = {
          ...site.pages,
          delivery,
          termsId: await termsIdOf(spiceWorldStoreId),
          items: oneOf(variant),
        };
        const buying = visitorOn(site.origin);
        const buyer = await buying.signUp();
        const kept = await buying.askCode(buyer.email, "deletion");
        const [placed, refused] = await inTurn(
          testDb,
          customerTable,
          buyer.customer.id,
          () => buying.checkout.post(body, inFrench),
          () => buying.account.deletion.post({ code: kept }),
        );
        expectDefined(placed.data);
        expect(refused.error?.value).toMatchObject({
          code: "ORDER_AWAITING_PAYMENT",
        });
        expect(await sheetsOf(buyer.email)).toHaveLength(1);

        const leaving = visitorOn(site.origin);
        const gone = await leaving.signUp();
        const code = await leaving.askCode(gone.email, "deletion");
        const [deleted, late] = await inTurn(
          testDb,
          customerTable,
          gone.customer.id,
          () => leaving.account.deletion.post({ code }),
          () => leaving.checkout.post(body, inFrench),
        );
        expect(deleted.data).toEqual({ id: gone.customer.id });
        expect(late.error?.value).toMatchObject({ code: "BUYER_GONE" });
        expect(
          await testDb.db.$count(
            orderTable,
            eq(orderTable.customerId, gone.customer.id),
          ),
        ).toBe(0);
      },
    );

    test("stay with the merchant when it is deleted, with a code that does nothing else", async () => {
      const variant = await createTestVariant(testDb);
      const visitor = visitorOn(site.origin);
      const { customer, email } = await visitor.signUp();
      const body = {
        ...site.pages,
        delivery,
        termsId: await termsIdOf(spiceWorldStoreId),
        items: oneOf(variant),
      };
      const abandoned = await visitor.checkout.post(body, inFrench);
      const paid = await visitor.checkout.post(body, inFrench);
      expectDefined(abandoned.data);
      expectDefined(paid.data);
      await payOrder(paid.data.order);
      const waiting = await visitor.checkout.post(body, inFrench);
      expectDefined(waiting.data);

      const code = await visitor.askCode(email, "deletion");
      expect(codeSentTo(email).sent.subject).toContain(
        "votre code pour supprimer votre compte chez Spice World",
      );
      const unpaid = await visitor.account.deletion.post({ code });
      expect(unpaid.status).toBe(409);
      expect(unpaid.error?.value).toMatchObject({
        code: "ORDER_AWAITING_PAYMENT",
      });
      await payOrder(waiting.data.order);
      const guessed = await visitor.account.deletion.post({
        code: await visitor.askCode(email),
      });
      expect(guessed.error?.value).toMatchObject({ code: "CODE_INVALID" });

      const deleted = await visitor.account.deletion.post({ code });
      expect(deleted.data).toEqual({ id: customer.id });
      expect(await sheetsOf(email)).toEqual([]);
      const [sheet] = await testDb.db
        .select()
        .from(customerTable)
        .where(eq(customerTable.id, customer.id));
      expect(sheet).toMatchObject({
        email: null,
        emailVerifiedAt: null,
        name: null,
      });
      expect(await heldOn(customer.id, email)).toEqual({
        logins: 0,
        sessions: 0,
        codes: 0,
      });
      expect((await visitor.account.get()).status).toBe(401);
      const again = await visitor.account.sessions.post({
        email,
        password: PASSWORD,
      });
      expect(again.error?.value).toMatchObject({ code: "INVALID_CREDENTIALS" });
      expect(await orderRow(paid.data.order.id)).toMatchObject({
        buyerEmail: email,
        buyerName: "Camille Durand",
        customerId: customer.id,
      });
      expect(await orderRow(abandoned.data.order.id)).toMatchObject({
        buyerEmail: "",
        buyerName: "",
        shippingAddress: null,
        status: "CANCELLED",
      });
      await Bun.sleep(50);
      expect(
        sentEmails.find(
          ({ key }) => key === `${deployment}/customer-deleted/${customer.id}`,
        ),
      ).toMatchObject({
        subject: "Spice World - Votre compte est supprimé",
        to: email,
      });

      const returning = visitorOn(site.origin);
      const back = await returning.enterByCode(email);
      expect(back.customer.id).not.toBe(customer.id);
      const fresh = await returning.orders.get({ query: {} });
      expect(fresh.status).toBe(200);
      expect(fresh.data).toEqual([]);
      await expectNoDrift(testDb);
    });
  });

  test("gets address suggestions with its token, and nobody does without", async () => {
    const visitor = visitorOn(site.origin);
    const search = {
      input: "12 rue mercière",
      country: "FR" as const,
      language: "fr",
      session: crypto.randomUUID(),
    };
    const anonymous = await visitor.addresses.suggestions.post(search);
    expect(anonymous.status).toBe(401);
    await visitor.signUp();
    const { data } = await visitor.addresses.suggestions.post(search);
    expect(data).toContainEqual({
      id: "lyon-12",
      main: "12 Rue Mercière",
      secondary: "Lyon",
    });
    expect(
      placesSearches.filter(
        ({ sessionToken }) => sessionToken === search.session,
      ),
    ).toHaveLength(1);
    const read = await visitor.addresses.read.post({
      placeId: "lyon-12",
      language: "fr",
      session: search.session,
    });
    expect(read.data).toMatchObject({ city: "Lyon", postalCode: "69002" });
  });
});
