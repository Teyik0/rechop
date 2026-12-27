import { describe, expect, test } from "bun:test";

import { api } from "@rechop/server/api";
import { env, publicApiUrl } from "@rechop/server/lib/env";
import { seal } from "@rechop/server/modules/customer-accounts/helpers/secrets";
import { eq, sql } from "drizzle-orm";

import {
  customerIdentityTable,
  customerSessionTable,
  customerTable,
  organizationTable,
  storeSiteTable,
  storeTable,
} from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import {
  GOOGLE_DOWN,
  googleCode,
  googleExchanges,
  sentEmails,
} from "./utils/auth-services";
import {
  codeSentTo,
  otherMerchant,
  sheetsOf,
  visitorOn,
  wrong,
} from "./utils/customers";
import {
  challengeOf,
  codeAsked,
  gmail,
  identitiesOf,
  passOf,
  secretOf,
  tabOn,
} from "./utils/google";
import { proveSite } from "./utils/guests";
import {
  bothWaiting,
  expectDefined,
  randomLowerString,
  runBlocked,
  waitFor,
} from "./utils/helper";

const site = await proveSite();
const CALLBACK = `${publicApiUrl}/stores/google/callback`;
const START = `${publicApiUrl}/stores/google/start`;
const LINKED = "Google a été relié à votre compte";
const TOKEN = /^rcs_[\w-]{43}$/u;
const STATE_COOKIE = /^rcs_google_[\w-]{16}=[0-9a-f]+; Max-Age=600; /u;

const noticesTo = (email: string) =>
  sentEmails.filter(
    ({ subject, to }) => to.includes(email) && subject.includes(LINKED),
  ).length;

const told = (email: string, times: number) =>
  waitFor(() => {
    expect(noticesTo(email)).toBe(times);
    return Promise.resolve();
  });

const refusedPage = async (response: Response) => {
  expect(response.status).toBe(400);
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-type")).toContain("text/html");
  const page = await response.text();
  expect(page).toContain("Connexion impossible");
  expect(page).not.toContain("http");
  return page;
};

const refusal = ({
  error,
  status,
}: {
  error: { value: unknown } | null;
  status: number;
}) => ({
  code: (error?.value as { code?: string } | undefined)?.code,
  status,
});

const EXPIRED = { code: "SIGN_IN_EXPIRED", status: 422 };

const sessionsOf = (customerId: string) =>
  testDb.db
    .select({
      origin: customerSessionTable.origin,
      via: customerSessionTable.via,
    })
    .from(customerSessionTable)
    .where(eq(customerSessionTable.customerId, customerId));

const workAddress = () => `lea@${randomLowerString(10)}.example.com`;

const altered = (sealed: string) =>
  `${sealed.slice(0, -1)}${sealed.endsWith("0") ? "1" : "0"}`;

