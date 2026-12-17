import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { organizationRouter } = await import(
  "@rechop/server/modules/organizations"
);
const { accountRouter, userRouter } = await import(
  "@rechop/server/modules/users"
);
const { localeRouter } = await import("@rechop/server/modules/locales");
const { auth } = await import("@rechop/server/plugins/auth.plugin");
const { env } = await import("@rechop/server/lib/env");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const { createSession, mockStripe } = await import(
  "../utils/helper"
);
const { and, eq, ne } = await import("drizzle-orm");
const { generateRandomString, makeSignature } = await import(
  "better-auth/crypto"
);
const { apikeyTable, sessionTable, userTable } = await import(
  "../../drizzle/schema"
);

await mockStripe();

const DAY_MS = 24 * 60 * 60 * 1000;
const LIST_FIELDS = "canManage,keys,organization";
const KEY_FIELDS =
  "createdAt,createdBy,expiresAt,id,lastRequest,name,scopes,start";
const SESSION_FIELDS = "id,ipAddress,updatedAt,userAgent";

type Scope = "mcp:read" | "mcp:write";
type Bucket = "keys" | "access" | "account" | "rate";
type Owner = "A" | "B";
type SessionTarget = "session2" | "session3";
type SessionActor = "ownerA" | "ownerB";

type Act =
  | { op: "createKeys" }
  | { op: "keyAccess" }
  | { op: "isolation" }
  | { op: "expireDisable" }
  | { op: "deleteWriteRace" }
  | { op: "rollDeleteRace" }
  | { op: "revokeCrossRace" }
  | { op: "revokeSameRace" }
  | { op: "finalChecks" };

interface Reply {
  op: string;
}

interface StoredKey {
  creatorId: string;
  creatorName: string;
  expiresAtMs: number;
  id: string;
  name: string;
  owner: Owner;
  scopes: Scope[];
  secret: string;
}

interface SessionEvent {
  actor: SessionActor;
  code: string;
  dataId: string;
  immediateProbeStatus: number;
  status: number;
  target: SessionTarget;
}

interface DeleteOutcome {
  code: string;
  dataId: string;
  immediateProbeStatus: number;
  status: number;
}

interface RollOutcome {
  code: string;
  dataId: string;
  keyChanged: boolean;
  keyPrefixOk: boolean;
  shapeOk: boolean;
  status: number;
}

interface Progress {
  createKeys: number;
  deleteWriteRace: number;
  expireDisable: number;
  finalChecks: number;
  isolation: number;
  keyAccess: number;
  revokeCrossRace: number;
  revokeSameRace: number;
  rollDeleteRace: number;
}

interface OwnerActor {
  cookie: string;
  cookies: string[];
  email: string;
  name: string;
  organizationId: string;
  sessionIds: string[];
  userId: string;
}

type KeyLabel = "read" | "write" | "foreign" | "expiring";

interface Trial {
  customer: { cookie: string; userId: string };
  deletedKeyIds: Set<string>;
  deleteOutcomes: Partial<Record<KeyLabel, DeleteOutcome[]>>;
  failures: Record<Bucket, string[]>;
  ipSeq: number;
  keys: Partial<Record<KeyLabel, StoredKey>>;
  keysById: Map<string, StoredKey>;
  noTwoFactor: { cookie: string; userId: string };
  openIndex: number;
  ownerA: OwnerActor;
  ownerB: OwnerActor;
  plainMember: {
    cookie: string;
    userId: string;
    organizationId: string;
  };
  progress: Progress;
  rollRace: { roll?: RollOutcome; delete?: DeleteOutcome };
  rollSecrets: { keyId: string; secret: string }[];
  sessionEvents: SessionEvent[];
  started: Set<string>;
  suffix: string;
}

interface KeyListLike {
  canManage: boolean;
  keys: Record<string, unknown>[];
  organization: { id: string; name: string };
}

interface SessionListLike {
  data?: unknown;
  status: number;
}

interface KeyListSnap {
  canManage: boolean;
  fieldsOk: boolean;
  ids: string[];
  leak: boolean;
  mismatches: string[];
  organizationId: string;
  status: number;
}

interface SessionSnap {
  count: number;
  fieldsOk: boolean;
  ids: string[];
  leaksToken: boolean;
  status: number;
}

const emptyProgress = (): Progress => ({
  createKeys: 0,
  keyAccess: 0,
  isolation: 0,
  expireDisable: 0,
  deleteWriteRace: 0,
  rollDeleteRace: 0,
  revokeCrossRace: 0,
  revokeSameRace: 0,
  finalChecks: 0,
});

const emptyFailures = (): Record<Bucket, string[]> => ({
  keys: [],
  access: [],
  account: [],
  rate: [],
});

const recordFailure = (
  trial: Trial,
  bucket: Bucket,
  name: string,
  detail: string,
) => {
  trial.failures[bucket].push(`${name}:${detail}`);
};

const errorValue = (error: unknown) =>
  ((error as { value?: Record<string, unknown> } | null | undefined)?.value ??
    {}) as Record<string, unknown>;

const errorCode = (error: unknown) => {
  const code = errorValue(error).code;
  return typeof code === "string" ? code : "";
};

const keyClient = (cookie: string) =>
  treaty(organizationRouter, { headers: { cookie } }).organization["api-keys"];

const accountSessions = (cookie: string) =>
  treaty(accountRouter, { headers: { cookie } }).account.sessions;

const usersWithCookie = (cookie: string) =>
  treaty(userRouter, { headers: { cookie } }).users;

const usersWithKey = (key: string) =>
  treaty(userRouter, { headers: { "x-api-key": key } }).users;

let openCounter = 0;

