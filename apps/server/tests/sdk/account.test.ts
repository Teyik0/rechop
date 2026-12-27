import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { api } from "@rechop/server/api";

import type { SessionStore } from "../../../../packages/sdk/src/index";
import {
  createRechop,
  messageOf,
  watchQuote,
} from "../../../../packages/sdk/src/index";
import { spiceWorldStoreId, testDb } from "../setup";
import { codeSentTo, customerEmail, PASSWORD } from "../utils/customers";
import { proveSite } from "../utils/guests";
import { createTestVariant, expectDefined, waitFor } from "../utils/helper";

class MemoryStorage {
  readonly #items = new Map<string, string>();

  getItem(key: string) {
    return this.#items.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.#items.set(key, value);
  }

  removeItem(key: string) {
    this.#items.delete(key);
  }
}

const SESSION = `rechop:${spiceWorldStoreId}:session`;
const FIRST_DIGITS = /^(?<head>\d{3})/u;
const site = await proveSite();
let browser: EventTarget & {
  localStorage: MemoryStorage;
  sessionStorage: MemoryStorage;
};

beforeAll(() => {
  browser = Object.assign(new EventTarget(), {
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    location: new URL(`${site.origin}/fr/account`),
  });
  Object.assign(globalThis, { window: browser, document: {} });
});

afterAll(() => {
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
});

const sent: { path: string; signed: boolean }[] = [];
const held = new Map<string, { answered: () => void; until: Promise<void> }>();
const offline = new Set<string>();

const hold = (call: string) => {
  const gate = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  held.set(call, { answered: answered.resolve, until: gate.promise });
  return {
    answered: answered.promise,
    release: () => gate.resolve(),
  };
};

const fromSite: typeof fetch = Object.assign(
  async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("origin", site.origin);
    const { pathname } = new URL(String(input));
    const path = pathname.replace(`/stores/${spiceWorldStoreId}`, "");
    sent.push({ path, signed: headers.has("authorization") });
    if (offline.delete(`${init?.method ?? "GET"} ${path}`)) {
      throw new TypeError("The network is down");
    }
    const answer = await api.handle(
      new Request(String(input), { ...init, headers }),
    );
    const call = `${init?.method ?? "GET"} ${path}`;
    const kept = held.get(call);
    held.delete(call);
    kept?.answered();
    await kept?.until;
    return answer;
  },
  { preconnect: fetch.preconnect },
);

const page = (session?: "memory" | SessionStore) =>
  createRechop({
    storeId: spiceWorldStoreId,
    apiUrl: "http://localhost",
    fetch: fromSite,
    session,
  });

const unknownItems = () => [{ variantId: Bun.randomUUIDv7(), quantity: 1 }];

const DEAD_TOKEN = "rcs_".padEnd(47, "x");

const quotes = () => sent.filter(({ path }) => path === "/cart/quote");

const priced = (watch: ReturnType<typeof watchQuote>, count: number) =>
  waitFor(() => {
    expect(quotes()).toHaveLength(count);
    expect(watch.get().pending).toBe(false);
    return Promise.resolve();
  });

const signedUp = async (rechop = page("memory")) => {
  const email = customerEmail();
  const asked = await rechop.account.sendCode(email, "password", "fr");
  expect(asked.error).toBeNull();
  const { data } = await rechop.account.signUp({
    email,
    code: codeSentTo(email).value,
    password: PASSWORD,
    name: "Camille Martin",
  });
  expectDefined(data);
  return { email, rechop, ...data };
};

