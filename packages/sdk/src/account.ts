import { inBrowser } from "./cart";
import type { Answer, Body, Client, Data, Problem } from "./client";
import type { Locale } from "./contract.gen";
import type { Observable } from "./observable";
import { observable } from "./observable";

export type Customer = Data<"account">;
export type CodePurpose = NonNullable<Body<"accountCode">["purpose"]>;

export interface SessionStore {
  get: () => string | null;
  set: (token: string | null) => void;
}

export type SessionOption = "local" | "memory" | SessionStore;

export interface AccountState {
  customer: Customer | null | undefined;
  googleError?: Problem<"accountSession">;
}

export interface Credentials {
  email: string;
}

export interface Account extends Observable<AccountState> {
  addresses: Client["addresses"];
  delete: (code: string) => Promise<Answer<"accountDeletion">>;
  export: Client["account"]["export"];
  orders: Client["account"]["orders"];
  refresh: () => Promise<Customer | null>;
  resetPassword: (
    typed: Credentials & { code: string; password: string },
  ) => Promise<Answer<"accountSession">>;
  revokeSession: (id: string) => Promise<Answer<"accountSessionClosed">>;
  sendCode: (
    email: string,
    purpose?: CodePurpose,
    locale?: Locale,
  ) => Promise<Answer<"accountCode">>;
  sessions: Client["account"]["sessions"];
  signIn: (
    typed: Credentials & ({ password: string } | { code: string }),
  ) => Promise<Answer<"accountSession">>;
  signInWithGoogle: (options?: {
    locale?: Locale;
  }) => Promise<Answer<"accountGoogle">>;
  signOut: () => Promise<void>;
  signUp: (
    typed: Credentials & { code: string; name: string; password: string },
  ) => Promise<Answer<"accountSession">>;
  start: () => () => void;
  unlinkGoogle: () => Promise<Answer<"accountGoogleUnlinked">>;
  update: Client["account"]["update"];
}

const SPACES = /\s/gu;
const PLUS = /\+/gu;
const SLASH = /\//gu;
const PADDING = /[=]+$/u;
const GOOGLE_RETURN = "#rechop_google=";
const SECRET_BYTES = 32;
const NO_TAB: Problem<"accountGoogle"> = {
  type: undefined,
  status: 422,
  code: "GOOGLE_UNAVAILABLE",
  title: "Google sign-in unavailable",
  detail:
    "This browser keeps nothing for the tab (sessionStorage), so Google could not bring the customer back signed in: offer the code by email.",
};
const NO_CODE = "00000000-0000-7000-8000-000000000000";
const SIGNED_OUT: AccountState = Object.freeze({ customer: null });
export const UNKNOWN_ACCOUNT: AccountState = Object.freeze({
  customer: undefined,
});

const storageOf = (kind: "localStorage" | "sessionStorage") => {
  try {
    return inBrowser() ? window[kind] : undefined;
  } catch {
    return null;
  }
};

const unlessStorageRefuses = (write: () => void) => {
  try {
    write();
    return true;
  } catch {
    return false;
  }
};

const forgetful = new WeakMap<SessionStore, () => boolean>();

const outlivesPage = (store: SessionStore) => !forgetful.get(store)?.();

const memoryStore = (): SessionStore => {
  let token: string | null = null;
  return {
    get: () => token,
    set: (next) => {
      token = next;
    },
  };
};

const localStore = (key: string): SessionStore => {
  const fallback = memoryStore();
  let refused = false;
  const store: SessionStore = {
    get: () => {
      try {
        const storage = storageOf("localStorage");
        return storage && !refused ? storage.getItem(key) : fallback.get();
      } catch {
        return fallback.get();
      }
    },
    set: (token) => {
      fallback.set(token);
      refused = !unlessStorageRefuses(() => {
        const storage = storageOf("localStorage");
        if (token) {
          storage?.setItem(key, token);
        } else {
          storage?.removeItem(key);
        }
      });
    },
  };
  forgetful.set(store, () => refused || !storageOf("localStorage"));
  return store;
};