const lettersOf = (value: number) => {
  let n = value;
  let letters = "";
  do {
    letters = String.fromCharCode(97 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
};

const suffixOf = (seed: bigint) => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  let rest = seed < 0n ? -seed : seed;
  let suffix = "";
  for (let index = 0; index < 10; index += 1) {
    suffix += alphabet[Number(rest % 26n)];
    rest /= 26n;
  }
  return suffix;
};

const nextAuthIp = (trial: Trial) => {
  trial.ipSeq += 1;
  const index = trial.openIndex;
  const seq = trial.ipSeq;
  return `172.${(index % 250) + 1}.${(seq % 250) + 1}.${(Math.floor(seq / 250) % 250) + 1}`;
};

const authHttp = (
  path: string,
  init: { method?: string; cookie?: string; body?: unknown },
  ip: string,
) => {
  const headers: Record<string, string> = {
    origin: env.BETTER_AUTH_URL,
    "x-forwarded-for": ip,
  };
  if (init.cookie) {
    headers.cookie = init.cookie;
  }
  if (init.body !== undefined) {
    headers["content-type"] = "application/json";
  }
  return auth.handler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: init.method ?? "GET",
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
};

const userRow = async (userId: string) => {
  const [row] = await testDb.db
    .select({ email: userTable.email, name: userTable.name })
    .from(userTable)
    .where(eq(userTable.id, userId));
  if (!row) {
    throw new Error(`missing user ${userId}`);
  }
  return row;
};

const createActor = async (): Promise<OwnerActor> => {
  const base = await createSession(testDb, "member", {
    organization: "own",
  });
  if (!base.organizationId) {
    throw new Error("owner needs an organization");
  }
  const row = await userRow(base.userId);
  const first = await auth.api.getSession({
    headers: new Headers({ cookie: base.cookie }),
  });
  if (!first) {
    throw new Error("missing base session");
  }
  return {
    cookie: base.cookie,
    organizationId: base.organizationId,
    userId: base.userId,
    email: row.email,
    name: row.name,
    cookies: [base.cookie],
    sessionIds: [first.session.id],
  };
};

const createPlainMember = async (organizationId: string) => {
  const base = await createSession(testDb, "customer", {
    twoFactor: true,
  });
  await auth.api.addMember({
    body: { userId: base.userId, organizationId, role: "member" },
  });
  await auth.api.setActiveOrganization({
    body: { organizationId },
    headers: new Headers({ cookie: base.cookie }),
  });
  return { cookie: base.cookie, userId: base.userId, organizationId };
};

const createReady = async () => {
  await mockStripe();
  const ownerA = await createActor();
  const ownerB = await createActor();
  const plainMember = await createPlainMember(ownerA.organizationId);
  const customer = await createSession(testDb, "customer");
  const noTwoFactor = await createSession(testDb, "member", {
    twoFactor: false,
  });
  const ctx = await auth.$context;
  const secret = ctx.secret;
  return {
    ownerA,
    ownerB,
    plainMember,
    customer,
    noTwoFactor,
    secret,
    sessionCookieName: ctx.authCookies.sessionToken.name,
  };
};

let readyPromise: ReturnType<typeof createReady> | undefined;
const ensureReady = () => {
  readyPromise ??= createReady();
  return readyPromise;
};

type Ready = Awaited<ReturnType<typeof createReady>>;

const createSignedSession = async (
  base: Ready,
  userId: string,
  organizationId: string,
) => {
  const id = crypto.randomUUID();
  const token = generateRandomString(32);
  const now = new Date();
  await testDb.db.insert(sessionTable).values({
    id,
    userId,
    token,
    expiresAt: new Date(now.getTime() + 7 * DAY_MS),
    activeOrganizationId: organizationId,
    createdAt: now,
    updatedAt: now,
  });
  const signature = await makeSignature(token, base.secret);
  return {
    cookie: `${base.sessionCookieName}=${encodeURIComponent(`${token}.${signature}`)}`,
    id,
  };
};

const openTrial = async (base: Ready, seed: bigint): Promise<Trial> => {
  const openIndex = openCounter;
  openCounter += 1;
  const suffix = `${suffixOf(seed)}${lettersOf(openIndex)}`;
  const ownerA = base.ownerA;
  const ownerB = base.ownerB;
  await Promise.all([
    testDb.db
      .delete(apikeyTable)
      .where(eq(apikeyTable.referenceId, ownerA.organizationId)),
    testDb.db
      .delete(apikeyTable)
      .where(eq(apikeyTable.referenceId, ownerB.organizationId)),
    testDb.db
      .delete(sessionTable)
      .where(
        and(
          eq(sessionTable.userId, ownerA.userId),
          ne(sessionTable.id, ownerA.sessionIds[0] ?? ""),
        ),
      ),
  ]);
  const [session2, session3] = await Promise.all([
    createSignedSession(base, ownerA.userId, ownerA.organizationId),
    createSignedSession(base, ownerA.userId, ownerA.organizationId),
  ]);
  const ownerAWithSessions: OwnerActor = {
    ...ownerA,
    cookies: [
      ownerA.cookies[0] ?? ownerA.cookie,
      session2.cookie,
      session3.cookie,
    ],
    sessionIds: [ownerA.sessionIds[0] ?? "", session2.id, session3.id],
  };
  return {
    openIndex,
    suffix,
    ownerA: ownerAWithSessions,
    ownerB,
    plainMember: base.plainMember,
    customer: { cookie: base.customer.cookie, userId: base.customer.userId },
    noTwoFactor: {
      cookie: base.noTwoFactor.cookie,
      userId: base.noTwoFactor.userId,
    },
    keys: {},
    keysById: new Map<string, StoredKey>(),
    deletedKeyIds: new Set<string>(),
    rollSecrets: [],
    rollRace: {},
    deleteOutcomes: {},
    sessionEvents: [],
    failures: emptyFailures(),
    ipSeq: 0,
    progress: emptyProgress(),
    started: new Set<string>(),
  };
};

const expectedScopes = (scopes: Scope[]): Scope[] =>
  scopes.includes("mcp:write") ? ["mcp:read", "mcp:write"] : ["mcp:read"];

const actorOf = (trial: Trial, owner: Owner) =>
  owner === "A" ? trial.ownerA : trial.ownerB;

const createKeysAction = async (trial: Trial) => {
  const specs: {
    owner: Owner;
    label: KeyLabel;
    name: string;
    scopes: Scope[];
    expiresInDays: number;
  }[] = [
    {
      owner: "A",
      label: "read",
      name: `read-${trial.suffix}`,
      scopes: ["mcp:read"],
      expiresInDays: 7,
    },
    {
      owner: "A",
      label: "write",
      name: `write-${trial.suffix}`,
      scopes: ["mcp:write"],
      expiresInDays: 30,
    },
    {
      owner: "B",
      label: "foreign",
      name: `foreign-${trial.suffix}`,
      scopes: ["mcp:read"],
      expiresInDays: 30,
    },
    {
      owner: "A",
      label: "expiring",
      name: `expiring-${trial.suffix}`,
      scopes: ["mcp:read"],
      expiresInDays: 1,
    },
  ];
  const started = Date.now();
  const results = await Promise.all(
    specs.map(async (spec) => {
      const actor = actorOf(trial, spec.owner);
      const res = await keyClient(actor.cookie).post({
        name: spec.name,
        scopes: spec.scopes,
        expiresInDays: spec.expiresInDays,
      });
      return { spec, res, actor };
    }),
  );
  const ended = Date.now();
  for (const { spec, res, actor } of results) {
    const { data, error, status } = res;
    if (status !== 200 || !data) {
      recordFailure(
        trial,
        "keys",
        `create-${spec.label}`,
        `${status} ${errorCode(error)}`,
      );
      continue;
    }
    const fields = Object.keys(data).sort().join(",");
    if (fields !== "expiresAt,id,key,scopes") {
      recordFailure(trial, "keys", `create-fields-${spec.label}`, fields);
    }
    if (typeof data.key !== "string" || !data.key.startsWith("sw_")) {
      recordFailure(trial, "keys", `create-prefix-${spec.label}`, data.key);
    }
    const expiresAtMs = new Date(
      data.expiresAt as unknown as string | Date,
    ).getTime();
    const windowStart = started + spec.expiresInDays * DAY_MS;
    const windowEnd = ended + spec.expiresInDays * DAY_MS;
    if (!(expiresAtMs >= windowStart && expiresAtMs <= windowEnd)) {
      recordFailure(
        trial,
        "keys",
        `create-expiry-${spec.label}`,
        `${expiresAtMs} not in [${windowStart},${windowEnd}]`,
      );
    }
    const granted = [...data.scopes].sort().join(",");
    if (granted !== expectedScopes(spec.scopes).join(",")) {
      recordFailure(trial, "keys", `create-scopes-${spec.label}`, granted);
    }
    const stored: StoredKey = {
      id: data.id,
      secret: data.key,
      scopes: [...data.scopes],
      name: spec.name,
      expiresAtMs,
      owner: spec.owner,
      creatorId: actor.userId,
      creatorName: actor.name,
    };
    trial.keys[spec.label] = stored;
    trial.keysById.set(stored.id, stored);
  }
  const ids = Object.values(trial.keys).map((key) => key.id);
  if (new Set(ids).size !== ids.length) {
    recordFailure(
      trial,
      "keys",
      "concurrent-create-unique-ids",
      ids.join(","),
    );
  }
};

const keyAccessAction = async (trial: Trial) => {
  const read = trial.keys.read;
  const write = trial.keys.write;
  if (!(read && write)) {
    recordFailure(trial, "access", "missing-keys", "read/write not created");
    return;
  }
  const readBody = {
    name: `via-key-${trial.suffix}`,
    scopes: ["mcp:read"] as Scope[],
    expiresInDays: 1,
  };
  const [
    readUsers,
    writeUsers,
    readLocale,
    writeLocale,
    readAccount,
    readKeysGet,
    readKeysPost,
    readBad,
    authCreate,
    authList,
  ] = await Promise.all([
    usersWithKey(read.secret).get({ query: {} }),
    usersWithKey(write.secret).get({ query: {} }),
    treaty(localeRouter, { headers: { "x-api-key": read.secret } })
      .locales({ code: "fr" })
      .patch({ enabled: true }),
    treaty(localeRouter, { headers: { "x-api-key": write.secret } })
      .locales({ code: "fr" })
      .patch({ enabled: true }),
    treaty(accountRouter, { headers: { "x-api-key": read.secret } })
      .account.sessions.get(),
    treaty(organizationRouter, { headers: { "x-api-key": read.secret } })
      .organization["api-keys"].get(),
    treaty(organizationRouter, { headers: { "x-api-key": read.secret } })
      .organization["api-keys"].post(readBody),
    usersWithKey(`${read.secret}x`).get({ query: {} }),
    authHttp(
      "/api-key/create",
      {
        method: "POST",
        cookie: trial.ownerA.cookie,
        body: { name: `agent-${trial.suffix}` },
      },
      nextAuthIp(trial),
    ),
    authHttp(
      "/api-key/list",
      { method: "GET", cookie: trial.ownerA.cookie },
      nextAuthIp(trial),
    ),
  ]);
  if (readUsers.status !== 200) {
    recordFailure(trial, "access", "read-key-reads", String(readUsers.status));
  }
  if (writeUsers.status !== 200) {
    recordFailure(
      trial,
      "access",
      "write-key-reads",
      String(writeUsers.status),
    );
  }
  if (
    readLocale.status !== 403 ||
    errorCode(readLocale.error) !== "INSUFFICIENT_SCOPE"
  ) {
    recordFailure(
      trial,
      "access",
      "read-key-write-refused",
      `${readLocale.status} ${errorCode(readLocale.error)}`,
    );
  }
  if (writeLocale.status !== 200) {
    recordFailure(
      trial,
      "access",
      "write-key-write-allowed",
      `${writeLocale.status} ${errorCode(writeLocale.error)}`,
    );
  }
  if (readAccount.status !== 401) {
    recordFailure(
      trial,
      "access",
      "key-on-account-refused",
      String(readAccount.status),
    );
  }
  if (readKeysGet.status !== 401) {
    recordFailure(
      trial,
      "access",
      "key-on-key-list-refused",
      String(readKeysGet.status),
    );
  }
  if (readKeysPost.status !== 401) {
    recordFailure(
      trial,
      "access",
      "key-on-key-create-refused",
      String(readKeysPost.status),
    );
  }
  if (readBad.status !== 401) {
    recordFailure(
      trial,
      "access",
      "wrong-key-refused",
      String(readBad.status),
    );
  }
  if (authCreate.status !== 404) {
    recordFailure(
      trial,
      "access",
      "auth-key-create-closed",
      String(authCreate.status),
    );
  }
  if (authList.status !== 404) {
    recordFailure(
      trial,
      "access",
      "auth-key-list-closed",
      String(authList.status),
    );
  }
};

const isolationAction = async (trial: Trial) => {
  const read = trial.keys.read;
  const foreign = trial.keys.foreign;
  if (!(read && foreign)) {
    recordFailure(trial, "access", "missing-isolation-keys", "keys absent");
    return;
  }
  const expectedAIds = Object.values(trial.keys)
    .filter((key) => key.owner === "A")
    .map((key) => key.id)
    .sort();
  const ownerAKeys = keyClient(trial.ownerA.cookie);
  const ownerBKeys = keyClient(trial.ownerB.cookie);
  const [listB, rollB, deleteB, listA, readProbe] = await Promise.all([
    ownerBKeys.get(),
    ownerBKeys({ id: read.id }).roll.post(),
    ownerBKeys({ id: read.id }).delete(),
    ownerAKeys.get(),
    usersWithKey(read.secret).get({ query: {} }),
  ]);
  if (listB.status === 200) {
    const ids = (listB.data?.keys ?? []).map((key) => key.id).sort();
    if (
      listB.data?.organization.id !== trial.ownerB.organizationId ||
      JSON.stringify(ids) !== JSON.stringify([foreign.id])
    ) {
      recordFailure(
        trial,
        "access",
        "cross-list-b-content",
        JSON.stringify({ org: listB.data?.organization.id, ids }),
      );
    }
  } else {
    recordFailure(trial, "access", "cross-list-b", String(listB.status));
  }
  if (
    rollB.status !== 404 ||
    errorCode(rollB.error) !== "API_KEY_NOT_FOUND"
  ) {
    recordFailure(
      trial,
      "access",
      "cross-roll-refused",
      `${rollB.status} ${errorCode(rollB.error)}`,
    );
  }
  if (
    deleteB.status !== 404 ||
    errorCode(deleteB.error) !== "API_KEY_NOT_FOUND"
  ) {
    recordFailure(
      trial,
      "access",
      "cross-delete-refused",
      `${deleteB.status} ${errorCode(deleteB.error)}`,
    );
  }
  if (listA.status === 200) {
    const ids = (listA.data?.keys ?? []).map((key) => key.id).sort();
    if (
      listA.data?.organization.id !== trial.ownerA.organizationId ||
      JSON.stringify(ids) !== JSON.stringify(expectedAIds) ||
      ids.includes(foreign.id)
    ) {
      recordFailure(
        trial,
        "access",
        "cross-list-a-content",
        JSON.stringify({ org: listA.data?.organization.id, ids }),
      );
    }
  } else {
    recordFailure(trial, "access", "cross-list-a", String(listA.status));
  }
  if (readProbe.status !== 200) {
    recordFailure(
      trial,
      "access",
      "cross-protected-key-still-valid",
      String(readProbe.status),
    );
  }

  const unauthUsers = await usersWithCookie("").get({ query: {} });
  const unauthAccount = await treaty(accountRouter).account.sessions.get();
  const unauthKeys = await treaty(organizationRouter).organization[
    "api-keys"
  ].get();
  if (unauthUsers.status !== 401) {
    recordFailure(
      trial,
      "access",
      "unauth-users-refused",
      String(unauthUsers.status),
    );
  }
  if (unauthAccount.status !== 401) {
    recordFailure(
      trial,
      "access",
      "unauth-account-refused",
      String(unauthAccount.status),
    );
  }
  if (unauthKeys.status !== 401) {
    recordFailure(
      trial,
      "access",
      "unauth-keys-refused",
      String(unauthKeys.status),
    );
  }

  const customerKeysGet = await keyClient(trial.customer.cookie).get();
  const customerKeysPost = await keyClient(trial.customer.cookie).post({
    name: `customer-${trial.suffix}`,
    scopes: ["mcp:read"],
    expiresInDays: 1,
  });
  const customerUsers = await usersWithCookie(trial.customer.cookie).get({ query: {} });
  const customerAccount = await accountSessions(trial.customer.cookie).get();
  if (
    customerKeysGet.status !== 403 ||
    errorCode(customerKeysGet.error) !== "MEMBER_REQUIRED"
  ) {
    recordFailure(
      trial,
      "access",
      "customer-keys-get-refused",
      `${customerKeysGet.status} ${errorCode(customerKeysGet.error)}`,
    );
  }
  if (
    customerKeysPost.status !== 403 ||
    errorCode(customerKeysPost.error) !== "MEMBER_REQUIRED"
  ) {
    recordFailure(
      trial,
      "access",
      "customer-keys-post-refused",
      `${customerKeysPost.status} ${errorCode(customerKeysPost.error)}`,
    );
  }
  if (
    customerUsers.status !== 403 ||
    errorCode(customerUsers.error) !== "MEMBER_REQUIRED"
  ) {
    recordFailure(
      trial,
      "access",
      "customer-users-refused",
      `${customerUsers.status} ${errorCode(customerUsers.error)}`,
    );
  }
  if (customerAccount.status !== 200) {
    recordFailure(
      trial,
      "access",
      "customer-account-allowed",
      String(customerAccount.status),
    );
  }

  const noTwoUsers = await usersWithCookie(trial.noTwoFactor.cookie).get({ query: {} });
  const noTwoKeysGet = await keyClient(trial.noTwoFactor.cookie).get();
  const noTwoKeysPost = await keyClient(trial.noTwoFactor.cookie).post({
    name: `no2fa-${trial.suffix}`,
    scopes: ["mcp:read"],
    expiresInDays: 1,
  });
  if (
    noTwoUsers.status !== 403 ||
    errorCode(noTwoUsers.error) !== "TWO_FACTOR_SETUP_REQUIRED"
  ) {
    recordFailure(
      trial,
      "access",
      "no2fa-users-refused",
      `${noTwoUsers.status} ${errorCode(noTwoUsers.error)}`,
    );
  }
  if (
    noTwoKeysGet.status !== 403 ||
    errorCode(noTwoKeysGet.error) !== "TWO_FACTOR_SETUP_REQUIRED"
  ) {
    recordFailure(
      trial,
      "access",
      "no2fa-keys-get-refused",
      `${noTwoKeysGet.status} ${errorCode(noTwoKeysGet.error)}`,
    );
  }
  if (
    noTwoKeysPost.status !== 403 ||
    errorCode(noTwoKeysPost.error) !== "TWO_FACTOR_SETUP_REQUIRED"
  ) {
    recordFailure(
      trial,
      "access",
      "no2fa-keys-post-refused",
      `${noTwoKeysPost.status} ${errorCode(noTwoKeysPost.error)}`,
    );
  }

  const plainKeys = await keyClient(trial.plainMember.cookie).get();
  const plainPost = await keyClient(trial.plainMember.cookie).post({
    name: `plain-${trial.suffix}`,
    scopes: ["mcp:read"],
    expiresInDays: 1,
  });
  const plainRoll = await keyClient(trial.plainMember.cookie)({
    id: read.id,
  }).roll.post();
  const plainDelete = await keyClient(trial.plainMember.cookie)({
    id: read.id,
  }).delete();
  const plainUsers = await usersWithCookie(trial.plainMember.cookie).get({ query: {} });
  if (plainKeys.status !== 200 || !plainKeys.data) {
    recordFailure(
      trial,
      "access",
      "plain-member-list",
      `${plainKeys.status} ${errorCode(plainKeys.error)}`,
    );
  } else {
    const ids = plainKeys.data.keys.map((key) => key.id).sort();
    if (
      plainKeys.data.canManage ||
      plainKeys.data.organization.id !== trial.ownerA.organizationId ||
      JSON.stringify(ids) !== JSON.stringify(expectedAIds)
    ) {
      recordFailure(
        trial,
        "access",
        "plain-member-list-content",
        JSON.stringify({
          canManage: plainKeys.data.canManage,
          org: plainKeys.data.organization.id,
          ids,
        }),
      );
    }
  }
  for (const [label, result] of [
    ["plain-member-create", plainPost],
    ["plain-member-roll", plainRoll],
    ["plain-member-delete", plainDelete],
  ] as const) {
    if (
      result.status !== 403 ||
      errorCode(result.error) !== "API_KEY_ROLE_REQUIRED"
    ) {
      recordFailure(
        trial,
        "access",
        label,
        `${result.status} ${errorCode(result.error)}`,
      );
    }
  }
  if (plainUsers.status !== 200) {
    recordFailure(
      trial,
      "access",
      "plain-member-users",
      String(plainUsers.status),
    );
  }

  const [ownerAList, ownerBList, ownerAOwn, ownerBReadsA, ownerAReadsB] =
    await Promise.all([
      usersWithCookie(trial.ownerA.cookie).get({ query: {} }),
      usersWithCookie(trial.ownerB.cookie).get({ query: {} }),
      usersWithCookie(trial.ownerA.cookie)({
        id: trial.ownerA.userId,
      }).get(),
      usersWithCookie(trial.ownerB.cookie)({
        id: trial.ownerA.userId,
      }).get(),
      usersWithCookie(trial.ownerA.cookie)({
        id: trial.ownerB.userId,
      }).get(),
    ]);
  if (ownerAList.status !== 200 || !ownerAList.data) {
    recordFailure(
      trial,
      "access",
      "owner-a-users-list",
      String(ownerAList.status),
    );
  } else {
    const ids = ownerAList.data.map((user) => user.id);
    if (
      !(ids.includes(trial.ownerA.userId) &&
      ids.includes(trial.plainMember.userId) ) ||
      ids.includes(trial.ownerB.userId)
    ) {
      recordFailure(
        trial,
        "access",
        "owner-a-users-isolated",
        ids.join(","),
      );
    }
  }
  if (ownerBList.status !== 200 || !ownerBList.data) {
    recordFailure(
      trial,
      "access",
      "owner-b-users-list",
      String(ownerBList.status),
    );
  } else {
    const ids = ownerBList.data.map((user) => user.id);
    if (
      !ids.includes(trial.ownerB.userId) ||
      ids.includes(trial.ownerA.userId) ||
      ids.includes(trial.plainMember.userId)
    ) {
      recordFailure(
        trial,
        "access",
        "owner-b-users-isolated",
        ids.join(","),
      );
    }
  }
  if (ownerAOwn.status !== 200) {
    recordFailure(
      trial,
      "access",
      "owner-a-self-user",
      String(ownerAOwn.status),
    );
  }
  if (
    ownerBReadsA.status !== 404 ||
    errorCode(ownerBReadsA.error) !== "USER_NOT_FOUND"
  ) {
    recordFailure(
      trial,
      "access",
      "cross-user-read-refused-b",
      `${ownerBReadsA.status} ${errorCode(ownerBReadsA.error)}`,
    );
  }
  if (
    ownerAReadsB.status !== 404 ||
    errorCode(ownerAReadsB.error) !== "USER_NOT_FOUND"
  ) {
    recordFailure(
      trial,
      "access",
      "cross-user-read-refused-a",
      `${ownerAReadsB.status} ${errorCode(ownerAReadsB.error)}`,
    );
  }
};

const expireDisableAction = async (trial: Trial) => {
  const key = trial.keys.expiring;
  if (!key) {
    recordFailure(trial, "keys", "missing-expiring-key", "not created");
    return;
  }
  const [disabled] = await testDb.db
    .update(apikeyTable)
    .set({ enabled: false, expiresAt: new Date(Date.now() + DAY_MS) })
    .where(eq(apikeyTable.id, key.id))
    .returning({ id: apikeyTable.id });
  if (!disabled) {
    recordFailure(trial, "keys", "disable-row-update", key.id);
    return;
  }
  const disabledProbe = await usersWithKey(key.secret).get({ query: {} });
  if (disabledProbe.status !== 401) {
    recordFailure(
      trial,
      "keys",
      "disabled-key-refused",
      String(disabledProbe.status),
    );
  }
  const [expired] = await testDb.db
    .update(apikeyTable)
    .set({ enabled: true, expiresAt: new Date(Date.now() - 60_000) })
    .where(eq(apikeyTable.id, key.id))
    .returning({ id: apikeyTable.id });
  if (!expired) {
    recordFailure(trial, "keys", "expire-row-update", key.id);
    return;
  }
  const expiredProbe = await usersWithKey(key.secret).get({ query: {} });
  if (expiredProbe.status !== 401) {
    recordFailure(
      trial,
      "keys",
      "expired-key-refused",
      String(expiredProbe.status),
    );
  }
  trial.deletedKeyIds.add(key.id);
  const expiredRoll = await keyClient(trial.ownerA.cookie)({
    id: key.id,
  }).roll.post();
  if (
    expiredRoll.status !== 404 ||
    errorCode(expiredRoll.error) !== "API_KEY_NOT_FOUND"
  ) {
    recordFailure(
      trial,
      "keys",
      "expired-key-roll-refused",
      `${expiredRoll.status} ${errorCode(expiredRoll.error)}`,
    );
  }
  const deleted = await keyClient(trial.ownerA.cookie)({
    id: key.id,
  }).delete();
  if (deleted.status === 200) {
    if (deleted.data?.id !== key.id) {
      recordFailure(
        trial,
        "keys",
        "expired-delete-data",
        JSON.stringify(deleted.data),
      );
    }
  } else if (
    deleted.status !== 404 ||
    errorCode(deleted.error) !== "API_KEY_NOT_FOUND"
  ) {
    recordFailure(
      trial,
      "keys",
      "expired-delete-outcome",
      `${deleted.status} ${errorCode(deleted.error)}`,
    );
  }
  const afterDelete = await usersWithKey(key.secret).get({ query: {} });
  if (afterDelete.status !== 401) {
    recordFailure(
      trial,
      "keys",
      "expired-delete-immediate-probe",
      String(afterDelete.status),
    );
  }
};

const deleteKeyAction = async (
  trial: Trial,
  label: "read" | "write",
) => {
  const key = trial.keys[label];
  if (!key) {
    recordFailure(trial, "keys", `missing-delete-${label}`, "not created");
    return;
  }
  const res = await keyClient(trial.ownerA.cookie)({
    id: key.id,
  }).delete();
  const outcome: DeleteOutcome = {
    status: res.status,
    code: "",
    dataId: "",
    immediateProbeStatus: -1,
  };
  if (res.status === 200) {
    outcome.dataId = res.data?.id ?? "";
    if (res.data?.id !== key.id) {
      recordFailure(
        trial,
        "keys",
        `delete-data-${label}`,
        JSON.stringify(res.data),
      );
    }
    trial.deletedKeyIds.add(key.id);
    const probe = await usersWithKey(key.secret).get({ query: {} });
    outcome.immediateProbeStatus = probe.status;
    if (probe.status !== 401) {
      recordFailure(
        trial,
        "keys",
        `delete-immediate-${label}`,
        String(probe.status),
      );
    }
  } else {
    outcome.code = errorCode(res.error);
    if (res.status !== 404 || outcome.code !== "API_KEY_NOT_FOUND") {
      recordFailure(
        trial,
        "keys",
        `delete-outcome-${label}`,
        `${res.status} ${outcome.code}`,
      );
    }
  }
  if (label === "write") {
    trial.deleteOutcomes.write ??= [];
    trial.deleteOutcomes.write.push(outcome);
  } else {
    trial.rollRace.delete = outcome;
  }
};

const rollKeyAction = async (trial: Trial, label: "read") => {
  const key = trial.keys[label];
  if (!key) {
    recordFailure(trial, "keys", `missing-roll-${label}`, "not created");
    return;
  }
  const res = await keyClient(trial.ownerA.cookie)({
    id: key.id,
  }).roll.post();
  const outcome: RollOutcome = {
    status: res.status,
    code: "",
    dataId: "",
    keyPrefixOk: false,
    keyChanged: false,
    shapeOk: false,
  };
  if (res.status === 200 && res.data) {
    const fields = Object.keys(res.data).sort().join(",");
    outcome.shapeOk = fields === "id,key";
    outcome.dataId = res.data.id;
    outcome.keyPrefixOk =
      typeof res.data.key === "string" && res.data.key.startsWith("sw_");
    outcome.keyChanged = res.data.key !== key.secret;
    if (typeof res.data.key === "string") {
      trial.rollSecrets.push({ keyId: key.id, secret: res.data.key });
    }
    if (res.data.id !== key.id || !outcome.shapeOk) {
      recordFailure(
        trial,
        "keys",
        "roll-shape",
        JSON.stringify({ fields, id: res.data.id }),
      );
    }
  } else {
    outcome.code = errorCode(res.error);
    if (res.status !== 404 || outcome.code !== "API_KEY_NOT_FOUND") {
      recordFailure(
        trial,
        "keys",
        "roll-outcome",
        `${res.status} ${outcome.code}`,
      );
    }
  }
  trial.rollRace.roll = outcome;
};

const revokeSessionAction = async (
  trial: Trial,
  action: { actor: SessionActor; target: SessionTarget },
) => {
  const targetIndex = action.target === "session2" ? 1 : 2;
  const targetId = trial.ownerA.sessionIds[targetIndex];
  const targetCookie = trial.ownerA.cookies[targetIndex];
  if (!(targetId && targetCookie)) {
    recordFailure(
      trial,
      "account",
      "missing-session-fixture",
      action.target,
    );
    return;
  }
  const actorCookie =
    action.actor === "ownerA" ? trial.ownerA.cookie : trial.ownerB.cookie;
  const res = await accountSessions(actorCookie)({ id: targetId }).delete();
  const event: SessionEvent = {
    actor: action.actor,
    target: action.target,
    status: res.status,
    code: "",
    dataId: "",
    immediateProbeStatus: -1,
  };
  if (res.status === 200) {
    event.dataId = res.data?.id ?? "";
    if (res.data?.id !== targetId) {
      recordFailure(
        trial,
        "account",
        "revoke-data",
        JSON.stringify(res.data),
      );
    }
    const probe = await accountSessions(targetCookie).get();
    event.immediateProbeStatus = probe.status;
    if (probe.status !== 401) {
      recordFailure(
        trial,
        "account",
        "revoke-immediate-probe",
        `${action.target} ${probe.status}`,
      );
    }
  } else {
    event.code = errorCode(res.error);
    if (res.status !== 404 || event.code !== "SESSION_NOT_FOUND") {
      recordFailure(
        trial,
        "account",
        "revoke-outcome",
        `${action.actor}:${action.target} ${res.status} ${event.code}`,
      );
    }
  }
  trial.sessionEvents.push(event);
};

const deleteWriteRaceAction = async (trial: Trial) => {
  await Promise.all([
    deleteKeyAction(trial, "write"),
    deleteKeyAction(trial, "write"),
  ]);
};

const rollDeleteRaceAction = async (trial: Trial) => {
  await Promise.all([
    rollKeyAction(trial, "read"),
    deleteKeyAction(trial, "read"),
  ]);
};

const revokeCrossRaceAction = async (trial: Trial) => {
  await Promise.all([
    revokeSessionAction(trial, { actor: "ownerA", target: "session2" }),
    revokeSessionAction(trial, { actor: "ownerB", target: "session2" }),
  ]);
};

const revokeSameRaceAction = async (trial: Trial) => {
  await Promise.all([
    revokeSessionAction(trial, { actor: "ownerA", target: "session3" }),
    revokeSessionAction(trial, { actor: "ownerA", target: "session3" }),
  ]);
};

const finalChecksAction = async (trial: Trial) => {
  const foreign = trial.keys.foreign;
  if (foreign) {
    const before = await usersWithKey(foreign.secret).get({ query: {} });
    if (before.status !== 200 || !before.data) {
      recordFailure(
        trial,
        "access",
        "foreign-key-still-valid",
        String(before.status),
      );
    } else {
      const ids = before.data.map((user) => user.id);
      if (
        !ids.includes(trial.ownerB.userId) ||
        ids.includes(trial.ownerA.userId) ||
        ids.includes(trial.plainMember.userId)
      ) {
        recordFailure(
          trial,
          "access",
          "foreign-key-users-isolated",
          ids.join(","),
        );
      }
    }
    const deleted = await keyClient(trial.ownerB.cookie)({
      id: foreign.id,
    }).delete();
    if (deleted.status !== 200 || deleted.data?.id !== foreign.id) {
      recordFailure(
        trial,
        "keys",
        "foreign-delete-ok",
        `${deleted.status} ${errorCode(deleted.error)}`,
      );
    } else {
      trial.deletedKeyIds.add(foreign.id);
      const afterDelete = await usersWithKey(foreign.secret).get({
        query: {},
      });
      if (afterDelete.status !== 401) {
        recordFailure(
          trial,
          "keys",
          "foreign-delete-immediate-probe",
          String(afterDelete.status),
        );
      }
    }
  } else {
    recordFailure(trial, "keys", "missing-foreign-key", "not created");
  }
  const email = `not-an-email-${trial.suffix}`;
  const rateIp = nextAuthIp(trial);
  const attempt = () =>
    authHttp(
      "/sign-in/email",
      { method: "POST", body: { email, password: "x" } },
      rateIp,
    );
  const statuses = [
    (await attempt()).status,
    (await attempt()).status,
    (await attempt()).status,
    (await attempt()).status,
  ];
  const freshIp = nextAuthIp(trial);
  const fresh = await authHttp(
    "/sign-in/email",
    { method: "POST", body: { email, password: "x" } },
    freshIp,
  );
  for (const [index, status] of statuses.slice(0, 3).entries()) {
    if (status !== 400) {
      recordFailure(trial, "rate", `attempt-${index + 1}`, String(status));
    }
  }
  if (statuses[3] !== 429) {
    recordFailure(trial, "rate", "fourth-429", statuses.join(","));
  }
  if (fresh.status !== 400) {
    recordFailure(
      trial,
      "rate",
      "fresh-ip-not-limited",
      String(fresh.status),
    );
  }
};

const describeKeyList = (
  trial: Trial,
  status: number,
  data: KeyListLike | null | undefined,
  owner: Owner,
): KeyListSnap => {
  const items = data?.keys ?? [];
  const mismatches: string[] = [];
  const ids = items.map((item) => String(item.id ?? ""));
  let fieldsOk = true;
  let leak = false;
  const listJson = data ? JSON.stringify(data) : "";
  for (const key of Object.values(trial.keys)) {
    if (key.secret.length > 0 && listJson.includes(key.secret)) {
      leak = true;
    }
  }
  if (data) {
    if (Object.keys(data).sort().join(",") !== LIST_FIELDS) {
      fieldsOk = false;
    }
    for (const item of items) {
      if (Object.keys(item).sort().join(",") !== KEY_FIELDS) {
        fieldsOk = false;
      }
      if (Object.hasOwn(item, "key")) {
        leak = true;
      }
      const expected = trial.keysById.get(String(item.id ?? ""));
      if (!expected || expected.owner !== owner) {
        mismatches.push(`unknown:${String(item.id)}`);
        continue;
      }
      if (item.name !== expected.name) {
        mismatches.push(
          `name:${expected.name}:${String(item.name)}`,
        );
      }
      const scopes = Array.isArray(item.scopes)
        ? [...(item.scopes as string[])].sort().join(",")
        : "";
      if (scopes !== [...expected.scopes].sort().join(",")) {
        mismatches.push(`scopes:${expected.name}:${scopes}`);
      }
      const expiresAt = item.expiresAt;
      const expiresMs =
        expiresAt === null || expiresAt === undefined
          ? -1
          : new Date(expiresAt as string | Date).getTime();
      if (expiresMs !== expected.expiresAtMs) {
        mismatches.push(
          `expiresAt:${expected.name}:${expiresMs}:${expected.expiresAtMs}`,
        );
      }
      const creator = item.createdBy as
        | { id?: unknown; name?: unknown }
        | null;
      if (
        !creator ||
        creator.id !== expected.creatorId ||
        creator.name !== expected.creatorName
      ) {
        mismatches.push(
          `createdBy:${expected.name}:${JSON.stringify(creator)}`,
        );
      }
      if (item.start !== expected.secret.slice(0, 6)) {
        mismatches.push(
          `start:${expected.name}:${String(item.start)}`,
        );
      }
    }
  }
  return {
    status,
    organizationId: data?.organization.id ?? "",
    canManage: data?.canManage ?? false,
    ids: ids.sort(),
    fieldsOk,
    leak,
    mismatches,
  };
};

const sessionSnap = (
  res: SessionListLike,
  tokenParts: string[],
): SessionSnap => {
  const items = Array.isArray(res.data)
    ? (res.data as Record<string, unknown>[])
    : [];
  const fieldsOk = items.every(
    (item) => Object.keys(item).sort().join(",") === SESSION_FIELDS,
  );
  const json = JSON.stringify(res.data ?? null);
  const leaksToken = tokenParts.some(
    (token) => token.length > 0 && json.includes(token),
  );
  return {
    status: res.status,
    ids: items.map((item) => String(item.id ?? "")).sort(),
    count: items.length,
    fieldsOk,
    leaksToken,
  };
};

const observeTrial = async (trial: Trial) => {
  const ownerAKeys = keyClient(trial.ownerA.cookie);
  const ownerBKeys = keyClient(trial.ownerB.cookie);
  const [listA, listB, dbA, dbB] = await Promise.all([
    ownerAKeys.get(),
    ownerBKeys.get(),
    testDb.db
      .select({ id: apikeyTable.id })
      .from(apikeyTable)
      .where(eq(apikeyTable.referenceId, trial.ownerA.organizationId)),
    testDb.db
      .select({ id: apikeyTable.id })
      .from(apikeyTable)
      .where(eq(apikeyTable.referenceId, trial.ownerB.organizationId)),
  ]);
  const keysA = describeKeyList(
    trial,
    listA.status,
    listA.status === 200
      ? (listA.data as unknown as KeyListLike | null)
      : null,
    "A",
  );
  const keysB = describeKeyList(
    trial,
    listB.status,
    listB.status === 200
      ? (listB.data as unknown as KeyListLike | null)
      : null,
    "B",
  );
  const allCookies = [
    ...trial.ownerA.cookies,
    trial.ownerB.cookie,
    trial.plainMember.cookie,
    trial.customer.cookie,
    trial.noTwoFactor.cookie,
  ];
  const tokenParts = allCookies
    .flatMap((cookie) =>
      cookie
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const index = part.indexOf("=");
          return index >= 0 ? part.slice(index + 1) : part;
        }),
    )
    .filter((value) => value.length > 8);
  const [sessionsA, sessions2, sessions3, sessionsB] = await Promise.all([
    accountSessions(trial.ownerA.cookies[0] ?? "").get(),
    accountSessions(trial.ownerA.cookies[1] ?? "").get(),
    accountSessions(trial.ownerA.cookies[2] ?? "").get(),
    accountSessions(trial.ownerB.cookie).get(),
  ]);
  const probeTargets: {
    label: string;
    keyId: string;
    secret: string;
  }[] = [];
  for (const [label, key] of Object.entries(trial.keys)) {
    if (trial.deletedKeyIds.has(key.id)) {
      probeTargets.push({ label, keyId: key.id, secret: key.secret });
    }
  }
  for (const rolled of trial.rollSecrets) {
    if (trial.deletedKeyIds.has(rolled.keyId)) {
      probeTargets.push({
        label: `rolled:${rolled.keyId}`,
        keyId: rolled.keyId,
        secret: rolled.secret,
      });
    }
  }
  const revokedKeyProbes = await Promise.all(
    probeTargets.map(async (target) => {
      const res = await usersWithKey(target.secret).get({ query: {} });
      return {
        label: target.label,
        id: target.keyId,
        status: res.status,
      };
    }),
  );
  return {
    suffix: trial.suffix,
    failures: {
      keys: [...trial.failures.keys],
      access: [...trial.failures.access],
      account: [...trial.failures.account],
      rate: [...trial.failures.rate],
    },
    progress: { ...trial.progress },
    orgIds: {
      A: trial.ownerA.organizationId,
      B: trial.ownerB.organizationId,
    },
    keyIds: {
      read: trial.keys.read?.id ?? "",
      write: trial.keys.write?.id ?? "",
      foreign: trial.keys.foreign?.id ?? "",
      expiring: trial.keys.expiring?.id ?? "",
    },
    keys: { a: keysA, b: keysB },
    db: {
      keyIdsA: dbA.map((row) => row.id).sort(),
      keyIdsB: dbB.map((row) => row.id).sort(),
    },
    deleteWriteOutcomes: [...(trial.deleteOutcomes.write ?? [])],
    rollRace: {
      roll: trial.rollRace.roll ?? null,
      delete: trial.rollRace.delete ?? null,
    },
    sessions: {
      ownerA: sessionSnap(sessionsA, tokenParts),
      session2: sessionSnap(sessions2, tokenParts),
      session3: sessionSnap(sessions3, tokenParts),
      ownerB: sessionSnap(sessionsB, tokenParts),
      events: trial.sessionEvents.map((event) => ({ ...event })),
      initial: {
        sessionIds: [...trial.ownerA.sessionIds],
        ownerBIds: [...trial.ownerB.sessionIds],
      },
    },
    revokedKeyProbes,
  };
};

