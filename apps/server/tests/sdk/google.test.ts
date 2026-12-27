import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { api } from "@rechop/server/api";

import { createRechop, messageOf } from "../../../../packages/sdk/src/index";
import { spiceWorldStoreId } from "../setup";
import { googleCode } from "../utils/auth-services";
import { codeSentTo, customerEmail } from "../utils/customers";
import type { GoogleProfile } from "../utils/google";
import { gmail, passOf, tabOn } from "../utils/google";
import { proveSite } from "../utils/guests";
import { expectDefined, waitFor } from "../utils/helper";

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

const refusing = {
  getItem: () => null,
  removeItem: () => undefined,
  setItem: () => {
    throw new Error("The storage is full");
  },
};

const SESSION = `rechop:${spiceWorldStoreId}:session`;
const KEPT = `rechop:${spiceWorldStoreId}:google`;
const site = await proveSite();
const HOME = `${site.origin}/`;
const SIGN_IN = `${site.origin}/fr/connexion?next=compte`;

const sent: string[] = [];
const fromSite: typeof fetch = Object.assign(
  (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("origin", site.origin);
    const { pathname } = new URL(String(input));
    sent.push(
      `${init?.method ?? "GET"} ${pathname.replace(`/stores/${spiceWorldStoreId}`, "")}`,
    );
    return api.handle(new Request(String(input), { ...init, headers }));
  },
  { preconnect: fetch.preconnect },
);

const openTab = (at: string) => {
  const visited: string[] = [];
  const tab = Object.assign(new EventTarget(), {
    localStorage: new MemoryStorage(),
    sessionStorage: new MemoryStorage(),
    location: Object.assign(new URL(at), {
      assign: (url: string) => {
        visited.push(url);
        tab.location.href = url;
      },
      replace: (url: string) => {
        visited.push(url);
        tab.location.href = url;
      },
    }),
    history: {
      state: null,
      replaceState: (_state: unknown, _title: string, url: string) => {
        tab.location.href = new URL(url, tab.location.href).href;
      },
    },
  });
  Object.assign(globalThis, { window: tab, document: {} });
  const load = (url?: string) => {
    if (url) {
      tab.location.href = url;
    }
    const rechop = createRechop({
      storeId: spiceWorldStoreId,
      apiUrl: "http://localhost",
      fetch: fromSite,
    });
    rechop.account.start();
    return rechop;
  };
  return { load, tab, visited };
};

const atGoogle = async (
  started: string,
  answer: { profile: GoogleProfile } | { error: string },
) => {
  const google = tabOn(site.origin);
  const left = await google.browse(started);
  expect(left.status).toBe(303);
  const consent = new URL(String(left.headers.get("location")));
  const landed = await google.browse(
    google.callbackOf(
      consent,
      "profile" in answer
        ? { code: googleCode(answer.profile) }
        : { error: answer.error },
    ),
  );
  expect(landed.status).toBe(303);
  return String(landed.headers.get("location"));
};

const leaveForGoogle = async (at = SIGN_IN) => {
  const browser = openTab(at);
  const page = browser.load();
  const { data, error } = await page.account.signInWithGoogle({ locale: "fr" });
  expect(error).toBeNull();
  expectDefined(data);
  expect(browser.visited).toEqual([data.url]);
  return { ...browser, started: data.url };
};

const settled = (page: ReturnType<typeof createRechop>) =>
  waitFor(() => {
    expect(page.account.get().customer).not.toBeUndefined();
    return Promise.resolve();
  });