export const sessionKey = (storeId: string) => `rechop:${storeId}:session`;

export const sessionStoreOf = (
  storeId: string,
  option: SessionOption = "local",
): SessionStore => {
  if (option === "memory") {
    const store = memoryStore();
    forgetful.set(store, () => true);
    return store;
  }
  return option === "local" ? localStore(sessionKey(storeId)) : option;
};

const codeIds = (storeId: string) => {
  const key = `rechop:${storeId}:codes`;
  let ids: Record<string, string> = {};
  try {
    ids = JSON.parse(storageOf("sessionStorage")?.getItem(key) ?? "{}");
  } catch {
    ids = {};
  }
  const named = (email: string, purpose: CodePurpose) =>
    `${purpose}:${email.trim().toLowerCase()}`;
  return {
    of: (email: string, purpose: CodePurpose, value: string) => ({
      id: ids[named(email, purpose)] ?? NO_CODE,
      value: value.replace(SPACES, ""),
    }),
    keep: (email: string, purpose: CodePurpose, id: string) => {
      ids = { ...ids, [named(email, purpose)]: id };
      unlessStorageRefuses(() =>
        storageOf("sessionStorage")?.setItem(key, JSON.stringify(ids)),
      );
    },
  };
};

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(PLUS, "-")
    .replace(SLASH, "_")
    .replace(PADDING, "");

const challengeOf = async (verifier: string) =>
  base64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );

interface GoogleTab {
  from?: string;
  refused?: Problem<"accountSession">;
  verifier?: string;
}

const googleTab = (storeId: string) => {
  const key = `rechop:${storeId}:google`;
  return {
    read: (): GoogleTab => {
      try {
        return JSON.parse(storageOf("sessionStorage")?.getItem(key) ?? "{}");
      } catch {
        return {};
      }
    },
    keep: (held: GoogleTab) => {
      const storage = storageOf("sessionStorage");
      return (
        Boolean(storage) &&
        unlessStorageRefuses(() => storage?.setItem(key, JSON.stringify(held)))
      );
    },
    clear: () => {
      unlessStorageRefuses(() => storageOf("sessionStorage")?.removeItem(key));
    },
  };
};

const parsed = (url: string, base: string) => {
  try {
    return new URL(url, base);
  } catch {
    return null;
  }
};

const leftPage = (from: string | undefined) => {
  const { href, origin } = window.location;
  const left = from ? parsed(from, href) : null;
  if (!left || left.origin !== origin || left.href === href) {
    return;
  }
  const { hash } = left;
  left.hash = "";
  return { href: `${left.href}${hash}`, loads: left.href !== href };
};

export type Lost = (
  problem: Problem | null,
  sentToken?: string | null,
) => boolean;

const sessions = new WeakMap<
  Account,
  { store: SessionStore; shown: () => string | null | undefined }
>();

export const tokenOf = (account: Account): string | null =>
  sessions.get(account)?.store.get() || null;

export const hasSession = (account: Account): boolean =>
  tokenOf(account) !== null;

export const hasChanged = (account: Account): boolean => {
  const held = sessions.get(account);
  const shown = held?.shown();
  return shown !== undefined && (held?.store.get() || null) !== shown;
};

export const tokenFor = (
  account: Account,
  customerId: string,
): string | undefined => {
  const held = sessions.get(account);
  const token = held?.store.get();
  if (!(held && token)) {
    return;
  }
  return token === held.shown() && account.get().customer?.id === customerId
    ? token
    : undefined;
};