type SnapResult = Awaited<ReturnType<typeof observeTrial>>;

const world = host<Trial, Act, Reply, SnapResult>({
  open: async (ctx) => {
    installStubs();
    const base = await ensureReady();
    return await openTrial(base, ctx.seed);
  },
  act: async (trial, action) => {
    if (trial.started.has(action.op)) {
      return { op: action.op };
    }
    trial.started.add(action.op);
    switch (action.op) {
      case "createKeys": {
        await createKeysAction(trial);
        trial.progress.createKeys += 1;
        break;
      }
      case "keyAccess": {
        await keyAccessAction(trial);
        trial.progress.keyAccess += 1;
        break;
      }
      case "isolation": {
        await isolationAction(trial);
        trial.progress.isolation += 1;
        break;
      }
      case "expireDisable": {
        await expireDisableAction(trial);
        trial.progress.expireDisable += 1;
        break;
      }
      case "deleteWriteRace": {
        await deleteWriteRaceAction(trial);
        trial.progress.deleteWriteRace += 1;
        break;
      }
      case "rollDeleteRace": {
        await rollDeleteRaceAction(trial);
        trial.progress.rollDeleteRace += 1;
        break;
      }
      case "revokeCrossRace": {
        await revokeCrossRaceAction(trial);
        trial.progress.revokeCrossRace += 1;
        break;
      }
      case "revokeSameRace": {
        await revokeSameRaceAction(trial);
        trial.progress.revokeSameRace += 1;
        break;
      }
      case "finalChecks": {
        await finalChecksAction(trial);
        trial.progress.finalChecks += 1;
        break;
      }
    }
    return { op: action.op };
  },
  observe: observeTrial,
  close: () => undefined,
});