describe("The SDK's customer account against the API", () => {
  test.serial(
    "a customer signs up with a code, stays signed in on the next page, and signs out",
    async () => {
      const first = page();
      expect(first.account.get()).toEqual({ customer: undefined });
      const { customer, email, token } = await signedUp(first);
      expect(first.account.get().customer).toEqual({
        id: customer.id,
        email,
        name: "Camille Martin",
        hasPassword: true,
        google: false,
      });
      expect(browser.localStorage.getItem(SESSION)).toBe(token);
      expect(JSON.stringify(first.account.get())).not.toContain(token);

      const next = page();
      expect(next.account.get().customer).toBeUndefined();
      const seen: unknown[] = [];
      next.account.subscribe(() => seen.push(next.account.get().customer));
      const stop = next.account.start();
      expect(await next.account.refresh()).toMatchObject({ id: customer.id });
      expect(seen.at(-1)).toMatchObject({ id: customer.id });
      stop();

      const renamed = await next.account.update({ name: "Camille Durand" });
      expect(renamed.data?.name).toBe("Camille Durand");
      expect(next.account.get().customer?.name).toBe("Camille Durand");
      const [orders, sessions] = await Promise.all([
        next.account.orders(),
        next.account.sessions(),
      ]);
      expect(orders.data).toEqual([]);
      expect(sessions.data).toMatchObject([
        { current: true, origin: site.origin, via: "code" },
      ]);
      expect(sessions.data?.[0]?.createdAt).toBeInstanceOf(Date);

      await next.account.signOut();
      expect(next.account.get()).toEqual({ customer: null });
      expect(browser.localStorage.getItem(SESSION)).toBeNull();
      const stale = page({ get: () => token, set: () => undefined });
      expect(await stale.account.refresh()).toBeNull();
    },
  );

  test.serial(
    "signs in with the password or with a code, and says why it is refused",
    async () => {
      const { customer, email } = await signedUp();
      const visitor = page("memory");
      const wrong = await visitor.account.signIn({
        email,
        password: "not the password",
      });
      expect(wrong.error).toMatchObject({
        status: 401,
        code: "INVALID_CREDENTIALS",
      });
      expect(messageOf(wrong.error ?? undefined, "fr")).toBe(
        "Cette adresse e-mail et ce mot de passe ne correspondent pas. Vous pouvez aussi recevoir un code par e-mail.",
      );
      expect(visitor.account.get().customer).toBeUndefined();

      const unasked = await visitor.account.signIn({ email, code: "123456" });
      expect(unasked.error).toMatchObject({ code: "CODE_INVALID" });
      await visitor.account.sendCode(email);
      const byCode = await visitor.account.signIn({
        email,
        code: codeSentTo(email).value.replace(FIRST_DIGITS, "$<head> "),
      });
      expect(byCode.data?.customer.id).toBe(customer.id);
      const byPassword = await page("memory").account.signIn({
        email,
        password: PASSWORD,
      });
      expect(byPassword.data?.customer.id).toBe(customer.id);
    },
  );

  test.serial(
    "forgets a session closed from another device at its next call",
    async () => {
      const { email, rechop: phone } = await signedUp();
      const laptop = page("memory");
      await laptop.account.signIn({ email, password: PASSWORD });
      const { data: sessions } = await laptop.account.sessions();
      const other = sessions?.find(({ current }) => !current);
      expectDefined(other);
      expect((await laptop.account.revokeSession(other.id)).error).toBeNull();

      const refused = await phone.account.orders();
      expect(refused.error).toMatchObject({ code: "SESSION_REQUIRED" });
      expect(phone.account.get()).toEqual({ customer: null });
      expect(laptop.account.get().customer?.email).toBe(email);
    },
  );

  test.serial(
    "sends the token only where the account is read, never with the catalog",
    async () => {
      const { rechop } = await signedUp();
      sent.length = 0;
      const answers = await Promise.all([
        rechop.store(),
        rechop.products.list({ locale: "fr" }),
        rechop.legal({ locale: "fr" }),
        rechop.quote({ items: unknownItems() }, { locale: "fr" }),
        rechop.account.orders(),
        rechop.account.sendCode(customerEmail()),
      ]);
      expect(answers.map(({ error }) => error)).toEqual(
        answers.map(() => null),
      );
      expect(
        sent.toSorted((one, other) => one.path.localeCompare(other.path)),
      ).toEqual([
        { path: "/account/codes", signed: false },
        { path: "/cart/quote", signed: true },
        { path: "/legal", signed: false },
        { path: "/orders", signed: true },
        { path: "/products", signed: false },
        { path: "/profile", signed: false },
      ]);
    },
  );

  test.serial(
    "prices the cart without a session that ended, and forgets it",
    async () => {
      const kept: { token: string | null } = { token: DEAD_TOKEN };
      const rechop = page({
        get: () => kept.token,
        set: (token) => {
          kept.token = token;
        },
      });
      sent.length = 0;
      const quoted = await rechop.quote(
        { items: unknownItems() },
        { locale: "fr" },
      );
      expect(quoted.error).toBeNull();
      expect(quoted.data?.lines).toEqual([]);
      expect(sent).toEqual([
        { path: "/cart/quote", signed: true },
        { path: "/cart/quote", signed: false },
      ]);
      expect(kept.token).toBeNull();
      expect(rechop.account.get()).toEqual({ customer: null });
    },
  );

  test.serial(
    "keeps the session opened while a call of the one before was being refused",
    async () => {
      const { email, rechop: phone } = await signedUp();
      const laptop = page("memory");
      await laptop.account.signIn({ email, password: PASSWORD });
      const { data: sessions } = await laptop.account.sessions();
      const other = sessions?.find(({ current }) => !current);
      expectDefined(other);
      await laptop.account.revokeSession(other.id);

      const gate = hold("GET /orders");
      const late = phone.account.orders();
      const again = await phone.account.signIn({ email, password: PASSWORD });
      expect(again.error).toBeNull();
      gate.release();
      expect((await late).error).toMatchObject({ code: "SESSION_REQUIRED" });
      expect(phone.account.get().customer?.email).toBe(email);
      expect((await phone.account.orders()).data).toEqual([]);
    },
  );

  test.serial(
    "prices the cart again when the customer signs in or out",
    async () => {
      const variant = await createTestVariant(testDb);
      const rechop = page("memory");
      rechop.cart.clear();
      rechop.cart.add({ variantId: variant.id, quantity: 1 });
      const watch = watchQuote(rechop, { locale: "fr" });
      sent.length = 0;
      const stop = watch.start();
      await priced(watch, 1);
      await signedUp(rechop);
      await priced(watch, 2);
      await rechop.account.update({ name: "Camille Durand" });
      await rechop.account.signOut();
      await priced(watch, 3);
      expect(quotes().map(({ signed }) => signed)).toEqual([
        false,
        true,
        false,
      ]);
      stop();
      rechop.cart.clear();
    },
  );

  test.serial(
    "prices the cart again when a customer signs out before their account was read",
    async () => {
      const variant = await createTestVariant(testDb);
      const saved: { token: string | null } = { token: null };
      const session: SessionStore = {
        get: () => saved.token,
        set: (token) => {
          saved.token = token;
        },
      };
      await signedUp(page(session));
      const rechop = page(session);
      expect(rechop.account.get()).toEqual({ customer: undefined });
      rechop.cart.clear();
      rechop.cart.add({ variantId: variant.id, quantity: 1 });
      const watch = watchQuote(rechop, { locale: "fr" });
      sent.length = 0;
      const stop = watch.start();
      await priced(watch, 1);
      await rechop.account.signOut();
      await priced(watch, 2);
      expect(quotes().map(({ signed }) => signed)).toEqual([true, false]);
      stop();
      rechop.cart.clear();
    },
  );

  test.serial(
    "stays signed out when another tab signs out while the account is being read",
    async () => {
      const here = page();
      const there = page();
      await signedUp(there);
      const reading = hold("GET /account");
      const stop = here.account.start();
      await reading.answered;
      await there.account.signOut();
      browser.dispatchEvent(
        Object.assign(new Event("storage"), { key: SESSION }),
      );
      expect(here.account.get()).toEqual({ customer: null });
      reading.release();
      await Bun.sleep(20);
      expect(here.account.get()).toEqual({ customer: null });
      stop();
    },
  );

  test.serial(
    "ignores the late answer of a call sent before the customer signed out, or in again, and forgets the session before the server answers a sign-out",
    async () => {
      const { email, rechop } = await signedUp();
      const renaming = hold("PATCH /account");
      const renamed = rechop.account.update({ name: "Camille Durand" });
      await renaming.answered;
      await rechop.account.signOut();
      renaming.release();
      expect((await renamed).data?.name).toBe("Camille Durand");
      expect(rechop.account.get()).toEqual({ customer: null });

      await rechop.account.signIn({ email, password: PASSWORD });
      const closing = hold("DELETE /account/sessions/current");
      const leaving = rechop.account.signOut();
      await closing.answered;
      expect(rechop.account.get()).toEqual({ customer: null });
      const again = await rechop.account.signIn({ email, password: PASSWORD });
      expect(again.error).toBeNull();
      closing.release();
      await leaving;
      expect(rechop.account.get().customer?.email).toBe(email);
      expect((await rechop.account.orders()).error).toBeNull();
    },
  );

  test.serial(
    "opens nothing with a sign-in answered after the customer signed out, and keeps the one answered while a second try is refused",
    async () => {
      const saved: (string | null)[] = [];
      const rechop = page({
        get: () => saved.at(-1) ?? null,
        set: (next) => {
          saved.push(next);
        },
      });
      const { email } = await signedUp(rechop);
      const entering = hold("POST /account/sessions");
      const entered = rechop.account.signIn({ email, password: PASSWORD });
      await entering.answered;
      await rechop.account.signOut();
      entering.release();
      expect((await entered).error).toBeNull();
      expect(rechop.account.get()).toEqual({ customer: null });
      expect(saved.at(-1)).toBeNull();

      await rechop.account.sendCode(email);
      const code = codeSentTo(email).value;
      const once = hold("POST /account/sessions");
      const one = rechop.account.signIn({ email, code });
      await once.answered;
      const twice = await rechop.account.signIn({ email, code });
      expect(twice.error).toMatchObject({ code: "CODE_INVALID" });
      once.release();
      expect((await one).error).toBeNull();
      expect(rechop.account.get().customer?.email).toBe(email);
    },
  );

  test.serial(
    "shows no customer while another tab's account could not be read, and follows a storage emptied",
    async () => {
      const here = page();
      const there = page();
      const camille = await signedUp(here);
      const stop = here.account.start();
      await waitFor(() => {
        expect(here.account.get().customer?.id).toBe(camille.customer.id);
        return Promise.resolve();
      });
      const lea = await signedUp(there);
      offline.add("GET /account");
      browser.dispatchEvent(
        Object.assign(new Event("storage"), { key: SESSION }),
      );
      await waitFor(() => {
        expect(offline.size).toBe(0);
        return Promise.resolve();
      });
      await Bun.sleep(20);
      expect(here.account.get()).toEqual({ customer: undefined });
      expect((await here.account.refresh())?.id).toBe(lea.customer.id);

      browser.localStorage.removeItem(SESSION);
      browser.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
      expect(here.account.get()).toEqual({ customer: null });
      stop();
    },
  );

  test.serial(
    "opens nothing with a sign-in answered after another tab signed out, unless the session is not shared with it",
    async () => {
      const here = page();
      const there = page();
      const { customer, email } = await signedUp(there);
      const stop = here.account.start();
      await waitFor(() => {
        expect(here.account.get().customer?.id).toBe(customer.id);
        return Promise.resolve();
      });
      const entering = hold("POST /account/sessions");
      const entered = here.account.signIn({ email, password: PASSWORD });
      await entering.answered;
      await there.account.signOut();
      browser.dispatchEvent(
        Object.assign(new Event("storage"), { key: SESSION }),
      );
      entering.release();
      expect((await entered).error).toBeNull();
      expect(here.account.get()).toEqual({ customer: null });
      expect(browser.localStorage.getItem(SESSION)).toBeNull();
      stop();

      const alone = page("memory");
      const unfollow = alone.account.start();
      const later = hold("POST /account/sessions");
      const kept = alone.account.signIn({ email, password: PASSWORD });
      await later.answered;
      browser.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
      later.release();
      expect((await kept).error).toBeNull();
      expect(alone.account.get().customer?.email).toBe(email);
      unfollow();
    },
  );

  test.serial(
    "opens nothing with a sign-in pending when another tab signed out, whether a read of the account, another call or its own answer notices first, the account shown or not yet",
    async () => {
      const noticed = async (by: "answer" | "call" | "read" | "unread") => {
        const here = page();
        const there = page();
        const { customer, email } = await signedUp(there);
        if (by !== "unread") {
          expect((await here.account.refresh())?.id).toBe(customer.id);
        }
        const entering = hold("POST /account/sessions");
        const entered = here.account.signIn({ email, password: PASSWORD });
        await entering.answered;
        await there.account.signOut();
        if (by === "read") {
          expect(await here.account.refresh()).toBeNull();
        }
        if (by === "call") {
          const { error } = await here.account.orders();
          expect(error).toMatchObject({ code: "SESSION_REQUIRED" });
        }
        entering.release();
        expect((await entered).error).toBeNull();
        expect(here.account.get()).toEqual({ customer: null });
        expect(browser.localStorage.getItem(SESSION)).toBeNull();
        return { customer, email, here, there };
      };
      await noticed("read");
      await noticed("call");
      await noticed("unread");
      const { customer, email, here, there } = await noticed("answer");

      const again = await there.account.signIn({ email, password: PASSWORD });
      expect(again.error).toBeNull();
      expect((await here.account.refresh())?.id).toBe(customer.id);
      await there.account.signOut();
      const later = await here.account.signIn({ email, password: PASSWORD });
      expect(later.error).toBeNull();
      expect(here.account.get().customer?.id).toBe(customer.id);
      expect(browser.localStorage.getItem(SESSION)).toBe(
        later.data?.token ?? null,
      );
      await here.account.signOut();
    },
  );

  test.serial(
    "keeps the session of a new password when the one it closes is refused meanwhile, and a sign-in pending on a page signed out",
    async () => {
      const { email, rechop } = await signedUp();
      const asked = await rechop.account.sendCode(email, "password");
      expect(asked.error).toBeNull();
      const changing = hold("POST /account/sessions");
      const changed = rechop.account.resetPassword({
        email,
        code: codeSentTo(email).value,
        password: `${PASSWORD}-next`,
      });
      await changing.answered;
      const closed = await rechop.account.orders();
      expect(closed.error).toMatchObject({ code: "SESSION_REQUIRED" });
      expect(rechop.account.get()).toEqual({ customer: null });
      changing.release();
      expect((await changed).error).toBeNull();
      expect(rechop.account.get().customer?.email).toBe(email);
      expect((await rechop.account.orders()).error).toBeNull();
      await rechop.account.signOut();

      const entering = hold("POST /account/sessions");
      const entered = rechop.account.signIn({
        email,
        password: `${PASSWORD}-next`,
      });
      await entering.answered;
      const refused = await rechop.account.orders();
      expect(refused.error).toMatchObject({ code: "SESSION_REQUIRED" });
      entering.release();
      expect((await entered).error).toBeNull();
      expect(rechop.account.get().customer?.email).toBe(email);
    },
  );

  test.serial(
    "keeps the name just saved when an earlier read of the account answers after it",
    async () => {
      const { rechop } = await signedUp();
      const reading = hold("GET /account");
      const read = rechop.account.refresh();
      await reading.answered;
      const renamed = await rechop.account.update({ name: "Camille Durand" });
      expect(renamed.error).toBeNull();
      reading.release();
      expect((await read)?.name).toBe("Camille Durand");
      expect(rechop.account.get().customer?.name).toBe("Camille Durand");
    },
  );

  test.serial(
    "is signed out at once when it closes the session it is on, by its id or as current",
    async () => {
      const { email, rechop } = await signedUp();
      const { data: sessions } = await rechop.account.sessions();
      const own = sessions?.find(({ current }) => current);
      expectDefined(own);
      const closed = await rechop.account.revokeSession(own.id);
      expect(closed.data).toEqual({ id: own.id, current: true });
      expect(rechop.account.get()).toEqual({ customer: null });

      await rechop.account.signIn({ email, password: PASSWORD });
      // @ts-expect-error a session is closed by its id, with the session of the page
      const named = await rechop.account.revokeSession("current", DEAD_TOKEN);
      expect(named.data?.current).toBe(true);
      expect(rechop.account.get()).toEqual({ customer: null });
      sent.length = 0;
      await rechop.account.orders();
      expect(sent).toEqual([{ path: "/orders", signed: false }]);
    },
  );

  test.serial(
    "is signed out in every tab once one of them signs out",
    async () => {
      const here = page();
      const there = page();
      const { customer } = await signedUp(there);
      expect((await here.account.refresh())?.id).toBe(customer.id);
      await here.account.signOut();
      expect(browser.localStorage.getItem(SESSION)).toBeNull();
      expect(await there.account.refresh()).toBeNull();
      expect((await there.account.orders()).error).toMatchObject({
        code: "SESSION_REQUIRED",
      });
    },
  );

  test.serial(
    "chooses a new password, exports its data and deletes the account with a code of its own",
    async () => {
      const { customer, email, rechop } = await signedUp();
      await rechop.account.sendCode(email, "password");
      const changed = await rechop.account.resetPassword({
        email,
        code: codeSentTo(email).value,
        password: `${PASSWORD} bis`,
      });
      expect(changed.data?.customer.id).toBe(customer.id);
      const exported = await rechop.account.export();
      expect(exported.data?.account).toMatchObject({
        email,
        customerSince: expect.any(Date),
      });

      await rechop.account.sendCode(email);
      const guessed = await rechop.account.delete(codeSentTo(email).value);
      expect(guessed.error).toMatchObject({ code: "CODE_INVALID" });
      expect(rechop.account.get().customer?.id).toBe(customer.id);
      await rechop.account.sendCode(email, "deletion");
      const deleted = await rechop.account.delete(codeSentTo(email).value);
      expect(deleted.data).toEqual({ id: customer.id });
      expect(rechop.account.get()).toEqual({ customer: null });
      const back = await page("memory").account.signIn({
        email,
        password: `${PASSWORD} bis`,
      });
      expect(back.error).toMatchObject({ code: "INVALID_CREDENTIALS" });
    },
  );
});
