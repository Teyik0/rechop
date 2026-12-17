import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { Elysia } = await import("elysia");
const { productsRouter } = await import("@rechop/server/modules/products");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { organizationRouter } = await import(
  "@rechop/server/modules/organizations"
);
const { aiRouter } = await import("@rechop/server/modules/mcp");
const { authIssuer, mcpResourceUrl } = await import(
  "@rechop/server/lib/env"
);
const { auth } = await import("@rechop/server/plugins/auth.plugin");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSession,
  createTestOrder,
  createTestProducts,
  LOCALE,
  mockStripe,
} = await import("../utils/helper");
const {
  cartKeyDrift,
  levelDrift,
  listingDrift,
  orderDiscountDrift,
  orderNumberDrift,
  priceListListingDrift,
  reservedDrift,
} = await import("../utils/drift");
const { oauthClientTable, oauthConsentTable } = await import(
  "../../drizzle/schema"
);

const api = new Elysia()
  .use(productsRouter)
  .use(inventoryRouter)
  .use(ordersRouter);
const mcpApp = aiRouter(api);

type Rec = Record<string, unknown>;

const asRecord = (value: unknown): Rec | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Rec)
    : null;

const recordOf = (value: unknown): Rec => asRecord(value) ?? {};

const numberField = (value: Rec | null, key: string): number | null => {
  const raw = value?.[key];
  return typeof raw === "number" ? raw : null;
};

const stringField = (value: Rec | null, key: string): string | null => {
  const raw = value?.[key];
  return typeof raw === "string" ? raw : null;
};

const translationName = (body: Rec | null): string | null => {
  const translations = asRecord(body?.translations);
  const locale = asRecord(translations?.[LOCALE]);
  return stringField(locale, "name");
};

const errorValue = (error: unknown): Rec =>
  recordOf((error as { value?: unknown } | null)?.value);

const errorCode = (error: unknown): string | null =>
  stringField(errorValue(error), "code");

interface ToolReply {
  body: Rec | null;
  httpStatus: number;
  isError: boolean;
}

const rpc = (
  token: string | null,
  method: string,
  params: Rec = {},
  headers: Record<string, string> = {},
) =>
  mcpApp.handle(
    new Request(mcpResourceUrl, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": method,
        ...(typeof params.name === "string" && { "mcp-name": params.name }),
        ...(token && { authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": {
              name: "test",
              version: "1.0.0",
            },
          },
        },
      }),
    }),
  );

const callTool = async (
  token: string | null,
  name: string,
  args: Rec,
  headers: Record<string, string> = {},
): Promise<ToolReply> => {
  const response = await rpc(
    token,
    "tools/call",
    { name, arguments: args },
    headers,
  );
  if (response.status !== 200) {
    return { httpStatus: response.status, isError: true, body: null };
  }
  const payload = asRecord(await response.json());
  const result = asRecord(payload?.result);
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = stringField(asRecord(content[0]), "text");
  if (!(result && typeof result.isError === "boolean" && text !== null)) {
    return { httpStatus: response.status, isError: true, body: null };
  }
  let body: Rec | null = null;
  try {
    body = asRecord(JSON.parse(text));
  } catch {
    body = null;
  }
  return {
    httpStatus: response.status,
    isError: result.isError,
    body,
  };
};

const toolErrorStatus = (reply: ToolReply): number | null =>
  reply.isError ? numberField(reply.body, "status") : null;

const toolErrorCode = (reply: ToolReply): string | null =>
  reply.isError ? stringField(reply.body, "code") : null;

const MISSING_ID = "00000000-0000-4000-8000-000000000001";
const MCP_INVENTORY_DELTA = 3;
const HTTP_INVENTORY_DELTA = 7;

const sessionOf = async (organization: "shop" | "own") => {
  const session = await createSession(testDb, "member", { organization });
  if (!session.organizationId) {
    throw new Error("member session has no organization");
  }
  return { ...session, organizationId: session.organizationId };
};

