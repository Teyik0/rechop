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
let browser: { localStorage: MemoryStorage; sessionStorage: MemoryStorage };

beforeAll(() => {
  browser = Object.assign(new EventTarget(), {
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    location: { href: `${site.origin}/fr/account` },
  });
  Object.assign(globalThis, { window: browser, document: {} });
});

afterAll(() => {
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
});

const sent: { path: string; signed: boolean }[] = [];
const held: { orders?: Promise<void> } = {};

const fromSite: typeof fetch = Object.assign(
  async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("origin", site.origin);
    const { pathname } = new URL(String(input));
    const path = pathname.replace(`/stores/${spiceWorldStoreId}`, "");
    sent.push({ path, signed: headers.has("authorization") });
    const answer = await api.handle(
      new Request(String(input), { ...init, headers }),
    );
    if (path === "/orders") {
      await held.orders;
    }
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

      const gate = Promise.withResolvers<void>();
      held.orders = gate.promise;
      const late = phone.account.orders();
      const again = await phone.account.signIn({ email, password: PASSWORD });
      expect(again.error).toBeNull();
      held.orders = undefined;
      gate.resolve();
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
      const quotes = () => sent.filter(({ path }) => path === "/cart/quote");
      const priced = (count: number) =>
        waitFor(() => {
          expect(quotes()).toHaveLength(count);
          expect(watch.get().pending).toBe(false);
          return Promise.resolve();
        });
      await priced(1);
      await signedUp(rechop);
      await priced(2);
      await rechop.account.update({ name: "Camille Durand" });
      await rechop.account.signOut();
      await priced(3);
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
