import type { Choice } from "@anomaly/tear/mbt";

import { spiceWorldStoreId, testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { Elysia } = await import("elysia");
const { productsRouter } = await import("@rechop/server/modules/products");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { locationRouter, stockPoolRouter } =
  await import("@rechop/server/modules/locations");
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
  createTestCategory,
  createTestOrder,
  createTestStock,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  ownStock,
  translated,
} = await import("../utils/helper");
const {
  allocationDrift,
  bundleStockDrift,
  fulfillmentDrift,
  levelDrift,
  listingDrift,
  orderNumberDrift,
  priceListListingDrift,
  reservedDrift,
  storeStockDrift,
  surchargeDrift,
  unusedPriceListDrift,
} = await import("../utils/drift");
const { eq } = await import("drizzle-orm");
const {
  oauthClientTable,
  oauthConsentTable,
  orderItemInventoryTable,
  orderItemTable,
} = await import("../../drizzle/schema");

const mcpApi = new Elysia()
  .use(productsRouter)
  .use(inventoryRouter)
  .use(ordersRouter);
const mcpApp = aiRouter(mcpApi);
const publicStores = treaty(storeRouter);
const image = `${import.meta.dir}/../public/cumin.webp`;
const productImage = file(image);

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

const arrayOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

const recordsOf = (value: unknown): Rec[] =>
  arrayOf(value).flatMap((item) => {
    const rec = asRecord(item);
    return rec ? [rec] : [];
  });

const errorValue = (error: unknown): Rec =>
  recordOf((error as { value?: unknown } | null)?.value);

const errorCode = (error: unknown): string | null =>
  stringField(errorValue(error), "code");

const numbersOf = (value: unknown): Record<string, number> =>
  Object.fromEntries(
    Object.entries(recordOf(value)).flatMap(([key, raw]) =>
      typeof raw === "number" ? [[key, raw] as const] : [],
    ),
  );

const entriesOf = (amounts: Record<string, number>) =>
  Object.entries(amounts).map(([storeId, amount]) => ({ storeId, amount }));

const sameNumbers = (
  left: Record<string, number>,
  right: Record<string, number>,
) =>
  JSON.stringify(Object.entries(left).sort()) ===
  JSON.stringify(Object.entries(right).sort());

const sameOptionMaps = (
  left: Record<string, Record<string, number>>,
  right: Record<string, Record<string, number>>,
) => {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return (
    JSON.stringify(leftKeys) === JSON.stringify(rightKeys) &&
    leftKeys.every((key) => sameNumbers(left[key] ?? {}, right[key] ?? {}))
  );
};

const sorted = (values: string[]) => [...values].toSorted();

const idsOf = (value: unknown) =>
  recordsOf(value).flatMap((row) => {
    const id = stringField(row, "id");
    return id ? [id] : [];
  });

const sameIds = (left: unknown, right: string[]) =>
  JSON.stringify(idsOf(left)) === JSON.stringify(right);

const sameSortedIds = (left: unknown, right: string[]) =>
  JSON.stringify(sorted(idsOf(left))) === JSON.stringify(sorted(right));

interface ToolReply {
  body: unknown;
  challenge: string;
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
    return {
      httpStatus: response.status,
      isError: true,
      body: null,
      challenge: response.headers.get("www-authenticate") ?? "",
    };
  }
  const payload = asRecord(await response.json());
  const result = asRecord(payload?.result);
  const content = arrayOf(result?.content);
  const text = stringField(asRecord(content[0]), "text");
  if (!(result && typeof result.isError === "boolean" && text !== null)) {
    return {
      httpStatus: response.status,
      isError: true,
      body: null,
      challenge: "",
    };
  }
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return {
    httpStatus: response.status,
    isError: result.isError,
    body,
    challenge: "",
  };
};

const toolErrorStatus = (reply: ToolReply): number | null =>
  reply.isError ? numberField(recordOf(reply.body), "status") : null;

const toolErrorCode = (reply: ToolReply): string | null =>
  reply.isError ? stringField(recordOf(reply.body), "code") : null;

const sessionOf = async (organization: "shop" | "own") => {
  const session = await createSession(testDb, "member", { organization });
  if (!session.organizationId) {
    throw new Error("member session has no organization");
  }
  return { ...session, organizationId: session.organizationId };
};