const ready = async () => {
  await mockStripe();
  await auth.api.signJWT({ body: { payload: { sub: "jwks" } } });
  const adminA = await sessionOf("shop");
  const adminB = await sessionOf("own");
  const connect = async (
    session: { organizationId: string; userId: string },
    scope: string,
  ) => {
    const clientId = crypto.randomUUID();
    await testDb.db.insert(oauthClientTable).values({
      id: clientId,
      clientId,
      name: "Claude",
      redirectUris: ["http://localhost/cb"],
    });
    await testDb.db.insert(oauthConsentTable).values({
      id: crypto.randomUUID(),
      clientId,
      userId: session.userId,
      referenceId: session.organizationId,
      scopes: scope.split(" "),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const iat = Math.floor(Date.now() / 1000);
    const { token } = await auth.api.signJWT({
      body: {
        payload: {
          sub: session.userId,
          iss: authIssuer(mcpResourceUrl),
          aud: mcpResourceUrl,
          azp: clientId,
          iat,
          scope,
          org: session.organizationId,
        },
      },
    });
    return token;
  };
  const tokenAWrite = await connect(adminA, "mcp:write");
  const tokenARead = await connect(adminA, "mcp:read");
  const tokenBWrite = await connect(adminB, "mcp:write");
  return { adminA, adminB, tokenAWrite, tokenARead, tokenBWrite };
};

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

type Ready = Awaited<ReturnType<typeof ready>>;

const clientsOf = (cookie: string) => ({
  products: treaty(productsRouter, { headers: { cookie } }).products,
  inventories: treaty(inventoryRouter, { headers: { cookie } }).inventories,
  orders: treaty(ordersRouter, { headers: { cookie } }).orders,
  keys: treaty(organizationRouter, { headers: { cookie } }).organization[
    "api-keys"
  ],
});

const openTrial = async (base: Ready, suffix: string) => {
  const a = clientsOf(base.adminA.cookie);
  const b = clientsOf(base.adminB.cookie);
  const [productRow] = await createTestProducts(testDb, 1, "PUBLISHED");
  const [foreignProductRow] = await createTestProducts(
    testDb,
    1,
    "PUBLISHED",
    base.adminB.organizationId,
  );
  const [keyTargetRow] = await createTestProducts(testDb, 1, "PUBLISHED");
  if (!(productRow && foreignProductRow && keyTargetRow)) {
    throw new Error("missing fixture product");
  }
  const [pendingOrder, paidOrder] = await Promise.all([
    createTestOrder(testDb, base.adminA.userId, "PENDING"),
    createTestOrder(testDb, base.adminA.userId, "PAID", {
      shipping: "PREPARED",
    }),
  ]);
  const productRead = await a
    .products({ id: productRow.id })
    .get({ query: { locale: LOCALE } });
  if (
    productRead.status !== 200 ||
    !productRead.data ||
    productRead.data.kind !== "SINGLE"
  ) {
    throw new Error(`fixture product read failed: ${productRead.status}`);
  }
  const keyTargetRead = await a
    .products({ id: keyTargetRow.id })
    .get({ query: { locale: LOCALE } });
  if (
    keyTargetRead.status !== 200 ||
    !keyTargetRead.data ||
    keyTargetRead.data.kind !== "SINGLE"
  ) {
    throw new Error(
      `fixture key product read failed: ${keyTargetRead.status}`,
    );
  }
  return {
    suffix,
    base,
    clients: { a, b },
    product: {
      id: productRow.id,
      version: productRead.data.version,
      initialVersion: productRead.data.version,
      successes: 0,
      name: productRead.data.translations[LOCALE]?.name ?? "",
      status: productRead.data.status as string,
    },
    keyTarget: {
      id: keyTargetRow.id,
      version: keyTargetRead.data.version,
      initialVersion: keyTargetRead.data.version,
      successes: 0,
      name: keyTargetRead.data.translations[LOCALE]?.name ?? "",
      status: keyTargetRead.data.status as string,
    },
    foreignProductId: foreignProductRow.id,
    orderShip: {
      id: paidOrder.id,
      fulfillmentId: paidOrder.fulfillmentId,
      shippingStatus: "PREPARED",
      trackingNumber: null as string | null,
    },
    orderCancel: {
      id: pendingOrder.id,
      status: "PENDING" as string,
    },
    inventory: {
      id: null as string | null,
      initialQuantity: 0,
      acceptedDeltas: [] as number[],
    },
    keys: {
      aId: null as string | null,
      aOld: null as string | null,
      aNew: null as string | null,
      readId: null as string | null,
      readKey: null as string | null,
      bId: null as string | null,
      bKey: null as string | null,
    },
    counts: {
      authAndKeys: 0,
      setupWrites: 0,
      probeAuth: 0,
      createKeys: 0,
      checkKeys: 0,
      deleteKeys: 0,
      createInventory: 0,
      invMcpAdjust: 0,
      invHttpAdjust: 0,
      productRoundTrip: 0,
      raceMcpProduct: 0,
      raceHttpProduct: 0,
      cancelOrder: 0,
      raceMcpShip: 0,
      raceHttpShip: 0,
    },
    failures: {
      auth: [] as string[],
      mutation: [] as string[],
      parity: [] as string[],
    },
  };
};

type Trial = Awaited<ReturnType<typeof openTrial>>;

type ReplyOutcome = "ok" | "conflict" | "other";

type Act =
  | { op: "authAndKeys" }
  | { op: "setupWrites"; version: number }
  | { op: "probeAuth" }
  | { op: "createKeys" }
  | { op: "checkKeys" }
  | { op: "deleteKeys" }
  | { op: "createInventory" }
  | { op: "invMcpAdjust" }
  | { op: "invHttpAdjust" }
  | { op: "productRoundTrip"; version: number }
  | { op: "raceMcpProduct"; version: number }
  | { op: "raceHttpProduct"; version: number }
  | { op: "cancelOrder" }
  | { op: "raceMcpShip" }
  | { op: "raceHttpShip" };

interface Reply {
  code?: string | null;
  op: string;
  outcome: ReplyOutcome;
  skipped?: boolean;
  status: number;
}

interface FailureGroup {
  auth: string[];
  mutation: string[];
  parity: string[];
}

interface HttpProductSnap {
  name: string | null;
  productStatus: string | null;
  status: number;
  version: number | null;
}

interface McpProductSnap {
  errorStatus: number | null;
  httpStatus: number;
  isError: boolean;
  name: string | null;
  productStatus: string | null;
  version: number | null;
}

interface ParcelView {
  id: string | null;
  status: string | null;
  trackingNumber: string | null;
}

interface OrderViewSnap {
  http: {
    number: number | null;
    orderStatus: string | null;
    parcel: ParcelView;
    shipping: string | null;
    status: number;
  };
  mcp: {
    errorStatus: number | null;
    httpStatus: number;
    isError: boolean;
    number: number | null;
    orderStatus: string | null;
    parcel: ParcelView;
    shipping: string | null;
  };
}

interface Counts {
  authAndKeys: number;
  cancelOrder: number;
  checkKeys: number;
  createInventory: number;
  createKeys: number;
  deleteKeys: number;
  invHttpAdjust: number;
  invMcpAdjust: number;
  probeAuth: number;
  productRoundTrip: number;
  raceHttpProduct: number;
  raceHttpShip: number;
  raceMcpProduct: number;
  raceMcpShip: number;
  setupWrites: number;
}

interface Snap {
  counts: Counts;
  drifts: {
    cartKey: string[];
    level: string[];
    listing: string[];
    orderDiscount: string[];
    orderNumber: string[];
    priceListListing: string[];
    reserved: string[];
  };
  failures: FailureGroup;
  foreign: {
    aToB: {
      httpStatus: number;
      mcpErrorStatus: number | null;
      mcpHttpStatus: number;
      mcpIsError: boolean;
    };
    bOwn: {
      httpName: string | null;
      httpStatus: number;
      httpVersion: number | null;
      mcpName: string | null;
      mcpVersion: number | null;
    };
  };
  inventory: {
    acceptedDeltas: number[];
    expectedQuantity: number;
    http: {
      dimension: string | null;
      lowStockAt: number | null;
      name: string | null;
      quantity: number | null;
      reserved: number | null;
      status: number;
    };
    id: string;
    initialQuantity: number;
    mcp: {
      dimension: string | null;
      errorStatus: number | null;
      httpStatus: number;
      isError: boolean;
      lowStockAt: number | null;
      name: string | null;
      quantity: number | null;
      reserved: number | null;
    };
  } | null;
  keys: { ready: boolean };
  keyTarget: {
    http: HttpProductSnap;
    mcp: McpProductSnap;
    model: {
      initialVersion: number;
      name: string;
      status: string;
      successes: number;
      version: number;
    };
  };
  orders: {
    cancel: OrderViewSnap & { model: { status: string } };
    ship: OrderViewSnap & {
      model: { shippingStatus: string; trackingNumber: string | null };
    };
  };
  product: {
    http: HttpProductSnap;
    mcp: McpProductSnap;
    model: {
      initialVersion: number;
      name: string;
      status: string;
      successes: number;
      version: number;
    };
  };
  suffix: string;
}

const emptyRound = () => ({ ok: 0, conflict: 0, other: 0 });

const bumpRound = (
  rounds: Record<string, { conflict: number; ok: number; other: number }>,
  step: string,
  outcome: ReplyOutcome,
) => {
  const row = rounds[step] ?? emptyRound();
  if (outcome === "ok") {
    row.ok += 1;
  } else if (outcome === "conflict") {
    row.conflict += 1;
  } else {
    row.other += 1;
  }
  rounds[step] = row;
};

const pushFailure = (
  failures: FailureGroup,
  kind: keyof FailureGroup,
  name: string,
  detail: string,
) => {
  failures[kind].push(`${name}:${detail}`);
};

const actProbeAuth = async (trial: Trial): Promise<Reply> => {
  const { base, failures } = trial;
  const [noToken, invalidToken, readWrite, malformed, foreignMcp, foreignHttp] =
    await Promise.all([
      rpc(null, "tools/list"),
      rpc("not-a-valid-token", "tools/list"),
      rpc(base.tokenARead, "tools/call", {
        name: "update_product",
        arguments: {
          id: MISSING_ID,
          x_version: 1,
          translations: {
            update: [{ locale: LOCALE, name: "spoken for" }],
          },
        },
      }),
      callTool(base.tokenAWrite, "get_product", {
        id: "not-a-uuid",
        locale: LOCALE,
      }),
      callTool(base.tokenBWrite, "get_product", {
        id: trial.product.id,
        locale: LOCALE,
      }),
      trial.clients.b
        .products({ id: trial.product.id })
        .get({ query: { locale: LOCALE } }),
    ]);
  if (noToken.status !== 401) {
    pushFailure(failures, "auth", "no-token-mcp-401", String(noToken.status));
  }
  if (invalidToken.status !== 401) {
    pushFailure(
      failures,
      "auth",
      "invalid-token-mcp-401",
      String(invalidToken.status),
    );
  }
  if (readWrite.status !== 403) {
    pushFailure(
      failures,
      "auth",
      "read-token-write-mcp-403",
      String(readWrite.status),
    );
  } else if (
    !(readWrite.headers.get("www-authenticate") ?? "").includes("mcp:write")
  ) {
    pushFailure(
      failures,
      "auth",
      "read-token-write-challenge",
      readWrite.headers.get("www-authenticate") ?? "",
    );
  }
  if (!(malformed.isError && toolErrorStatus(malformed) === 422)) {
    pushFailure(
      failures,
      "mutation",
      "malformed-tool-422",
      JSON.stringify({ isError: malformed.isError, body: malformed.body }),
    );
  }
  if (!(foreignMcp.isError && toolErrorStatus(foreignMcp) === 404)) {
    pushFailure(
      failures,
      "auth",
      "foreign-token-cross-org-mcp-404",
      JSON.stringify({ isError: foreignMcp.isError, body: foreignMcp.body }),
    );
  }
  if (foreignHttp.status !== 404) {
    pushFailure(
      failures,
      "auth",
      "foreign-cookie-cross-org-http-404",
      String(foreignHttp.status),
    );
  }
  const [readGet, httpGetA] = await Promise.all([
    callTool(base.tokenARead, "get_product", {
      id: trial.product.id,
      locale: LOCALE,
    }),
    trial.clients.a
      .products({ id: trial.product.id })
      .get({ query: { locale: LOCALE } }),
  ]);
  if (
    !(
      !readGet.isError &&
      readGet.httpStatus === 200 &&
      httpGetA.status === 200 &&
      httpGetA.data
    )
  ) {
    pushFailure(
      failures,
      "auth",
      "read-token-read-ok",
      JSON.stringify({
        readGet: { isError: readGet.isError, httpStatus: readGet.httpStatus },
        httpStatus: httpGetA.status,
      }),
    );
  } else if (
    !(
      numberField(readGet.body, "version") === httpGetA.data.version &&
      translationName(readGet.body) ===
        httpGetA.data.translations[LOCALE]?.name
    )
  ) {
    pushFailure(
      failures,
      "parity",
      "read-token-mcp-http-parity",
      JSON.stringify({
        mcp: readGet.body,
        http: {
          version: httpGetA.data.version,
          name: httpGetA.data.translations[LOCALE]?.name,
        },
      }),
    );
  }
  const [ownMcp, ownHttp] = await Promise.all([
    callTool(base.tokenBWrite, "get_product", {
      id: trial.foreignProductId,
      locale: LOCALE,
    }),
    trial.clients.b
      .products({ id: trial.foreignProductId })
      .get({ query: { locale: LOCALE } }),
  ]);
  if (
    !(
      !ownMcp.isError &&
      ownMcp.httpStatus === 200 &&
      ownHttp.status === 200 &&
      ownHttp.data
    )
  ) {
    pushFailure(
      failures,
      "auth",
      "foreign-own-read-ok",
      JSON.stringify({
        mcp: { isError: ownMcp.isError, httpStatus: ownMcp.httpStatus },
        httpStatus: ownHttp.status,
      }),
    );
  } else if (
    !(
      numberField(ownMcp.body, "version") === ownHttp.data.version &&
      translationName(ownMcp.body) ===
        ownHttp.data.translations[LOCALE]?.name
    )
  ) {
    pushFailure(
      failures,
      "parity",
      "foreign-own-mcp-http-parity",
      JSON.stringify({
        mcp: ownMcp.body,
        http: {
          version: ownHttp.data.version,
          name: ownHttp.data.translations[LOCALE]?.name,
        },
      }),
    );
  }
  return { op: "probeAuth", status: 200, outcome: "ok" };
};

const actCreateKeys = async (trial: Trial): Promise<Reply> => {
  const { failures } = trial;
  const aKeys = trial.clients.a.keys;
  const bKeys = trial.clients.b.keys;
  const createdA = await aKeys.post({
    name: `keya ${trial.suffix}`,
    scopes: ["mcp:write"],
    expiresInDays: 30,
  });
  if (createdA.status !== 200 || !createdA.data) {
    pushFailure(
      failures,
      "mutation",
      "create-key-a",
      `${createdA.status} ${JSON.stringify(errorValue(createdA.error))}`,
    );
    return { op: "createKeys", status: createdA.status, outcome: "other" };
  }
  trial.keys.aId = createdA.data.id;
  trial.keys.aOld = createdA.data.key;
  const createdRead = await aKeys.post({
    name: `keyr ${trial.suffix}`,
    scopes: ["mcp:read"],
    expiresInDays: 30,
  });
  if (createdRead.status !== 200 || !createdRead.data) {
    pushFailure(
      failures,
      "mutation",
      "create-key-read",
      `${createdRead.status} ${JSON.stringify(errorValue(createdRead.error))}`,
    );
  } else {
    trial.keys.readId = createdRead.data.id;
    trial.keys.readKey = createdRead.data.key;
  }
  const createdB = await bKeys.post({
    name: `keyb ${trial.suffix}`,
    scopes: ["mcp:write"],
    expiresInDays: 30,
  });
  if (createdB.status !== 200 || !createdB.data) {
    pushFailure(
      failures,
      "mutation",
      "create-key-b",
      `${createdB.status} ${JSON.stringify(errorValue(createdB.error))}`,
    );
  } else {
    trial.keys.bId = createdB.data.id;
    trial.keys.bKey = createdB.data.key;
  }
  const rolled = await aKeys({ id: trial.keys.aId }).roll.post();
  if (
    rolled.status !== 200 ||
    !rolled.data ||
    rolled.data.id !== trial.keys.aId ||
    rolled.data.key === trial.keys.aOld
  ) {
    pushFailure(
      failures,
      "mutation",
      "roll-key-a",
      JSON.stringify({
        status: rolled.status,
        data: rolled.data ?? null,
        error: errorValue(rolled.error),
      }),
    );
  } else {
    trial.keys.aNew = rolled.data.key;
  }
  const [foreignRoll, foreignDelete] = await Promise.all([
    bKeys({ id: trial.keys.aId }).roll.post(),
    bKeys({ id: trial.keys.aId }).delete(),
  ]);
  if (
    foreignRoll.status !== 404 ||
    errorCode(foreignRoll.error) !== "API_KEY_NOT_FOUND"
  ) {
    pushFailure(
      failures,
      "auth",
      "foreign-org-roll-key-404",
      `${foreignRoll.status} ${errorCode(foreignRoll.error)}`,
    );
  }
  if (
    foreignDelete.status !== 404 ||
    errorCode(foreignDelete.error) !== "API_KEY_NOT_FOUND"
  ) {
    pushFailure(
      failures,
      "auth",
      "foreign-org-delete-key-404",
      `${foreignDelete.status} ${errorCode(foreignDelete.error)}`,
    );
  }
  return { op: "createKeys", status: 200, outcome: "ok" };
};

const actCheckKeys = async (trial: Trial): Promise<Reply> => {
  const { base, failures, keys } = trial;
  const { aOld, aNew, readId, readKey, bId, bKey } = keys;
  if (!(aOld && aNew && readId && readKey && bId && bKey)) {
    pushFailure(failures, "mutation", "keys-not-ready", JSON.stringify(keys));
    return { op: "checkKeys", status: 400, outcome: "other" };
  }
  const keyClient = (key: string) =>
    treaty(productsRouter, { headers: { "x-api-key": key } }).products;
  const oldGet = await keyClient(aOld)({ id: trial.product.id }).get({
    query: { locale: LOCALE },
  });
  if (oldGet.status !== 401) {
    pushFailure(
      failures,
      "auth",
      "rolled-old-key-401",
      String(oldGet.status),
    );
  }
  const newGet = await keyClient(aNew)({ id: trial.product.id }).get({
    query: { locale: LOCALE },
  });
  if (
    newGet.status !== 200 ||
    !newGet.data ||
    newGet.data.id !== trial.product.id
  ) {
    pushFailure(
      failures,
      "auth",
      "new-key-get-200",
      `${newGet.status} ${JSON.stringify(errorValue(newGet.error))}`,
    );
  } else if (
    !(
      newGet.data.version === trial.product.version &&
      newGet.data.translations[LOCALE]?.name === trial.product.name
    )
  ) {
    pushFailure(
      failures,
      "parity",
      "new-key-product-parity",
      JSON.stringify({
        key: {
          version: newGet.data.version,
          name: newGet.data.translations[LOCALE]?.name,
        },
        model: { version: trial.product.version, name: trial.product.name },
      }),
    );
  }
  const keyPatch = await keyClient(aNew)({ id: trial.keyTarget.id }).patch(
    { status: "DRAFT" },
    { headers: { "x-version": trial.keyTarget.version } },
  );
  if (
    keyPatch.status !== 200 ||
    !keyPatch.data ||
    keyPatch.data.version !== trial.keyTarget.version + 1 ||
    keyPatch.data.status !== "DRAFT"
  ) {
    pushFailure(
      failures,
      "mutation",
      "key-write-patch",
      `${keyPatch.status} ${JSON.stringify(errorValue(keyPatch.error))}`,
    );
  } else {
    trial.keyTarget.version = keyPatch.data.version;
    trial.keyTarget.successes += 1;
    trial.keyTarget.status = keyPatch.data.status;
    trial.keyTarget.name =
      keyPatch.data.translations[LOCALE]?.name ?? trial.keyTarget.name;
  }
  const readGet = await keyClient(readKey)({ id: trial.keyTarget.id }).get({
    query: { locale: LOCALE },
  });
  if (readGet.status !== 200) {
    pushFailure(
      failures,
      "auth",
      "read-key-get-200",
      String(readGet.status),
    );
  }
  const readPatch = await keyClient(readKey)(
    { id: trial.keyTarget.id },
  ).patch(
    { status: "PUBLISHED" },
    { headers: { "x-version": trial.keyTarget.version } },
  );
  if (
    readPatch.status !== 403 ||
    errorCode(readPatch.error) !== "INSUFFICIENT_SCOPE"
  ) {
    pushFailure(
      failures,
      "auth",
      "read-key-write-403",
      `${readPatch.status} ${errorCode(readPatch.error)}`,
    );
  }
  const crossGet = await keyClient(bKey)({ id: trial.product.id }).get({
    query: { locale: LOCALE },
  });
  if (crossGet.status !== 404) {
    pushFailure(
      failures,
      "auth",
      "foreign-key-cross-http-404",
      String(crossGet.status),
    );
  }
  const ownGet = await keyClient(bKey)({
    id: trial.foreignProductId,
  }).get({ query: { locale: LOCALE } });
  if (ownGet.status !== 200 || ownGet.data?.id !== trial.foreignProductId) {
    pushFailure(
      failures,
      "auth",
      "foreign-key-own-http-200",
      `${ownGet.status} ${JSON.stringify(errorValue(ownGet.error))}`,
    );
  }
  const invalidGet = await keyClient(`${aNew}x`)({
    id: trial.product.id,
  }).get({ query: { locale: LOCALE } });
  if (invalidGet.status !== 401) {
    pushFailure(
      failures,
      "auth",
      "invalid-key-401",
      String(invalidGet.status),
    );
  }
  const [mcpWithKey, mcpCallWithKey, mcpBearerKey] = await Promise.all([
    rpc(null, "tools/list", {}, { "x-api-key": aNew }),
    rpc(
      null,
      "tools/call",
      { name: "get_product", arguments: { id: trial.product.id, locale: LOCALE } },
      { "x-api-key": aNew },
    ),
    rpc(aNew, "tools/list"),
  ]);
  if (mcpWithKey.status !== 401) {
    pushFailure(
      failures,
      "auth",
      "api-key-mcp-list-401",
      String(mcpWithKey.status),
    );
  }
  if (mcpCallWithKey.status !== 401) {
    pushFailure(
      failures,
      "auth",
      "api-key-mcp-call-401",
      String(mcpCallWithKey.status),
    );
  }
  if (mcpBearerKey.status !== 401) {
    pushFailure(
      failures,
      "auth",
      "api-key-bearer-mcp-401",
      String(mcpBearerKey.status),
    );
  }
  const orgWithKey = await treaty(organizationRouter, {
    headers: { "x-api-key": aNew },
  }).organization["api-keys"].get();
  if (orgWithKey.status !== 401) {
    pushFailure(
      failures,
      "auth",
      "api-key-org-route-401",
      String(orgWithKey.status),
    );
  }
  const mcpProduct = await callTool(base.tokenAWrite, "get_product", {
    id: trial.product.id,
    locale: LOCALE,
  });
  if (
    !(
      newGet.status === 200 &&
      newGet.data &&
      !mcpProduct.isError &&
      mcpProduct.httpStatus === 200 &&
      numberField(mcpProduct.body, "version") === newGet.data.version &&
      translationName(mcpProduct.body) ===
        newGet.data.translations[LOCALE]?.name
    )
  ) {
    pushFailure(
      failures,
      "parity",
      "key-vs-mcp-product-parity",
      JSON.stringify({
        key: newGet.data
          ? {
              version: newGet.data.version,
              name: newGet.data.translations[LOCALE]?.name,
            }
          : null,
        mcp: mcpProduct.body,
      }),
    );
  }
  return { op: "checkKeys", status: 200, outcome: "ok" };
};

const actDeleteKeys = async (trial: Trial): Promise<Reply> => {
  const { failures, keys } = trial;
  const { aId, aNew, readId, readKey, bId, bKey } = keys;
  if (!(aId && aNew && readId && readKey && bId && bKey)) {
    pushFailure(failures, "mutation", "delete-keys-not-ready", JSON.stringify(keys));
    return { op: "deleteKeys", status: 400, outcome: "other" };
  }
  const deletedA = await trial.clients.a.keys({ id: aId }).delete();
  if (deletedA.status !== 200 || deletedA.data?.id !== aId) {
    pushFailure(
      failures,
      "mutation",
      "delete-key-a",
      `${deletedA.status} ${JSON.stringify(errorValue(deletedA.error))}`,
    );
  }
  const deletedRead = await trial.clients.a.keys({ id: readId }).delete();
  if (deletedRead.status !== 200 || deletedRead.data?.id !== readId) {
    pushFailure(
      failures,
      "mutation",
      "delete-key-read",
      `${deletedRead.status} ${JSON.stringify(errorValue(deletedRead.error))}`,
    );
  }
  const foreignDelete = await trial.clients.a.keys({ id: bId }).delete();
  if (
    foreignDelete.status !== 404 ||
    errorCode(foreignDelete.error) !== "API_KEY_NOT_FOUND"
  ) {
    pushFailure(
      failures,
      "auth",
      "foreign-org-delete-b-404",
      `${foreignDelete.status} ${errorCode(foreignDelete.error)}`,
    );
  }
  const deletedB = await trial.clients.b.keys({ id: bId }).delete();
  if (deletedB.status !== 200 || deletedB.data?.id !== bId) {
    pushFailure(
      failures,
      "mutation",
      "delete-key-b",
      `${deletedB.status} ${JSON.stringify(errorValue(deletedB.error))}`,
    );
  }
  const [listA, listB] = await Promise.all([
    trial.clients.a.keys.get(),
    trial.clients.b.keys.get(),
  ]);
  if (listA.status !== 200 || !listA.data) {
    pushFailure(
      failures,
      "mutation",
      "list-keys-a",
      String(listA.status),
    );
  } else if (
    listA.data.keys.some(({ id }) => id === aId || id === readId)
  ) {
    pushFailure(
      failures,
      "mutation",
      "deleted-keys-not-listed",
      JSON.stringify(listA.data.keys.map(({ id }) => id)),
    );
  }
  if (listB.status !== 200 || !listB.data) {
    pushFailure(
      failures,
      "mutation",
      "list-keys-b",
      String(listB.status),
    );
  } else if (listB.data.keys.some(({ id }) => id === bId)) {
    pushFailure(
      failures,
      "mutation",
      "deleted-key-b-not-listed",
      JSON.stringify(listB.data.keys.map(({ id }) => id)),
    );
  }
  const keyClient = (key: string) =>
    treaty(productsRouter, { headers: { "x-api-key": key } }).products;
  const [deletedNewGet, deletedReadGet, deletedBGet, mcpDeletedKey] =
    await Promise.all([
      keyClient(aNew)({ id: trial.product.id }).get({
        query: { locale: LOCALE },
      }),
      keyClient(readKey)({ id: trial.keyTarget.id }).get({
        query: { locale: LOCALE },
      }),
      keyClient(bKey)({ id: trial.foreignProductId }).get({
        query: { locale: LOCALE },
      }),
      rpc(null, "tools/list", {}, { "x-api-key": aNew }),
    ]);
  for (const [name, status] of [
    ["deleted-new-key-401", deletedNewGet.status],
    ["deleted-read-key-401", deletedReadGet.status],
    ["deleted-foreign-key-401", deletedBGet.status],
    ["deleted-key-mcp-list-401", mcpDeletedKey.status],
  ] as const) {
    if (status !== 401) {
      pushFailure(failures, "auth", name, String(status));
    }
  }
  return { op: "deleteKeys", status: 200, outcome: "ok" };
};

const actCreateInventory = async (trial: Trial): Promise<Reply> => {
  const { base, failures, inventory } = trial;
  const result = await callTool(base.tokenAWrite, "create_inventory", {
    name: `mcp stock ${trial.suffix}`,
    dimension: "COUNT",
    quantity: 5,
    lowStockAt: 2,
  });
  if (result.isError || result.httpStatus !== 200) {
    pushFailure(
      failures,
      "mutation",
      "mcp-create-inventory",
      JSON.stringify({ httpStatus: result.httpStatus, body: result.body }),
    );
    return {
      op: "createInventory",
      status: result.httpStatus,
      outcome: "other",
    };
  }
  const id = stringField(result.body, "id");
  const quantity = numberField(result.body, "quantity");
  const reserved = numberField(result.body, "reserved");
  const lowStockAt = numberField(result.body, "lowStockAt");
  const dimension = stringField(result.body, "dimension");
  if (
    !(id && quantity === 5 && reserved === 0 && lowStockAt === 2 && dimension === "COUNT")
  ) {
    pushFailure(
      failures,
      "mutation",
      "mcp-create-inventory-shape",
      JSON.stringify(result.body),
    );
    return { op: "createInventory", status: 200, outcome: "other" };
  }
  inventory.id = id;
  inventory.initialQuantity = quantity;
  return { op: "createInventory", status: 200, outcome: "ok" };
};

const actInventoryAdjust = async (
  trial: Trial,
  action: Extract<Act, { op: "invMcpAdjust" | "invHttpAdjust" }>,
): Promise<Reply> => {
  const { base, failures, inventory } = trial;
  const id = inventory.id;
  if (!id) {
    pushFailure(failures, "mutation", "inventory-missing", action.op);
    return { op: action.op, status: 400, outcome: "other" };
  }
  if (action.op === "invMcpAdjust") {
    const result = await callTool(base.tokenAWrite, "update_inventory", {
      id,
      adjust: MCP_INVENTORY_DELTA,
    });
    const quantity = numberField(result.body, "quantity");
    if (
      result.isError ||
      result.httpStatus !== 200 ||
      quantity === null ||
      quantity < 0
    ) {
      pushFailure(
        failures,
        "mutation",
        "mcp-inventory-adjust",
        JSON.stringify({ httpStatus: result.httpStatus, body: result.body }),
      );
      return { op: action.op, status: result.httpStatus, outcome: "other" };
    }
    inventory.acceptedDeltas.push(MCP_INVENTORY_DELTA);
    return { op: action.op, status: 200, outcome: "ok" };
  }
  const result = await trial.clients.a
    .inventories({ id })
    .patch({ adjust: HTTP_INVENTORY_DELTA });
  if (
    result.status !== 200 ||
    !result.data ||
    result.data.id !== id ||
    result.data.quantity < 0
  ) {
    pushFailure(
      failures,
      "mutation",
      "http-inventory-adjust",
      `${result.status} ${JSON.stringify(errorValue(result.error))}`,
    );
    return { op: action.op, status: result.status, outcome: "other" };
  }
  inventory.acceptedDeltas.push(HTTP_INVENTORY_DELTA);
  return { op: action.op, status: 200, outcome: "ok" };
};

const actProductRoundTrip = async (
  trial: Trial,
  action: Extract<Act, { op: "productRoundTrip" }>,
): Promise<Reply> => {
  const { failures, product } = trial;
  const httpName = `http trip ${trial.suffix}`;
  const mcpName = `mcp trip ${trial.suffix}`;
  const httpResult = await trial.clients.a.products({ id: product.id }).patch(
    { translations: { update: [{ locale: LOCALE, name: httpName }] } },
    { headers: { "x-version": action.version } },
  );
  if (
    httpResult.status !== 200 ||
    !httpResult.data ||
    httpResult.data.version !== action.version + 1 ||
    httpResult.data.translations[LOCALE]?.name !== httpName
  ) {
    pushFailure(
      failures,
      "mutation",
      "http-product-roundtrip",
      `${httpResult.status} ${JSON.stringify(errorValue(httpResult.error))}`,
    );
    return { op: "productRoundTrip", status: httpResult.status, outcome: "other" };
  }
  product.version = httpResult.data.version;
  product.successes += 1;
  product.name = httpName;
  product.status = httpResult.data.status as string;
  const mcpResult = await callTool(trial.base.tokenAWrite, "update_product", {
    id: product.id,
    x_version: product.version,
    translations: { update: [{ locale: LOCALE, name: mcpName }] },
  });
  if (mcpResult.isError || mcpResult.httpStatus !== 200) {
    pushFailure(
      failures,
      "mutation",
      "mcp-product-roundtrip",
      JSON.stringify({ httpStatus: mcpResult.httpStatus, body: mcpResult.body }),
    );
    return { op: "productRoundTrip", status: mcpResult.httpStatus, outcome: "other" };
  }
  const version = numberField(mcpResult.body, "version");
  const name = translationName(mcpResult.body);
  if (version !== product.version + 1 || name !== mcpName) {
    pushFailure(
      failures,
      "mutation",
      "mcp-product-roundtrip-shape",
      JSON.stringify({ version, name, body: mcpResult.body }),
    );
    return { op: "productRoundTrip", status: 200, outcome: "other" };
  }
  product.version = version;
  product.successes += 1;
  product.name = name;
  product.status =
    stringField(mcpResult.body, "status") ?? product.status;
  return { op: "productRoundTrip", status: 200, outcome: "ok" };
};

const actRaceProduct = async (
  trial: Trial,
  action: Extract<Act, { op: "raceMcpProduct" | "raceHttpProduct" }>,
): Promise<Reply> => {
  const { failures, product } = trial;
  const name =
    action.op === "raceMcpProduct"
      ? `mcp race ${trial.suffix} one`
      : `http race ${trial.suffix} two`;
  if (action.op === "raceMcpProduct") {
    const result = await callTool(trial.base.tokenAWrite, "update_product", {
      id: product.id,
      x_version: action.version,
      translations: { update: [{ locale: LOCALE, name }] },
    });
    if (!result.isError && result.httpStatus === 200) {
      const version = numberField(result.body, "version");
      const readName = translationName(result.body);
      if (version !== action.version + 1 || readName !== name) {
        pushFailure(
          failures,
          "mutation",
          "mcp-product-race-ok-shape",
          JSON.stringify({ version, readName, body: result.body }),
        );
        return { op: action.op, status: 200, outcome: "other" };
      }
      product.version = version;
      product.successes += 1;
      product.name = name;
      product.status = stringField(result.body, "status") ?? product.status;
      return { op: action.op, status: 200, outcome: "ok" };
    }
    if (result.isError && toolErrorStatus(result) === 409) {
      const code = toolErrorCode(result);
      const current = numberField(result.body, "version");
      if (code !== "VERSION_CONFLICT") {
        pushFailure(
          failures,
          "mutation",
          "mcp-product-conflict-code",
          String(code),
        );
      }
      if (current !== action.version + 1) {
        pushFailure(
          failures,
          "mutation",
          "mcp-product-conflict-version",
          `${current} != ${action.version + 1}`,
        );
      }
      return { op: action.op, status: 409, code, outcome: "conflict" };
    }
    pushFailure(
      failures,
      "mutation",
      "mcp-product-race-unexpected",
      JSON.stringify({ httpStatus: result.httpStatus, body: result.body }),
    );
    return {
      op: action.op,
      status: toolErrorStatus(result) ?? result.httpStatus,
      outcome: "other",
    };
  }
  const result = await trial.clients.a.products({ id: product.id }).patch(
    { translations: { update: [{ locale: LOCALE, name }] } },
    { headers: { "x-version": action.version } },
  );
  if (result.status === 200 && result.data) {
    const version = result.data.version;
    const readName = result.data.translations[LOCALE]?.name ?? null;
    if (version !== action.version + 1 || readName !== name) {
      pushFailure(
        failures,
        "mutation",
        "http-product-race-ok-shape",
        JSON.stringify({ version, readName }),
      );
      return { op: action.op, status: 200, outcome: "other" };
    }
    product.version = version;
    product.successes += 1;
    product.name = name;
    product.status = result.data.status as string;
    return { op: action.op, status: 200, outcome: "ok" };
  }
  if (result.status === 409) {
    const code = errorCode(result.error);
    const current = numberField(errorValue(result.error), "version");
    if (code !== "VERSION_CONFLICT") {
      pushFailure(
        failures,
        "mutation",
        "http-product-conflict-code",
        String(code),
      );
    }
    if (current !== action.version + 1) {
      pushFailure(
        failures,
        "mutation",
        "http-product-conflict-version",
        `${current} != ${action.version + 1}`,
      );
    }
    return { op: action.op, status: 409, code, outcome: "conflict" };
  }
  pushFailure(
    failures,
    "mutation",
    "http-product-race-unexpected",
    `${result.status} ${JSON.stringify(errorValue(result.error))}`,
  );
  return { op: action.op, status: result.status, outcome: "other" };
};

const actCancelOrder = async (trial: Trial): Promise<Reply> => {
  const { base, failures, orderCancel } = trial;
  const invalid = await callTool(base.tokenAWrite, "update_order_status", {
    id: orderCancel.id,
    status: "REFUNDED",
  });
  if (
    !(
      invalid.isError &&
      toolErrorStatus(invalid) === 409 &&
      toolErrorCode(invalid) === "INVALID_STATUS_TRANSITION"
    )
  ) {
    pushFailure(
      failures,
      "mutation",
      "mcp-order-invalid-transition",
      JSON.stringify({ isError: invalid.isError, body: invalid.body }),
    );
  }
  const result = await callTool(base.tokenAWrite, "update_order_status", {
    id: orderCancel.id,
    status: "CANCELLED",
  });
  if (result.isError || result.httpStatus !== 200) {
    pushFailure(
      failures,
      "mutation",
      "mcp-cancel-order",
      JSON.stringify({ httpStatus: result.httpStatus, body: result.body }),
    );
    return {
      op: "cancelOrder",
      status: result.httpStatus,
      outcome: "other",
    };
  }
  const status = stringField(result.body, "status");
  if (status !== "CANCELLED") {
    pushFailure(
      failures,
      "mutation",
      "mcp-cancel-order-status",
      String(status),
    );
    return { op: "cancelOrder", status: 200, outcome: "other" };
  }
  orderCancel.status = status;
  const second = await trial.clients.a
    .orders({ id: orderCancel.id })
    .status.patch({ status: "CANCELLED" });
  if (
    second.status !== 409 ||
    errorCode(second.error) !== "INVALID_STATUS_TRANSITION"
  ) {
    pushFailure(
      failures,
      "mutation",
      "order-cancel-second-409",
      `${second.status} ${errorCode(second.error)}`,
    );
  }
  return { op: "cancelOrder", status: 200, outcome: "ok" };
};

const parcelOf = (body: Rec | null): ParcelView => {
  const fulfillments = Array.isArray(body?.fulfillments)
    ? body.fulfillments
    : [];
  const parcel = asRecord(fulfillments[0]);
  return {
    id: stringField(parcel, "id"),
    status: stringField(parcel, "status"),
    trackingNumber: stringField(parcel, "trackingNumber"),
  };
};

const actRaceShip = async (
  trial: Trial,
  action: Extract<Act, { op: "raceMcpShip" | "raceHttpShip" }>,
): Promise<Reply> => {
  const { base, failures, orderShip } = trial;
  const trackingNumber =
    action.op === "raceMcpShip"
      ? `TRACK-${trial.suffix}-M`
      : `TRACK-${trial.suffix}-H`;
  if (action.op === "raceMcpShip") {
    const result = await callTool(base.tokenAWrite, "update_fulfillment", {
      id: orderShip.id,
      fulfillmentId: orderShip.fulfillmentId,
      status: "SHIPPED",
      trackingNumber,
    });
    if (!result.isError && result.httpStatus === 200) {
      const orderStatus = stringField(result.body, "status");
      const shipping = stringField(result.body, "shipping");
      const parcel = parcelOf(result.body);
      if (
        shipping !== "SHIPPED" ||
        orderStatus !== "PAID" ||
        parcel.id !== orderShip.fulfillmentId ||
        parcel.status !== "SHIPPED" ||
        parcel.trackingNumber !== trackingNumber
      ) {
        pushFailure(
          failures,
          "mutation",
          "mcp-ship-order-shape",
          JSON.stringify(result.body),
        );
        return { op: action.op, status: 200, outcome: "other" };
      }
      orderShip.shippingStatus = "SHIPPED";
      orderShip.trackingNumber = parcel.trackingNumber;
      return { op: action.op, status: 200, outcome: "ok" };
    }
    if (result.isError && toolErrorStatus(result) === 409) {
      const code = toolErrorCode(result);
      if (code !== "INVALID_FULFILLMENT_TRANSITION") {
        pushFailure(
          failures,
          "mutation",
          "mcp-ship-order-conflict-code",
          String(code),
        );
      }
      return { op: action.op, status: 409, code, outcome: "conflict" };
    }
    pushFailure(
      failures,
      "mutation",
      "mcp-ship-order-unexpected",
      JSON.stringify({ httpStatus: result.httpStatus, body: result.body }),
    );
    return {
      op: action.op,
      status: toolErrorStatus(result) ?? result.httpStatus,
      outcome: "other",
    };
  }
  const result = await trial.clients.a
    .orders({ id: orderShip.id })
    .fulfillments({ fulfillmentId: orderShip.fulfillmentId })
    .patch({
      status: "SHIPPED",
      trackingNumber,
    });
  if (result.status === 200 && result.data) {
    const parcel = result.data.fulfillments[0];
    if (
      !parcel ||
      result.data.shipping !== "SHIPPED" ||
      result.data.status !== "PAID" ||
      parcel.id !== orderShip.fulfillmentId ||
      parcel.status !== "SHIPPED" ||
      parcel.trackingNumber !== trackingNumber
    ) {
      pushFailure(
        failures,
        "mutation",
        "http-ship-order-shape",
        JSON.stringify({
          shipping: result.data.shipping,
          status: result.data.status,
          parcel,
        }),
      );
      return { op: action.op, status: 200, outcome: "other" };
    }
    orderShip.shippingStatus = "SHIPPED";
    orderShip.trackingNumber = parcel.trackingNumber;
    return { op: action.op, status: 200, outcome: "ok" };
  }
  if (result.status === 409) {
    const code = errorCode(result.error);
    if (code !== "INVALID_FULFILLMENT_TRANSITION") {
      pushFailure(
        failures,
        "mutation",
        "http-ship-order-conflict-code",
        String(code),
      );
    }
    return { op: action.op, status: 409, code, outcome: "conflict" };
  }
  pushFailure(
    failures,
    "mutation",
    "http-ship-order-unexpected",
    `${result.status} ${JSON.stringify(errorValue(result.error))}`,
  );
  return { op: action.op, status: result.status, outcome: "other" };
};

const actTrial = async (trial: Trial, action: Act): Promise<Reply> => {
  if (trial.counts[action.op] > 0) {
    return { op: action.op, status: 0, outcome: "ok", skipped: true };
  }
  trial.counts[action.op] += 1;
  if (action.op === "authAndKeys") {
    const probe = await actProbeAuth(trial);
    if (probe.outcome !== "ok") {
      return { op: "authAndKeys", status: probe.status, outcome: probe.outcome };
    }
    const created = await actCreateKeys(trial);
    if (created.outcome !== "ok") {
      return {
        op: "authAndKeys",
        status: created.status,
        outcome: created.outcome,
      };
    }
    const checked = await actCheckKeys(trial);
    if (checked.outcome !== "ok") {
      return {
        op: "authAndKeys",
        status: checked.status,
        outcome: checked.outcome,
      };
    }
    const deleted = await actDeleteKeys(trial);
    return {
      op: "authAndKeys",
      status: deleted.status,
      outcome: deleted.outcome,
    };
  }
  if (action.op === "setupWrites") {
    const created = await actCreateInventory(trial);
    if (created.outcome !== "ok") {
      return {
        op: "setupWrites",
        status: created.status,
        outcome: created.outcome,
      };
    }
    const product = await actProductRoundTrip(trial, {
      op: "productRoundTrip",
      version: action.version,
    });
    if (product.outcome !== "ok") {
      return { op: "setupWrites", status: product.status, outcome: product.outcome };
    }
    const cancelled = await actCancelOrder(trial);
    return {
      op: "setupWrites",
      status: cancelled.status,
      outcome: cancelled.outcome,
    };
  }
  if (action.op === "probeAuth") {
    return await actProbeAuth(trial);
  }
  if (action.op === "createKeys") {
    return await actCreateKeys(trial);
  }
  if (action.op === "checkKeys") {
    return await actCheckKeys(trial);
  }
  if (action.op === "deleteKeys") {
    return await actDeleteKeys(trial);
  }
  if (action.op === "createInventory") {
    return await actCreateInventory(trial);
  }
  if (action.op === "invMcpAdjust" || action.op === "invHttpAdjust") {
    return await actInventoryAdjust(trial, action);
  }
  if (action.op === "productRoundTrip") {
    return await actProductRoundTrip(trial, action);
  }
  if (action.op === "raceMcpProduct" || action.op === "raceHttpProduct") {
    return await actRaceProduct(trial, action);
  }
  if (action.op === "cancelOrder") {
    return await actCancelOrder(trial);
  }
  if (action.op === "raceMcpShip" || action.op === "raceHttpShip") {
    return await actRaceShip(trial, action);
  }
  throw new Error(`unhandled action ${JSON.stringify(action)}`);
};

const orderView = async (
  trial: Trial,
  id: string,
): Promise<OrderViewSnap> => {
  const [httpResult, mcpResult] = await Promise.all([
    trial.clients.a.orders({ id }).get(),
    callTool(trial.base.tokenAWrite, "get_order", { id }),
  ]);
  const parcel = httpResult.data?.fulfillments[0];
  return {
    http: {
      status: httpResult.status,
      orderStatus: httpResult.data?.status ?? null,
      shipping: httpResult.data?.shipping ?? null,
      parcel: {
        id: parcel?.id ?? null,
        status: parcel?.status ?? null,
        trackingNumber: parcel?.trackingNumber ?? null,
      },
      number: httpResult.data?.number ?? null,
    },
    mcp: {
      httpStatus: mcpResult.httpStatus,
      isError: mcpResult.isError,
      errorStatus: toolErrorStatus(mcpResult),
      orderStatus: stringField(mcpResult.body, "status"),
      shipping: stringField(mcpResult.body, "shipping"),
      parcel: parcelOf(mcpResult.body),
      number: numberField(mcpResult.body, "number"),
    },
  };
};

const productView = async (
  trial: Trial,
  id: string,
): Promise<{ http: HttpProductSnap; mcp: McpProductSnap }> => {
  const [httpResult, mcpResult] = await Promise.all([
    trial.clients.a.products({ id }).get({ query: { locale: LOCALE } }),
    callTool(trial.base.tokenAWrite, "get_product", { id, locale: LOCALE }),
  ]);
  return {
    http: {
      status: httpResult.status,
      version: httpResult.data?.version ?? null,
      name: httpResult.data?.translations[LOCALE]?.name ?? null,
      productStatus: httpResult.data?.status ?? null,
    },
    mcp: {
      httpStatus: mcpResult.httpStatus,
      isError: mcpResult.isError,
      errorStatus: toolErrorStatus(mcpResult),
      version: numberField(mcpResult.body, "version"),
      name: translationName(mcpResult.body),
      productStatus: stringField(mcpResult.body, "status"),
    },
  };
};

const observeTrial = async (trial: Trial): Promise<Snap> => {
  const { base } = trial;
  const inventorySnapshot = async (): Promise<Snap["inventory"]> => {
    const id = trial.inventory.id;
    if (!id) {
      return null;
    }
    const [httpResult, mcpResult] = await Promise.all([
      trial.clients.a.inventories({ id }).get(),
      callTool(base.tokenAWrite, "get_inventory", { id }),
    ]);
    return {
      id,
      initialQuantity: trial.inventory.initialQuantity,
      acceptedDeltas: [...trial.inventory.acceptedDeltas],
      expectedQuantity:
        trial.inventory.initialQuantity +
        trial.inventory.acceptedDeltas.reduce((sum, delta) => sum + delta, 0),
      http: {
        status: httpResult.status,
        quantity: httpResult.data?.quantity ?? null,
        reserved: httpResult.data?.reserved ?? null,
        name: httpResult.data?.name ?? null,
        dimension: httpResult.data?.dimension ?? null,
        lowStockAt: httpResult.data?.lowStockAt ?? null,
      },
      mcp: {
        httpStatus: mcpResult.httpStatus,
        isError: mcpResult.isError,
        errorStatus: toolErrorStatus(mcpResult),
        quantity: numberField(mcpResult.body, "quantity"),
        reserved: numberField(mcpResult.body, "reserved"),
        name: stringField(mcpResult.body, "name"),
        dimension: stringField(mcpResult.body, "dimension"),
        lowStockAt: numberField(mcpResult.body, "lowStockAt"),
      },
    };
  };
  const [
    product,
    keyTarget,
    inventory,
    shipView,
    cancelView,
    foreignHttpA,
    foreignMcpA,
    foreignHttpB,
    foreignMcpB,
    listing,
    priceListListing,
    cartKey,
    level,
    reserved,
    orderNumber,
    orderDiscount,
  ] = await Promise.all([
    productView(trial, trial.product.id),
    productView(trial, trial.keyTarget.id),
    inventorySnapshot(),
    orderView(trial, trial.orderShip.id),
    orderView(trial, trial.orderCancel.id),
    trial.clients.a
      .products({ id: trial.foreignProductId })
      .get({ query: { locale: LOCALE } }),
    callTool(base.tokenAWrite, "get_product", {
      id: trial.foreignProductId,
      locale: LOCALE,
    }),
    trial.clients.b
      .products({ id: trial.foreignProductId })
      .get({ query: { locale: LOCALE } }),
    callTool(base.tokenBWrite, "get_product", {
      id: trial.foreignProductId,
      locale: LOCALE,
    }),
    listingDrift(testDb),
    priceListListingDrift(testDb),
    cartKeyDrift(testDb),
    levelDrift(testDb),
    reservedDrift(testDb),
    orderNumberDrift(testDb),
    orderDiscountDrift(testDb),
  ]);
  return {
    suffix: trial.suffix,
    counts: { ...trial.counts },
    failures: {
      auth: [...trial.failures.auth],
      mutation: [...trial.failures.mutation],
      parity: [...trial.failures.parity],
    },
    keys: {
      ready: Boolean(
        trial.keys.aId &&
          trial.keys.aNew &&
          trial.keys.readId &&
          trial.keys.readKey &&
          trial.keys.bId &&
          trial.keys.bKey,
      ),
    },
    product: {
      ...product,
      model: {
        version: trial.product.version,
        initialVersion: trial.product.initialVersion,
        successes: trial.product.successes,
        name: trial.product.name,
        status: trial.product.status,
      },
    },
    keyTarget: {
      ...keyTarget,
      model: {
        version: trial.keyTarget.version,
        initialVersion: trial.keyTarget.initialVersion,
        successes: trial.keyTarget.successes,
        name: trial.keyTarget.name,
        status: trial.keyTarget.status,
      },
    },
    foreign: {
      aToB: {
        httpStatus: foreignHttpA.status,
        mcpHttpStatus: foreignMcpA.httpStatus,
        mcpIsError: foreignMcpA.isError,
        mcpErrorStatus: toolErrorStatus(foreignMcpA),
      },
      bOwn: {
        httpStatus: foreignHttpB.status,
        httpVersion: foreignHttpB.data?.version ?? null,
        httpName: foreignHttpB.data?.translations[LOCALE]?.name ?? null,
        mcpVersion: numberField(foreignMcpB.body, "version"),
        mcpName: translationName(foreignMcpB.body),
      },
    },
    inventory,
    orders: {
      ship: {
        ...shipView,
        model: {
          shippingStatus: trial.orderShip.shippingStatus,
          trackingNumber: trial.orderShip.trackingNumber,
        },
      },
      cancel: {
        ...cancelView,
        model: { status: trial.orderCancel.status },
      },
    },
    drifts: {
      listing: listing.map(String),
      priceListListing: priceListListing.map(
        ({ priceListId, productId }) => `${priceListId}:${productId}`,
      ),
      cartKey: cartKey.map(String),
      level: level.map(String),
      reserved: reserved.map(String),
      orderNumber: orderNumber.map(String),
      orderDiscount: orderDiscount.map(String),
    },
  };
};

const suffixOf = (seed: bigint) => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  let rest = seed < 0n ? -seed : seed;
  let suffix = "";
  for (let index = 0; index < 12; index += 1) {
    suffix += alphabet[Number(rest % 26n)];
    rest /= 26n;
  }
  return suffix;
};

const lettersOf = (value: number) => {
  let n = value;
  let letters = "";
  do {
    letters = String.fromCharCode(97 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
};

let trialSequence = 0;

const world = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const base = await ensureReady();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;
    return await openTrial(base, suffix);
  },
  act: actTrial,
  observe: observeTrial,
  close: () => {},
});