describe.concurrent("Signing in with Google on a merchant's site", () => {
  test("opens an account from a Gmail address, back on the home page of the site that asked", async () => {
    const tab = tabOn(site.origin);
    const profile = gmail({ email: `Lea.${randomLowerString(10)}@Gmail.com` });
    const email = String(profile.email).toLowerCase();

    const left = await tab.browse(await tab.start());
    expect(left.status).toBe(303);
    expect(left.headers.get("cache-control")).toBe("no-store");
    const consent = new URL(String(left.headers.get("location")));
    expect(`${consent.origin}${consent.pathname}`).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    expect(Object.fromEntries(consent.searchParams)).toMatchObject({
      client_id: env.GOOGLE_CLIENT_ID,
      code_challenge_method: "S256",
      prompt: "select_account",
      redirect_uri: CALLBACK,
      response_type: "code",
    });
    expect(consent.searchParams.get("scope")?.split(" ").sort()).toEqual([
      "email",
      "openid",
      "profile",
    ]);
    expect(consent.href).not.toContain(new URL(site.origin).host);
    const [state, ...others] = left.headers.getSetCookie();
    expect(others).toEqual([]);
    expect(state).toMatch(STATE_COOKIE);
    expect(state).toContain("Path=/; HttpOnly; SameSite=Lax");
    expect(state).not.toContain(tab.verifier);
    expect(await sheetsOf(email)).toEqual([]);

    const code = googleCode(profile);
    const landed = await tab.browse(tab.callbackOf(consent, { code }));
    expect(landed.status).toBe(303);
    expect(landed.headers.get("cache-control")).toBe("no-store");
    expect(landed.headers.get("referrer-policy")).toBe("no-referrer");
    const location = String(landed.headers.get("location"));
    expect(location.startsWith(`${site.origin}/#rechop_google=`)).toBe(true);
    expect(location).not.toContain("rcs_");
    expect(location).not.toContain(encodeURIComponent(email));
    expect(tab.jar.size).toBe(0);
    const exchanged = googleExchanges.find((sent) => sent.get("code") === code);
    expect(exchanged?.get("redirect_uri")).toBe(CALLBACK);
    expect(challengeOf(String(exchanged?.get("code_verifier")))).toBe(
      String(consent.searchParams.get("code_challenge")),
    );
    expect(await sheetsOf(email)).toEqual([]);

    const { data, error, status } = await tab.exchange(passOf(location).code);
    expect(error).toBeNull();
    expect(status).toBe(201);
    expectDefined(data);
    expect(data.token).toMatch(TOKEN);
    expect(data.customer).toEqual({
      id: expect.any(String),
      email,
      name: "Noé Castel",
      hasPassword: false,
      google: true,
    });
    const [sheet, ...more] = await sheetsOf(email);
    expect(more).toEqual([]);
    expect(sheet).toMatchObject({ id: data.customer.id, userId: null });
    expect(sheet?.emailVerifiedAt).toBeInstanceOf(Date);
    expect(await identitiesOf(data.customer.id)).toMatchObject([
      { provider: "google", subject: profile.sub },
    ]);
    expect(await sessionsOf(data.customer.id)).toEqual([
      { origin: site.origin, via: "google" },
    ]);
    await told(email, 1);

    tab.carry(data.token);
    const read = await tab.account.get();
    expect(read.data).toEqual(data.customer);
  });

  test("finds the account again by its Google id, whatever its address became, and tells nobody twice", async () => {
    const profile = gmail();
    const first = await tabOn(site.origin).signIn(profile);
    const moved = { ...profile, email: workAddress(), name: "Autre Nom" };
    const again = await tabOn(site.origin).signIn(moved);
    expect(again.customer).toEqual(first.customer);
    expect(await sheetsOf(String(moved.email))).toEqual([]);
    await told(String(profile.email), 1);
    expect(await sessionsOf(first.customer.id)).toHaveLength(2);
  });

  test("joins the account or the guest sheet of the same email, and keeps its name", async () => {
    const member = await visitorOn(site.origin).signUp({
      email: `${randomLowerString(14)}@gmail.com`,
      name: "Camille Durand",
    });
    const joined = await tabOn(site.origin).signIn(
      gmail({ email: member.email }),
    );
    expect(joined.customer).toEqual({
      ...member.customer,
      google: true,
    });
    expect(joined.customer.hasPassword).toBe(true);
    await told(member.email, 1);

    const guest = { id: Bun.randomUUIDv7(), email: gmail().email as string };
    await testDb.db.insert(customerTable).values({
      ...guest,
      organizationId: testDb.shopOrganizationId,
    });
    const proven = await tabOn(site.origin).signIn(
      gmail({ email: guest.email, name: undefined }),
    );
    expect(proven.customer).toMatchObject({ id: guest.id, name: null });
    const [sheet] = await sheetsOf(guest.email);
    expect(sheet?.emailVerifiedAt).toBeInstanceOf(Date);
  });

  test("opens nothing for an address Google has not verified", async () => {
    const tab = tabOn(site.origin);
    const profile = gmail({ email_verified: false });
    const answer = await tab.enter(profile);
    expect(refusal(answer)).toEqual({
      code: "GOOGLE_EMAIL_UNVERIFIED",
      status: 422,
    });
    const nameless = await tab.enter(gmail({ email: undefined }));
    expect(refusal(nameless).code).toBe("GOOGLE_EMAIL_UNVERIFIED");
    expect(await sheetsOf(String(profile.email))).toEqual([]);
    expect(
      sentEmails.some(({ to }) => to.includes(String(profile.email))),
    ).toBe(false);
  });

  test("asks once for an emailed code when Google does not manage the address, then opens alone", async () => {
    const email = workAddress();
    const profile = gmail({ email });
    const tab = tabOn(site.origin);
    const asked = await tab.enter(profile);
    expect(asked.status).toBe(403);
    expect(asked.error?.value).toMatchObject({
      code: "EMAIL_CODE_REQUIRED",
      email,
      codeId: expect.any(String),
    });
    expect(await sheetsOf(email)).toEqual([]);
    const { codeId } = codeAsked(asked);
    const { sent, value } = codeSentTo(email);
    expect(sent.subject).toContain("votre code pour vous connecter");

    const guessed = await tab.account.sessions.post({
      email,
      code: { id: codeId, value: wrong(value) },
    });
    expect(refusal(guessed).code).toBe("CODE_INVALID");
    expect(await sheetsOf(email)).toEqual([]);

    const typed = await tab.account.sessions.post({
      email,
      code: { id: codeId, value },
    });
    expect(typed.status).toBe(201);
    expectDefined(typed.data);
    expect(typed.data.customer).toMatchObject({ email, google: true });
    expect(await identitiesOf(typed.data.customer.id)).toMatchObject([
      { subject: profile.sub },
    ]);
    expect(await sessionsOf(typed.data.customer.id)).toEqual([
      { origin: site.origin, via: "google" },
    ]);
    await told(email, 1);

    const codes = sentEmails.filter(({ to }) => to.includes(email)).length;
    const alone = await tabOn(site.origin).signIn(profile);
    expect(alone.customer).toEqual(typed.data.customer);
    expect(sentEmails.filter(({ to }) => to.includes(email))).toHaveLength(
      codes,
    );
  });

  test("trusts a Google Workspace address only for the domain Google names", async () => {
    const email = workAddress();
    const domain = email.slice(email.indexOf("@") + 1);
    const elsewhere = await tabOn(site.origin).enter(
      gmail({ email, hd: "another-company.example.com" }),
    );
    expect(refusal(elsewhere).code).toBe("EMAIL_CODE_REQUIRED");
    expect(await sheetsOf(email)).toEqual([]);

    const managed = await tabOn(site.origin).signIn(
      gmail({ email, hd: domain.toUpperCase() }),
    );
    expect(managed.customer).toMatchObject({ email, google: true });
  });

  test("links with a plain sign-in code only the Google account that asked for it", async () => {
    const email = workAddress();
    const tab = tabOn(site.origin);
    const asked = await tab.enter(gmail({ email }));
    const { codeId } = codeAsked(asked);
    const fromGoogle = codeSentTo(email).value;

    const plain = await tab.askCode(email);
    const { data } = await tab.account.sessions.post({ email, code: plain });
    expectDefined(data);
    expect(data.customer.google).toBe(false);
    expect(await identitiesOf(data.customer.id)).toEqual([]);
    expect(noticesTo(email)).toBe(0);

    const linked = await tab.account.sessions.post({
      email,
      code: { id: codeId, value: fromGoogle },
    });
    expect(linked.data?.customer).toMatchObject({
      id: data.customer.id,
      google: true,
    });
  });

  test("leaves a Google account where it is already linked", async () => {
    const sub = randomLowerString(21);
    const email = workAddress();
    const tab = tabOn(site.origin);
    const asked = await tab.enter(gmail({ email, sub }));
    const { codeId } = codeAsked(asked);
    const { value } = codeSentTo(email);
    const owner = await tabOn(site.origin).signIn(gmail({ sub }));

    const typed = await tab.account.sessions.post({
      email,
      code: { id: codeId, value },
    });
    expectDefined(typed.data);
    expect(typed.data.customer).toMatchObject({ email, google: false });
    expect(await sessionsOf(typed.data.customer.id)).toMatchObject([
      { via: "code" },
    ]);
    expect(noticesTo(email)).toBe(0);
    expect(await identitiesOf(owner.customer.id)).toMatchObject([
      { subject: sub },
    ]);
  });

  test("replaces the Google account of an address by the one Google now gives it, and says so", async () => {
    const first = gmail();
    const email = String(first.email);
    const earlier = tabOn(site.origin);
    const { customer } = await earlier.signIn(first);
    const byCode = visitorOn(site.origin);
    await byCode.enterByCode(email);
    const second = gmail({ email });
    const again = await tabOn(site.origin).signIn(second);
    expect(again.customer).toEqual(customer);
    expect(await identitiesOf(customer.id)).toMatchObject([
      { subject: second.sub },
    ]);
    expect((await earlier.account.get()).status).toBe(401);
    expect((await byCode.account.get()).status).toBe(200);
    const open = await sessionsOf(customer.id);
    expect(open.map(({ via }) => via).toSorted()).toEqual(["code", "google"]);
    await told(email, 2);
  });

  test("closes, when the owner removes Google, the session of whoever linked it with a code", async () => {
    const email = workAddress();
    const intruder = tabOn(site.origin);
    const { codeId } = codeAsked(await intruder.enter(gmail({ email })));
    const linked = await intruder.account.sessions.post({
      email,
      code: { id: codeId, value: codeSentTo(email).value },
    });
    expectDefined(linked.data);
    intruder.carry(linked.data.token);
    expect((await intruder.account.get()).data?.google).toBe(true);
    await told(email, 1);

    const owner = visitorOn(site.origin);
    await owner.enterByCode(email);
    const removed = await owner.account.google.delete();
    expect(removed.data).toMatchObject({ email, google: false });
    expect((await intruder.account.get()).status).toBe(401);
    expect((await owner.account.get()).status).toBe(200);
    expect(await identitiesOf(linked.data.customer.id)).toEqual([]);
  });

  test("closes the sessions opened with Google when it is removed, whatever is still linked", async () => {
    const first = gmail();
    const tab = tabOn(site.origin);
    const other = tabOn(site.origin);
    const { customer } = await tab.signIn(first);
    await other.signIn(first);
    await testDb.db
      .delete(customerIdentityTable)
      .where(eq(customerIdentityTable.customerId, customer.id));
    const removed = await tab.account.google.delete();
    expect(removed.data).toMatchObject({ google: false });
    expect((await other.account.get()).status).toBe(401);
    expect((await tab.account.get()).status).toBe(200);
  });

  test("a new password removes a Google account someone linked with a code, and it opens nothing any more", async () => {
    const owner = visitorOn(site.origin);
    const { customer, email } = await owner.signUp({ email: workAddress() });
    const theirs = gmail({ email });
    const intruder = tabOn(site.origin);
    const { codeId } = codeAsked(await intruder.enter(theirs));
    const linked = await intruder.account.sessions.post({
      email,
      code: { id: codeId, value: codeSentTo(email).value },
    });
    expectDefined(linked.data);
    intruder.carry(linked.data.token);
    expect((await intruder.account.get()).data?.google).toBe(true);

    const chosen = await owner.account.sessions.post({
      email,
      code: await owner.askCode(email, "password"),
      password: "another passphrase nobody leaked",
    });
    expect(chosen.data?.customer).toMatchObject({
      id: customer.id,
      google: false,
      hasPassword: true,
    });
    expect((await intruder.account.get()).status).toBe(401);
    expect(await identitiesOf(customer.id)).toEqual([]);
    const again = await tabOn(site.origin).enter(theirs);
    expect(codeAsked(again).email).toBe(email);
    expect(await sessionsOf(customer.id)).toMatchObject([{ via: "code" }]);
  });

  test.serial(
    "two returns of a new customer whose guest order is paid meanwhile both sign in, neither waiting for the other for ever",
    async () => {
      const profile = gmail();
      const email = String(profile.email);
      const [shop] = await testDb.db
        .select({ organizationId: storeTable.organizationId })
        .from(storeTable)
        .where(eq(storeTable.id, spiceWorldStoreId));
      expectDefined(shop);
      const one = tabOn(site.origin);
      const two = tabOn(site.origin);
      const first = await one.returned(profile);
      const second = await two.returned(profile);
      const paid = Promise.withResolvers<unknown>();
      const other =
        Promise.withResolvers<Awaited<ReturnType<typeof two.exchange>>>();

      const entered = await runBlocked(
        testDb,
        (tx) =>
          tx
            .select({
              claimed: sql`pg_advisory_xact_lock(hashtextextended('customer-google:' || ${organizationTable.id} || ':' || ${profile.sub}, 0))::text`,
            })
            .from(organizationTable)
            .where(eq(organizationTable.id, shop.organizationId)),
        () => one.exchange(first.code),
        async (tx) => {
          const guest = testDb.db.transaction((opening) =>
            opening
              .insert(customerTable)
              .values({
                id: Bun.randomUUIDv7(),
                email,
                organizationId: shop.organizationId,
              })
              .onConflictDoUpdate({
                target: [customerTable.email, customerTable.organizationId],
                set: { email },
              }),
          );
          paid.resolve(guest);
          await Promise.race([guest, Bun.sleep(300)]);
          other.resolve(two.exchange(second.code));
          await bothWaiting(testDb)(tx);
        },
      );
      await paid.promise;
      const later = await other.promise;
      expect([entered.status, later.status]).toEqual([201, 201]);
      expect(later.data?.customer).toEqual(entered.data?.customer);
      expect(await sheetsOf(email)).toHaveLength(1);
      expectDefined(entered.data);
      expect(await identitiesOf(entered.data.customer.id)).toMatchObject([
        { subject: profile.sub },
      ]);
      await told(email, 1);
    },
  );

  test.serial(
    "two sheets claiming one Google account at once leave it to the first, which keeps no half of a replacement",
    async () => {
      const email = workAddress();
      const earlier = gmail({ email });
      const later = gmail({ email });
      const owner = tabOn(site.origin);
      const first = codeAsked(await owner.enter(earlier));
      const linked = await owner.account.sessions.post({
        email,
        code: { id: first.codeId, value: codeSentTo(email).value },
      });
      expectDefined(linked.data);
      const { id } = linked.data.customer;
      const again = tabOn(site.origin);
      const second = codeAsked(await again.enter(later));
      const { value } = codeSentTo(email);
      const rival = tabOn(site.origin);
      const { code } = await rival.returned(gmail({ sub: later.sub }));
      const claimed =
        Promise.withResolvers<Awaited<ReturnType<typeof rival.exchange>>>();

      const typed = await runBlocked(
        testDb,
        (tx) =>
          tx
            .select({ subject: customerIdentityTable.subject })
            .from(customerIdentityTable)
            .where(eq(customerIdentityTable.customerId, id))
            .for("update"),
        () =>
          again.account.sessions.post({
            email,
            code: { id: second.codeId, value },
          }),
        async (tx) => {
          claimed.resolve(rival.exchange(code));
          await bothWaiting(testDb)(tx);
        },
      );
      expect(typed.data?.customer).toMatchObject({ id, google: true });
      expect(refusal(await claimed.promise)).toEqual(EXPIRED);
      expect(await identitiesOf(id)).toMatchObject([{ subject: later.sub }]);
    },
  );

  test("is refused from a page that is not the store's", async () => {
    const challenge = challengeOf(secretOf());
    const answers = await Promise.all(
      [null, "null", "https://evil.example.com"].map((origin) =>
        visitorOn(origin).account.google.post({ challenge }),
      ),
    );
    expect(answers.map(refusal)).toEqual(
      answers.map(() => ({ code: "ORIGIN_NOT_ALLOWED", status: 403 })),
    );
    const malformed = await visitorOn(site.origin).account.google.post({
      challenge: "too-short",
    });
    expect(malformed.status).toBe(422);
  });

  test("never follows a return started in another browser", async () => {
    const victim = tabOn(site.origin);
    const attacker = tabOn(site.origin);
    const profile = gmail();
    const consent = await attacker.toGoogle();
    const callback = attacker.callbackOf(consent, {
      code: googleCode(profile),
    });

    await refusedPage(await victim.browse(callback));
    await victim.toGoogle();
    await refusedPage(await victim.browse(callback));
    expect(victim.jar.size).toBe(1);
    expect(await sheetsOf(String(profile.email))).toEqual([]);

    const landed = await attacker.browse(callback);
    const { code } = passOf(landed.headers.get("location"));
    expect(refusal(await victim.exchange(code))).toEqual(EXPIRED);
    expect(refusal(await victim.exchange(code, secretOf()))).toEqual(EXPIRED);
    expect(await sheetsOf(String(profile.email))).toEqual([]);

    const own = await attacker.exchange(code);
    expect(own.status).toBe(201);
  });

  test("uses what Google returned once, and a state once", async () => {
    const tab = tabOn(site.origin);
    const profile = gmail();
    const consent = await tab.toGoogle();
    const cookies = [...tab.jar.values()];
    const callback = tab.callbackOf(consent, { code: googleCode(profile) });
    const first = passOf((await tab.browse(callback)).headers.get("location"));
    const replayed = await tab.browse(callback, cookies);
    expect(replayed.status).toBe(303);
    const second = passOf(replayed.headers.get("location"));

    expect(refusal(await tab.exchange(second.code))).toEqual(EXPIRED);
    const answers = await Promise.all([
      tab.exchange(first.code),
      tab.exchange(first.code),
      tab.exchange(first.code),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 422, 422]);
    expect(refusal(await tab.exchange(first.code))).toEqual(EXPIRED);
    expect(first.code).not.toBe(first.code.toUpperCase());
    expect(refusal(await tab.exchange(first.code.toUpperCase()))).toEqual(
      EXPIRED,
    );
    const [sheet] = await sheetsOf(String(profile.email));
    expectDefined(sheet);
    expect(await sessionsOf(sheet.id)).toHaveLength(1);
    await told(String(profile.email), 1);
  });

  test("ties what Google returned to the site and the store that asked", async () => {
    const twin = await proveSite();
    const merchant = await otherMerchant();
    const tab = tabOn(site.origin);
    const { code } = await tab.returned(gmail());
    const sent = { google: { code, verifier: tab.verifier } };

    const fromTwin = await visitorOn(twin.origin).account.sessions.post(sent);
    expect(refusal(fromTwin)).toEqual(EXPIRED);
    const elsewhere = await visitorOn(
      merchant.site.origin,
      merchant.storeId,
    ).account.sessions.post(sent);
    expect(refusal(elsewhere)).toEqual(EXPIRED);
    const borrowed = await visitorOn(
      site.origin,
      merchant.storeId,
    ).account.sessions.post(sent);
    expect(refusal(borrowed)).toEqual({
      code: "ORIGIN_NOT_ALLOWED",
      status: 403,
    });

    expect((await tab.exchange(code)).status).toBe(201);
  });

  test("keeps the accounts of two merchants apart", async () => {
    const merchant = await otherMerchant();
    const profile = gmail();
    const here = await tabOn(site.origin).signIn(profile);
    const there = await tabOn(merchant.site.origin, merchant.storeId).signIn(
      profile,
    );
    expect(there.customer.id).not.toBe(here.customer.id);
    const linked = await testDb.db
      .select({
        customerId: customerIdentityTable.customerId,
        organizationId: customerIdentityTable.organizationId,
      })
      .from(customerIdentityTable)
      .where(eq(customerIdentityTable.subject, profile.sub));
    expect(linked).toHaveLength(2);
    expect(
      new Set(linked.map(({ organizationId }) => organizationId)).size,
    ).toBe(2);

    const other = visitorOn(merchant.site.origin, merchant.storeId);
    other.carry(here.token);
    expect((await other.account.get()).status).toBe(401);
  });

  test("ends a start after a minute, a state after ten, a return after a minute", async () => {
    const asked = {
      challenge: challengeOf(secretOf()),
      locale: "fr",
      origin: site.origin,
      storeId: spiceWorldStoreId,
    };
    const tab = tabOn(site.origin);
    const old = await seal("google-start", asked, -1);
    await refusedPage(await tab.browse(`${START}?attempt=${old}`));
    const fresh = await seal("google-start", asked, 60);
    expect((await tab.browse(`${START}?attempt=${fresh}`)).status).toBe(303);

    const state = secretOf();
    const name = `rcs_google_${challengeOf(state).slice(0, 16)}`;
    const attempt = { ...asked, state, verifier: secretOf() };
    const callback = `${CALLBACK}?${new URLSearchParams({ state, code: googleCode(gmail()) })}`;
    const stale = await seal("google-state", attempt, -1);
    await refusedPage(await tab.browse(callback, [`${name}=${stale}`]));
    const live = await seal("google-state", attempt, 600);
    expect((await tab.browse(callback, [`${name}=${live}`])).status).toBe(303);

    const verifier = secretOf();
    const returned = {
      ...asked,
      challenge: challengeOf(verifier),
      outcome: {
        account: { ...gmail(), subject: randomLowerString(21), proven: true },
      },
    };
    const late = await seal("google-return", returned, -1);
    expect(refusal(await tab.exchange(late, verifier))).toEqual(EXPIRED);
    const inTime = await seal("google-return", returned, 60);
    expect((await tab.exchange(inTime, verifier)).status).toBe(201);
  });

  test("answers its own page, and redirects nowhere, to an address nobody sealed", async () => {
    const tab = tabOn(site.origin);
    const consent = await tab.toGoogle();
    const state = String(consent.searchParams.get("state"));
    const [cookie = ""] = [...tab.jar.values()];
    const [name, value = ""] = cookie.split("=");
    const start = new URL(await tab.start());
    const attempt = String(start.searchParams.get("attempt"));
    const asState = `${CALLBACK}?${new URLSearchParams({ state, code: "any" })}`;
    const pages = await Promise.all([
      tab.browse(START, []),
      tab.browse(`${START}?attempt=not-sealed`, []),
      tab.browse(`${START}?attempt=${altered(attempt)}`, []),
      tab.browse(`${START}?attempt=${value}`, []),
      tab.browse(CALLBACK, [cookie]),
      tab.browse(`${CALLBACK}?state=${secretOf()}&code=any`, [cookie]),
      tab.browse(asState, []),
      tab.browse(asState, [`${name}=${attempt}`]),
      tab.browse(asState, [`${name}=${altered(value)}`]),
    ]);
    for (const page of pages) {
      // biome-ignore lint/performance/noAwaitInLoops: each answer is read in turn
      await refusedPage(page);
    }
    expect(refusal(await tab.exchange(attempt, tab.verifier))).toEqual(EXPIRED);
    expect(refusal(await tab.exchange(value, tab.verifier))).toEqual(EXPIRED);
  });

  test("answers its own page when the database fails, never a raw error", async () => {
    const attempt = await seal(
      "google-start",
      {
        challenge: challengeOf(secretOf()),
        locale: "fr",
        origin: site.origin,
        storeId: "not-a-store",
      },
      60,
    );
    const failed = await api.handle(new Request(`${START}?attempt=${attempt}`));
    expect(failed.status).toBe(503);
    expect(failed.headers.get("content-type")).toContain("text/html");
    expect(failed.headers.get("location")).toBeNull();
    expect(await failed.text()).toContain("Connexion impossible");
    await refusedPage(
      await api.handle(new Request(`${CALLBACK}?state=one&state=two`)),
    );
  });

  test("sends nobody back to a site that lost its proof meanwhile", async () => {
    const lost = await proveSite();
    const unprove = () =>
      testDb.db
        .update(storeSiteTable)
        .set({ verifiedAt: null, checkedAt: null })
        .where(eq(storeSiteTable.host, lost.host));
    const reprove = () =>
      testDb.db
        .update(storeSiteTable)
        .set({ verifiedAt: new Date(), checkedAt: new Date() })
        .where(eq(storeSiteTable.host, lost.host));
    const tab = tabOn(lost.origin);
    const profile = gmail();
    const start = await tab.start();
    const consent = await tab.toGoogle();
    const { code } = await tab.returned(gmail());

    await unprove();
    await refusedPage(await tab.browse(start));
    const callback = tab.callbackOf(consent, { code: googleCode(profile) });
    await refusedPage(await tab.browse(callback));
    expect(refusal(await tab.exchange(code))).toEqual({
      code: "ORIGIN_NOT_ALLOWED",
      status: 403,
    });
    expect(await sheetsOf(String(profile.email))).toEqual([]);

    await reprove();
    expect((await tab.exchange(code)).status).toBe(201);
  });

  test("comes back to the site when the customer cancels or Google fails, with a refusal to show", async () => {
    const tab = tabOn(site.origin);
    const cancelled = await tab.back({ error: "access_denied" });
    expect(cancelled.status).toBe(303);
    const left = passOf(cancelled.headers.get("location"));
    expect(left.home).toBe(`${site.origin}/`);
    expect(refusal(await tab.exchange(left.code))).toEqual({
      code: "GOOGLE_SIGN_IN_CANCELLED",
      status: 422,
    });

    const answers = await Promise.all([
      tab.back({ error: "server_error" }),
      tab.back({}),
      tab.back({ code: GOOGLE_DOWN }),
      tab.back({ code: googleCode(gmail({ aud: "another-client" })) }),
      tab.back({ code: googleCode(gmail({ iss: "https://evil.example" })) }),
      tab.back({ code: googleCode(gmail({ exp: 1 })) }),
      tab.back({ code: googleCode(gmail({ sub: "" })) }),
      tab.back({ code: "not-a-token" }),
    ]);
    const refusals = await Promise.all(
      answers.map((answer) =>
        tab.exchange(passOf(answer.headers.get("location")).code),
      ),
    );
    expect(refusals.map(refusal)).toEqual(
      refusals.map(() => ({ code: "GOOGLE_UNAVAILABLE", status: 503 })),
    );
  });

  test("keeps at most four attempts of a browser", async () => {
    const tab = tabOn(site.origin);
    const sizes: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each attempt adds to the cookies of the one before
      await tab.toGoogle();
      sizes.push(tab.jar.size);
    }
    expect(sizes).toEqual([1, 2, 3, 4, 1, 2]);
  });

  test("is removed by the customer, which closes what it opened and never locks them out", async () => {
    const profile = gmail();
    const email = String(profile.email);
    const tab = tabOn(site.origin);
    const { customer } = await tab.signIn(profile);
    const other = tabOn(site.origin);
    await other.signIn(profile);
    const byCode = visitorOn(site.origin);
    await byCode.enterByCode(email);
    expect(await sessionsOf(customer.id)).toHaveLength(3);

    const unsigned = await visitorOn(site.origin).account.google.delete();
    expect(refusal(unsigned)).toEqual({
      code: "SESSION_REQUIRED",
      status: 401,
    });

    const { data, status } = await tab.account.google.delete();
    expect(status).toBe(200);
    expect(data).toEqual({ ...customer, google: false });
    expect(await identitiesOf(customer.id)).toEqual([]);
    expect((await other.account.get()).status).toBe(401);
    expect((await byCode.account.get()).data?.google).toBe(false);
    expect((await tab.account.get()).data?.google).toBe(false);
    const again = await tab.account.google.delete();
    expect(again.data).toEqual({ ...customer, google: false });

    const back = await tabOn(site.origin).signIn(profile);
    expect(back.customer).toEqual(customer);
    await told(email, 2);
  });

  test("goes with a deleted account, and shows in its export until then", async () => {
    const profile = gmail();
    const email = String(profile.email);
    const tab = tabOn(site.origin);
    const { customer } = await tab.signIn(profile);
    const exported = await tab.account.export.get();
    expect(exported.data).toMatchObject({
      account: { email, google: true, hasPassword: false },
      identities: [
        {
          provider: "google",
          subject: profile.sub,
          linkedAt: expect.any(Date),
        },
      ],
    });

    const code = await tab.askCode(email, "deletion");
    const deleted = await tab.account.deletion.post({ code });
    expect(deleted.status).toBe(200);
    expect(await identitiesOf(customer.id)).toEqual([]);
    expect(await sessionsOf(customer.id)).toEqual([]);

    const anew = await tabOn(site.origin).signIn(profile);
    expect(anew.customer.id).not.toBe(customer.id);
    expect(anew.customer).toMatchObject({ email, google: true });
    const [old] = await testDb.db
      .select()
      .from(customerTable)
      .where(eq(customerTable.id, customer.id));
    expect(old).toMatchObject({ email: null, name: null });
  });

  test("fills the name of an account that has none, and never replaces one", async () => {
    const email = `${randomLowerString(14)}@gmail.com`;
    const visitor = visitorOn(site.origin);
    const { customer } = await visitor.enterByCode(email);
    expect(customer.name).toBeNull();
    const named = await tabOn(site.origin).signIn(
      gmail({ email, name: `  ${"é".repeat(120)} ` }),
    );
    expect(named.customer.name).toBe("é".repeat(100));
    const kept = await tabOn(site.origin).signIn(
      gmail({ email, name: "Quelqu'un d'autre" }),
    );
    expect(kept.customer.name).toBe("é".repeat(100));
  });

  test("works from localhost, never over plain http elsewhere", async () => {
    const local = await tabOn("http://localhost:5173").signIn(gmail());
    expect(await sessionsOf(local.customer.id)).toEqual([
      { origin: "http://localhost:5173", via: "google" },
    ]);
    const plain = await visitorOn(
      site.origin.replace("https:", "http:"),
    ).account.google.post({ challenge: challengeOf(secretOf()) });
    expect(refusal(plain).code).toBe("ORIGIN_NOT_ALLOWED");
  });

  test("is refused in a language the store does not serve", async () => {
    const tab = tabOn(site.origin);
    const unserved = await tab.account.google.post(
      { challenge: challengeOf(tab.verifier) },
      { query: { locale: "de" } },
    );
    expect(refusal(unserved)).toEqual({
      code: "STORE_LOCALE_NOT_SERVED",
      status: 404,
    });
  });
});

describe("Without a Google client", () => {
  test.serial("signing in with Google is not offered", async () => {
    const { GOOGLE_CLIENT_ID: id } = env;
    const tab = tabOn(site.origin);
    const start = await tab.start();
    const consent = await tab.toGoogle();
    try {
      Reflect.deleteProperty(env, "GOOGLE_CLIENT_ID");
      const refused = await tab.account.google.post({
        challenge: challengeOf(tab.verifier),
      });
      expect(refusal(refused)).toEqual({
        code: "GOOGLE_UNAVAILABLE",
        status: 503,
      });
      await refusedPage(await tab.browse(start));
      const landed = await tab.browse(
        tab.callbackOf(consent, { code: googleCode(gmail()) }),
      );
      const { code } = passOf(landed.headers.get("location"));
      env.GOOGLE_CLIENT_ID = id;
      expect(refusal(await tab.exchange(code)).code).toBe("GOOGLE_UNAVAILABLE");
    } finally {
      env.GOOGLE_CLIENT_ID = id;
    }
  });
});