describe("The SDK's Google sign-in against the API", () => {
  beforeAll(() => {
    sent.length = 0;
  });

  afterAll(() => {
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "document");
  });

  test.serial(
    "a customer leaves for Google, comes back on the home page and is sent signed in to the page they left",
    async () => {
      const profile = gmail();
      const { load, started, tab, visited } = await leaveForGoogle();
      expect(new URL(started).pathname).toBe("/stores/google/start");
      const kept = JSON.parse(tab.sessionStorage.getItem(KEPT) ?? "{}");
      expect(kept).toEqual({ from: SIGN_IN, verifier: expect.any(String) });
      expect(started).not.toContain(kept.verifier);

      const back = await atGoogle(started, { profile });
      expect(passOf(back).home).toBe(HOME);
      const home = load(back);
      expect(tab.location.href).toBe(HOME);
      expect(home.account.get().customer).toBeUndefined();
      await waitFor(() => {
        expect(visited.at(-1)).toBe(SIGN_IN);
        return Promise.resolve();
      });
      expect(tab.sessionStorage.getItem(KEPT)).toBeNull();
      const token = tab.localStorage.getItem(SESSION);
      expectDefined(token);
      expect(visited.join(" ")).not.toContain(token);

      const page = load();
      await settled(page);
      expect(page.account.get()).toMatchObject({
        customer: { email: profile.email, google: true, hasPassword: false },
      });
      expect(page.account.get().googleError).toBeUndefined();
      const { data: sessions } = await page.account.sessions();
      expect(sessions).toMatchObject([{ current: true, via: "google" }]);

      const unlinked = await page.account.unlinkGoogle();
      expect(unlinked.data).toMatchObject({ google: false });
      expect(page.account.get().customer).toMatchObject({ google: false });
      expect((await page.account.refresh())?.email).toBe(profile.email);
    },
  );

  test.serial(
    "an address Google does not manage is asked the emailed code on the page left, and that code signs in",
    async () => {
      const email = customerEmail();
      const { load, started, tab, visited } = await leaveForGoogle();
      const home = load(await atGoogle(started, { profile: gmail({ email }) }));
      await waitFor(() => {
        expect(visited.at(-1)).toBe(SIGN_IN);
        return Promise.resolve();
      });
      expect(home.account.get().customer).toBeUndefined();
      expect(tab.localStorage.getItem(SESSION)).toBeNull();

      const page = load();
      await settled(page);
      const { customer, googleError } = page.account.get();
      expect(customer).toBeNull();
      expect(googleError).toMatchObject({
        code: "EMAIL_CODE_REQUIRED",
        email,
      });
      expect(messageOf(googleError, "fr")).toBe(
        "Pour relier Google à cette adresse, saisissez le code que nous venons de vous envoyer par e-mail.",
      );
      expect(tab.sessionStorage.getItem(KEPT)).toBeNull();

      const entered = await page.account.signIn({
        email,
        code: codeSentTo(email).value,
      });
      expect(entered.error).toBeNull();
      expect(page.account.get()).toMatchObject({
        customer: { email, google: true },
      });
      expect(page.account.get().googleError).toBeUndefined();
    },
  );

  test.serial(
    "a sign-in started on the home page ends there, and one given up at Google says so",
    async () => {
      const profile = gmail();
      const first = await leaveForGoogle(HOME);
      const signedIn = first.load(await atGoogle(first.started, { profile }));
      await settled(signedIn);
      expect(signedIn.account.get().customer?.email).toBe(profile.email);
      expect(first.visited).toEqual([first.started]);
      expect(first.tab.location.href).toBe(HOME);

      const second = await leaveForGoogle(HOME);
      const refused = second.load(
        await atGoogle(second.started, { error: "access_denied" }),
      );
      await settled(refused);
      expect(refused.account.get()).toMatchObject({
        customer: null,
        googleError: { code: "GOOGLE_SIGN_IN_CANCELLED" },
      });
      expect(second.tab.location.href).toBe(HOME);
    },
  );

  test.serial(
    "a return this tab did not start is ignored, and its code leaves the address bar",
    async () => {
      const elsewhere = await leaveForGoogle();
      const back = await atGoogle(elsewhere.started, { profile: gmail() });
      const { load, tab, visited } = openTab(HOME);
      sent.length = 0;
      const page = load(back);
      expect(tab.location.href).toBe(HOME);
      await settled(page);
      expect(page.account.get()).toEqual({ customer: null });
      expect(sent).toEqual([]);
      expect(visited).toEqual([]);
      expect(tab.localStorage.getItem(SESSION)).toBeNull();
    },
  );

  test.serial(
    "a browser that keeps nothing for the tab never leaves for Google",
    async () => {
      const { load, tab, visited } = openTab(SIGN_IN);
      Object.assign(tab, { sessionStorage: refusing });
      const page = load();
      sent.length = 0;
      const { data, error } = await page.account.signInWithGoogle();
      expect(data).toBeNull();
      expect(error).toMatchObject({ code: "GOOGLE_UNAVAILABLE" });
      expect(messageOf(error ?? undefined, "en")).toBe(
        "Signing in with Google is unavailable. Sign in with a code sent by email.",
      );
      expect(sent.filter((call) => call.includes("google"))).toEqual([]);
      expect(visited).toEqual([]);
    },
  );
});