interface State {
  product: Record<string, { conflict: number; ok: number; other: number }>;
  ship: Record<string, { conflict: number; ok: number; other: number }>;
}

export default test<Act, State, { world: typeof world }>({
  id: "mcp-behavior-races",
  description:
    "MCP auth, API keys, tool mutations and races mirror HTTP routes and leave no derived-data drift.",
  maxSteps: 16,
  concurrency: 2,
  hosts: { world },
  state: () => ({ product: {}, ship: {} }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.world;
    const c = s.counts;
    const version = s.product.http.version ?? s.product.model.version;
    if (c.authAndKeys < 1) {
      return [choice<Act>({ op: "authAndKeys" })];
    }
    if (c.setupWrites < 1) {
      return [choice<Act>({ op: "setupWrites", version })];
    }
    if (!s.inventory) {
      return [];
    }
    const inventoryActs: Choice<Act>[] = [];
    if (c.invMcpAdjust < 1) {
      inventoryActs.push(choice<Act>({ op: "invMcpAdjust" }));
    }
    if (c.invHttpAdjust < 1) {
      inventoryActs.push(choice<Act>({ op: "invHttpAdjust" }));
    }
    if (inventoryActs.length > 0) {
      return inventoryActs;
    }
    if (c.raceMcpProduct < 1 || c.raceHttpProduct < 1) {
      const acts: Choice<Act>[] = [];
      if (c.raceMcpProduct < 1) {
        acts.push(choice<Act>({ op: "raceMcpProduct", version }));
      }
      if (c.raceHttpProduct < 1) {
        acts.push(choice<Act>({ op: "raceHttpProduct", version }));
      }
      if (acts.length > 0) {
        return acts;
      }
    }
    if (c.raceMcpShip < 1 || c.raceHttpShip < 1) {
      const acts: Choice<Act>[] = [];
      if (c.raceMcpShip < 1) {
        acts.push(choice<Act>({ op: "raceMcpShip" }));
      }
      if (c.raceHttpShip < 1) {
        acts.push(choice<Act>({ op: "raceHttpShip" }));
      }
      if (acts.length > 0) {
        return acts;
      }
    }
    return [];
  },
  act(w, action) {
    w.hosts.world.send(action);
  },
  reply(w, sent, raw) {
    const action = sent.action as Act;
    const reply = raw as Reply;
    if (reply.skipped) {
      return;
    }
    const step = String(sent.step);
    if (action.op === "raceMcpProduct" || action.op === "raceHttpProduct") {
      bumpRound(w.state.product, step, reply.outcome);
    }
    if (action.op === "raceMcpShip" || action.op === "raceHttpShip") {
      bumpRound(w.state.ship, step, reply.outcome);
    }
  },
  check(w) {
    const s = w.snapshots.world;
    assert(
      s.failures.auth.length === 0,
      "mcp-auth-failures",
      s.failures.auth.join("; "),
    );
    assert(
      s.failures.mutation.length === 0,
      "mcp-mutation-failures",
      s.failures.mutation.join("; "),
    );
    assert(
      s.failures.parity.length === 0,
      "mcp-parity-failures",
      s.failures.parity.join("; "),
    );
    assert(
      s.drifts.listing.length === 0,
      "mcp-listing-drift-empty",
      s.drifts.listing.join(","),
    );
    assert(
      s.drifts.priceListListing.length === 0,
      "mcp-price-list-listing-drift-empty",
      s.drifts.priceListListing.join(","),
    );
    assert(
      s.drifts.cartKey.length === 0,
      "mcp-cart-key-drift-empty",
      s.drifts.cartKey.join(","),
    );
    assert(
      s.drifts.level.length === 0,
      "mcp-level-drift-empty",
      s.drifts.level.join(","),
    );
    assert(
      s.drifts.reserved.length === 0,
      "mcp-reserved-drift-empty",
      s.drifts.reserved.join(","),
    );
    assert(
      s.drifts.orderNumber.length === 0,
      "mcp-order-number-drift-empty",
      s.drifts.orderNumber.join(","),
    );
    assert(
      s.drifts.orderDiscount.length === 0,
      "mcp-order-discount-drift-empty",
      s.drifts.orderDiscount.join(","),
    );
    assert(
      s.product.http.status === 200 &&
        s.product.mcp.httpStatus === 200 &&
        !s.product.mcp.isError,
      "mcp-product-readable-both-surfaces",
      JSON.stringify({ http: s.product.http, mcp: s.product.mcp }),
    );
    assert(
      s.product.model.version ===
        s.product.model.initialVersion + s.product.model.successes,
      "mcp-product-version-exact",
      JSON.stringify(s.product.model),
    );
    assert(
      s.product.http.version === s.product.model.version &&
        s.product.mcp.version === s.product.model.version,
      "mcp-product-version-parity",
      JSON.stringify({
        model: s.product.model,
        http: s.product.http,
        mcp: s.product.mcp,
      }),
    );
    assert(
      s.product.http.name === s.product.model.name &&
        s.product.mcp.name === s.product.model.name,
      "mcp-product-name-parity",
      JSON.stringify({ model: s.product.model, http: s.product.http, mcp: s.product.mcp }),
    );
    assert(
      s.product.http.productStatus === s.product.model.status &&
        s.product.mcp.productStatus === s.product.model.status,
      "mcp-product-status-parity",
      JSON.stringify({
        model: s.product.model,
        http: s.product.http,
        mcp: s.product.mcp,
      }),
    );
    assert(
      s.keyTarget.http.status === 200 &&
        s.keyTarget.mcp.httpStatus === 200 &&
        !s.keyTarget.mcp.isError,
      "mcp-key-product-readable-both-surfaces",
      JSON.stringify({ http: s.keyTarget.http, mcp: s.keyTarget.mcp }),
    );
    assert(
      s.keyTarget.model.version ===
        s.keyTarget.model.initialVersion + s.keyTarget.model.successes,
      "mcp-key-product-version-exact",
      JSON.stringify(s.keyTarget.model),
    );
    assert(
      s.keyTarget.http.version === s.keyTarget.model.version &&
        s.keyTarget.mcp.version === s.keyTarget.model.version &&
        s.keyTarget.http.name === s.keyTarget.model.name &&
        s.keyTarget.mcp.name === s.keyTarget.model.name &&
        s.keyTarget.http.productStatus === s.keyTarget.model.status &&
        s.keyTarget.mcp.productStatus === s.keyTarget.model.status,
      "mcp-key-product-parity",
      JSON.stringify({
        model: s.keyTarget.model,
        http: s.keyTarget.http,
        mcp: s.keyTarget.mcp,
      }),
    );
    assert(
      s.foreign.aToB.httpStatus === 404 &&
        s.foreign.aToB.mcpHttpStatus === 200 &&
        s.foreign.aToB.mcpIsError &&
        s.foreign.aToB.mcpErrorStatus === 404,
      "mcp-cross-org-product-hidden",
      JSON.stringify(s.foreign.aToB),
    );
    assert(
      s.foreign.bOwn.httpStatus === 200 &&
        s.foreign.bOwn.httpVersion === s.foreign.bOwn.mcpVersion &&
        s.foreign.bOwn.httpName === s.foreign.bOwn.mcpName &&
        s.foreign.bOwn.httpVersion !== null &&
        s.foreign.bOwn.httpName !== null,
      "mcp-foreign-own-product-parity",
      JSON.stringify(s.foreign.bOwn),
    );
    if (s.inventory) {
      assert(
        s.inventory.http.status === 200 &&
          s.inventory.mcp.httpStatus === 200 &&
          !s.inventory.mcp.isError,
        "mcp-inventory-readable-both-surfaces",
        JSON.stringify({ http: s.inventory.http, mcp: s.inventory.mcp }),
      );
      assert(
        s.inventory.http.quantity === s.inventory.expectedQuantity &&
          s.inventory.mcp.quantity === s.inventory.expectedQuantity,
        "mcp-inventory-quantity-exact",
        JSON.stringify({
          expected: s.inventory.expectedQuantity,
          deltas: s.inventory.acceptedDeltas,
          http: s.inventory.http.quantity,
          mcp: s.inventory.mcp.quantity,
        }),
      );
      assert(
        s.inventory.http.quantity === s.inventory.mcp.quantity &&
          s.inventory.http.reserved === s.inventory.mcp.reserved &&
          s.inventory.http.name === s.inventory.mcp.name &&
          s.inventory.http.dimension === s.inventory.mcp.dimension &&
          s.inventory.http.lowStockAt === s.inventory.mcp.lowStockAt,
        "mcp-inventory-parity",
        JSON.stringify({ http: s.inventory.http, mcp: s.inventory.mcp }),
      );
      assert(
        (s.inventory.http.quantity ?? -1) >= 0 &&
          s.inventory.http.reserved === 0,
        "mcp-inventory-non-negative",
        JSON.stringify(s.inventory.http),
      );
    }
    const ship = s.orders.ship;
    assert(
      ship.http.status === 200 &&
        ship.mcp.httpStatus === 200 &&
        !ship.mcp.isError,
      "mcp-ship-order-readable-both-surfaces",
      JSON.stringify(ship),
    );
    assert(
      ship.http.orderStatus === ship.mcp.orderStatus &&
        ship.http.shipping === ship.mcp.shipping &&
        ship.http.parcel.id === ship.mcp.parcel.id &&
        ship.http.parcel.status === ship.mcp.parcel.status &&
        ship.http.parcel.trackingNumber === ship.mcp.parcel.trackingNumber &&
        ship.http.number === ship.mcp.number &&
        ship.http.orderStatus === "PAID",
      "mcp-ship-order-parity",
      JSON.stringify(ship),
    );
    assert(
      ship.http.shipping === ship.model.shippingStatus &&
        ship.http.parcel.status === ship.model.shippingStatus &&
        ship.http.parcel.trackingNumber === ship.model.trackingNumber,
      "mcp-ship-order-model-matches",
      JSON.stringify(ship),
    );
    const cancel = s.orders.cancel;
    assert(
      cancel.http.status === 200 &&
        cancel.mcp.httpStatus === 200 &&
        !cancel.mcp.isError,
      "mcp-cancel-order-readable-both-surfaces",
      JSON.stringify(cancel),
    );
    assert(
      cancel.http.orderStatus === cancel.mcp.orderStatus &&
        cancel.http.shipping === cancel.mcp.shipping &&
        cancel.http.parcel.id === cancel.mcp.parcel.id &&
        cancel.http.parcel.status === cancel.mcp.parcel.status &&
        cancel.http.parcel.trackingNumber ===
          cancel.mcp.parcel.trackingNumber &&
        cancel.http.number === cancel.mcp.number &&
        cancel.http.orderStatus === cancel.model.status,
      "mcp-cancel-order-parity",
      JSON.stringify(cancel),
    );
    for (const round of Object.values(w.state.product)) {
      const total = round.ok + round.conflict + round.other;
      assert(
        round.other === 0,
        "mcp-product-race-no-unexpected",
        JSON.stringify(round),
      );
      if (total >= 2) {
        assert(
          round.ok === 1 && round.conflict === total - 1,
          "mcp-product-race-single-winner",
          JSON.stringify(round),
        );
      } else if (total === 1) {
        assert(
          round.ok === 1,
          "mcp-product-race-single-action-wins",
          JSON.stringify(round),
        );
      }
    }
    for (const round of Object.values(w.state.ship)) {
      const total = round.ok + round.conflict + round.other;
      assert(
        round.other === 0,
        "mcp-ship-race-no-unexpected",
        JSON.stringify(round),
      );
      if (total >= 2) {
        assert(
          round.ok === 1 && round.conflict === total - 1,
          "mcp-ship-race-single-winner",
          JSON.stringify(round),
        );
      }
    }
    if (s.counts.raceMcpShip === 1 && s.counts.raceHttpShip === 1) {
      const totalOk = Object.values(w.state.ship).reduce(
        (sum, round) => sum + round.ok,
        0,
      );
      const totalConflict = Object.values(w.state.ship).reduce(
        (sum, round) => sum + round.conflict,
        0,
      );
      const totalOther = Object.values(w.state.ship).reduce(
        (sum, round) => sum + round.other,
        0,
      );
      assert(
        totalOk === 1 && totalConflict === 1 && totalOther === 0,
        "mcp-ship-race-one-winner-total",
        JSON.stringify({ totalOk, totalConflict, totalOther }),
      );
    }
  },
});