export default test<Act, {}, { world: typeof world }>({
  id: "auth-routes-races",
  description:
    "API key and account session routes stay tenant-isolated, exact and revoked at once under concurrent create, roll, delete and revoke, with sign-in rate limits.",
  maxSteps: 16,
  concurrency: 2,
  hosts: { world },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const snapshot = w.snapshots.world as SnapResult;
    const progress = snapshot.progress;
    if (progress.createKeys < 1) {
      return [choice<Act>({ op: "createKeys" })];
    }
    if (progress.keyAccess < 1) {
      return [choice<Act>({ op: "keyAccess" })];
    }
    if (progress.isolation < 1) {
      return [choice<Act>({ op: "isolation" })];
    }
    if (progress.expireDisable < 1) {
      return [choice<Act>({ op: "expireDisable" })];
    }
    if (progress.deleteWriteRace < 1) {
      return [choice<Act>({ op: "deleteWriteRace" })];
    }
    if (progress.rollDeleteRace < 1) {
      return [choice<Act>({ op: "rollDeleteRace" })];
    }
    if (progress.revokeCrossRace < 1) {
      return [choice<Act>({ op: "revokeCrossRace" })];
    }
    if (progress.revokeSameRace < 1) {
      return [choice<Act>({ op: "revokeSameRace" })];
    }
    if (progress.finalChecks < 1) {
      return [choice<Act>({ op: "finalChecks" })];
    }
    return [];
  },
  act(w, action) {
    w.hosts.world.send(action);
  },
  check(w) {
    const s = w.snapshots.world as SnapResult;
    assert(
      s.failures.keys.length === 0,
      "keys-route-contract",
      s.failures.keys.join("; "),
    );
    assert(
      s.failures.access.length === 0,
      "scope-and-route-access-contract",
      s.failures.access.join("; "),
    );
    assert(
      s.failures.account.length === 0,
      "account-session-contract",
      s.failures.account.join("; "),
    );
    assert(
      s.failures.rate.length === 0,
      "sign-in-rate-limit-429",
      s.failures.rate.join("; "),
    );
    assert(
      s.keys.a.status === 200,
      "org-a-key-list-status",
      String(s.keys.a.status),
    );
    assert(
      s.keys.b.status === 200,
      "org-b-key-list-status",
      String(s.keys.b.status),
    );
    assert(
      s.keys.a.organizationId === s.orgIds.A && s.keys.a.canManage,
      "org-a-key-list-owner",
      JSON.stringify({
        org: s.keys.a.organizationId,
        canManage: s.keys.a.canManage,
      }),
    );
    assert(
      s.keys.b.organizationId === s.orgIds.B && s.keys.b.canManage,
      "org-b-key-list-owner",
      JSON.stringify({
        org: s.keys.b.organizationId,
        canManage: s.keys.b.canManage,
      }),
    );
    assert(
      s.keys.a.fieldsOk && !s.keys.a.leak,
      "org-a-key-list-no-secret-leak",
      JSON.stringify({ fieldsOk: s.keys.a.fieldsOk, leak: s.keys.a.leak }),
    );
    assert(
      s.keys.b.fieldsOk && !s.keys.b.leak,
      "org-b-key-list-no-secret-leak",
      JSON.stringify({ fieldsOk: s.keys.b.fieldsOk, leak: s.keys.b.leak }),
    );
    assert(
      s.keys.a.mismatches.length === 0,
      "org-a-key-list-audit-exact",
      s.keys.a.mismatches.join("; "),
    );
    assert(
      s.keys.b.mismatches.length === 0,
      "org-b-key-list-audit-exact",
      s.keys.b.mismatches.join("; "),
    );
    assert(
      JSON.stringify(s.keys.a.ids) === JSON.stringify(s.db.keyIdsA),
      "org-a-key-list-matches-db",
      JSON.stringify({ route: s.keys.a.ids, db: s.db.keyIdsA }),
    );
    assert(
      JSON.stringify(s.keys.b.ids) === JSON.stringify(s.db.keyIdsB),
      "org-b-key-list-matches-db",
      JSON.stringify({ route: s.keys.b.ids, db: s.db.keyIdsB }),
    );
    assert(
      !(((s.keys.a.ids.includes(s.keyIds.foreign) ||
        s.keys.b.ids.includes(s.keyIds.read) ) ||
        s.keys.b.ids.includes(s.keyIds.write) ) ||
        s.keys.b.ids.includes(s.keyIds.expiring)),
      "key-lists-tenant-isolated",
      JSON.stringify({
        a: s.keys.a.ids,
        b: s.keys.b.ids,
        ids: s.keyIds,
      }),
    );
    const writeOutcomes = s.deleteWriteOutcomes;
    assert(
      writeOutcomes.every(
        (outcome) => outcome.status === 200 || outcome.status === 404,
      ),
      "concurrent-delete-write-statuses",
      JSON.stringify(writeOutcomes),
    );
    assert(
      writeOutcomes.filter((outcome) => outcome.status === 200).length <= 1,
      "concurrent-delete-write-at-most-one-winner",
      JSON.stringify(writeOutcomes),
    );
    if (writeOutcomes.length === 2) {
      assert(
        writeOutcomes.filter((outcome) => outcome.status === 200).length ===
          1,
        "concurrent-delete-write-one-winner",
        JSON.stringify(writeOutcomes),
      );
    }
    assert(
      writeOutcomes.every(
        (outcome) =>
          outcome.status !== 404 || outcome.code === "API_KEY_NOT_FOUND",
      ),
      "concurrent-delete-write-404-code",
      JSON.stringify(writeOutcomes),
    );
    assert(
      writeOutcomes.every(
        (outcome) =>
          outcome.status !== 200 ||
          (outcome.dataId === s.keyIds.write &&
            outcome.immediateProbeStatus === 401),
      ),
      "delete-write-cuts-access-at-once",
      JSON.stringify(writeOutcomes),
    );
    if (writeOutcomes.some((outcome) => outcome.status === 200)) {
      assert(
        !s.keys.a.ids.includes(s.keyIds.write),
        "deleted-write-key-not-listed",
        JSON.stringify(s.keys.a.ids),
      );
    }
    if (s.rollRace.roll && s.rollRace.delete) {
      const roll = s.rollRace.roll;
      const deleted = s.rollRace.delete;
      assert(
        deleted.status === 200 && deleted.dataId === s.keyIds.read,
        "roll-delete-race-delete-wins",
        JSON.stringify(deleted),
      );
      assert(
        deleted.immediateProbeStatus === 401,
        "roll-delete-race-old-key-refused",
        JSON.stringify(deleted),
      );
      assert(
        roll.status === 200 ||
          (roll.status === 404 && roll.code === "API_KEY_NOT_FOUND"),
        "roll-delete-race-roll-outcome",
        JSON.stringify(roll),
      );
      if (roll.status === 200) {
        assert(
          roll.shapeOk &&
            roll.dataId === s.keyIds.read &&
            roll.keyPrefixOk &&
            roll.keyChanged,
          "roll-delete-race-rolled-key-shape",
          JSON.stringify(roll),
        );
      }
      assert(
        !s.keys.a.ids.includes(s.keyIds.read),
        "roll-delete-race-key-not-listed",
        JSON.stringify(s.keys.a.ids),
      );
    }
    assert(
      s.revokedKeyProbes.every((probe) => probe.status === 401),
      "deleted-keys-refused",
      JSON.stringify(s.revokedKeyProbes),
    );
    assert(
      s.sessions.ownerA.status === 200,
      "owner-a-session-list-status",
      String(s.sessions.ownerA.status),
    );
    assert(
      s.sessions.ownerA.fieldsOk && !s.sessions.ownerA.leaksToken,
      "owner-a-session-fields-no-token-leak",
      JSON.stringify({
        fieldsOk: s.sessions.ownerA.fieldsOk,
        leaksToken: s.sessions.ownerA.leaksToken,
      }),
    );
    assert(
      s.sessions.ownerB.status === 200 &&
        s.sessions.ownerB.fieldsOk &&
        !s.sessions.ownerB.leaksToken,
      "owner-b-session-list-contract",
      JSON.stringify(s.sessions.ownerB),
    );
    const events = s.sessions.events;
    const successfulTargets = new Set(
      events
        .filter((event) => event.status === 200)
        .map((event) => event.target),
    );
    const ownerAExpected = s.sessions.initial.sessionIds
      .filter((_, index) => {
        if (index === 0) {
          return true;
        }
        const target: SessionTarget =
          index === 1 ? "session2" : "session3";
        return !successfulTargets.has(target);
      })
      .sort();
    assert(
      JSON.stringify(s.sessions.ownerA.ids) ===
        JSON.stringify(ownerAExpected),
      "owner-a-session-list-exact",
      JSON.stringify({
        route: s.sessions.ownerA.ids,
        expected: ownerAExpected,
      }),
    );
    assert(
      JSON.stringify(s.sessions.ownerB.ids) ===
        JSON.stringify([...s.sessions.initial.ownerBIds].sort()),
      "owner-b-session-list-isolated",
      JSON.stringify({
        route: s.sessions.ownerB.ids,
        expected: s.sessions.initial.ownerBIds,
      }),
    );
    assert(
      s.sessions.session2.status ===
        (successfulTargets.has("session2") ? 401 : 200),
      "session2-cookie-access",
      JSON.stringify({ status: s.sessions.session2.status }),
    );
    assert(
      s.sessions.session3.status ===
        (successfulTargets.has("session3") ? 401 : 200),
      "session3-cookie-access",
      JSON.stringify({ status: s.sessions.session3.status }),
    );
    for (const event of events) {
      assert(
        event.status === 200 || event.status === 404,
        "session-revoke-status",
        JSON.stringify(event),
      );
      if (event.status === 404) {
        assert(
          event.code === "SESSION_NOT_FOUND",
          "session-revoke-404-code",
          JSON.stringify(event),
        );
      } else {
        const expectedId =
          s.sessions.initial.sessionIds[
            event.target === "session2" ? 1 : 2
          ];
        assert(
          event.dataId === expectedId &&
            event.immediateProbeStatus === 401,
          "session-revoke-immediate-cut",
          JSON.stringify({ event, expectedId }),
        );
      }
    }
    const crossEvents = events.filter(
      (event) => event.target === "session2",
    );
    assert(
      crossEvents.every((event) =>
        event.actor === "ownerA"
          ? event.status === 200
          : event.status === 404,
      ),
      "cross-user-session-revoke-contract",
      JSON.stringify(crossEvents),
    );
    assert(
      crossEvents.filter((event) => event.status === 200).length <= 1,
      "cross-user-session-revoke-at-most-one-winner",
      JSON.stringify(crossEvents),
    );
    const sameEvents = events.filter(
      (event) => event.target === "session3",
    );
    assert(
      sameEvents.every((event) => event.actor === "ownerA"),
      "same-user-session-revoke-actor",
      JSON.stringify(sameEvents),
    );
    assert(
      sameEvents.filter((event) => event.status === 200).length <= 1,
      "same-user-session-revoke-at-most-one-winner",
      JSON.stringify(sameEvents),
    );
    if (sameEvents.length === 2) {
      assert(
        sameEvents.filter((event) => event.status === 200).length === 1,
        "same-user-session-revoke-one-winner",
        JSON.stringify(sameEvents),
      );
    }
  },
});