export const createAccount = (
  client: Client,
  store: SessionStore,
): { account: Account; lost: Lost } => {
  const state = observable<AccountState>(UNKNOWN_ACCOUNT);
  const codes = codeIds(client.storeId);
  const tab = googleTab(client.storeId);
  let returning: Promise<void> | undefined;
  let leaving: Promise<Answer<"accountGoogle">> | undefined;
  let reading = 0;
  let leaves = 0;
  let shown: string | null | undefined;
  let seen: string | null = null;

  const leave = () => {
    reading += 1;
    shown = null;
    seen = null;
    store.set(null);
    state.set(SIGNED_OUT);
  };

  const emptied = () => {
    const held = store.get();
    if ((shown || seen) && !held) {
      leaves += 1;
      leave();
    }
    seen = held;
  };

  const lost: Lost = (problem, sent = store.get()) => {
    emptied();
    const refused =
      problem !== null &&
      "code" in problem &&
      problem.code === "SESSION_REQUIRED";
    if (refused && store.get() === sent) {
      leave();
    }
    return refused;
  };

  const tracked = async <Kept extends { error: Problem | null }>(
    call: () => Promise<Kept>,
    sent = store.get(),
  ) => {
    const answer = await call();
    lost(answer.error, sent);
    return { answer, mine: store.get() === sent, sent };
  };

  const kept = async <Kept extends { error: Problem | null }>(
    call: () => Promise<Kept>,
  ) => (await tracked(call)).answer;

  const enter = async (body: Body<"accountSession">) => {
    emptied();
    const before = leaves;
    const answer = await client.account.signIn(body);
    emptied();
    if (answer.data && before === leaves) {
      reading += 1;
      shown = answer.data.token;
      store.set(answer.data.token);
      state.set({ customer: answer.data.customer, googleError: undefined });
    }
    return answer;
  };

  const refresh: Account["refresh"] = async () => {
    emptied();
    reading += 1;
    const mine = reading;
    const sent = store.get();
    if (!sent) {
      shown = null;
      state.set(SIGNED_OUT);
      return null;
    }
    if (sent !== shown && state.get().customer !== undefined) {
      state.set(UNKNOWN_ACCOUNT);
    }
    const { data, error } = await client.account.get();
    if (mine !== reading || store.get() !== sent) {
      return state.get().customer ?? null;
    }
    if (data) {
      shown = sent;
      state.set({ customer: data });
      return data;
    }
    lost(error, sent);
    return state.get().customer ?? null;
  };

  const changed = async <Kept extends { error: Problem | null }>(
    call: () => Promise<Kept>,
    held = store.get(),
  ) => {
    const before = reading;
    const { answer, mine, sent } = await tracked(call, held);
    return { answer, sent, alone: mine && reading === before, mine };
  };

  const show = async (
    customer: Customer,
    {
      alone,
      mine,
      sent,
    }: { alone: boolean; mine: boolean; sent: string | null },
  ) => {
    if (alone) {
      reading += 1;
      shown = sent;
      state.set({ customer });
    } else if (mine) {
      await refresh();
    }
  };

  const settleReturn = async (
    code: string,
    { from, verifier = "" }: GoogleTab,
  ) => {
    const { error } = await enter({ google: { code, verifier } });
    if (error && "codeId" in error) {
      codes.keep(error.email, "signIn", error.codeId);
    }
    const left = leftPage(from);
    const canLeave = error ? tab.keep({ refused: error }) : outlivesPage(store);
    if (left?.loads && canLeave) {
      window.location.replace(left.href);
      return;
    }
    tab.clear();
    if (left && !left.loads) {
      window.location.replace(left.href);
    }
    if (error) {
      state.set({ googleError: error });
      await refresh();
    }
  };

  const comeBack = async (code: string, held: GoogleTab) => {
    try {
      await settleReturn(code, held);
    } finally {
      returning = undefined;
    }
  };

  const fromGoogle = () => {
    if (!inBrowser()) {
      return;
    }
    const { hash, pathname, search } = window.location;
    const held = tab.read();
    if (!hash.startsWith(GOOGLE_RETURN)) {
      if (held.refused) {
        tab.clear();
        state.set({ googleError: held.refused });
      }
      return;
    }
    window.history.replaceState(
      window.history.state,
      "",
      `${pathname}${search}`,
    );
    if (!held.verifier) {
      return;
    }
    tab.clear();
    return comeBack(hash.slice(GOOGLE_RETURN.length), held);
  };

  const leaveForGoogle = async ({ locale }: { locale?: Locale } = {}) => {
    const verifier = inBrowser()
      ? base64url(crypto.getRandomValues(new Uint8Array(SECRET_BYTES)))
      : "";
    if (!(verifier && tab.keep({ verifier, from: window.location.href }))) {
      return { data: null, error: NO_TAB };
    }
    state.set({ googleError: undefined });
    const answer = await client.account.startGoogle(
      { challenge: await challengeOf(verifier) },
      locale ? { locale } : {},
    );
    if (answer.data) {
      window.location.assign(answer.data.url);
    } else {
      tab.clear();
    }
    return answer;
  };

  const account: Account = {
    get: state.get,
    subscribe: state.subscribe,
    refresh,
    sendCode: async (email, asked, locale) => {
      const purpose = asked ?? "signIn";
      const answer = await client.account.sendCode(
        { email, purpose },
        locale ? { locale } : {},
      );
      if (answer.data) {
        codes.keep(email, purpose, answer.data.id);
      }
      return answer;
    },
    signIn: ({ email, ...typed }) =>
      enter(
        "password" in typed
          ? { email, password: typed.password }
          : { email, code: codes.of(email, "signIn", typed.code) },
      ),
    signInWithGoogle: async (options) => {
      leaving ??= leaveForGoogle(options);
      try {
        return await leaving;
      } finally {
        leaving = undefined;
      }
    },
    unlinkGoogle: async () => {
      const { answer, ...asked } = await changed(() =>
        client.account.unlinkGoogle(),
      );
      if (answer.data) {
        await show(answer.data, asked);
      }
      return answer;
    },
    signUp: ({ code, email, name, password }) =>
      enter({ email, code: codes.of(email, "password", code), password, name }),
    resetPassword: ({ code, email, password }) =>
      enter({ email, code: codes.of(email, "password", code), password }),
    signOut: async () => {
      leaves += 1;
      const sent = store.get();
      leave();
      if (sent) {
        await client.account.closeSession("current", sent);
      }
    },
    update: async (body, held = store.get()) => {
      const { answer, ...asked } = await changed(
        () => client.account.update(body, held),
        held,
      );
      if (answer.data) {
        await show(answer.data, asked);
      }
      return answer;
    },
    orders: (query) => kept(() => client.account.orders(query)),
    sessions: () => kept(() => client.account.sessions()),
    revokeSession: async (id) => {
      const { answer, mine } = await tracked(() =>
        client.account.closeSession(id),
      );
      if (answer.data?.current && mine) {
        leave();
      }
      return answer;
    },
    export: () => kept(() => client.account.export()),
    delete: async (code) => {
      const email = state.get().customer?.email ?? "";
      const { answer, mine } = await tracked(() =>
        client.account.delete({ code: codes.of(email, "deletion", code) }),
      );
      if (answer.data && mine) {
        leave();
      }
      return answer;
    },
    addresses: {
      suggest: (body) => kept(() => client.addresses.suggest(body)),
      read: (body) => kept(() => client.addresses.read(body)),
    },
    start: () => {
      returning ??= fromGoogle();
      if (!returning) {
        refresh();
      }
      if (!inBrowser()) {
        return () => undefined;
      }
      const followed = sessionKey(client.storeId);
      const follow = (event: StorageEvent) => {
        if (event.key === followed || event.key === null) {
          refresh();
        }
      };
      window.addEventListener("storage", follow);
      return () => window.removeEventListener("storage", follow);
    },
  };
  sessions.set(account, { store, shown: () => shown });
  return { account, lost };
};