const ready = async () => {
  await mockStripe();
  await mockUtapi();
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

type Counts = Record<
  | "contracts"
  | "apiKeys"
  | "packRead"
  | "racePackMcp"
  | "racePackHttp"
  | "packConfirm"
  | "shelfRead"
  | "shelfAdjust"
  | "parcelValidation"
  | "raceFulfillMcp"
  | "raceFulfillHttp"
  | "shipFulfill"
  | "moveRefused"
  | "raceMoveMcp"
  | "raceMoveHttp"
  | "moveConfirm",
  number
>;

type Act =
  | { op: "contracts" }
  | { op: "apiKeys" }
  | { op: "packRead" }
  | { op: "racePackMcp"; version: number }
  | { op: "racePackHttp"; version: number }
  | { op: "packConfirm" }
  | { op: "shelfRead" }
  | { op: "shelfAdjust" }
  | { op: "parcelValidation" }
  | { op: "raceFulfillMcp" }
  | { op: "raceFulfillHttp" }
  | { op: "shipFulfill" }
  | { op: "moveRefused" }
  | { op: "raceMoveMcp" }
  | { op: "raceMoveHttp" }
  | { op: "moveConfirm" };

type Outcome = "conflict" | "missing" | "ok" | "other";

interface Reply {
  code?: string | null;
  op: string;
  outcome: Outcome;
  skipped?: boolean;
  status: number;
}

interface Round {
  conflict: number;
  missing: number;
  ok: number;
  other: number;
}

interface State {
  fulfill: Record<string, Round>;
  move: Record<string, Round>;
  pack: Record<string, Round>;
}

interface FailureGroup {
  auth: string[];
  contracts: string[];
  mutation: string[];
  parity: string[];
}

interface ProductFixture {
  id: string;
  inventoryId: string;
  price: number;
  variantId: string;
}

interface OrderFixture {
  fulfillmentId: string;
  id: string;
  initialFulfillmentId: string;
  inventoryId: string;
  locationId: string;
  moved: boolean;
  parcelStatus: string;
  shipping: string;
  status: string;
  storeId: string;
  trackingNumber: string | null;
}

interface PackFixture {
  baseSlots: unknown[];
  expectedPrice: Record<string, number>;
  expectedSurcharges: Record<string, number>;
  id: string;
  initialVersion: number;
  pepperPrices: Record<string, number>;
  pepperVariantId: string;
  saltPrices: Record<string, number>;
  saltVariantId: string;
  successes: number;
  variantId: string;
  version: number;
}

interface ShelfFixture {
  away: ProductFixture & { lowStockAt: number };
  categoryId: string;
  here: ProductFixture & { lowStockAt: number };
  hereQuantity: number;
  invPrefix: string;
  sortIds: {
    byLevel: string[];
    byName: string[];
    near: string;
    out: string;
    plenty: string;
    safe: string;
  };
}

const clientsOf = (cookie: string) => ({
  products: treaty(productsRouter, { headers: { cookie } }).products,
  inventories: treaty(inventoryRouter, { headers: { cookie } }).inventories,
  orders: treaty(ordersRouter, { headers: { cookie } }).orders,
  stores: treaty(storeRouter, { headers: { cookie } }).stores,
  locations: treaty(locationRouter, { headers: { cookie } }).locations,
  pools: treaty(stockPoolRouter, { headers: { cookie } })["stock-pools"],
  keys: treaty(organizationRouter, { headers: { cookie } }).organization[
    "api-keys"
  ],
});

type Clients = ReturnType<typeof clientsOf>;

interface Trial {
  base: Ready;
  clients: { a: Clients; b: Clients };
  counts: Counts;
  failures: FailureGroup;
  locations: {
    destId: string;
    emptyId: string;
    principalId: string;
    shelfId: string;
  };
  orders: { o1: OrderFixture; o2: OrderFixture };
  pack: PackFixture;
  shelf: ShelfFixture;
  stores: { poolId: string; store1Id: string; store2Id: string };
  suffix: string;
}

const pushFailure = (
  trial: Trial,
  kind: keyof FailureGroup,
  name: string,
  detail: string,
) => {
  trial.failures[kind].push(`${name}:${detail}`);
};

const expectHttpStatus = (
  trial: Trial,
  kind: keyof FailureGroup,
  name: string,
  actual: number,
  expected: number,
  detail = "",
) => {
  if (actual !== expected) {
    pushFailure(
      trial,
      kind,
      name,
      `${actual} != ${expected}${detail ? ` ${detail}` : ""}`,
    );
  }
};

const expectHttpError = (
  trial: Trial,
  kind: keyof FailureGroup,
  name: string,
  result: { error: unknown; status: number },
  status: number,
  code: string,
) => {
  if (result.status !== status || errorCode(result.error) !== code) {
    pushFailure(
      trial,
      kind,
      name,
      `${result.status}/${errorCode(result.error)} != ${status}/${code} ${JSON.stringify(errorValue(result.error))}`,
    );
  }
};

const expectToolError = (
  trial: Trial,
  kind: keyof FailureGroup,
  name: string,
  reply: ToolReply,
  status: number,
  code?: string,
) => {
  const gotStatus = toolErrorStatus(reply);
  const gotCode = toolErrorCode(reply);
  if (
    !(
      reply.isError &&
      reply.httpStatus === 200 &&
      gotStatus === status &&
      (code === undefined || gotCode === code)
    )
  ) {
    pushFailure(
      trial,
      kind,
      name,
      `${reply.httpStatus}/${reply.isError}/${gotStatus}/${gotCode} != 200/true/${status}/${code ?? "*"} ${JSON.stringify(reply.body)}`,
    );
  }
};

const expectToolOk = (
  trial: Trial,
  kind: keyof FailureGroup,
  name: string,
  reply: ToolReply,
) => {
  if (reply.isError || reply.httpStatus !== 200) {
    pushFailure(
      trial,
      kind,
      name,
      `${reply.httpStatus}/${reply.isError} ${JSON.stringify(reply.body)}`,
    );
    return false;
  }
  return true;
};

const inventoryOfOrder = async (orderId: string) => {
  const [row] = await testDb.db
    .select({
      inventoryId: orderItemInventoryTable.inventoryId,
      orderItemId: orderItemTable.id,
    })
    .from(orderItemTable)
    .innerJoin(
      orderItemInventoryTable,
      eq(orderItemInventoryTable.orderItemId, orderItemTable.id),
    )
    .where(eq(orderItemTable.orderId, orderId));
  if (!row?.inventoryId) {
    throw new Error(`no inventory for order ${orderId}`);
  }
  return row.inventoryId;
};

const slotsOf = (variant: unknown): unknown[] =>
  recordsOf(recordOf(variant).slots).map((slot) => {
    const options = recordsOf(slot.options).map((option) => {
      const variantId = stringField(option, "variantId");
      const inventoryId = stringField(option, "inventoryId");
      const collectionId = stringField(option, "collectionId");
      const surcharges = entriesOf(numbersOf(option.surcharges));
      return {
        ...(variantId ? { variantId } : {}),
        ...(inventoryId ? { inventoryId } : {}),
        ...(collectionId ? { collectionId } : {}),
        ...(surcharges.length > 0 ? { surcharges } : {}),
      };
    });
    return {
      id: stringField(slot, "id"),
      quantity: numberField(slot, "quantity"),
      options,
    };
  });

const withPepperSurcharges = (
  slots: unknown[],
  pepperVariantId: string,
  amounts: Record<string, number>,
) =>
  slots.map((slotRaw) => {
    const slot = recordOf(slotRaw);
    const options = recordsOf(slot.options).map((option) =>
      stringField(option, "variantId") === pepperVariantId
        ? { ...option, surcharges: entriesOf(amounts) }
        : option,
    );
    return { ...slot, options };
  });

const variantOf = (body: unknown, variantId: string): Rec | null => {
  const found = recordsOf(recordOf(body).variants).find(
    (row) => stringField(row, "id") === variantId,
  );
  return found ?? null;
};

const optionsOf = (variant: Rec | null) => {
  const slot = recordsOf(variant?.slots)[0] ?? null;
  return recordsOf(slot?.options).map((option) => ({
    variantId: stringField(option, "variantId"),
    surcharges: numbersOf(option.surcharges),
  }));
};

const optionOf = (options: Rec[], variantId: string): Rec | null =>
  options.find((option) => stringField(option, "variantId") === variantId) ??
  null;

const optionMapOf = (options: { variantId: string | null; surcharges: Record<string, number> }[]) =>
  Object.fromEntries(
    options.flatMap((option) =>
      option.variantId ? [[option.variantId, option.surcharges] as const] : [],
    ),
  );

const orderFixture = (
  order: { fulfillmentId: string; id: string; storeId: string },
  inventoryId: string,
  locationId: string,
): OrderFixture => ({
  id: order.id,
  fulfillmentId: order.fulfillmentId,
  initialFulfillmentId: order.fulfillmentId,
  storeId: order.storeId,
  inventoryId,
  locationId,
  status: "PAID",
  shipping: "PENDING",
  parcelStatus: "PENDING",
  trackingNumber: null,
  moved: false,
});

const postSingle = async (
  api: Clients,
  lines: {
    categoryId: string;
    locationId: string;
    lowStockAt: number;
    name: string;
    price: number;
    quantity: number;
    storeIds: string[];
  },
) => {
  const result = await api.products.post({
    translations: translated(lines.name),
    status: "PUBLISHED",
    categoryId: lines.categoryId,
    locationId: lines.locationId,
    images: [{ position: 0, file: productImage }],
    ...ownStock([
      {
        prices: lines.storeIds.map((storeId) => ({
          storeId,
          amount: lines.price,
        })),
        inventory: {
          quantity: lines.quantity,
          lowStockAt: lines.lowStockAt,
        },
        attributeValueIds: [],
      },
    ]),
  });
  if (result.status !== 201 || !result.data || result.data.kind !== "SINGLE") {
    throw new Error(
      `single product ${lines.name}: ${result.status} ${JSON.stringify(errorValue(result.error))}`,
    );
  }
  const variant = result.data.variants[0];
  const inventory = result.data.inventories[0];
  if (!(variant && inventory)) {
    throw new Error(`single product ${lines.name}: missing variant or stock`);
  }
  return {
    id: result.data.id,
    variantId: variant.id,
    inventoryId: inventory.id,
    price: lines.price,
  };
};

const openTrial = async (base: Ready, suffix: string): Promise<Trial> => {
  const clients = {
    a: clientsOf(base.adminA.cookie),
    b: clientsOf(base.adminB.cookie),
  };
  const invPrefix = `sort ${suffix}`;
  const [
    packCategory,
    shelfCategory,
    initialLocations,
    order1,
    order2,
    out,
    near,
    safe,
    plenty,
    destRes,
    emptyRes,
    shelfRes,
  ] = await Promise.all([
    createTestCategory({ testDb, organizationId: base.adminA.organizationId }),
    createTestCategory({ testDb, organizationId: base.adminA.organizationId }),
    clients.a.locations.get(),
    createTestOrder(testDb, base.adminA.userId, "PAID"),
    createTestOrder(testDb, base.adminA.userId, "PAID"),
    createTestStock(testDb, {
      name: `${invPrefix} a-out`,
      onHand: 0,
      lowStockAt: 5,
    }),
    createTestStock(testDb, {
      name: `${invPrefix} z-near`,
      onHand: 2,
      lowStockAt: 20,
    }),
    createTestStock(testDb, {
      name: `${invPrefix} a-safe`,
      onHand: 10,
      lowStockAt: 20,
    }),
    createTestStock(testDb, {
      name: `${invPrefix} z-plenty`,
      onHand: 100,
      lowStockAt: 5,
    }),
    clients.a.locations.post({ name: `Dest ${suffix}` }),
    clients.a.locations.post({ name: `Empty ${suffix}` }),
    clients.a.locations.post({ name: `Shelf ${suffix}` }),
  ]);
  const principal = initialLocations.data?.[0];
  if (
    !(
      principal &&
      destRes.data &&
      emptyRes.data &&
      shelfRes.data &&
      packCategory &&
      shelfCategory
    )
  ) {
    throw new Error("missing fixture location or category");
  }
  const locations = {
    principalId: principal.id,
    destId: destRes.data.id,
    emptyId: emptyRes.data.id,
    shelfId: shelfRes.data.id,
  };
  const [poolRes, inv1, inv2] = await Promise.all([
    clients.a.pools.post({
      name: `pool ${suffix}`,
      locations: [locations.shelfId],
    }),
    inventoryOfOrder(order1.id),
    inventoryOfOrder(order2.id),
  ]);
  if (!poolRes.data) {
    throw new Error(
      `pool create failed: ${poolRes.status} ${JSON.stringify(errorValue(poolRes.error))}`,
    );
  }
  const store2Res = await clients.a.stores.post({
    name: `Shop ${suffix}`,
    handle: `shop-${suffix}`,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "GBP",
    prices: {},
    stockPoolId: poolRes.data.id,
  });
  if (!store2Res.data) {
    throw new Error(
      `store create failed: ${store2Res.status} ${JSON.stringify(errorValue(store2Res.error))}`,
    );
  }
  const store1Id = spiceWorldStoreId;
  const store2Id = store2Res.data.id;
  const [salt, pepper, here, away] = await Promise.all([
    postSingle(clients.a, {
      categoryId: packCategory.id,
      locationId: locations.principalId,
      lowStockAt: 0,
      name: `salt ${suffix}`,
      price: 400,
      quantity: 50,
      storeIds: [store1Id, store2Id],
    }),
    postSingle(clients.a, {
      categoryId: packCategory.id,
      locationId: locations.principalId,
      lowStockAt: 0,
      name: `pepper ${suffix}`,
      price: 800,
      quantity: 50,
      storeIds: [store1Id],
    }),
    postSingle(clients.a, {
      categoryId: shelfCategory.id,
      locationId: locations.shelfId,
      lowStockAt: 5,
      name: `here ${suffix}`,
      price: 500,
      quantity: 3,
      storeIds: [store2Id],
    }),
    postSingle(clients.a, {
      categoryId: shelfCategory.id,
      locationId: locations.principalId,
      lowStockAt: 1,
      name: `away ${suffix}`,
      price: 700,
      quantity: 5,
      storeIds: [store2Id],
    }),
  ]);
  const [packRes, transfer] = await Promise.all([
    clients.a.products.post({
      kind: "BUNDLE",
      translations: translated(`duo ${suffix}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: productImage }],
      variants: [
        {
          prices: entriesOf({
            [store1Id]: 1000,
            [store2Id]: 900,
          }),
          names: [{ locale: LOCALE, name: "duo" }],
          slots: [
            {
              quantity: 1,
              options: [
                { variantId: salt.variantId },
                {
                  variantId: pepper.variantId,
                  surcharges: entriesOf({
                    [store1Id]: 200,
                    [store2Id]: 150,
                  }),
                },
              ],
            },
          ],
        },
      ],
    }),
    clients.a.inventories({ id: inv1 }).transfers.post({
      from: locations.principalId,
      to: locations.destId,
      quantity: 2,
    }),
  ]);
  if (
    packRes.status !== 201 ||
    !packRes.data ||
    packRes.data.kind !== "BUNDLE"
  ) {
    throw new Error(
      `pack create failed: ${packRes.status} ${JSON.stringify(errorValue(packRes.error))}`,
    );
  }
  const packVariant = packRes.data.variants[0];
  if (!packVariant) {
    throw new Error("pack create failed: no variant");
  }
  if (!transfer.data || transfer.error) {
    throw new Error(
      `transfer failed: ${transfer.status} ${JSON.stringify(errorValue(transfer.error))}`,
    );
  }
  const expectedSurcharges = {
    [store1Id]: 200,
    [store2Id]: 150,
  };
  const expectedPrice = {
    [store1Id]: 1000,
    [store2Id]: 900,
  };
  return {
    base,
    clients,
    suffix,
    locations,
    stores: { poolId: poolRes.data.id, store1Id, store2Id },
    pack: {
      id: packRes.data.id,
      variantId: packVariant.id,
      saltVariantId: salt.variantId,
      pepperVariantId: pepper.variantId,
      initialVersion: packRes.data.version,
      version: packRes.data.version,
      successes: 0,
      expectedPrice,
      expectedSurcharges,
      baseSlots: slotsOf(packVariant),
      saltPrices: { [store1Id]: 400, [store2Id]: 400 },
      pepperPrices: { [store1Id]: 800 },
    },
    shelf: {
      categoryId: shelfCategory.id,
      here: { ...here, lowStockAt: 5 },
      away: { ...away, lowStockAt: 1 },
      hereQuantity: 3,
      invPrefix,
      sortIds: {
        out: out.id,
        near: near.id,
        safe: safe.id,
        plenty: plenty.id,
        byLevel: [out.id, near.id, safe.id, plenty.id],
        byName: [out.id, safe.id, near.id, plenty.id],
      },
    },
    orders: {
      o1: orderFixture(order1, inv1, locations.principalId),
      o2: orderFixture(order2, inv2, locations.principalId),
    },
    counts: {
      contracts: 0,
      apiKeys: 0,
      packRead: 0,
      racePackMcp: 0,
      racePackHttp: 0,
      packConfirm: 0,
      shelfRead: 0,
      shelfAdjust: 0,
      parcelValidation: 0,
      raceFulfillMcp: 0,
      raceFulfillHttp: 0,
      shipFulfill: 0,
      moveRefused: 0,
      raceMoveMcp: 0,
      raceMoveHttp: 0,
      moveConfirm: 0,
    },
    failures: { auth: [], contracts: [], mutation: [], parity: [] },
  };
};

const routeListOf = (router: unknown) =>
  (
    router as {
      routes: Array<{ hooks: Rec; method: string; path: string }>;
    }
  ).routes;

const routeOf = (router: unknown, method: string, path: string) =>
  routeListOf(router).find(
    (route) => route.method === method && route.path === path,
  );

const routeDetail = (route: { hooks: Rec } | undefined) =>
  asRecord(recordOf(route?.hooks).detail);

const routeResponse = (route: { hooks: Rec } | undefined) =>
  asRecord(recordOf(route?.hooks).response)?.[200];

const actContracts = async (trial: Trial): Promise<Reply> => {
  const { base } = trial;
  const listResponse = await rpc(base.tokenAWrite, "tools/list");
  expectHttpStatus(trial, "contracts", "tools-list-status", listResponse.status, 200);
  let tools: Rec[] = [];
  if (listResponse.status === 200) {
    const payload = asRecord(await listResponse.json());
    const result = asRecord(payload?.result);
    tools = recordsOf(result?.tools);
  }
  const toolOf = (name: string) =>
    tools.find((tool) => stringField(tool, "name") === name);
  const names = tools.flatMap((tool) => {
    const name = stringField(tool, "name");
    return name ? [name] : [];
  });
  for (const name of [
    "update_fulfillment",
    "move_fulfillment",
    "list_products",
    "list_inventories",
    "list_orders",
    "order_facets",
    "product_facets",
    "update_product",
    "assemble_packs",
    "get_order",
    "update_order_status",
  ]) {
    if (!names.includes(name)) {
      pushFailure(trial, "contracts", `tool-present-${name}`, names.join(","));
    }
  }
  for (const name of ["update_order_shipping", "disassemble_packs"]) {
    if (names.includes(name)) {
      pushFailure(trial, "contracts", `tool-removed-${name}`, "present");
    }
  }
  const schemaOf = (name: string) =>
    recordOf(toolOf(name)?.inputSchema);
  const propsOf = (name: string) =>
    recordOf(schemaOf(name).properties);
  const requiredOf = (name: string) =>
    arrayOf(schemaOf(name).required).map(String);
  const hasProps = (name: string, wanted: string[]) => {
    const props = propsOf(name);
    for (const prop of wanted) {
      if (!Object.hasOwn(props, prop)) {
        pushFailure(trial, "contracts", `schema-${name}-${prop}`, "missing");
      }
    }
  };
  const annotationOf = (name: string) =>
    recordOf(toolOf(name)?.annotations);
  for (
    const [name, readOnly, destructive] of [
      ["update_fulfillment", false, false],
      ["move_fulfillment", false, false],
      ["get_order", true, false],
      ["update_order_status", false, true],
    ] as const
  ) {
    const annotations = annotationOf(name);
    if (
      annotations.readOnlyHint !== readOnly ||
      annotations.destructiveHint !== destructive
    ) {
      pushFailure(
        trial,
        "contracts",
        `tool-annotations-${name}`,
        JSON.stringify(annotations),
      );
    }
  }
  const fulfillRequired = requiredOf("update_fulfillment");
  if (
    !["id", "fulfillmentId", "status"].every((name) =>
      fulfillRequired.includes(name),
    )
  ) {
    pushFailure(trial, "contracts", "schema-update-fulfillment-required", JSON.stringify(fulfillRequired));
  }
  const statusSchema = recordOf(propsOf("update_fulfillment").status);
  if (!(Array.isArray(statusSchema.anyOf) && statusSchema.anyOf.length >= 3)) {
    pushFailure(trial, "contracts", "schema-update-fulfillment-status-union", JSON.stringify(statusSchema));
  }
  const moveRequired = requiredOf("move_fulfillment");
  if (
    !["id", "fulfillmentId", "locationId"].every((name) =>
      moveRequired.includes(name),
    )
  ) {
    pushFailure(trial, "contracts", "schema-move-fulfillment-required", JSON.stringify(moveRequired));
  }
  hasProps("move_fulfillment", ["id", "fulfillmentId", "locationId", "items"]);
  if (recordOf(propsOf("move_fulfillment").items).type !== "array") {
    pushFailure(trial, "contracts", "schema-move-fulfillment-items", JSON.stringify(propsOf("move_fulfillment").items));
  }
  hasProps("list_products", ["locale", "storeId", "stock", "sortBy"]);
  const listProductsSchema = JSON.stringify(schemaOf("list_products"));
  if (listProductsSchema.includes("bundleOnly") || !listProductsSchema.includes('"storeId"')) {
    pushFailure(trial, "contracts", "schema-list-products-store-stock", listProductsSchema.slice(0, 200));
  }
  hasProps("list_inventories", ["sortBy", "locationId"]);
  if (!JSON.stringify(schemaOf("list_inventories")).includes('"level"')) {
    pushFailure(trial, "contracts", "schema-list-inventories-sort-level", "missing");
  }
  hasProps("list_orders", ["locationId", "storeId", "shipping"]);
  hasProps("order_facets", ["locationId", "storeId", "shipping"]);
  hasProps("product_facets", ["storeId", "stock", "categories"]);
  hasProps("update_product", ["x_version", "id", "variants"]);
  const updateProductSchema = JSON.stringify(schemaOf("update_product"));
  if (
    !(updateProductSchema.includes("surcharges") &&
    updateProductSchema.includes("slots") ) ||
    updateProductSchema.includes("bundleOnly") ||
    updateProductSchema.includes("priceDelta")
  ) {
    pushFailure(trial, "contracts", "schema-update-product-pack-pricing", updateProductSchema.slice(0, 300));
  }
  const assembleSchema = recordOf(propsOf("assemble_packs").quantity);
  if (!(Array.isArray(assembleSchema.anyOf) && assembleSchema.anyOf.length >= 2)) {
    pushFailure(trial, "contracts", "schema-assemble-negative-quantity", JSON.stringify(assembleSchema));
  }
  const descriptions = [
    ["update_fulfillment", "parcel"],
    ["list_products", "Stock follows storeId"],
    ["list_inventories", "sortBy level"],
    ["list_orders", "locationId"],
    ["order_facets", "locationId"],
    ["product_facets", "10,000"],
    ["update_product", "surcharges"],
    ["assemble_packs", "negative"],
  ] as const;
  for (const [name, phrase] of descriptions) {
    if (!(stringField(toolOf(name) ?? null, "description") ?? "").includes(phrase)) {
      pushFailure(trial, "contracts", `tool-description-${name}`, phrase);
    }
  }
  const { MCP_INSTRUCTIONS } = await import(
    "@rechop/server/modules/mcp/instructions"
  );
  const instructionsText = MCP_INSTRUCTIONS;
  for (const phrase of [
    "parcels",
    "move_fulfillment",
    "sortBy level",
    "storeId",
    "surcharges",
    "negative quantity",
  ]) {
    if (!instructionsText.includes(phrase)) {
      pushFailure(trial, "contracts", `instructions-${phrase}`, "missing");
    }
  }
  const [fulfillChallenge, moveChallenge] = await Promise.all([
    rpc(base.tokenARead, "tools/call", {
      name: "update_fulfillment",
      arguments: {
        id: trial.orders.o2.id,
        fulfillmentId: trial.orders.o2.fulfillmentId,
        status: "PREPARED",
      },
    }),
    rpc(base.tokenARead, "tools/call", {
      name: "move_fulfillment",
      arguments: {
        id: trial.orders.o1.id,
        fulfillmentId: trial.orders.o1.initialFulfillmentId,
        locationId: trial.locations.destId,
      },
    }),
  ]);
  for (const [name, response] of [
    ["fulfill", fulfillChallenge],
    ["move", moveChallenge],
  ] as const) {
    if (
      response.status !== 403 ||
      !(response.headers.get("www-authenticate") ?? "").includes("mcp:write")
    ) {
      pushFailure(
        trial,
        "auth",
        `read-token-${name}-write-challenge`,
        `${response.status} ${response.headers.get("www-authenticate") ?? ""}`,
      );
    }
  }
  const getOrderRoute = routeOf(ordersRouter, "GET", "/orders/:id");
  const updateFulfillRoute = routeOf(
    ordersRouter,
    "PATCH",
    "/orders/:id/fulfillments/:fulfillmentId",
  );
  const moveFulfillRoute = routeOf(
    ordersRouter,
    "POST",
    "/orders/:id/fulfillments/:fulfillmentId/move",
  );
  const orderResponse = routeResponse(getOrderRoute);
  if (!orderResponse) {
    pushFailure(trial, "contracts", "route-get-order-response", "missing");
  }
  if (routeResponse(updateFulfillRoute) !== orderResponse) {
    pushFailure(trial, "contracts", "route-update-fulfillment-response", "not orderResult");
  }
  if (routeResponse(moveFulfillRoute) !== orderResponse) {
    pushFailure(trial, "contracts", "route-move-fulfillment-response", "not orderResult");
  }
  for (
    const [name, route, operationId] of [
      ["update-fulfillment", updateFulfillRoute, "update_fulfillment"],
      ["move-fulfillment", moveFulfillRoute, "move_fulfillment"],
    ] as const
  ) {
    const detail = routeDetail(route);
    const audience = arrayOf(recordOf(detail?.["x-mcp"]).audience);
    if (
      stringField(detail, "operationId") !== operationId ||
      !audience.includes("admin")
    ) {
      pushFailure(trial, "contracts", `route-meta-${name}`, JSON.stringify(detail));
    }
  }
  if (
    routeListOf(ordersRouter).some(
      (route) => route.method === "PATCH" && route.path.endsWith("/shipping"),
    )
  ) {
    pushFailure(trial, "contracts", "route-old-shipping-removed", "present");
  }
  if (
    routeListOf(ordersRouter).some((route) => {
      const detail = routeDetail(route);
      return stringField(detail, "operationId") === "update_order_shipping";
    })
  ) {
    pushFailure(trial, "contracts", "route-old-shipping-tool-removed", "present");
  }
  if (
    routeListOf(inventoryRouter).some((route) =>
      route.path.includes("/disassembly"),
    )
  ) {
    pushFailure(trial, "contracts", "route-disassembly-removed", "present");
  }
  const orderFacetsRoute = routeOf(ordersRouter, "GET", "/orders/facets");
  const facetsResponse = routeResponse(orderFacetsRoute);
  const facetsSchema = JSON.stringify(facetsResponse);
  if (
    !((facetsResponse &&
    facetsSchema.includes('"toPrepare"') ) &&
    facetsSchema.includes('"oldestToPrepare"') ) ||
    facetsSchema.includes('"toFulfil"') ||
    facetsSchema.includes('"toShipInPeriod"')
  ) {
    pushFailure(trial, "contracts", "route-order-facets-schema", facetsSchema.slice(0, 300));
  }
  const productFacetsRoute = routeOf(productsRouter, "GET", "/products/facets");
  const productFacetsResponse = routeResponse(productFacetsRoute);
  const productFacetsSchema = JSON.stringify(productFacetsResponse);
  if (
    !(((productFacetsResponse &&
    productFacetsSchema.includes('"count"') ) &&
    productFacetsSchema.includes('"more"') ) &&
    productFacetsSchema.includes('"preparing"'))
  ) {
    pushFailure(trial, "contracts", "route-product-facets-schema", productFacetsSchema.slice(0, 300));
  }
  const assembleRoute = routeOf(
    inventoryRouter,
    "POST",
    "/inventories/assembly/:variantId",
  );
  if (
    !assembleRoute ||
    stringField(routeDetail(assembleRoute), "operationId") !== "assemble_packs"
  ) {
    pushFailure(trial, "contracts", "route-assemble-meta", JSON.stringify(routeDetail(assembleRoute)));
  }
  const foreignOrderHttp = await trial.clients.b.orders({ id: trial.orders.o1.id }).get();
  const foreignOrderMcp = await callTool(base.tokenBWrite, "get_order", {
    id: trial.orders.o1.id,
  });
  const foreignStepHttp = await trial.clients.b
    .orders({ id: trial.orders.o2.id })
    .fulfillments({ fulfillmentId: trial.orders.o2.fulfillmentId })
    .patch({ status: "PREPARED" });
  const foreignMoveMcp = await callTool(base.tokenBWrite, "move_fulfillment", {
    id: trial.orders.o1.id,
    fulfillmentId: trial.orders.o1.initialFulfillmentId,
    locationId: trial.locations.destId,
  });
  const foreignMoveHttp = await trial.clients.b
    .orders({ id: trial.orders.o1.id })
    .fulfillments({ fulfillmentId: trial.orders.o1.initialFulfillmentId })
    .move.post({ locationId: trial.locations.destId });
  expectHttpError(trial, "auth", "foreign-order-http-404", foreignOrderHttp, 404, "ORDER_NOT_FOUND");
  expectToolError(trial, "auth", "foreign-order-mcp-404", foreignOrderMcp, 404, "ORDER_NOT_FOUND");
  expectHttpError(trial, "auth", "foreign-fulfillment-http-404", foreignStepHttp, 404, "ORDER_NOT_FOUND");
  expectToolError(trial, "auth", "foreign-move-mcp-404", foreignMoveMcp, 404, "ORDER_NOT_FOUND");
  expectHttpError(trial, "auth", "foreign-move-http-404", foreignMoveHttp, 404, "ORDER_NOT_FOUND");
  const [foreignListHttp, foreignListMcp] = await Promise.all([
    trial.clients.b.orders.get({ query: { locationId: trial.locations.destId } }),
    callTool(base.tokenBWrite, "list_orders", { locationId: trial.locations.destId }),
  ]);
  expectHttpStatus(trial, "auth", "foreign-list-http-status", foreignListHttp.status, 200);
  if (
    foreignListHttp.status === 200 &&
    Array.isArray(foreignListHttp.data) &&
    foreignListHttp.data.length !== 0
  ) {
    pushFailure(trial, "auth", "foreign-list-http-empty", JSON.stringify(foreignListHttp.data));
  }
  if (!foreignListMcp.isError && arrayOf(foreignListMcp.body).length !== 0) {
    pushFailure(trial, "auth", "foreign-list-mcp-empty", JSON.stringify(foreignListMcp.body));
  }
  const [foreignStoreHttp, foreignStoreMcp] = await Promise.all([
    trial.clients.b.products.get({
      query: { locale: LOCALE, storeId: trial.stores.store2Id },
    }),
    callTool(base.tokenBWrite, "list_products", {
      locale: LOCALE,
      storeId: trial.stores.store2Id,
    }),
  ]);
  expectHttpError(trial, "auth", "foreign-store-http-422", foreignStoreHttp, 422, "STORE_NOT_FOUND");
  expectToolError(trial, "auth", "foreign-store-mcp-422", foreignStoreMcp, 422, "STORE_NOT_FOUND");
  return { op: "contracts", status: 200, outcome: "ok" };
};

const actApiKeys = async (trial: Trial): Promise<Reply> => {
  const createKey = async (label: string, scope: "mcp:read" | "mcp:write") => {
    const result = await trial.clients.a.keys.post({
      name: `${label} ${trial.suffix}`.slice(0, 32),
      scopes: [scope],
      expiresInDays: 30,
    });
    if (result.status !== 200 || !result.data) {
      pushFailure(
        trial,
        "mutation",
        `create-api-key-${label}`,
        `${result.status} ${JSON.stringify(errorValue(result.error))}`,
      );
      return null;
    }
    return result.data;
  };
  const [writeKey, readKey] = await Promise.all([
    createKey("write", "mcp:write"),
    createKey("read", "mcp:read"),
  ]);
  if (!(writeKey && readKey)) {
    return { op: "apiKeys", status: 400, outcome: "other" };
  }
  const writeProducts = treaty(productsRouter, {
    headers: { "x-api-key": writeKey.key },
  }).products;
  const writeOrders = treaty(ordersRouter, {
    headers: { "x-api-key": writeKey.key },
  }).orders;
  const writeInventories = treaty(inventoryRouter, {
    headers: { "x-api-key": writeKey.key },
  }).inventories;
  const readOrders = treaty(ordersRouter, {
    headers: { "x-api-key": readKey.key },
  }).orders;
  const [listRes, invRes, facetsRes, writeMove, readMove, writeInvalid] =
    await Promise.all([
      writeProducts.get({
        query: {
          locale: LOCALE,
          storeId: trial.stores.store2Id,
          ids: [trial.shelf.here.id],
        },
      }),
      writeInventories.get({
        query: {
          name: trial.shelf.invPrefix,
          sortBy: "level",
          take: 25,
        },
      }),
      writeOrders.facets.get({
        query: { locationId: trial.locations.destId },
      }),
      writeOrders({ id: trial.orders.o1.id })
        .fulfillments({ fulfillmentId: trial.orders.o1.initialFulfillmentId })
        .move.post({ locationId: trial.locations.principalId }),
      readOrders({ id: trial.orders.o1.id })
        .fulfillments({ fulfillmentId: trial.orders.o1.initialFulfillmentId })
        .move.post({ locationId: trial.locations.destId }),
      writeOrders({ id: trial.orders.o2.id })
        .fulfillments({ fulfillmentId: trial.orders.o2.fulfillmentId })
        .patch({ status: "SHIPPED" } as never),
    ]);
  expectHttpStatus(trial, "auth", "api-key-write-list-200", listRes.status, 200);
  expectHttpError(trial, "auth", "api-key-write-move-409", writeMove, 409, "FULFILLMENT_ALREADY_THERE");
  if (listRes.status === 200 && !sameIds(listRes.data, [trial.shelf.here.id])) {
    pushFailure(trial, "parity", "api-key-write-list-id", JSON.stringify(listRes.data));
  }
  expectHttpStatus(trial, "parity", "api-key-write-inventories-200", invRes.status, 200);
  if (
    invRes.status === 200 &&
    !sameIds(invRes.data, trial.shelf.sortIds.byLevel)
  ) {
    pushFailure(trial, "parity", "api-key-write-inventories-level", JSON.stringify(invRes.data));
  }
  expectHttpStatus(trial, "auth", "api-key-write-facets-200", facetsRes.status, 200);
  if (
    facetsRes.status === 200 &&
    typeof numberField(asRecord(facetsRes.data), "toPrepare") !== "number"
  ) {
    pushFailure(trial, "parity", "api-key-write-facets-shape", JSON.stringify(facetsRes.data));
  }
  expectHttpError(trial, "auth", "api-key-read-move-403", readMove, 403, "INSUFFICIENT_SCOPE");
  expectHttpStatus(trial, "mutation", "api-key-write-invalid-422", writeInvalid.status, 422);
  const [deleteWrite, deleteRead] = await Promise.all([
    trial.clients.a.keys({ id: writeKey.id }).delete(),
    trial.clients.a.keys({ id: readKey.id }).delete(),
  ]);
  expectHttpStatus(trial, "mutation", "delete-write-key", deleteWrite.status, 200);
  expectHttpStatus(trial, "mutation", "delete-read-key", deleteRead.status, 200);
  return { op: "apiKeys", status: 200, outcome: "ok" };
};

const checkPack = async (trial: Trial, label: string) => {
  const { pack, stores } = trial;
  const [httpRes, mcp, pub1, pub2] = await Promise.all([
    trial.clients.a.products({ id: pack.id }).get({ query: { locale: LOCALE } }),
    callTool(trial.base.tokenAWrite, "get_product", {
      id: pack.id,
      locale: LOCALE,
    }),
    publicStores
      .stores({ storeId: stores.store1Id })
      .products({ id: pack.id })
      .get({ query: { locale: LOCALE } }),
    publicStores
      .stores({ storeId: stores.store2Id })
      .products({ id: pack.id })
      .get({ query: { locale: LOCALE } }),
  ]);
  const httpBody = asRecord(httpRes.data);
  const mcpBody = recordOf(mcp.body);
  expectHttpStatus(trial, "parity", `pack-${label}-http-200`, httpRes.status, 200);
  if (!expectToolOk(trial, "parity", `pack-${label}-mcp-ok`, mcp)) {
    return;
  }
  if (
    stringField(httpBody, "kind") !== "BUNDLE" ||
    stringField(mcpBody, "kind") !== "BUNDLE"
  ) {
    pushFailure(trial, "parity", `pack-${label}-kind`, JSON.stringify({ http: httpBody, mcp: mcpBody }));
  }
  const httpVariant = variantOf(httpBody, pack.variantId);
  const mcpVariant = variantOf(mcpBody, pack.variantId);
  if (
    numberField(httpBody, "version") !== pack.version ||
    numberField(mcpBody, "version") !== pack.version
  ) {
    pushFailure(trial, "parity", `pack-${label}-version`, JSON.stringify({
      expected: pack.version,
      http: numberField(httpBody, "version"),
      mcp: numberField(mcpBody, "version"),
    }));
  }
  const httpOptions = optionsOf(httpVariant);
  const mcpOptions = optionsOf(mcpVariant);
  const expectedOptions = {
    [pack.saltVariantId]: {},
    [pack.pepperVariantId]: pack.expectedSurcharges,
  };
  if (
    !(sameNumbers(numbersOf(httpVariant?.fromPrice), pack.expectedPrice) &&
    sameNumbers(numbersOf(mcpVariant?.fromPrice), pack.expectedPrice))
  ) {
    pushFailure(trial, "parity", `pack-${label}-from-price`, JSON.stringify({
      expected: pack.expectedPrice,
      http: httpVariant?.fromPrice,
      mcp: mcpVariant?.fromPrice,
    }));
  }
  if (
    !((sameOptionMaps(optionMapOf(httpOptions), expectedOptions) &&
    sameOptionMaps(optionMapOf(mcpOptions), expectedOptions) ) &&
    sameOptionMaps(optionMapOf(httpOptions), optionMapOf(mcpOptions)))
  ) {
    pushFailure(trial, "parity", `pack-${label}-options`, JSON.stringify({
      expectedOptions,
      http: httpOptions,
      mcp: mcpOptions,
    }));
  }
  for (const [storeId, response, expectedSurcharge, expectedPrice] of [
    [stores.store1Id, pub1, pack.expectedSurcharges[stores.store1Id], pack.expectedPrice[stores.store1Id]],
    [stores.store2Id, pub2, pack.expectedSurcharges[stores.store2Id], pack.expectedPrice[stores.store2Id]],
  ] as const) {
    expectHttpStatus(trial, "parity", `pack-${label}-public-${storeId}-status`, response.status, 200);
    const body = asRecord(response.data);
    const variant = variantOf(body, pack.variantId);
    if (!variant) {
      pushFailure(trial, "parity", `pack-${label}-public-${storeId}-variant`, JSON.stringify(body));
      continue;
    }
    if (
      numberField(variant, "price") !== expectedPrice ||
      numberField(variant, "fromPrice") !== expectedPrice
    ) {
      pushFailure(trial, "parity", `pack-${label}-public-${storeId}-price`, JSON.stringify({
        expectedPrice,
        price: numberField(variant, "price"),
        fromPrice: numberField(variant, "fromPrice"),
      }));
    }
    const slot = recordsOf(variant.slots)[0] ?? null;
    const options = recordsOf(slot?.options);
    const saltOption = optionOf(options, pack.saltVariantId);
    const pepperOption = optionOf(options, pack.pepperVariantId);
    if (
      !(saltOption &&
      pepperOption ) ||
      numberField(saltOption, "surcharge") !== 0 ||
      numberField(pepperOption, "surcharge") !== expectedSurcharge ||
      numberField(saltOption, "price") !== (pack.saltPrices[storeId] ?? null) ||
      numberField(pepperOption, "price") !== (pack.pepperPrices[storeId] ?? null)
    ) {
      pushFailure(trial, "parity", `pack-${label}-public-${storeId}-options`, JSON.stringify({
        saltOption,
        pepperOption,
        expectedSurcharge,
      }));
    }
  }
};

const actPackRead = async (trial: Trial): Promise<Reply> => {
  const { pack, stores } = trial;
  await checkPack(trial, "initial");
  const [pepperHere, pepperThere] = await Promise.all([
    publicStores
      .stores({ storeId: stores.store1Id })
      .products({ id: trial.pack.id })
      .get({ query: { locale: LOCALE } }),
    publicStores
      .stores({ storeId: stores.store2Id })
      .products({ id: trial.pack.id })
      .get({ query: { locale: LOCALE } }),
  ]);
  void pepperHere;
  void pepperThere;
  const missingSlots = withPepperSurcharges(
    pack.baseSlots,
    pack.pepperVariantId,
    { [stores.store1Id]: 210 },
  ) as never;
  const invalidMcp = await callTool(trial.base.tokenAWrite, "update_product", {
    id: pack.id,
    x_version: pack.version,
    variants: {
      update: [{ id: pack.variantId, slots: missingSlots }],
    },
  });
  expectToolError(trial, "mutation", "pack-missing-surcharge-mcp", invalidMcp, 400, "INVALID_BUNDLE");
  const invalidHttp = await trial.clients.a.products({ id: pack.id }).patch(
    { variants: { update: [{ id: pack.variantId, slots: missingSlots }] } },
    { headers: { "x-version": pack.version } },
  );
  expectHttpError(trial, "mutation", "pack-missing-surcharge-http", invalidHttp, 400, "INVALID_BUNDLE");
  const afterInvalid = await trial.clients.a.products({ id: pack.id }).get({
    query: { locale: LOCALE },
  });
  if (
    afterInvalid.status !== 200 ||
    afterInvalid.data?.version !== pack.version
  ) {
    pushFailure(trial, "mutation", "pack-invalid-no-version-bump", JSON.stringify({
      status: afterInvalid.status,
      version: afterInvalid.data?.version,
      expected: pack.version,
    }));
  }
  return { op: "packRead", status: 200, outcome: "ok" };
};

const actRacePack = async (
  trial: Trial,
  action: Extract<Act, { op: "racePackMcp" | "racePackHttp" }>,
): Promise<Reply> => {
  const { pack, stores } = trial;
  const amounts =
    action.op === "racePackMcp"
      ? { [stores.store1Id]: 220, [stores.store2Id]: 160 }
      : { [stores.store1Id]: 230, [stores.store2Id]: 170 };
  const slots = withPepperSurcharges(
    pack.baseSlots,
    pack.pepperVariantId,
    amounts,
  ) as never;
  const accepted = (
    body: unknown,
    expectedVersion: number,
    label: string,
  ) => {
    const rec = asRecord(body);
    const version = numberField(rec, "version");
    const options = optionsOf(variantOf(rec, pack.variantId));
    if (
      version !== expectedVersion ||
      !sameOptionMaps(optionMapOf(options), {
        [pack.saltVariantId]: {},
        [pack.pepperVariantId]: amounts,
      })
    ) {
      pushFailure(trial, "mutation", `pack-race-${label}-shape`, JSON.stringify({
        expectedVersion,
        version,
        options,
      }));
      return false;
    }
    pack.version = version;
    pack.successes += 1;
    pack.expectedSurcharges = amounts;
    pack.baseSlots = withPepperSurcharges(
      pack.baseSlots,
      pack.pepperVariantId,
      amounts,
    );
    return true;
  };
  if (action.op === "racePackMcp") {
    const result = await callTool(trial.base.tokenAWrite, "update_product", {
      id: pack.id,
      x_version: action.version,
      variants: {
        update: [{ id: pack.variantId, slots }],
      },
    });
    if (!result.isError && result.httpStatus === 200) {
      if (!accepted(result.body, action.version + 1, "mcp-ok")) {
        return { op: action.op, status: 200, outcome: "other" };
      }
      return { op: action.op, status: 200, outcome: "ok" };
    }
    if (result.isError && toolErrorStatus(result) === 409) {
      const code = toolErrorCode(result);
      const current = numberField(recordOf(result.body), "version");
      if (code !== "VERSION_CONFLICT") {
        pushFailure(trial, "mutation", "pack-race-mcp-conflict-code", String(code));
      }
      if (current !== action.version + 1) {
        pushFailure(trial, "mutation", "pack-race-mcp-conflict-version", `${current} != ${action.version + 1}`);
      }
      return { op: action.op, status: 409, code, outcome: "conflict" };
    }
    pushFailure(trial, "mutation", "pack-race-mcp-unexpected", JSON.stringify({
      httpStatus: result.httpStatus,
      body: result.body,
    }));
    return {
      op: action.op,
      status: toolErrorStatus(result) ?? result.httpStatus,
      outcome: "other",
    };
  }
  const result = await trial.clients.a.products({ id: pack.id }).patch(
    { variants: { update: [{ id: pack.variantId, slots }] } },
    { headers: { "x-version": action.version } },
  );
  if (result.status === 200 && result.data) {
    if (!accepted(result.data, action.version + 1, "http-ok")) {
      return { op: action.op, status: 200, outcome: "other" };
    }
    return { op: action.op, status: 200, outcome: "ok" };
  }
  if (result.status === 409) {
    const code = errorCode(result.error);
    const current = numberField(errorValue(result.error), "version");
    if (code !== "VERSION_CONFLICT") {
      pushFailure(trial, "mutation", "pack-race-http-conflict-code", String(code));
    }
    if (current !== action.version + 1) {
      pushFailure(trial, "mutation", "pack-race-http-conflict-version", `${current} != ${action.version + 1}`);
    }
    return { op: action.op, status: 409, code, outcome: "conflict" };
  }
  pushFailure(trial, "mutation", "pack-race-http-unexpected", `${result.status} ${JSON.stringify(errorValue(result.error))}`);
  return { op: action.op, status: result.status, outcome: "other" };
};

const actPackConfirm = async (trial: Trial): Promise<Reply> => {
  await checkPack(trial, "after-race");
  return { op: "packConfirm", status: 200, outcome: "ok" };
};

interface FacetsResult {
  data: Rec | null;
  status: number;
}

const pollFacets = async (
  trial: Trial,
  query: Rec,
  attempts = 200,
): Promise<FacetsResult> => {
  const result = await trial.clients.a.products.facets.get({
    query: query as never,
  });
  const data = asRecord(result.data);
  if (
    result.status === 200 &&
    data &&
    (data.preparing === false || attempts <= 0)
  ) {
    return { status: result.status, data };
  }
  if (attempts <= 0) {
    return { status: result.status, data };
  }
  await Bun.sleep(15);
  return await pollFacets(trial, query, attempts - 1);
};

const checkCounted = (
  trial: Trial,
  kind: keyof FailureGroup,
  name: string,
  value: unknown,
  count: number,
) => {
  const rec = recordOf(value);
  if (numberField(rec, "count") !== count || rec.more !== false) {
    pushFailure(trial, kind, name, JSON.stringify(value));
  }
};

const checkCountedShape = (
  trial: Trial,
  kind: keyof FailureGroup,
  name: string,
  value: unknown,
) => {
  const rec = recordOf(value);
  const count = numberField(rec, "count");
  if (
    count === null ||
    count < 0 ||
    count > 10_000 ||
    typeof rec.more !== "boolean"
  ) {
    pushFailure(trial, kind, name, JSON.stringify(value));
  }
};

const adminRowsOf = (value: unknown) =>
  recordsOf(value)
    .map((row) => ({
      id: stringField(row, "id"),
      stockState: stringField(row, "stockState"),
      totalStock: numberField(row, "totalStock"),
      lowestAvailable: numberField(asRecord(row.lowestStock), "available"),
      priceMin: numberField(row, "priceMin"),
      carried: typeof row.carried === "boolean" ? row.carried : null,
    }))
    .sort((left, right) => String(left.id).localeCompare(String(right.id)));

const rowById = <T extends { id: string | null }>(rows: T[], id: string) =>
  rows.find((row) => row.id === id);

const checkInventorySort = async (trial: Trial, label: string) => {
  const { invPrefix, sortIds } = trial.shelf;
  const [levelHttp, nameHttp, pageHttp, levelMcp, nameMcp, pageMcp, invalidHttp, invalidMcp] =
    await Promise.all([
      trial.clients.a.inventories.get({ query: { name: invPrefix, sortBy: "level", take: 25 } }),
      trial.clients.a.inventories.get({ query: { name: invPrefix, sortBy: "name", take: 25 } }),
      trial.clients.a.inventories.get({ query: { name: invPrefix, sortBy: "level", skip: 1, take: 2 } }),
      callTool(trial.base.tokenAWrite, "list_inventories", { name: invPrefix, sortBy: "level", take: 25 }),
      callTool(trial.base.tokenAWrite, "list_inventories", { name: invPrefix, sortBy: "name", take: 25 }),
      callTool(trial.base.tokenAWrite, "list_inventories", { name: invPrefix, sortBy: "level", skip: 1, take: 2 }),
      trial.clients.a.inventories.get({ query: { name: invPrefix, sortBy: "quantity" } as never }),
      callTool(trial.base.tokenAWrite, "list_inventories", { name: invPrefix, sortBy: "quantity" }),
    ]);
  expectHttpStatus(trial, "parity", `inventory-sort-${label}-level-http`, levelHttp.status, 200);
  expectHttpStatus(trial, "parity", `inventory-sort-${label}-name-http`, nameHttp.status, 200);
  expectHttpStatus(trial, "parity", `inventory-sort-${label}-page-http`, pageHttp.status, 200);
  if (levelHttp.status === 200) {
    if (!sameIds(levelHttp.data, sortIds.byLevel)) {
      pushFailure(trial, "parity", `inventory-sort-${label}-by-level`, JSON.stringify(levelHttp.data));
    }
    const states = recordsOf(levelHttp.data).map((row) => stringField(row, "state"));
    if (JSON.stringify(states) !== JSON.stringify(["out", "low", "low", "in"])) {
      pushFailure(trial, "parity", `inventory-sort-${label}-level-states`, JSON.stringify(states));
    }
  }
  if (nameHttp.status === 200 && !sameIds(nameHttp.data, sortIds.byName)) {
    pushFailure(trial, "parity", `inventory-sort-${label}-by-name`, JSON.stringify(nameHttp.data));
  }
  if (pageHttp.status === 200 && !sameIds(pageHttp.data, sortIds.byLevel.slice(1, 3))) {
    pushFailure(trial, "parity", `inventory-sort-${label}-page`, JSON.stringify(pageHttp.data));
  }
  if (expectToolOk(trial, "parity", `inventory-sort-${label}-level-mcp`, levelMcp) && !sameIds(levelMcp.body, sortIds.byLevel)) {
      pushFailure(trial, "parity", `inventory-sort-${label}-level-mcp-ids`, JSON.stringify(levelMcp.body));
    }
  if (expectToolOk(trial, "parity", `inventory-sort-${label}-name-mcp`, nameMcp) && !sameIds(nameMcp.body, sortIds.byName)) {
      pushFailure(trial, "parity", `inventory-sort-${label}-name-mcp-ids`, JSON.stringify(nameMcp.body));
    }
  if (expectToolOk(trial, "parity", `inventory-sort-${label}-page-mcp`, pageMcp) && !sameIds(pageMcp.body, sortIds.byLevel.slice(1, 3))) {
      pushFailure(trial, "parity", `inventory-sort-${label}-page-mcp-ids`, JSON.stringify(pageMcp.body));
    }
  expectHttpStatus(trial, "parity", `inventory-sort-${label}-invalid-http`, invalidHttp.status, 422);
  expectToolError(trial, "parity", `inventory-sort-${label}-invalid-mcp`, invalidMcp, 422);
};

const checkShelf = async (
  trial: Trial,
  label: string,
  includeSort: boolean,
) => {
  const { shelf, stores } = trial;
  const hereState = shelf.hereQuantity === 0 ? "out" : "low";
  const storeFacetsResult = await pollFacets(trial, {
    locale: LOCALE,
    storeId: stores.store2Id,
    categories: [shelf.categoryId],
  });
  const allFacetsHttp = await trial.clients.a.products.facets.get({
    query: { locale: LOCALE, categories: [shelf.categoryId] },
  });
  const allFacets = asRecord(allFacetsHttp.data);
  if (
    storeFacetsResult.status !== 200 ||
    !storeFacetsResult.data ||
    storeFacetsResult.data.preparing !== false
  ) {
    pushFailure(trial, "parity", `shelf-${label}-store-facets-ready`, JSON.stringify(storeFacetsResult));
  }
  if (storeFacetsResult.data) {
    const data = storeFacetsResult.data;
    const status = recordOf(data.status);
    const kind = recordOf(data.kind);
    const stock = recordOf(data.stock);
    const stats = recordOf(data.stats);
    const category = recordOf(data.category);
    checkCounted(trial, "parity", `shelf-${label}-status-all`, status.ALL, 2);
    checkCounted(trial, "parity", `shelf-${label}-status-published`, status.PUBLISHED, 2);
    checkCounted(trial, "parity", `shelf-${label}-kind-single`, kind.SINGLE, 2);
    checkCounted(trial, "parity", `shelf-${label}-stock-low`, stock.low, shelf.hereQuantity === 0 ? 0 : 1);
    checkCounted(trial, "parity", `shelf-${label}-stock-out`, stock.out, shelf.hereQuantity === 0 ? 2 : 1);
    checkCounted(trial, "parity", `shelf-${label}-stock-untracked`, stock.untracked, 0);
    checkCountedShape(trial, "parity", `shelf-${label}-store-stats-all`, stats.all);
    checkCountedShape(trial, "parity", `shelf-${label}-store-stats-low`, stats.low);
    checkCountedShape(trial, "parity", `shelf-${label}-store-stats-out`, stats.out);
    checkCounted(trial, "parity", `shelf-${label}-category`, category[shelf.categoryId], 2);
  }
  if (
    allFacetsHttp.status !== 200 ||
    !allFacets ||
    allFacets.preparing !== false
  ) {
    pushFailure(trial, "parity", `shelf-${label}-all-facets-ready`, JSON.stringify(allFacetsHttp));
  }
  if (allFacets) {
    const stock = recordOf(allFacets.stock);
    const stats = recordOf(allFacets.stats);
    const status = recordOf(allFacets.status);
    checkCounted(trial, "parity", `shelf-${label}-all-status`, status.PUBLISHED, 2);
    checkCounted(trial, "parity", `shelf-${label}-all-low`, stock.low, shelf.hereQuantity === 0 ? 0 : 1);
    checkCounted(trial, "parity", `shelf-${label}-all-out`, stock.out, shelf.hereQuantity === 0 ? 1 : 0);
    checkCountedShape(trial, "parity", `shelf-${label}-all-stats-all`, stats.all);
    checkCountedShape(trial, "parity", `shelf-${label}-all-stats-low`, stats.low);
    checkCountedShape(trial, "parity", `shelf-${label}-all-stats-out`, stats.out);
  }
  const [storeHttp, allHttp, storeMcp, allMcp, facetsMcp, publicRes] =
    await Promise.all([
      trial.clients.a.products.get({
        query: {
          locale: LOCALE,
          storeId: stores.store2Id,
          ids: [shelf.here.id, shelf.away.id],
          take: 2,
        },
      }),
      trial.clients.a.products.get({
        query: {
          locale: LOCALE,
          ids: [shelf.here.id, shelf.away.id],
          take: 2,
        },
      }),
      callTool(trial.base.tokenAWrite, "list_products", {
        locale: LOCALE,
        storeId: stores.store2Id,
        ids: [shelf.here.id, shelf.away.id],
        take: 2,
      }),
      callTool(trial.base.tokenAWrite, "list_products", {
        locale: LOCALE,
        ids: [shelf.here.id, shelf.away.id],
        take: 2,
      }),
      callTool(trial.base.tokenAWrite, "product_facets", {
        locale: LOCALE,
        storeId: stores.store2Id,
        categories: [shelf.categoryId],
      }),
      publicStores
        .stores({ storeId: stores.store2Id })
        .products.get({
          query: {
            locale: LOCALE,
            ids: [shelf.here.id, shelf.away.id],
            take: 2,
          },
        }),
    ]);
  expectHttpStatus(trial, "parity", `shelf-${label}-store-http`, storeHttp.status, 200);
  expectHttpStatus(trial, "parity", `shelf-${label}-all-http`, allHttp.status, 200);
  const storeRows = adminRowsOf(storeHttp.data);
  const allRows = adminRowsOf(allHttp.data);
  if (expectToolOk(trial, "parity", `shelf-${label}-store-mcp`, storeMcp) && JSON.stringify(adminRowsOf(storeMcp.body)) !== JSON.stringify(storeRows)) {
      pushFailure(trial, "parity", `shelf-${label}-store-mcp-parity`, JSON.stringify({
        http: storeRows,
        mcp: adminRowsOf(storeMcp.body),
      }));
    }
  if (expectToolOk(trial, "parity", `shelf-${label}-all-mcp`, allMcp) && JSON.stringify(adminRowsOf(allMcp.body)) !== JSON.stringify(allRows)) {
      pushFailure(trial, "parity", `shelf-${label}-all-mcp-parity`, JSON.stringify({
        http: allRows,
        mcp: adminRowsOf(allMcp.body),
      }));
    }
  const hereStore = rowById(storeRows, shelf.here.id);
  const awayStore = rowById(storeRows, shelf.away.id);
  if (
    !hereStore ||
    hereStore.stockState !== hereState ||
    hereStore.totalStock !== shelf.hereQuantity ||
    hereStore.lowestAvailable !== shelf.hereQuantity ||
    hereStore.priceMin !== shelf.here.price ||
    hereStore.carried !== true
  ) {
    pushFailure(trial, "parity", `shelf-${label}-here-store-row`, JSON.stringify(hereStore));
  }
  if (
    awayStore?.stockState !== "out" ||
    awayStore.totalStock !== 0 ||
    awayStore.lowestAvailable !== 0 ||
    awayStore.priceMin !== shelf.away.price ||
    awayStore.carried !== true
  ) {
    pushFailure(trial, "parity", `shelf-${label}-away-store-row`, JSON.stringify(awayStore));
  }
  const hereAll = rowById(allRows, shelf.here.id);
  const awayAll = rowById(allRows, shelf.away.id);
  if (
    !hereAll ||
    hereAll.stockState !== hereState ||
    hereAll.totalStock !== shelf.hereQuantity ||
    hereAll.lowestAvailable !== shelf.hereQuantity ||
    hereAll.priceMin !== null ||
    hereAll.carried !== null
  ) {
    pushFailure(trial, "parity", `shelf-${label}-here-all-row`, JSON.stringify(hereAll));
  }
  if (
    awayAll?.stockState !== "in" ||
    awayAll.totalStock !== 5 ||
    awayAll.lowestAvailable !== 5 ||
    awayAll.priceMin !== null ||
    awayAll.carried !== null
  ) {
    pushFailure(trial, "parity", `shelf-${label}-away-all-row`, JSON.stringify(awayAll));
  }
  if (expectToolOk(trial, "parity", `shelf-${label}-facets-mcp`, facetsMcp)) {
    const body = recordOf(facetsMcp.body);
    const stock = recordOf(body.stock);
    checkCounted(trial, "parity", `shelf-${label}-facets-mcp-low`, stock.low, shelf.hereQuantity === 0 ? 0 : 1);
    checkCounted(trial, "parity", `shelf-${label}-facets-mcp-out`, stock.out, shelf.hereQuantity === 0 ? 2 : 1);
    if (body.preparing !== false) {
      pushFailure(trial, "parity", `shelf-${label}-facets-mcp-preparing`, JSON.stringify(body));
    }
  }
  expectHttpStatus(trial, "parity", `shelf-${label}-public-status`, publicRes.status, 200);
  if (publicRes.status === 200) {
    const publicMap = new Map(
      recordsOf(publicRes.data).map((row) => [
        stringField(row, "id"),
        {
          stockState: stringField(row, "stockState"),
          priceMin: numberField(row, "priceMin"),
        },
      ]),
    );
    if (
      publicMap.get(shelf.here.id)?.stockState !== hereState ||
      publicMap.get(shelf.here.id)?.priceMin !== shelf.here.price ||
      publicMap.get(shelf.away.id)?.stockState !== "out" ||
      publicMap.get(shelf.away.id)?.priceMin !== shelf.away.price
    ) {
      pushFailure(trial, "parity", `shelf-${label}-public-rows`, JSON.stringify([...publicMap]));
    }
  }
  const expectedFilters: [string, string[]][] = [
    ["low", shelf.hereQuantity > 0 ? [shelf.here.id] : []],
    [
      "out",
      sorted(
        shelf.hereQuantity === 0
          ? [shelf.here.id, shelf.away.id]
          : [shelf.away.id],
      ),
    ],
    ["untracked", []],
  ];
  const filterResults = await Promise.all(
    expectedFilters.map(async ([stock, expectedIds]) => {
      const [http, mcp] = await Promise.all([
        trial.clients.a.products.get({
          query: {
            locale: LOCALE,
            storeId: stores.store2Id,
            categories: [shelf.categoryId],
            stock: stock as never,
            take: 100,
          },
        }),
        callTool(trial.base.tokenAWrite, "list_products", {
          locale: LOCALE,
          storeId: stores.store2Id,
          categories: [shelf.categoryId],
          stock,
          take: 100,
        }),
      ]);
      return { stock, expectedIds, http, mcp };
    }),
  );
  for (const result of filterResults) {
    expectHttpStatus(trial, "parity", `shelf-${label}-filter-${result.stock}-http`, result.http.status, 200);
    if (result.http.status === 200 && !sameSortedIds(result.http.data, result.expectedIds)) {
      pushFailure(trial, "parity", `shelf-${label}-filter-${result.stock}-http-ids`, JSON.stringify(result.http.data));
    }
    if (expectToolOk(trial, "parity", `shelf-${label}-filter-${result.stock}-mcp`, result.mcp) && !sameSortedIds(result.mcp.body, result.expectedIds)) {
        pushFailure(trial, "parity", `shelf-${label}-filter-${result.stock}-mcp-ids`, JSON.stringify(result.mcp.body));
      }
  }
  const [sortHttp, sortMcp] = await Promise.all([
    trial.clients.a.products.get({
      query: {
        locale: LOCALE,
        storeId: stores.store2Id,
        categories: [shelf.categoryId],
        sortBy: "level",
        take: 100,
      },
    }),
    callTool(trial.base.tokenAWrite, "list_products", {
      locale: LOCALE,
      storeId: stores.store2Id,
      categories: [shelf.categoryId],
      sortBy: "level",
      take: 100,
    }),
  ]);
  expectHttpStatus(trial, "parity", `shelf-${label}-sort-http`, sortHttp.status, 200);
  if (sortHttp.status === 200) {
    const sortedIds = idsOf(sortHttp.data);
    if (sortedIds.length === 2) {
      const stateOf = new Map(storeRows.map((row) => [row.id, row.stockState]));
      const ranks = sortedIds.map((id) => {
        const state = stateOf.get(id);
        return state === "out" ? 0 : state === "low" ? 1 : state === "in" ? 2 : 3;
      });
      if (JSON.stringify(ranks) !== JSON.stringify([...ranks].toSorted((a, b) => a - b))) {
        pushFailure(trial, "parity", `shelf-${label}-sort-order`, JSON.stringify(sortedIds));
      }
      if (expectToolOk(trial, "parity", `shelf-${label}-sort-mcp`, sortMcp) && JSON.stringify(idsOf(sortMcp.body)) !== JSON.stringify(sortedIds)) {
          pushFailure(trial, "parity", `shelf-${label}-sort-mcp-ids`, JSON.stringify(sortMcp.body));
        }
    } else {
      pushFailure(trial, "parity", `shelf-${label}-sort-count`, JSON.stringify(sortHttp.data));
    }
  }
  if (includeSort) {
    await checkInventorySort(trial, label);
  }
};

const checkShelfUpdate = async (trial: Trial, label: string) => {
  const { shelf, stores } = trial;
  const storeFacetsResult = await pollFacets(trial, {
    locale: LOCALE,
    storeId: stores.store2Id,
    categories: [shelf.categoryId],
  });
  if (
    storeFacetsResult.status !== 200 ||
    !storeFacetsResult.data ||
    storeFacetsResult.data.preparing !== false
  ) {
    pushFailure(trial, "parity", `shelf-${label}-store-facets-ready`, JSON.stringify(storeFacetsResult));
  }
  if (storeFacetsResult.data) {
    const data = storeFacetsResult.data;
    const stock = recordOf(data.stock);
    const status = recordOf(data.status);
    checkCounted(trial, "parity", `shelf-${label}-status-published`, status.PUBLISHED, 2);
    checkCounted(trial, "parity", `shelf-${label}-stock-low`, stock.low, 0);
    checkCounted(trial, "parity", `shelf-${label}-stock-out`, stock.out, 2);
  }
  const [allFacetsHttp, storeHttp, storeMcp, publicRes] = await Promise.all([
    trial.clients.a.products.facets.get({
      query: { locale: LOCALE, categories: [shelf.categoryId] },
    }),
    trial.clients.a.products.get({
      query: {
        locale: LOCALE,
        storeId: stores.store2Id,
        ids: [shelf.here.id, shelf.away.id],
        take: 2,
      },
    }),
    callTool(trial.base.tokenAWrite, "list_products", {
      locale: LOCALE,
      storeId: stores.store2Id,
      ids: [shelf.here.id, shelf.away.id],
      take: 2,
    }),
    publicStores
      .stores({ storeId: stores.store2Id })
      .products.get({
        query: { locale: LOCALE, ids: [shelf.here.id, shelf.away.id], take: 2 },
      }),
  ]);
  const allFacets = asRecord(allFacetsHttp.data);
  if (
    allFacetsHttp.status !== 200 ||
    !allFacets ||
    allFacets.preparing !== false
  ) {
    pushFailure(trial, "parity", `shelf-${label}-all-facets-ready`, JSON.stringify(allFacetsHttp));
  }
  if (allFacets) {
    const stock = recordOf(allFacets.stock);
    checkCounted(trial, "parity", `shelf-${label}-all-low`, stock.low, 0);
    checkCounted(trial, "parity", `shelf-${label}-all-out`, stock.out, 1);
  }
  expectHttpStatus(trial, "parity", `shelf-${label}-store-http`, storeHttp.status, 200);
  const storeRows = adminRowsOf(storeHttp.data);
  if (expectToolOk(trial, "parity", `shelf-${label}-store-mcp`, storeMcp) && JSON.stringify(adminRowsOf(storeMcp.body)) !== JSON.stringify(storeRows)) {
      pushFailure(trial, "parity", `shelf-${label}-store-mcp-parity`, JSON.stringify({
        http: storeRows,
        mcp: adminRowsOf(storeMcp.body),
      }));
    }
  const hereStore = rowById(storeRows, shelf.here.id);
  const awayStore = rowById(storeRows, shelf.away.id);
  if (
    hereStore?.stockState !== "out" ||
    hereStore.totalStock !== 0 ||
    hereStore.lowestAvailable !== 0 ||
    awayStore?.stockState !== "out" ||
    awayStore.totalStock !== 0 ||
    awayStore.lowestAvailable !== 0
  ) {
    pushFailure(trial, "parity", `shelf-${label}-store-rows`, JSON.stringify(storeRows));
  }
  expectHttpStatus(trial, "parity", `shelf-${label}-public-status`, publicRes.status, 200);
  if (publicRes.status === 200) {
    const publicMap = new Map(
      recordsOf(publicRes.data).map((row) => [
        stringField(row, "id"),
        stringField(row, "stockState"),
      ]),
    );
    if (
      publicMap.get(shelf.here.id) !== "out" ||
      publicMap.get(shelf.away.id) !== "out"
    ) {
      pushFailure(trial, "parity", `shelf-${label}-public-rows`, JSON.stringify([...publicMap]));
    }
  }
};

const actShelfRead = async (trial: Trial): Promise<Reply> => {
  await checkShelf(trial, "initial", true);
  return { op: "shelfRead", status: 200, outcome: "ok" };
};

const actShelfAdjust = async (trial: Trial): Promise<Reply> => {
  const reply = await callTool(trial.base.tokenAWrite, "update_inventory", {
    id: trial.shelf.here.inventoryId,
    count: 0,
    locationId: trial.locations.shelfId,
  });
  if (!expectToolOk(trial, "mutation", "shelf-adjust-mcp", reply)) {
    return { op: "shelfAdjust", status: toolErrorStatus(reply) ?? reply.httpStatus, outcome: "other" };
  }
  const body = recordOf(reply.body);
  if (numberField(body, "quantity") !== 0 || stringField(body, "state") !== "out") {
    pushFailure(trial, "mutation", "shelf-adjust-shape", JSON.stringify(body));
    return { op: "shelfAdjust", status: 200, outcome: "other" };
  }
  trial.shelf.hereQuantity = 0;
  await checkShelfUpdate(trial, "after-adjust");
  return { op: "shelfAdjust", status: 200, outcome: "ok" };
};

const actParcelValidation = async (trial: Trial): Promise<Reply> => {
  const { o2 } = trial.orders;
  const fulfillments = trial.clients.a
    .orders({ id: o2.id })
    .fulfillments({ fulfillmentId: o2.fulfillmentId });
  const [
    missingHttp,
    blankHttp,
    extraHttp,
    missingMcp,
    blankMcp,
    cancelledMcp,
    earlyHttp,
    earlyMcp,
    badStatusHttp,
    badStatusMcp,
  ] = await Promise.all([
    fulfillments.patch({ status: "SHIPPED" } as never),
    fulfillments.patch({ status: "SHIPPED", trackingNumber: "   " }),
    fulfillments.patch({ status: "DELIVERED", trackingNumber: "X" } as never),
    callTool(trial.base.tokenAWrite, "update_fulfillment", {
      id: o2.id,
      fulfillmentId: o2.fulfillmentId,
      status: "SHIPPED",
    }),
    callTool(trial.base.tokenAWrite, "update_fulfillment", {
      id: o2.id,
      fulfillmentId: o2.fulfillmentId,
      status: "SHIPPED",
      trackingNumber: "   ",
    }),
    callTool(trial.base.tokenAWrite, "update_fulfillment", {
      id: o2.id,
      fulfillmentId: o2.fulfillmentId,
      status: "CANCELLED",
    }),
    fulfillments.patch({
      status: "SHIPPED",
      trackingNumber: "TRACK-EARLY",
    }),
    callTool(trial.base.tokenAWrite, "update_fulfillment", {
      id: o2.id,
      fulfillmentId: o2.fulfillmentId,
      status: "SHIPPED",
      trackingNumber: "TRACK-EARLY",
    }),
    trial.clients.a.orders({ id: o2.id }).status.patch({ status: "FULFILLED" } as never),
    callTool(trial.base.tokenAWrite, "update_order_status", {
      id: o2.id,
      status: "FULFILLED",
    }),
  ]);
  expectHttpStatus(trial, "mutation", "parcel-missing-tracking-http-422", missingHttp.status, 422);
  expectHttpStatus(trial, "mutation", "parcel-blank-tracking-http-422", blankHttp.status, 422);
  expectHttpStatus(trial, "mutation", "parcel-delivered-extra-http-422", extraHttp.status, 422);
  expectToolError(trial, "mutation", "parcel-missing-tracking-mcp-422", missingMcp, 422);
  expectToolError(trial, "mutation", "parcel-blank-tracking-mcp-422", blankMcp, 422);
  expectToolError(trial, "mutation", "parcel-cancelled-status-mcp-422", cancelledMcp, 422);
  expectHttpError(trial, "mutation", "parcel-early-ship-http-409", earlyHttp, 409, "INVALID_FULFILLMENT_TRANSITION");
  expectToolError(trial, "mutation", "parcel-early-ship-mcp-409", earlyMcp, 409, "INVALID_FULFILLMENT_TRANSITION");
  expectHttpStatus(trial, "mutation", "order-fulfilled-status-http-422", badStatusHttp.status, 422);
  expectToolError(trial, "mutation", "order-fulfilled-status-mcp-422", badStatusMcp, 422);
  const [httpRead, mcpRead] = await Promise.all([
    trial.clients.a.orders({ id: o2.id }).get(),
    callTool(trial.base.tokenAWrite, "get_order", { id: o2.id }),
  ]);
  if (
    httpRead.status !== 200 ||
    httpRead.data?.shipping !== "PENDING" ||
    httpRead.data.fulfillments[0]?.status !== "PENDING" ||
    httpRead.data.fulfillments[0]?.trackingNumber !== null
  ) {
    pushFailure(trial, "mutation", "parcel-validation-unchanged-http", JSON.stringify(httpRead.data));
  }
  const mcpParcel = recordOf(recordsOf(recordOf(mcpRead.body).fulfillments)[0]);
  if (
    mcpRead.isError ||
    stringField(recordOf(mcpRead.body), "shipping") !== "PENDING" ||
    stringField(mcpParcel, "status") !== "PENDING" ||
    stringField(mcpParcel, "trackingNumber") !== null
  ) {
    pushFailure(trial, "mutation", "parcel-validation-unchanged-mcp", JSON.stringify(mcpRead.body));
  }
  return { op: "parcelValidation", status: 200, outcome: "ok" };
};

const actRaceFulfill = async (
  trial: Trial,
  action: Extract<Act, { op: "raceFulfillMcp" | "raceFulfillHttp" }>,
): Promise<Reply> => {
  const { o2 } = trial.orders;
  const acceptPrepared = (label: string, shipping: string | null, status: string | null, parcelStatus: string | null) => {
    if (shipping !== "PREPARED" || status !== "PAID" || parcelStatus !== "PREPARED") {
      pushFailure(trial, "mutation", `fulfill-race-${label}-shape`, JSON.stringify({
        shipping,
        status,
        parcelStatus,
      }));
      return false;
    }
    o2.shipping = "PREPARED";
    o2.parcelStatus = "PREPARED";
    return true;
  };
  if (action.op === "raceFulfillMcp") {
    const result = await callTool(trial.base.tokenAWrite, "update_fulfillment", {
      id: o2.id,
      fulfillmentId: o2.fulfillmentId,
      status: "PREPARED",
    });
    if (!result.isError && result.httpStatus === 200) {
      const body = recordOf(result.body);
      const parcel = recordOf(recordsOf(body.fulfillments)[0]);
      if (!acceptPrepared("mcp-ok", stringField(body, "shipping"), stringField(body, "status"), stringField(parcel, "status"))) {
        return { op: action.op, status: 200, outcome: "other" };
      }
      return { op: action.op, status: 200, outcome: "ok" };
    }
    if (result.isError && toolErrorStatus(result) === 409) {
      const code = toolErrorCode(result);
      if (code !== "INVALID_FULFILLMENT_TRANSITION") {
        pushFailure(trial, "mutation", "fulfill-race-mcp-conflict-code", String(code));
      }
      return { op: action.op, status: 409, code, outcome: "conflict" };
    }
    pushFailure(trial, "mutation", "fulfill-race-mcp-unexpected", JSON.stringify({
      httpStatus: result.httpStatus,
      body: result.body,
    }));
    return {
      op: action.op,
      status: toolErrorStatus(result) ?? result.httpStatus,
      outcome: "other",
    };
  }
  const result = await trial.clients.a
    .orders({ id: o2.id })
    .fulfillments({ fulfillmentId: o2.fulfillmentId })
    .patch({ status: "PREPARED" });
  if (result.status === 200 && result.data) {
    const body = asRecord(result.data);
    const parcel = recordOf(recordsOf(body?.fulfillments)[0]);
    if (!acceptPrepared("http-ok", stringField(body, "shipping"), stringField(body, "status"), stringField(parcel, "status"))) {
      return { op: action.op, status: 200, outcome: "other" };
    }
    return { op: action.op, status: 200, outcome: "ok" };
  }
  if (result.status === 409) {
    const code = errorCode(result.error);
    if (code !== "INVALID_FULFILLMENT_TRANSITION") {
      pushFailure(trial, "mutation", "fulfill-race-http-conflict-code", String(code));
    }
    return { op: action.op, status: 409, code, outcome: "conflict" };
  }
  pushFailure(trial, "mutation", "fulfill-race-http-unexpected", `${result.status} ${JSON.stringify(errorValue(result.error))}`);
  return { op: action.op, status: result.status, outcome: "other" };
};

const legacyOrderKeysPresent = (value: unknown) => {
  const rec = recordOf(value);
  return ["trackingNumber", "fulfilledAt", "shippedAt", "deliveredAt"].some(
    (key) => Object.hasOwn(rec, key),
  );
};

const actShipFulfill = async (trial: Trial): Promise<Reply> => {
  const { o2 } = trial.orders;
  const trackingNumber = `TRACK-${trial.suffix}-M`;
  const shipped = await callTool(trial.base.tokenAWrite, "update_fulfillment", {
    id: o2.id,
    fulfillmentId: o2.fulfillmentId,
    status: "SHIPPED",
    trackingNumber,
  });
  if (
    expectToolOk(trial, "mutation", "ship-fulfill-mcp", shipped)
  ) {
    const body = recordOf(shipped.body);
    const parcel = recordOf(recordsOf(body.fulfillments)[0]);
    if (
      legacyOrderKeysPresent(shipped.body) ||
      stringField(body, "shipping") !== "SHIPPED" ||
      stringField(body, "status") !== "PAID" ||
      stringField(parcel, "status") !== "SHIPPED" ||
      stringField(parcel, "trackingNumber") !== trackingNumber
    ) {
      pushFailure(trial, "mutation", "ship-fulfill-mcp-shape", JSON.stringify(shipped.body));
    } else {
      o2.shipping = "SHIPPED";
      o2.parcelStatus = "SHIPPED";
      o2.trackingNumber = trackingNumber;
    }
  }
  const delivered = await trial.clients.a
    .orders({ id: o2.id })
    .fulfillments({ fulfillmentId: o2.fulfillmentId })
    .patch({ status: "DELIVERED" });
  if (delivered.status === 200 && delivered.data) {
    const body = asRecord(delivered.data);
    const parcel = recordOf(recordsOf(body?.fulfillments)[0]);
    if (
      legacyOrderKeysPresent(delivered.data) ||
      stringField(body, "shipping") !== "DELIVERED" ||
      stringField(body, "status") !== "PAID" ||
      stringField(parcel, "status") !== "DELIVERED" ||
      stringField(parcel, "trackingNumber") !== trackingNumber
    ) {
      pushFailure(trial, "mutation", "deliver-fulfill-http-shape", JSON.stringify(delivered.data));
    } else {
      o2.shipping = "DELIVERED";
      o2.parcelStatus = "DELIVERED";
      o2.trackingNumber = trackingNumber;
    }
  } else {
    pushFailure(trial, "mutation", "deliver-fulfill-http-status", `${delivered.status} ${JSON.stringify(errorValue(delivered.error))}`);
  }
  return { op: "shipFulfill", status: 200, outcome: "ok" };
};

const actMoveRefused = async (trial: Trial): Promise<Reply> => {
  const { o1 } = trial.orders;
  const [emptyMcp, sameHttp, unknownItemMcp] = await Promise.all([
    callTool(trial.base.tokenAWrite, "move_fulfillment", {
      id: o1.id,
      fulfillmentId: o1.initialFulfillmentId,
      locationId: trial.locations.emptyId,
    }),
    trial.clients.a
      .orders({ id: o1.id })
      .fulfillments({ fulfillmentId: o1.initialFulfillmentId })
      .move.post({ locationId: o1.locationId }),
    callTool(trial.base.tokenAWrite, "move_fulfillment", {
      id: o1.id,
      fulfillmentId: o1.initialFulfillmentId,
      locationId: trial.locations.destId,
      items: [crypto.randomUUID()],
    }),
  ]);
  expectToolError(trial, "mutation", "move-empty-lacks-stock", emptyMcp, 409, "LOCATION_LACKS_STOCK");
  const missingRows = recordsOf(recordOf(emptyMcp.body).missing);
  if (
    !missingRows.some(
      (row) =>
        stringField(row, "inventoryId") === o1.inventoryId &&
        numberField(row, "needed") === 1 &&
        numberField(row, "available") === 0,
    )
  ) {
    pushFailure(trial, "mutation", "move-empty-missing-list", JSON.stringify(emptyMcp.body));
  }
  expectHttpError(trial, "mutation", "move-same-location-http", sameHttp, 409, "FULFILLMENT_ALREADY_THERE");
  expectToolError(trial, "mutation", "move-unknown-item-mcp", unknownItemMcp, 422, "ORDER_ITEM_NOT_FOUND");
  return { op: "moveRefused", status: 200, outcome: "ok" };
};

const actRaceMove = async (
  trial: Trial,
  action: Extract<Act, { op: "raceMoveMcp" | "raceMoveHttp" }>,
): Promise<Reply> => {
  const { o1 } = trial.orders;
  const acceptMoved = (body: unknown, label: string) => {
    const rec = asRecord(body);
    const fulfillments = recordsOf(rec?.fulfillments);
    const parcel = recordOf(fulfillments[0]);
    const location = asRecord(parcel.location);
    const newId = stringField(parcel, "id");
    if (
      fulfillments.length !== 1 ||
      stringField(rec, "status") !== "PAID" ||
      stringField(rec, "shipping") !== "PENDING" ||
      stringField(parcel, "status") !== "PENDING" ||
      stringField(location, "id") !== trial.locations.destId ||
      stringField(location, "name") === null ||
      !newId ||
      newId === o1.initialFulfillmentId
    ) {
      pushFailure(trial, "mutation", `move-race-${label}-shape`, JSON.stringify(body));
      return false;
    }
    o1.fulfillmentId = newId;
    o1.locationId = trial.locations.destId;
    o1.moved = true;
    return true;
  };
  if (action.op === "raceMoveMcp") {
    const result = await callTool(trial.base.tokenAWrite, "move_fulfillment", {
      id: o1.id,
      fulfillmentId: o1.initialFulfillmentId,
      locationId: trial.locations.destId,
    });
    if (!result.isError && result.httpStatus === 200) {
      if (!acceptMoved(result.body, "mcp-ok")) {
        return { op: action.op, status: 200, outcome: "other" };
      }
      return { op: action.op, status: 200, outcome: "ok" };
    }
    if (result.isError && toolErrorStatus(result) === 404) {
      const code = toolErrorCode(result);
      if (code !== "FULFILLMENT_NOT_FOUND") {
        pushFailure(trial, "mutation", "move-race-mcp-missing-code", String(code));
      }
      return { op: action.op, status: 404, code, outcome: "missing" };
    }
    pushFailure(trial, "mutation", "move-race-mcp-unexpected", JSON.stringify({
      httpStatus: result.httpStatus,
      body: result.body,
    }));
    return {
      op: action.op,
      status: toolErrorStatus(result) ?? result.httpStatus,
      outcome: "other",
    };
  }
  const result = await trial.clients.a
    .orders({ id: o1.id })
    .fulfillments({ fulfillmentId: o1.initialFulfillmentId })
    .move.post({ locationId: trial.locations.destId });
  if (result.status === 200 && result.data) {
    if (!acceptMoved(result.data, "http-ok")) {
      return { op: action.op, status: 200, outcome: "other" };
    }
    return { op: action.op, status: 200, outcome: "ok" };
  }
  if (result.status === 404) {
    const code = errorCode(result.error);
    if (code !== "FULFILLMENT_NOT_FOUND") {
      pushFailure(trial, "mutation", "move-race-http-missing-code", String(code));
    }
    return { op: action.op, status: 404, code, outcome: "missing" };
  }
  pushFailure(trial, "mutation", "move-race-http-unexpected", `${result.status} ${JSON.stringify(errorValue(result.error))}`);
  return { op: action.op, status: result.status, outcome: "other" };
};

const actMoveConfirm = async (trial: Trial): Promise<Reply> => {
  const { o1 } = trial.orders;
  const destId = trial.locations.destId;
  const [
    pendingHttp,
    pendingMcp,
    preparedHttp,
    preparedMcp,
    storedHttp,
    storedMcp,
    facetsHttp,
    facetsMcp,
    storedFacetsHttp,
    storedFacetsMcp,
  ] = await Promise.all([
    trial.clients.a.orders.get({
      query: { locationId: destId, shipping: ["PENDING"], sortDir: "asc" },
    }),
    callTool(trial.base.tokenAWrite, "list_orders", {
      locationId: destId,
      shipping: ["PENDING"],
      sortDir: "asc",
    }),
    trial.clients.a.orders.get({
      query: { locationId: destId, shipping: ["PREPARED"] },
    }),
    callTool(trial.base.tokenAWrite, "list_orders", {
      locationId: destId,
      shipping: ["PREPARED"],
    }),
    trial.clients.a.orders.get({
      query: { storeId: o1.storeId, locationId: destId },
    }),
    callTool(trial.base.tokenAWrite, "list_orders", {
      storeId: o1.storeId,
      locationId: destId,
    }),
    trial.clients.a.orders.facets.get({ query: { locationId: destId } }),
    callTool(trial.base.tokenAWrite, "order_facets", { locationId: destId }),
    trial.clients.a.orders.facets.get({
      query: { storeId: o1.storeId, locationId: destId },
    }),
    callTool(trial.base.tokenAWrite, "order_facets", {
      storeId: o1.storeId,
      locationId: destId,
    }),
  ]);
  expectHttpStatus(trial, "parity", "move-confirm-list-pending-http", pendingHttp.status, 200);
  if (pendingHttp.status === 200 && !sameIds(pendingHttp.data, [o1.id])) {
    pushFailure(trial, "parity", "move-confirm-list-pending-http-ids", JSON.stringify(pendingHttp.data));
  }
  if (expectToolOk(trial, "parity", "move-confirm-list-pending-mcp", pendingMcp) && !sameIds(pendingMcp.body, [o1.id])) {
      pushFailure(trial, "parity", "move-confirm-list-pending-mcp-ids", JSON.stringify(pendingMcp.body));
    }
  expectHttpStatus(trial, "parity", "move-confirm-list-prepared-http", preparedHttp.status, 200);
  if (preparedHttp.status === 200 && arrayOf(preparedHttp.data).length !== 0) {
    pushFailure(trial, "parity", "move-confirm-list-prepared-http-empty", JSON.stringify(preparedHttp.data));
  }
  if (expectToolOk(trial, "parity", "move-confirm-list-prepared-mcp", preparedMcp) && arrayOf(preparedMcp.body).length !== 0) {
      pushFailure(trial, "parity", "move-confirm-list-prepared-mcp-empty", JSON.stringify(preparedMcp.body));
    }
  expectHttpStatus(trial, "parity", "move-confirm-list-store-http", storedHttp.status, 200);
  if (storedHttp.status === 200 && !sameIds(storedHttp.data, [o1.id])) {
    pushFailure(trial, "parity", "move-confirm-list-store-http-ids", JSON.stringify(storedHttp.data));
  }
  if (expectToolOk(trial, "parity", "move-confirm-list-store-mcp", storedMcp) && !sameIds(storedMcp.body, [o1.id])) {
      pushFailure(trial, "parity", "move-confirm-list-store-mcp-ids", JSON.stringify(storedMcp.body));
    }
  const facetsHttpData = asRecord(facetsHttp.data);
  const facetsMcpData = recordOf(facetsMcp.body);
  expectHttpStatus(trial, "parity", "move-confirm-facets-http", facetsHttp.status, 200);
  if (facetsHttp.status === 200 && facetsHttpData) {
    const status = recordOf(facetsHttpData.status);
    const shipping = recordOf(facetsHttpData.shipping);
    if (
      numberField(status, "PAID") !== 1 ||
      numberField(shipping, "PENDING") !== 1 ||
      numberField(shipping, "PREPARED") !== 0 ||
      numberField(shipping, "SHIPPED") !== 0 ||
      numberField(shipping, "DELIVERED") !== 0 ||
      numberField(facetsHttpData, "toPrepare") !== 1 ||
      numberField(facetsHttpData, "toShip") !== 0 ||
      numberField(facetsHttpData, "inTransit") !== 0 ||
      facetsHttpData.oldestToPrepare === null ||
      facetsHttpData.oldestToPrepare === undefined ||
      Object.hasOwn(facetsHttpData, "toFulfil") ||
      Object.hasOwn(facetsHttpData, "toShipInPeriod")
    ) {
      pushFailure(trial, "parity", "move-confirm-facets-http-shape", JSON.stringify(facetsHttpData));
    }
  }
  if (expectToolOk(trial, "parity", "move-confirm-facets-mcp", facetsMcp)) {
    const status = recordOf(facetsMcpData.status);
    const shipping = recordOf(facetsMcpData.shipping);
    const httpStatus = recordOf(facetsHttpData?.status);
    const httpShipping = recordOf(facetsHttpData?.shipping);
    if (
      numberField(status, "PAID") !== 1 ||
      numberField(shipping, "PENDING") !== 1 ||
      numberField(facetsMcpData, "toPrepare") !== 1 ||
      numberField(facetsMcpData, "toShip") !== 0 ||
      numberField(facetsMcpData, "inTransit") !== 0 ||
      numberField(status, "PAID") !== numberField(httpStatus, "PAID") ||
      numberField(shipping, "PENDING") !== numberField(httpShipping, "PENDING") ||
      Object.hasOwn(facetsMcpData, "toFulfil") ||
      Object.hasOwn(facetsMcpData, "toShipInPeriod")
    ) {
      pushFailure(trial, "parity", "move-confirm-facets-mcp-shape", JSON.stringify({
        http: facetsHttpData,
        mcp: facetsMcpData,
      }));
    }
  }
  expectHttpStatus(trial, "parity", "move-confirm-facets-store-http", storedFacetsHttp.status, 200);
  if (
    storedFacetsHttp.status === 200 &&
    numberField(asRecord(storedFacetsHttp.data), "toPrepare") !== 1
  ) {
    pushFailure(trial, "parity", "move-confirm-facets-store-http-shape", JSON.stringify(storedFacetsHttp.data));
  }
  if (expectToolOk(trial, "parity", "move-confirm-facets-store-mcp", storedFacetsMcp) && numberField(recordOf(storedFacetsMcp.body), "toPrepare") !== 1) {
      pushFailure(trial, "parity", "move-confirm-facets-store-mcp-shape", JSON.stringify(storedFacetsMcp.body));
    }
  const [inv1Http, inv1Mcp] = await Promise.all([
    levelsHttp(trial, o1.inventoryId),
    levelsMcp(trial, o1.inventoryId),
  ]);
  if (
    inv1Mcp === null ||
    !sameLevels(inv1Http, inv1Mcp) ||
    inv1Http[trial.locations.principalId]?.onHand !== 8 ||
    inv1Http[trial.locations.principalId]?.reserved !== 0 ||
    inv1Http[trial.locations.destId]?.onHand !== 2 ||
    inv1Http[trial.locations.destId]?.reserved !== 1
  ) {
    pushFailure(trial, "parity", "move-confirm-levels-parity", JSON.stringify({
      http: inv1Http,
      mcp: inv1Mcp,
    }));
  }
  return { op: "moveConfirm", status: 200, outcome: "ok" };
};

const actTrial = async (trial: Trial, action: Act): Promise<Reply> => {
  if (trial.counts[action.op] > 0) {
    return { op: action.op, status: 0, outcome: "ok", skipped: true };
  }
  trial.counts[action.op] += 1;
  if (action.op === "contracts") {
    return await actContracts(trial);
  }
  if (action.op === "apiKeys") {
    return await actApiKeys(trial);
  }
  if (action.op === "packRead") {
    return await actPackRead(trial);
  }
  if (action.op === "racePackMcp" || action.op === "racePackHttp") {
    return await actRacePack(trial, action);
  }
  if (action.op === "packConfirm") {
    return await actPackConfirm(trial);
  }
  if (action.op === "shelfRead") {
    return await actShelfRead(trial);
  }
  if (action.op === "shelfAdjust") {
    return await actShelfAdjust(trial);
  }
  if (action.op === "parcelValidation") {
    return await actParcelValidation(trial);
  }
  if (action.op === "raceFulfillMcp" || action.op === "raceFulfillHttp") {
    return await actRaceFulfill(trial, action);
  }
  if (action.op === "shipFulfill") {
    return await actShipFulfill(trial);
  }
  if (action.op === "moveRefused") {
    return await actMoveRefused(trial);
  }
  if (action.op === "raceMoveMcp" || action.op === "raceMoveHttp") {
    return await actRaceMove(trial, action);
  }
  if (action.op === "moveConfirm") {
    return await actMoveConfirm(trial);
  }
  throw new Error(`unhandled action ${JSON.stringify(action)}`);
};

interface ParcelSnap {
  id: string | null;
  items: { orderItemId: string | null; quantity: number | null }[];
  locationId: string | null;
  locationName: string | null;
  status: string | null;
  trackingNumber: string | null;
}

interface OrderSurfaceSnap {
  fulfillments: ParcelSnap[];
  legacyKeys: boolean;
  orderStatus: string | null;
  shipping: string | null;
}

interface OrderSnap {
  http: OrderSurfaceSnap & { status: number };
  mcp: OrderSurfaceSnap & {
    errorStatus: number | null;
    httpStatus: number;
    isError: boolean;
  };
  model: {
    fulfillmentId: string;
    locationId: string;
    moved: boolean;
    parcelStatus: string;
    shipping: string;
    status: string;
    trackingNumber: string | null;
  };
}

interface LevelSnap {
  onHand: number;
  reserved: number;
}

interface LevelsSnap {
  http: Record<string, LevelSnap>;
  mcp: Record<string, LevelSnap> | null;
}

interface Snap {
  counts: Counts;
  drifts: {
    allocation: string[];
    bundleStock: string[];
    fulfillment: string[];
    level: string[];
    listing: string[];
    orderNumber: string[];
    priceListListing: string[];
    reserved: string[];
    storeStock: string[];
    surcharge: string[];
    unusedPriceList: string[];
  };
  failures: FailureGroup;
  levels: {
    inv1: LevelsSnap;
    inv2: { http: Record<string, LevelSnap> };
  };
  locations: { destId: string; principalId: string };
  orders: { o1: OrderSnap; o2: OrderSnap };
  pack: {
    expectedSurcharges: Record<string, number>;
    initialVersion: number;
    successes: number;
    version: number;
  };
  shelf: { hereQuantity: number };
  suffix: string;
}

const parcelsOf = (value: unknown): ParcelSnap[] =>
  recordsOf(value).map((parcel) => {
    const location = asRecord(parcel.location);
    return {
      id: stringField(parcel, "id"),
      status: stringField(parcel, "status"),
      locationId: stringField(location, "id"),
      locationName: stringField(location, "name"),
      trackingNumber: stringField(parcel, "trackingNumber"),
      items: recordsOf(parcel.items).map((item) => ({
        orderItemId: stringField(item, "orderItemId"),
        quantity: numberField(item, "quantity"),
      })),
    };
  });

const orderView = async (trial: Trial, id: string) => {
  const [httpResult, mcpResult] = await Promise.all([
    trial.clients.a.orders({ id }).get(),
    callTool(trial.base.tokenAWrite, "get_order", { id }),
  ]);
  const httpData = asRecord(httpResult.data);
  const mcpData = recordOf(mcpResult.body);
  return {
    http: {
      status: httpResult.status,
      orderStatus: stringField(httpData, "status"),
      shipping: stringField(httpData, "shipping"),
      fulfillments: parcelsOf(httpData?.fulfillments),
      legacyKeys: legacyOrderKeysPresent(httpData),
    },
    mcp: {
      httpStatus: mcpResult.httpStatus,
      isError: mcpResult.isError,
      errorStatus: toolErrorStatus(mcpResult),
      orderStatus: stringField(mcpData, "status"),
      shipping: stringField(mcpData, "shipping"),
      fulfillments: parcelsOf(mcpData.fulfillments),
      legacyKeys: legacyOrderKeysPresent(mcpData),
    },
  };
};

const levelMapOf = (value: unknown) => {
  const map: Record<string, LevelSnap> = {};
  for (const row of recordsOf(value)) {
    const locationId = stringField(row, "locationId");
    if (locationId) {
      map[locationId] = {
        onHand: numberField(row, "onHand") ?? -1,
        reserved: numberField(row, "reserved") ?? -1,
      };
    }
  }
  return map;
};

const levelsHttp = async (trial: Trial, inventoryId: string) => {
  const result = await trial.clients.a
    .inventories({ id: inventoryId })
    .levels.get();
  if (result.status !== 200) {
    return {};
  }
  return levelMapOf(result.data);
};

const levelsMcp = async (trial: Trial, inventoryId: string) => {
  const reply = await callTool(
    trial.base.tokenAWrite,
    "list_inventory_levels",
    { id: inventoryId },
  );
  if (reply.isError) {
    return null;
  }
  return levelMapOf(reply.body);
};

const sameLevels = (
  left: Record<string, LevelSnap>,
  right: Record<string, LevelSnap>,
) => {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return (
    JSON.stringify(leftKeys) === JSON.stringify(rightKeys) &&
    leftKeys.every(
      (key) =>
        left[key]?.onHand === right[key]?.onHand &&
        left[key]?.reserved === right[key]?.reserved,
    )
  );
};

const observeTrial = async (trial: Trial): Promise<Snap> => {
  const { base } = trial;
  const [
    o1,
    o2,
    inv1Http,
    inv2Http,
    listing,
    priceListListing,
    surcharge,
    unusedPriceList,
    level,
    reserved,
    fulfillment,
    bundleStock,
    allocation,
    storeStock,
    orderNumber,
  ] = await Promise.all([
    orderView(trial, trial.orders.o1.id),
    orderView(trial, trial.orders.o2.id),
    levelsHttp(trial, trial.orders.o1.inventoryId),
    levelsHttp(trial, trial.orders.o2.inventoryId),
    listingDrift(testDb),
    priceListListingDrift(testDb),
    surchargeDrift(testDb),
    unusedPriceListDrift(testDb),
    levelDrift(testDb),
    reservedDrift(testDb),
    fulfillmentDrift(testDb),
    bundleStockDrift(testDb),
    allocationDrift(testDb),
    storeStockDrift(testDb),
    orderNumberDrift(testDb),
  ]);
  void base;
  return {
    suffix: trial.suffix,
    counts: { ...trial.counts },
    failures: {
      auth: [...trial.failures.auth],
      contracts: [...trial.failures.contracts],
      mutation: [...trial.failures.mutation],
      parity: [...trial.failures.parity],
    },
    drifts: {
      listing: listing.map(String),
      priceListListing: priceListListing.map(
        ({ priceListId, productId }) => `${priceListId}:${productId}`,
      ),
      surcharge: surcharge.map(String),
      unusedPriceList: unusedPriceList.map(String),
      level: level.map(String),
      reserved: reserved.map(String),
      fulfillment: fulfillment.map(String),
      bundleStock: bundleStock.map(String),
      allocation: allocation.map(String),
      storeStock: storeStock.map(String),
      orderNumber: orderNumber.map(String),
    },
    locations: {
      destId: trial.locations.destId,
      principalId: trial.locations.principalId,
    },
    levels: {
      inv1: { http: inv1Http, mcp: null },
      inv2: { http: inv2Http },
    },
    orders: {
      o1: {
        ...o1,
        model: {
          fulfillmentId: trial.orders.o1.fulfillmentId,
          locationId: trial.orders.o1.locationId,
          moved: trial.orders.o1.moved,
          parcelStatus: trial.orders.o1.parcelStatus,
          shipping: trial.orders.o1.shipping,
          status: trial.orders.o1.status,
          trackingNumber: trial.orders.o1.trackingNumber,
        },
      },
      o2: {
        ...o2,
        model: {
          fulfillmentId: trial.orders.o2.fulfillmentId,
          locationId: trial.orders.o2.locationId,
          moved: trial.orders.o2.moved,
          parcelStatus: trial.orders.o2.parcelStatus,
          shipping: trial.orders.o2.shipping,
          status: trial.orders.o2.status,
          trackingNumber: trial.orders.o2.trackingNumber,
        },
      },
    },
    pack: {
      expectedSurcharges: { ...trial.pack.expectedSurcharges },
      initialVersion: trial.pack.initialVersion,
      successes: trial.pack.successes,
      version: trial.pack.version,
    },
    shelf: { hereQuantity: trial.shelf.hereQuantity },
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
    await mockStripe();
    const base = await ensureReady();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;
    return await openTrial(base, suffix);
  },
  act: async (trial, action) => await actTrial(trial, action),
  observe: async (trial) => await observeTrial(trial),
  close: () => {},
});

export default test<Act, State, { world: typeof world }>({
  id: "mcp-new-features-races",
  description:
    "MCP new features mirror HTTP routes and contracts.",
  maxSteps: 18,
  concurrency: 2,
  hosts: { world },
  state: () => ({ fulfill: {}, move: {}, pack: {} }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.world;
    const c = s.counts;
    if (c.contracts < 1) {
      return [choice<Act>({ op: "contracts" })];
    }
    if (c.apiKeys < 1) {
      return [choice<Act>({ op: "apiKeys" })];
    }
    if (c.packRead < 1) {
      return [choice<Act>({ op: "packRead" })];
    }
    if (c.racePackMcp < 1 || c.racePackHttp < 1) {
      const acts: Choice<Act>[] = [];
      if (c.racePackMcp < 1) {
        acts.push(choice<Act>({ op: "racePackMcp", version: s.pack.initialVersion }));
      }
      if (c.racePackHttp < 1) {
        acts.push(choice<Act>({ op: "racePackHttp", version: s.pack.initialVersion }));
      }
      return acts;
    }
    if (c.packConfirm < 1) {
      return [choice<Act>({ op: "packConfirm" })];
    }
    if (c.shelfRead < 1) {
      return [choice<Act>({ op: "shelfRead" })];
    }
    if (c.shelfAdjust < 1) {
      return [choice<Act>({ op: "shelfAdjust" })];
    }
    if (c.parcelValidation < 1) {
      return [choice<Act>({ op: "parcelValidation" })];
    }
    if (c.raceFulfillMcp < 1 || c.raceFulfillHttp < 1) {
      const acts: Choice<Act>[] = [];
      if (c.raceFulfillMcp < 1) {
        acts.push(choice<Act>({ op: "raceFulfillMcp" }));
      }
      if (c.raceFulfillHttp < 1) {
        acts.push(choice<Act>({ op: "raceFulfillHttp" }));
      }
      return acts;
    }
    if (c.shipFulfill < 1) {
      return [choice<Act>({ op: "shipFulfill" })];
    }
    if (c.moveRefused < 1) {
      return [choice<Act>({ op: "moveRefused" })];
    }
    if (c.raceMoveMcp < 1 || c.raceMoveHttp < 1) {
      const acts: Choice<Act>[] = [];
      if (c.raceMoveMcp < 1) {
        acts.push(choice<Act>({ op: "raceMoveMcp" }));
      }
      if (c.raceMoveHttp < 1) {
        acts.push(choice<Act>({ op: "raceMoveHttp" }));
      }
      return acts;
    }
    if (c.moveConfirm < 1) {
      return [choice<Act>({ op: "moveConfirm" })];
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
    const bump = (rounds: Record<string, Round>) => {
      const round = rounds[step] ?? {
        ok: 0,
        conflict: 0,
        missing: 0,
        other: 0,
      };
      round[reply.outcome] += 1;
      rounds[step] = round;
    };
    if (action.op === "racePackMcp" || action.op === "racePackHttp") {
      bump(w.state.pack);
    }
    if (action.op === "raceFulfillMcp" || action.op === "raceFulfillHttp") {
      bump(w.state.fulfill);
    }
    if (action.op === "raceMoveMcp" || action.op === "raceMoveHttp") {
      bump(w.state.move);
    }
  },
  check(w) {
    const s = w.snapshots.world;
    assert(s.failures.auth.length === 0, "mcp-new-auth-failures", s.failures.auth.join("; "));
    assert(s.failures.contracts.length === 0, "mcp-new-contract-failures", s.failures.contracts.join("; "));
    assert(s.failures.mutation.length === 0, "mcp-new-mutation-failures", s.failures.mutation.join("; "));
    assert(s.failures.parity.length === 0, "mcp-new-parity-failures", s.failures.parity.join("; "));
    assert(s.drifts.listing.length === 0, "mcp-new-listing-drift-empty", s.drifts.listing.join(","));
    assert(s.drifts.priceListListing.length === 0, "mcp-new-price-list-listing-drift-empty", s.drifts.priceListListing.join(","));
    assert(s.drifts.surcharge.length === 0, "mcp-new-surcharge-drift-empty", s.drifts.surcharge.join(","));
    assert(s.drifts.unusedPriceList.length === 0, "mcp-new-unused-price-list-drift-empty", s.drifts.unusedPriceList.join(","));
    assert(s.drifts.level.length === 0, "mcp-new-level-drift-empty", s.drifts.level.join(","));
    assert(s.drifts.reserved.length === 0, "mcp-new-reserved-drift-empty", s.drifts.reserved.join(","));
    assert(s.drifts.fulfillment.length === 0, "mcp-new-fulfillment-drift-empty", s.drifts.fulfillment.join(","));
    assert(s.drifts.bundleStock.length === 0, "mcp-new-bundle-stock-drift-empty", s.drifts.bundleStock.join(","));
    assert(s.drifts.allocation.length === 0, "mcp-new-allocation-drift-empty", s.drifts.allocation.join(","));
    assert(s.drifts.storeStock.length === 0, "mcp-new-store-stock-drift-empty", s.drifts.storeStock.join(","));
    assert(s.drifts.orderNumber.length === 0, "mcp-new-order-number-drift-empty", s.drifts.orderNumber.join(","));
    for (const [label, order] of [
      ["o1", s.orders.o1],
      ["o2", s.orders.o2],
    ] as const) {
      assert(
        order.http.status === 200 && order.mcp.httpStatus === 200 && !order.mcp.isError,
        `mcp-new-${label}-order-readable`,
        JSON.stringify({ http: order.http.status, mcp: order.mcp }),
      );
      assert(
        order.http.orderStatus === order.mcp.orderStatus &&
          order.http.shipping === order.mcp.shipping &&
          JSON.stringify(order.http.fulfillments) === JSON.stringify(order.mcp.fulfillments),
        `mcp-new-${label}-order-parity`,
        JSON.stringify({ http: order.http, mcp: order.mcp }),
      );
      assert(
        order.http.legacyKeys === false && order.mcp.legacyKeys === false,
        `mcp-new-${label}-order-legacy-fields-absent`,
        JSON.stringify({ http: order.http.legacyKeys, mcp: order.mcp.legacyKeys }),
      );
      assert(
        order.http.orderStatus === order.model.status &&
          order.http.shipping === order.model.shipping &&
          order.http.fulfillments.length === 1 &&
          order.http.fulfillments[0]?.id === order.model.fulfillmentId &&
          order.http.fulfillments[0]?.status === order.model.parcelStatus &&
          order.http.fulfillments[0]?.locationId === order.model.locationId &&
          order.http.fulfillments[0]?.trackingNumber === order.model.trackingNumber,
        `mcp-new-${label}-order-model-matches`,
        JSON.stringify(order),
      );
    }
    const l = s.levels;
    const o1 = s.orders.o1.model;
    const o2 = s.orders.o2.model;
    const inv1Principal = l.inv1.http[s.locations.principalId];
    const inv1Dest = l.inv1.http[s.locations.destId];
    assert(
      inv1Principal?.onHand === 8 &&
        inv1Principal.reserved === (o1.moved ? 0 : 1) &&
        inv1Dest?.onHand === 2 &&
        inv1Dest.reserved === (o1.moved ? 1 : 0),
      "mcp-new-o1-levels-exact",
      JSON.stringify({ moved: o1.moved, inv1Principal, inv1Dest }),
    );
    const inv1Values = Object.values(l.inv1.http);
    assert(
      inv1Values.every((level) => level.onHand >= 0 && level.reserved >= 0) &&
        inv1Values.reduce((sum, level) => sum + level.onHand, 0) === 10 &&
        inv1Values.reduce((sum, level) => sum + level.reserved, 0) === 1,
      "mcp-new-o1-levels-conserve",
      JSON.stringify(l.inv1.http),
    );
    const pending = o2.parcelStatus === "PENDING";
    const inv2Principal = l.inv2.http[s.locations.principalId];
    assert(
      inv2Principal?.onHand === (pending ? 10 : 9) &&
        inv2Principal.reserved === (pending ? 1 : 0),
      "mcp-new-o2-levels-exact",
      JSON.stringify({ parcelStatus: o2.parcelStatus, inv2Principal }),
    );
    const inv2Values = Object.values(l.inv2.http);
    assert(
      inv2Values.every((level) => level.onHand >= 0 && level.reserved >= 0) &&
        inv2Values.reduce((sum, level) => sum + level.onHand, 0) === (pending ? 10 : 9) &&
        inv2Values.reduce((sum, level) => sum + level.reserved, 0) === (pending ? 1 : 0),
      "mcp-new-o2-levels-conserve",
      JSON.stringify(l.inv2.http),
    );
    assert(
      s.pack.version === s.pack.initialVersion + s.pack.successes,
      "mcp-new-pack-version-exact",
      JSON.stringify({ model: s.pack }),
    );
    if (s.counts.racePackMcp === 1 && s.counts.racePackHttp === 1) {
      assert(
        s.pack.successes === 1 && s.pack.version === s.pack.initialVersion + 1,
        "mcp-new-pack-race-version-exact",
        JSON.stringify(s.pack),
      );
    }
    assert(
      s.counts.shelfAdjust === 0
        ? s.shelf.hereQuantity === 3
        : s.shelf.hereQuantity === 0,
      "mcp-new-shelf-quantity-model",
      JSON.stringify(s.shelf),
    );
    const checkRounds = (
      kind: "pack" | "fulfill" | "move",
      rounds: Record<string, Round>,
      failureOutcome: "conflict" | "missing",
      completed: boolean,
    ) => {
      let ok = 0;
      let failed = 0;
      let other = 0;
      for (const round of Object.values(rounds)) {
        const total = round.ok + round.conflict + round.missing + round.other;
        assert(round.other === 0, `mcp-new-${kind}-race-no-unexpected`, JSON.stringify(round));
        if (total >= 2) {
          const failures = round.conflict + round.missing;
          assert(
            round.ok === 1 && failures === total - 1 && round[failureOutcome] === failures,
            `mcp-new-${kind}-race-single-winner`,
            JSON.stringify(round),
          );
        }
        ok += round.ok;
        failed += round[failureOutcome];
        other += round.other;
      }
      if (completed) {
        assert(
          ok === 1 && failed === 1 && other === 0,
          `mcp-new-${kind}-race-one-winner`,
          JSON.stringify({ ok, failed, other, rounds }),
        );
      }
    };
    const fulfillReady = s.counts.raceFulfillMcp === 1 && s.counts.raceFulfillHttp === 1;
    const moveReady = s.counts.raceMoveMcp === 1 && s.counts.raceMoveHttp === 1;
    checkRounds("pack", w.state.pack, "conflict", s.counts.racePackMcp === 1 && s.counts.racePackHttp === 1);
    checkRounds("fulfill", w.state.fulfill, "conflict", fulfillReady);
    checkRounds("move", w.state.move, "missing", moveReady);
    if (fulfillReady && s.counts.shipFulfill === 0) {
      assert(s.orders.o2.model.parcelStatus === "PREPARED" && s.orders.o2.model.shipping === "PREPARED", "mcp-new-fulfill-race-winner-state", JSON.stringify(s.orders.o2.model));
    }
    if (moveReady) {
      assert(s.orders.o1.model.moved === true, "mcp-new-move-race-winner-state", JSON.stringify(s.orders.o1.model));
    }
    if (s.counts.shipFulfill === 1) {
      assert(
        s.orders.o2.model.parcelStatus === "DELIVERED" &&
          s.orders.o2.model.shipping === "DELIVERED" &&
          s.orders.o2.model.trackingNumber !== null,
        "mcp-new-ship-deliver-model",
        JSON.stringify(s.orders.o2.model),
      );
    }
  },
});
