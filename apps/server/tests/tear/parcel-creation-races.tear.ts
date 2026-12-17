import type { Choice } from "@anomaly/tear/mbt";

import { spiceWorldStoreId, testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { originOf } = await import("@rechop/server/lib/hosts/origins");
const { stripeClient } = await import("@rechop/server/lib/stripe");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { locationRouter, stockPoolRouter } =
  await import("@rechop/server/modules/locations");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { storeRouter } = await import("@rechop/server/modules/stores");
const authPlugin = await import("@rechop/server/plugins/auth.plugin");
const {
  fulfillmentTable,
  inventoryLevelTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
} = await import("../../drizzle/schema");
const { eq, inArray } = await import("drizzle-orm");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSessionCookie,
  createShopper,
  createTestProducts,
  insertVariant,
  LOCALE,
  mockStripe,
  shippingAddress,
} = await import("../utils/helper");
const { serveDomains } = await import("../utils/stores");
const {
  allocationDrift,
  fulfillmentDrift,
  levelDrift,
  listingDrift,
  orderNumberDrift,
  reservedDrift,
} = await import("../utils/drift");

await mockStripe();

const ORDER_STATUSES: ("PENDING" | "PAID" | "CANCELLED" | "REFUNDED")[] = [
  "PENDING",
  "PAID",
  "CANCELLED",
  "REFUNDED",
];

let webhookRequest = 0;
const webhookIp = () => {
  const current = webhookRequest;
  webhookRequest += 1;
  return `198.51.${Math.floor(current / 254) % 256}.${(current % 254) + 1}`;
};

let trialSequence = 0;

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
  for (let index = 0; index < 12; index += 1) {
    suffix += alphabet[Number(rest % 26n)];
    rest /= 26n;
  }
  return suffix;
};

const problemCode = (error: unknown): string | null => {
  if (typeof error !== "object" || error === null || !("value" in error)) {
    return null;
  }
  const { value } = error as { value?: unknown };
  if (typeof value !== "object" || value === null || !("code" in value)) {
    return null;
  }
  const { code } = value as { code?: unknown };
  return typeof code === "string" ? code : null;
};

const adminHeaders = { headers: { cookie: await createSessionCookie(testDb) } };
const adminOrders = treaty(ordersRouter, adminHeaders);
const adminLocations = treaty(locationRouter, adminHeaders);
const adminPools = treaty(stockPoolRouter, adminHeaders)["stock-pools"];
const adminStores = treaty(storeRouter, adminHeaders);
const adminInventories = treaty(inventoryRouter, adminHeaders);
const shopperA = await createShopper(testDb);
const shopperB = await createShopper(testDb);

type Customer = ReturnType<typeof shopperA.shopAt>;

const VARIANT_SPECS = [
  { far: 1, key: "s1", near: 2, price: 1000 },
  { far: 1, key: "s2", near: 1, price: 1000 },
  { far: 1, key: "s3", near: 1, price: 1000 },
  { far: 1, key: "s4", near: 1, price: 1000 },
  { far: 1, key: "s5", near: 2, price: 1000 },
  { far: 0, key: "s6", near: 2, price: 1000 },
] as const;

type VariantKey = (typeof VARIANT_SPECS)[number]["key"];

type CheckoutAct = {
  op: "checkout";
  tag: string;
  buyer: "a" | "b";
  variantId: string;
  quantity: number;
};

type PayAct = { op: "pay"; tag: string; orderId: string };

type AdvanceAct = {
  op: "advance";
  tag: string;
  orderId: string;
  fulfillmentId: string;
  step: { status: "PREPARED" } | { status: "SHIPPED"; trackingNumber: string };
};

type StatusAct = {
  op: "status";
  tag: string;
  orderId: string;
  status: "CANCELLED" | "REFUNDED";
};

type MoveAct = {
  op: "move";
  tag: string;
  orderId: string;
  fulfillmentId: string;
  locationId: string;
};

type Action = CheckoutAct | PayAct | AdvanceAct | StatusAct | MoveAct;

type Act =
  | Action
  | { op: "advanceMany"; tag: string; entries: AdvanceAct[] }
  | { op: "race"; tag: string; entries: Action[] };

interface Attempt {
  code: string | null;
  status: number;
}

interface TrackedOrder {
  id: string;
  owner: "a" | "b";
  tag: string;
  variantId: string;
}

interface VariantSnap {
  initial: number;
  inventoryId: string;
  key: string;
  variantId: string;
}

interface Trial {
  attempts: Record<string, Attempt>;
  customers: { a: Customer; b: Customer };
  far: { id: string; name: string };
  inFlight: Record<string, Promise<Attempt>>;
  inventoryIds: string[];
  main: { id: string; name: string };
  near: { id: string; name: string };
  orders: TrackedOrder[];
  poolId: string;
  raceFlip: boolean;
  s5OldParcelId: string | null;
  storeId: string;
  variants: VariantSnap[];
}

interface ParcelItemSnap {
  orderItemId: string;
  quantity: number | null;
}

interface ParcelSnap {
  deliveredAt: boolean;
  id: string;
  items: ParcelItemSnap[];
  locationId: string | null;
  preparedAt: boolean;
  shippedAt: boolean;
  status: string;
  trackingNumber: string | null;
}

interface DbParcel {
  deliveredAt: boolean;
  id: string;
  items: { orderItemId: string; quantity: number }[];
  locationId: string;
  preparedAt: boolean;
  shippedAt: boolean;
  status: string;
  trackingNumber: string | null;
}

interface DbOrder {
  closedAt: boolean;
  fulfillments: DbParcel[];
  items: { id: string; quantity: number; variantId: string | null }[];
  number: number;
  paidAt: boolean;
  shippingAmount: number;
  status: string;
  storeId: string;
  subtotalAmount: number;
  totalAmount: number;
}

interface ViewOrder {
  closedAt: boolean;
  fulfillments: ParcelSnap[];
  items: { id: string; quantity: number; variantId: string | null }[];
  number: number;
  paidAt: boolean;
  shipping: string | null;
  shippingAmount: number;
  status: string;
  subtotalAmount: number;
  totalAmount: number;
}

interface CustomerView {
  fulfillments: ParcelSnap[];
  number: number;
  shipping: string | null;
  status: string;
}

interface OrderSnap {
  customer: CustomerView | null;
  db: DbOrder | null;
  id: string;
  owner: "a" | "b";
  tag: string;
  view: ViewOrder | null;
}

interface LevelSnap {
  inventoryId: string;
  locationId: string;
  onHand: number;
  reserved: number;
}

interface HeldAtSnap {
  inventoryId: string;
  locationId: string;
  quantity: number;
  status: string;
}

interface ListedSnap {
  id: string;
  number: number;
  shipping: string | null;
  status: string;
}

interface Snap {
  attempts: Record<string, Attempt>;
  drifts: {
    allocation: string[];
    fulfillment: string[];
    level: string[];
    listing: string[];
    orderNumber: string[];
    reserved: string[];
  };
  getOne: { id: string | null; view: ViewOrder | null };
  heldAt: HeldAtSnap[];
  levels: LevelSnap[];
  listed: ListedSnap[];
  listedPending: string[];
  orders: OrderSnap[];
  raceFlip: boolean;
  roles: {
    farId: string;
    mainId: string;
    nearId: string;
    poolId: string;
    storeId: string;
  };
  s5OldParcelId: string | null;
  variants: VariantSnap[];
  watchedLocationId: string;
}

const parcelSnap = (parcel: {
  id: string;
  status: string;
  location: { id: string } | null;
  trackingNumber: string | null;
  preparedAt: Date | string | null;
  shippedAt: Date | string | null;
  deliveredAt: Date | string | null;
  items: { orderItemId: string; quantity: number | null }[];
}): ParcelSnap => ({
  deliveredAt: Boolean(parcel.deliveredAt),
  id: parcel.id,
  items: parcel.items
    .map(({ orderItemId, quantity }) => ({ orderItemId, quantity }))
    .toSorted((a, b) => a.orderItemId.localeCompare(b.orderItemId)),
  locationId: parcel.location?.id ?? null,
  preparedAt: Boolean(parcel.preparedAt),
  shippedAt: Boolean(parcel.shippedAt),
  status: parcel.status,
  trackingNumber: parcel.trackingNumber,
});

const viewOf = (data: {
  closedAt: Date | string | null;
  fulfillments: Parameters<typeof parcelSnap>[0][];
  items: { id: string; quantity: number; variantId: string | null }[];
  number: number;
  paidAt: Date | string | null;
  shipping: string | null;
  shippingAmount: number;
  status: string;
  subtotalAmount: number;
  totalAmount: number;
}): ViewOrder => ({
  closedAt: Boolean(data.closedAt),
  fulfillments: data.fulfillments.map(parcelSnap),
  items: data.items
    .map(({ id, quantity, variantId }) => ({ id, quantity, variantId }))
    .toSorted((a, b) => a.id.localeCompare(b.id)),
  number: data.number,
  paidAt: Boolean(data.paidAt),
  shipping: data.shipping,
  shippingAmount: data.shippingAmount,
  status: data.status,
  subtotalAmount: data.subtotalAmount,
  totalAmount: data.totalAmount,
});

const shipOrdered = (parcels: ParcelSnap[]) => {
  let unshipped = false;
  for (const parcel of parcels) {
    if (!parcel.shippedAt) {
      unshipped = true;
    } else if (unshipped) {
      return false;
    }
  }
  return true;
};

const perform = async (trial: Trial, a: Action): Promise<Attempt> => {
  if (a.op === "checkout") {
    const customer = trial.customers[a.buyer];
    const { data, error, status } = await customer.orders.checkout.post({
      items: [{ variantId: a.variantId, quantity: a.quantity }],
      shippingAddress,
      locale: LOCALE,
    });
    const attempt = { status: Number(status), code: problemCode(error) };
    trial.attempts[a.tag] = attempt;
    if (data?.order) {
      trial.orders.push({
        id: data.order.id,
        owner: a.buyer,
        tag: a.tag,
        variantId: a.variantId,
      });
    }
    return attempt;
  }
  if (a.op === "pay") {
    const order = await testDb.db.query.order.findFirst({
      where: { id: a.orderId },
    });
    if (!order) {
      const attempt = { status: 0, code: "ORDER_NOT_FOUND" };
      trial.attempts[a.tag] = attempt;
      return attempt;
    }
    const payload = JSON.stringify({
      id: `evt_${crypto.randomUUID()}`,
      object: "event",
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "payment",
          id: order.stripeSessionId,
          metadata: { orderId: order.id },
          payment_status: "paid",
          payment_intent: `pi_${order.id}`,
          amount_total: order.totalAmount,
        },
      },
    });
    const response = await authPlugin.auth.handler(
      new Request("http://localhost:3000/api/auth/stripe/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": webhookIp(),
          "stripe-signature": await stripeClient.webhooks.generateTestHeaderStringAsync(
            {
              payload,
              secret: Bun.env.STRIPE_WEBHOOK_SECRET as string,
            },
          ),
        },
        body: payload,
      }),
    );
    const attempt = { status: response.status, code: null };
    trial.attempts[a.tag] = attempt;
    return attempt;
  }
  if (a.op === "advance") {
    const { error, status } = await adminOrders
      .orders({ id: a.orderId })
      .fulfillments({ fulfillmentId: a.fulfillmentId })
      .patch(a.step);
    const attempt = { status: Number(status), code: problemCode(error) };
    trial.attempts[a.tag] = attempt;
    return attempt;
  }
  if (a.op === "status") {
    const { error, status } = await adminOrders
      .orders({ id: a.orderId })
      .status.patch({ status: a.status });
    const attempt = { status: Number(status), code: problemCode(error) };
    trial.attempts[a.tag] = attempt;
    return attempt;
  }
  trial.s5OldParcelId = a.fulfillmentId;
  const { error, status } = await adminOrders
    .orders({ id: a.orderId })
    .fulfillments({ fulfillmentId: a.fulfillmentId })
    .move.post({ locationId: a.locationId });
  const attempt = { status: Number(status), code: problemCode(error) };
  trial.attempts[a.tag] = attempt;
  return attempt;
};

const shop = host<Trial, Act, Attempt, Snap>({
  open: async (ctx) => {
    installStubs();
    const sequence = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(sequence)}`;

    const initialLocations = await adminLocations.locations.get();
    if (initialLocations.error || !initialLocations.data?.[0]) {
      throw new Error(`initial locations failed: ${initialLocations.status}`);
    }
    const main = initialLocations.data[0];
    const [nearRes, farRes] = await Promise.all([
      adminLocations.locations.post({ name: `Near ${suffix}` }),
      adminLocations.locations.post({ name: `Far ${suffix}` }),
    ]);
    if (nearRes.error || !nearRes.data) {
      throw new Error(`near location failed: ${nearRes.status}`);
    }
    if (farRes.error || !farRes.data) {
      throw new Error(`far location failed: ${farRes.status}`);
    }
    const near = nearRes.data;
    const far = farRes.data;

    const poolRes = await adminPools.post({
      name: `Pool ${suffix}`,
      locations: [near.id, far.id],
    });
    if (poolRes.error || !poolRes.data) {
      throw new Error(`pool failed: ${poolRes.status}`);
    }
    const pool = poolRes.data;

    const handle = `shop-${suffix}`;
    const storeRes = await adminStores.stores.post({
      name: `Shop ${handle}`,
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      currency: "EUR",
      prices: { shareWith: spiceWorldStoreId },
      stockPoolId: pool.id,
    });
    if (storeRes.error || !storeRes.data) {
      throw new Error(`store failed: ${storeRes.status}`);
    }
    const store = storeRes.data;
    const domain = `${handle}.example.com`;
    await serveDomains(testDb, store.id, { add: [domain] });
    const origin = originOf(domain);

    const [product] = await createTestProducts(testDb, 1);
    if (!product) {
      throw new Error("product missing");
    }
    const created = await Promise.all(
      VARIANT_SPECS.map(async (spec) => {
        const variant = await insertVariant(testDb.db, {
          price: spec.price,
          productId: product.id,
          sku: crypto.randomUUID(),
          stock: spec.near + spec.far,
        });
        return { spec, variant };
      }),
    );
    const transfers = created.flatMap(({ spec, variant }) => [
      ...(spec.near > 0
        ? [
            {
              inventoryId: variant.inventoryId,
              quantity: spec.near,
              to: near.id,
            },
          ]
        : []),
      ...(spec.far > 0
        ? [
            {
              inventoryId: variant.inventoryId,
              quantity: spec.far,
              to: far.id,
            },
          ]
        : []),
    ]);
    await Promise.all(
      transfers.map(async ({ inventoryId, quantity, to }) => {
        const { error, status } = await adminInventories
          .inventories({ id: inventoryId })
          .transfers.post({ from: main.id, to, quantity });
        if (error) {
          throw new Error(
            `transfer failed: ${status} ${JSON.stringify(error)}`,
          );
        }
      }),
    );

    const variants: VariantSnap[] = created.map(({ spec, variant }) => ({
      initial: spec.near + spec.far,
      inventoryId: variant.inventoryId,
      key: spec.key,
      variantId: variant.id,
    }));

    return {
      attempts: {},
      customers: { a: shopperA.shopAt(origin), b: shopperB.shopAt(origin) },
      far: { id: far.id, name: far.name },
      inFlight: {},
      inventoryIds: variants.map(({ inventoryId }) => inventoryId),
      main: { id: main.id, name: main.name },
      near: { id: near.id, name: near.name },
      orders: [],
      poolId: pool.id,
      raceFlip: Number(ctx.seed % 2n) !== 0,
      s5OldParcelId: null,
      storeId: store.id,
      variants,
    };
  },
  act: async (trial, a) => {
    const running = trial.inFlight[a.tag];
    if (running) {
      return await running;
    }
    const request = (async (): Promise<Attempt> => {
      if (a.op === "advanceMany" || a.op === "race") {
        await Promise.all(
          a.entries.map(async (entry) => await perform(trial, entry)),
        );
        return { status: 200, code: null };
      }
      return await perform(trial, a);
    })();
    trial.inFlight[a.tag] = request;
    return await request;
  },
  observe: async (trial) => {
    const ids = trial.orders.map(({ id }) => id);
    const invIds = trial.inventoryIds;
    const firstS1 = trial.orders.find(({ tag }) => tag === "s1-checkout");
    const sample = trial.orders.at(-1);
    const [
      orderRows,
      itemRows,
      parcelRows,
      stockRows,
      levelRows,
      sampleRes,
      customerResult,
      listAllRes,
      listPendingRes,
      level,
      reserved,
      allocation,
      listing,
      orderNumber,
      fulfillment,
    ] = await Promise.all([
      ids.length > 0
        ? testDb.db
            .select({
              closedAt: orderTable.closedAt,
              id: orderTable.id,
              number: orderTable.number,
              paidAt: orderTable.paidAt,
              shippingAmount: orderTable.shippingAmount,
              status: orderTable.status,
              storeId: orderTable.storeId,
              subtotalAmount: orderTable.subtotalAmount,
              totalAmount: orderTable.totalAmount,
            })
            .from(orderTable)
            .where(inArray(orderTable.id, ids))
        : [],
      ids.length > 0
        ? testDb.db
            .select({
              id: orderItemTable.id,
              orderId: orderItemTable.orderId,
              quantity: orderItemTable.quantity,
              variantId: orderItemTable.variantId,
            })
            .from(orderItemTable)
            .where(inArray(orderItemTable.orderId, ids))
        : [],
      ids.length > 0
        ? testDb.db
            .select({
              deliveredAt: fulfillmentTable.deliveredAt,
              id: fulfillmentTable.id,
              locationId: fulfillmentTable.locationId,
              orderId: fulfillmentTable.orderId,
              preparedAt: fulfillmentTable.preparedAt,
              shippedAt: fulfillmentTable.shippedAt,
              status: fulfillmentTable.status,
              trackingNumber: fulfillmentTable.trackingNumber,
            })
            .from(fulfillmentTable)
            .where(inArray(fulfillmentTable.orderId, ids))
        : [],
      ids.length > 0
        ? testDb.db
            .select({
              fulfillmentId: orderItemInventoryTable.fulfillmentId,
              inventoryId: orderItemInventoryTable.inventoryId,
              orderItemId: orderItemInventoryTable.orderItemId,
              quantity: orderItemInventoryTable.quantity,
            })
            .from(orderItemInventoryTable)
            .innerJoin(
              fulfillmentTable,
              eq(fulfillmentTable.id, orderItemInventoryTable.fulfillmentId),
            )
            .where(inArray(fulfillmentTable.orderId, ids))
        : [],
      testDb.db
        .select({
          inventoryId: inventoryLevelTable.inventoryId,
          locationId: inventoryLevelTable.locationId,
          onHand: inventoryLevelTable.onHand,
          reserved: inventoryLevelTable.reserved,
        })
        .from(inventoryLevelTable)
        .where(inArray(inventoryLevelTable.inventoryId, invIds)),
      sample
        ? adminOrders.orders({ id: sample.id }).get()
        : Promise.resolve(null),
      firstS1
        ? trial.customers[firstS1.owner].orders({ id: firstS1.id }).get()
        : Promise.resolve(null),
      adminOrders.orders.get({
        query: { status: ORDER_STATUSES, storeId: trial.storeId, take: 100 },
      }),
      adminOrders.orders.get({
        query: {
          locationId: trial.raceFlip ? trial.near.id : trial.far.id,
          shipping: ["PENDING"],
          status: ORDER_STATUSES,
          storeId: trial.storeId,
          take: 100,
        },
      }),
      levelDrift(testDb),
      reservedDrift(testDb),
      allocationDrift(testDb),
      listingDrift(testDb),
      orderNumberDrift(testDb),
      fulfillmentDrift(testDb),
    ]);

    const orderById = new Map(orderRows.map((row) => [row.id, row]));
    const itemsByOrder = Map.groupBy(itemRows, (row) => row.orderId);
    const parcelsByOrder = Map.groupBy(parcelRows, (row) => row.orderId);
    const parcelById = new Map(parcelRows.map((row) => [row.id, row]));
    const stockByParcel = new Map<string, Map<string, number>>();
    const heldMap = new Map<string, HeldAtSnap>();
    for (const row of stockRows) {
      const items =
        stockByParcel.get(row.fulfillmentId) ?? new Map<string, number>();
      items.set(row.orderItemId, (items.get(row.orderItemId) ?? 0) + row.quantity);
      stockByParcel.set(row.fulfillmentId, items);
      const parcel = parcelById.get(row.fulfillmentId);
      if (row.inventoryId && parcel) {
        const key = `${row.inventoryId}/${parcel.locationId}/${parcel.status}`;
        const held = heldMap.get(key);
        heldMap.set(key, {
          inventoryId: row.inventoryId,
          locationId: parcel.locationId,
          quantity: (held?.quantity ?? 0) + row.quantity,
          status: parcel.status,
        });
      }
    }
    const heldAt = [...heldMap.values()].toSorted((a, b) =>
      `${a.inventoryId}/${a.locationId}/${a.status}`.localeCompare(
        `${b.inventoryId}/${b.locationId}/${b.status}`,
      ),
    );
    const levels = levelRows
      .map((row) => ({
        inventoryId: row.inventoryId,
        locationId: row.locationId,
        onHand: Number(row.onHand),
        reserved: Number(row.reserved),
      }))
      .toSorted((a, b) =>
        `${a.inventoryId}/${a.locationId}`.localeCompare(
          `${b.inventoryId}/${b.locationId}`,
        ),
      );

    const listAll =
      listAllRes.error || !listAllRes.data ? [] : listAllRes.data;
    const listById = new Map(listAll.map((entry) => [entry.id, entry] as const));
    const orders: OrderSnap[] = trial.orders.map((entry) => {
      const row = orderById.get(entry.id);
      const viewEntry = listById.get(entry.id);
      const db: DbOrder | null = row
        ? {
            closedAt: Boolean(row.closedAt),
            fulfillments: (parcelsByOrder.get(entry.id) ?? [])
              .map((parcel) => ({
                deliveredAt: Boolean(parcel.deliveredAt),
                id: parcel.id,
                items: [
                  ...(stockByParcel.get(parcel.id) ?? new Map()).entries(),
                ]
                  .map(([orderItemId, quantity]) => ({
                    orderItemId,
                    quantity,
                  }))
                  .toSorted((a, b) =>
                    a.orderItemId.localeCompare(b.orderItemId),
                  ),
                locationId: parcel.locationId,
                preparedAt: Boolean(parcel.preparedAt),
                shippedAt: Boolean(parcel.shippedAt),
                status: parcel.status,
                trackingNumber: parcel.trackingNumber,
              }))
              .toSorted((a, b) => a.id.localeCompare(b.id)),
            items: (itemsByOrder.get(entry.id) ?? [])
              .map(({ id, quantity, variantId }) => ({
                id,
                quantity,
                variantId,
              }))
              .toSorted((a, b) => a.id.localeCompare(b.id)),
            number: row.number,
            paidAt: Boolean(row.paidAt),
            shippingAmount: row.shippingAmount,
            status: row.status,
            storeId: row.storeId,
            subtotalAmount: row.subtotalAmount,
            totalAmount: row.totalAmount,
          }
        : null;
      const view = viewEntry ? viewOf(viewEntry) : null;
      const customer =
        entry.tag === "s1-checkout" &&
        customerResult !== null &&
        !customerResult.error &&
        customerResult.data
          ? {
              fulfillments: customerResult.data.fulfillments.map(parcelSnap),
              number: customerResult.data.number,
              shipping: customerResult.data.shipping,
              status: customerResult.data.status,
            }
          : null;
      return { customer, db, id: entry.id, owner: entry.owner, tag: entry.tag, view };
    });
    const getOne = {
      id: sample?.id ?? null,
      view:
        sampleRes !== null && !sampleRes.error && sampleRes.data
          ? viewOf(sampleRes.data)
          : null,
    };
    const listed: ListedSnap[] = listAll.map(
      ({ id, number, shipping, status }) => ({ id, number, shipping, status }),
    );
    const listedPending =
      listPendingRes.error || !listPendingRes.data
        ? []
        : listPendingRes.data.map(({ id }) => id);

    return {
      attempts: Object.fromEntries(
        Object.entries(trial.attempts).map(([tag, attempt]) => [
          tag,
          { ...attempt },
        ]),
      ),
      drifts: { allocation, fulfillment, level, listing, orderNumber, reserved },
      getOne,
      heldAt,
      levels,
      listed,
      listedPending,
      orders,
      raceFlip: trial.raceFlip,
      roles: {
        farId: trial.far.id,
        mainId: trial.main.id,
        nearId: trial.near.id,
        poolId: trial.poolId,
        storeId: trial.storeId,
      },
      s5OldParcelId: trial.s5OldParcelId,
      variants: trial.variants.map((variant) => ({ ...variant })),
      watchedLocationId: trial.raceFlip ? trial.near.id : trial.far.id,
    };
  },
});

const variantOf = (s: Snap, key: VariantKey) =>
  s.variants.find((variant) => variant.key === key);

const has = (s: Snap, tag: string) => s.attempts[tag] !== undefined;

const orderOf = (s: Snap, tag: string) =>
  s.orders.find((order) => order.tag === tag);

const parcelsOf = (order: OrderSnap | undefined) =>
  order?.view?.fulfillments ?? [];

export default test<Act, Record<string, never>, { shop: typeof shop }>({
  id: "parcel-creation-races",
  maxSteps: 18,
  concurrency: 2,
  hosts: { shop },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.shop;
    const ordered = (entries: Action[], index: number): Action[] =>
      s.raceFlip === (index % 2 === 1) ? entries.toReversed() : entries;
    if (!has(s, "s1-checkout")) {
      const variant = variantOf(s, "s1");
      return variant
        ? [
            choice<Act>({
              op: "checkout",
              tag: "s1-checkout",
              buyer: "a",
              variantId: variant.variantId,
              quantity: 3,
            }),
          ]
        : [];
    }
    const s1 = orderOf(s, "s1-checkout");
    if (!has(s, "s1-pay")) {
      return s1
        ? [choice<Act>({ op: "pay", tag: "s1-pay", orderId: s1.id })]
        : [];
    }
    const s1Parcels = parcelsOf(s1);
    const pendingPrepare = s1Parcels.filter(
      (parcel) =>
        parcel.status === "PENDING" &&
        !has(s, `s1-prepare:${parcel.id}`),
    );
    if (pendingPrepare.length > 0 && s1) {
      return [
        choice<Act>({
          op: "advanceMany",
          tag: "s1-prepare",
          entries: pendingPrepare.map((parcel) => ({
            op: "advance",
            tag: `s1-prepare:${parcel.id}`,
            orderId: s1.id,
            fulfillmentId: parcel.id,
            step: { status: "PREPARED" },
          })),
        }),
      ];
    }
    const pendingShip = s1Parcels.filter(
      (parcel) =>
        parcel.status === "PREPARED" && !has(s, `s1-ship:${parcel.id}`),
    );
    if (pendingShip.length > 0 && s1) {
      return [
        choice<Act>({
          op: "advanceMany",
          tag: "s1-ship",
          entries: pendingShip.map((parcel) => ({
            op: "advance",
            tag: `s1-ship:${parcel.id}`,
            orderId: s1.id,
            fulfillmentId: parcel.id,
            step: {
              status: "SHIPPED",
              trackingNumber: `TRACK-${parcel.id}`,
            },
          })),
        }),
      ];
    }
    const v2 = variantOf(s, "s2");
    if (v2) {
      const entries: Action[] = [
        {
          op: "checkout",
          tag: "s2-a",
          buyer: "a",
          variantId: v2.variantId,
          quantity: 2,
        },
        {
          op: "checkout",
          tag: "s2-b",
          buyer: "b",
          variantId: v2.variantId,
          quantity: 2,
        },
      ];
      const missing = ordered(entries, 0).filter(
        (entry) => !has(s, entry.tag),
      );
      if (missing.length > 0) {
        return [choice<Act>({ op: "race", tag: "s2-race", entries: missing })];
      }
    }
    if (!has(s, "s3-first")) {
      const variant = variantOf(s, "s3");
      return variant
        ? [
            choice<Act>({
              op: "checkout",
              tag: "s3-first",
              buyer: "a",
              variantId: variant.variantId,
              quantity: 2,
            }),
          ]
        : [];
    }
    const s3 = orderOf(s, "s3-first");
    if (!has(s, "s3-pay")) {
      return s3
        ? [choice<Act>({ op: "pay", tag: "s3-pay", orderId: s3.id })]
        : [];
    }
    const v3 = variantOf(s, "s3");
    if (s3 && v3) {
      const entries: Action[] = [
        {
          op: "status",
          tag: "s3-refund",
          orderId: s3.id,
          status: "REFUNDED",
        },
        {
          op: "checkout",
          tag: "s3-second",
          buyer: "b",
          variantId: v3.variantId,
          quantity: 2,
        },
      ];
      const missing = ordered(entries, 1).filter(
        (entry) => !has(s, entry.tag),
      );
      if (missing.length > 0) {
        return [choice<Act>({ op: "race", tag: "s3-race", entries: missing })];
      }
    }
    if (!has(s, "s4-first")) {
      const variant = variantOf(s, "s4");
      return variant
        ? [
            choice<Act>({
              op: "checkout",
              tag: "s4-first",
              buyer: "a",
              variantId: variant.variantId,
              quantity: 2,
            }),
          ]
        : [];
    }
    const s4 = orderOf(s, "s4-first");
    const v4 = variantOf(s, "s4");
    if (s4 && v4) {
      const entries: Action[] = [
        {
          op: "status",
          tag: "s4-cancel",
          orderId: s4.id,
          status: "CANCELLED",
        },
        {
          op: "checkout",
          tag: "s4-buy",
          buyer: "b",
          variantId: v4.variantId,
          quantity: 2,
        },
      ];
      const missing = ordered(entries, 2).filter(
        (entry) => !has(s, entry.tag),
      );
      if (missing.length > 0) {
        return [choice<Act>({ op: "race", tag: "s4-race", entries: missing })];
      }
    }
    if (!has(s, "s5-first")) {
      const variant = variantOf(s, "s5");
      return variant
        ? [
            choice<Act>({
              op: "checkout",
              tag: "s5-first",
              buyer: "a",
              variantId: variant.variantId,
              quantity: 1,
            }),
          ]
        : [];
    }
    const s5 = orderOf(s, "s5-first");
    if (!has(s, "s5-pay")) {
      return s5
        ? [choice<Act>({ op: "pay", tag: "s5-pay", orderId: s5.id })]
        : [];
    }
    const v5 = variantOf(s, "s5");
    const s5Parcel = parcelsOf(s5).at(0);
    if (s5 && v5 && s5Parcel) {
      const entries: Action[] = [
        {
          op: "move",
          tag: "s5-move",
          orderId: s5.id,
          fulfillmentId: s5Parcel.id,
          locationId: s.roles.farId,
        },
        {
          op: "checkout",
          tag: "s5-buy",
          buyer: "b",
          variantId: v5.variantId,
          quantity: 2,
        },
      ];
      const missing = ordered(entries, 3).filter(
        (entry) => !has(s, entry.tag),
      );
      if (missing.length > 0) {
        return [choice<Act>({ op: "race", tag: "s5-race", entries: missing })];
      }
    }
    if (!has(s, "s6-first")) {
      const variant = variantOf(s, "s6");
      return variant
        ? [
            choice<Act>({
              op: "checkout",
              tag: "s6-first",
              buyer: "a",
              variantId: variant.variantId,
              quantity: 1,
            }),
          ]
        : [];
    }
    const s6 = orderOf(s, "s6-first");
    if (!has(s, "s6-pay")) {
      return s6
        ? [choice<Act>({ op: "pay", tag: "s6-pay", orderId: s6.id })]
        : [];
    }
    const v6 = variantOf(s, "s6");
    const s6Parcel = parcelsOf(s6).at(0);
    if (s6 && v6 && s6Parcel) {
      const entries: Action[] = [
        {
          op: "advance",
          tag: "s6-prepare",
          orderId: s6.id,
          fulfillmentId: s6Parcel.id,
          step: { status: "PREPARED" },
        },
        {
          op: "checkout",
          tag: "s6-buy",
          buyer: "b",
          variantId: v6.variantId,
          quantity: 1,
        },
      ];
      const missing = ordered(entries, 4).filter(
        (entry) => !has(s, entry.tag),
      );
      if (missing.length > 0) {
        return [choice<Act>({ op: "race", tag: "s6-race", entries: missing })];
      }
    }
    return [];
  },
  act(w, a) {
    w.hosts.shop.send(a);
  },
  check(w) {
    const s = w.snapshots.shop;
    const rank: Record<string, number> = {
      PENDING: 0,
      PREPARED: 1,
      SHIPPED: 2,
      DELIVERED: 3,
    };
    const allowed: Record<string, readonly string[]> = {
      PENDING: ["PENDING"],
      PAID: ["PENDING", "PREPARED", "SHIPPED", "DELIVERED"],
      CANCELLED: ["CANCELLED"],
      REFUNDED: ["SHIPPED", "DELIVERED", "CANCELLED"],
    };
    const expectedShipping = (
      status: string,
      parcels: { status: string }[],
    ): string | null => {
      if (status !== "PAID") {
        return null;
      }
      let best: string | null = null;
      for (const parcel of parcels) {
        if (parcel.status === "CANCELLED") {
          continue;
        }
        const current = rank[parcel.status];
        if (current === undefined) {
          continue;
        }
        if (best === null || current < (rank[best] ?? 0)) {
          best = parcel.status;
        }
      }
      return best;
    };

    assert(
      s.drifts.level.length === 0,
      "drift-level-empty",
      JSON.stringify(s.drifts.level),
    );
    assert(
      s.drifts.reserved.length === 0,
      "drift-reserved-empty",
      JSON.stringify(s.drifts.reserved),
    );
    assert(
      s.drifts.allocation.length === 0,
      "drift-allocation-empty",
      JSON.stringify(s.drifts.allocation),
    );
    assert(
      s.drifts.listing.length === 0,
      "drift-listing-empty",
      JSON.stringify(s.drifts.listing),
    );
    assert(
      s.drifts.orderNumber.length === 0,
      "drift-order-number-empty",
      JSON.stringify(s.drifts.orderNumber),
    );
    assert(
      s.drifts.fulfillment.length === 0,
      "drift-fulfillment-empty",
      JSON.stringify(s.drifts.fulfillment),
    );

    assert(
      s.variants.length === VARIANT_SPECS.length,
      "variants-present",
      `${s.variants.length}`,
    );
    for (const spec of VARIANT_SPECS) {
      assert(
        s.variants.some(({ key }) => key === spec.key),
        "variant-key-present",
        spec.key,
      );
    }

    const orderIds = s.orders.map(({ id }) => id);
    assert(
      new Set(orderIds).size === orderIds.length,
      "order-ids-unique",
      orderIds.join(","),
    );

    for (const order of s.orders) {
      assert(
        order.owner === "a" || order.owner === "b",
        "order-owner-known",
        order.owner,
      );
      assert(order.db !== null, "order-row-present", order.id);
      const db = order.db;
      if (!db) {
        continue;
      }
      assert(
        db.storeId === s.roles.storeId,
        "order-store-matches",
        `${order.id} ${db.storeId}`,
      );
      assert(
        db.status === "PENDING" ||
          db.status === "PAID" ||
          db.status === "CANCELLED" ||
          db.status === "REFUNDED",
        "order-status-known",
        `${order.id} ${db.status}`,
      );
      assert(order.view !== null, "order-view-present", order.id);
      const view = order.view;
      if (!view) {
        continue;
      }
      assert(
        view.status === db.status,
        "order-view-status",
        `${order.id} ${view.status} vs ${db.status}`,
      );
      assert(
        view.number === db.number,
        "order-view-number",
        `${order.id} ${view.number} vs ${db.number}`,
      );
      assert(
        view.subtotalAmount === db.subtotalAmount &&
          view.shippingAmount === db.shippingAmount &&
          view.totalAmount === db.totalAmount,
        "order-view-totals",
        `${order.id} ${view.subtotalAmount}/${view.shippingAmount}/${view.totalAmount} vs ${db.subtotalAmount}/${db.shippingAmount}/${db.totalAmount}`,
      );
      assert(
        view.paidAt === db.paidAt && view.closedAt === db.closedAt,
        "order-view-times",
        `${order.id} ${view.paidAt}/${view.closedAt} vs ${db.paidAt}/${db.closedAt}`,
      );
      assert(
        JSON.stringify(view.items) === JSON.stringify(db.items),
        "order-view-items",
        `${order.id} ${JSON.stringify(view.items)} vs ${JSON.stringify(db.items)}`,
      );
      const expected = expectedShipping(db.status, db.fulfillments);
      assert(
        view.shipping === expected,
        "order-view-shipping",
        `${order.id} ${view.shipping} vs ${expected}`,
      );
      const viewParcelIds = view.fulfillments.map(({ id }) => id).toSorted();
      const dbParcelIds = db.fulfillments.map(({ id }) => id).toSorted();
      assert(
        JSON.stringify(viewParcelIds) === JSON.stringify(dbParcelIds),
        "order-view-parcel-ids",
        `${order.id} ${JSON.stringify(viewParcelIds)} vs ${JSON.stringify(dbParcelIds)}`,
      );
      const parcelById = new Map(
        db.fulfillments.map((parcel) => [parcel.id, parcel] as const),
      );
      for (const parcel of view.fulfillments) {
        const saved = parcelById.get(parcel.id);
        assert(saved !== undefined, "order-view-parcel-known", parcel.id);
        if (!saved) {
          continue;
        }
        assert(
          parcel.status === saved.status,
          "order-view-parcel-status",
          `${parcel.id} ${parcel.status} vs ${saved.status}`,
        );
        assert(
          parcel.locationId === saved.locationId,
          "order-view-parcel-location",
          `${parcel.id} ${parcel.locationId} vs ${saved.locationId}`,
        );
        assert(
          parcel.trackingNumber === saved.trackingNumber,
          "order-view-parcel-tracking",
          `${parcel.id} ${parcel.trackingNumber} vs ${saved.trackingNumber}`,
        );
        assert(
          parcel.preparedAt === saved.preparedAt &&
            parcel.shippedAt === saved.shippedAt &&
            parcel.deliveredAt === saved.deliveredAt,
          "order-view-parcel-times",
          `${parcel.id} ${parcel.preparedAt}/${parcel.shippedAt}/${parcel.deliveredAt} vs ${saved.preparedAt}/${saved.shippedAt}/${saved.deliveredAt}`,
        );
        const parcelItems = parcel.items
          .map(({ orderItemId, quantity }) => ({ orderItemId, quantity }))
          .toSorted((a, b) => a.orderItemId.localeCompare(b.orderItemId));
        assert(
          JSON.stringify(parcelItems) === JSON.stringify(saved.items),
          "order-view-parcel-items",
          `${parcel.id} ${JSON.stringify(parcelItems)} vs ${JSON.stringify(saved.items)}`,
        );
      }
      const parcelsAllowed = allowed[db.status] ?? [];
      for (const parcel of db.fulfillments) {
        assert(
          parcelsAllowed.includes(parcel.status),
          "order-parcel-status-allowed",
          `${order.id} ${db.status}/${parcel.status}`,
        );
        assert(
          parcel.items.length > 0,
          "order-parcel-nonempty",
          `${order.id}/${parcel.id}`,
        );
      }
      const locations = view.fulfillments.map(({ locationId }) => locationId);
      assert(
        locations.every((locationId) => locationId !== null),
        "order-parcel-location-present",
        `${order.id} ${JSON.stringify(locations)}`,
      );
      assert(
        new Set(locations).size === locations.length,
        "order-parcel-locations-distinct",
        `${order.id} ${JSON.stringify(locations)}`,
      );
      assert(
        locations.every(
          (locationId) =>
            locationId === s.roles.nearId || locationId === s.roles.farId,
        ),
        "order-parcel-in-pool",
        `${order.id} ${JSON.stringify(locations)}`,
      );
      assert(
        shipOrdered(view.fulfillments),
        "order-shipped-first",
        `${order.id} ${JSON.stringify(
          view.fulfillments.map(({ shippedAt }) => shippedAt),
        )}`,
      );
      const lineSums = new Map<string, number>();
      const knownItems = new Set(db.items.map(({ id }) => id));
      for (const parcel of view.fulfillments) {
        for (const item of parcel.items) {
          assert(
            knownItems.has(item.orderItemId),
            "order-parcel-item-known",
            `${order.id}/${parcel.id}/${item.orderItemId}`,
          );
          if (typeof item.quantity === "number" && item.quantity > 0) {
            lineSums.set(
              item.orderItemId,
              (lineSums.get(item.orderItemId) ?? 0) + item.quantity,
            );
          }
        }
      }
      for (const item of db.items) {
        assert(
          lineSums.get(item.id) === item.quantity,
          "order-items-conserved",
          `${order.id}/${item.id} ${lineSums.get(item.id)} vs ${item.quantity}`,
        );
      }
      if (order.tag === "s1-checkout") {
        assert(
          order.customer !== null,
          "order-customer-present",
          order.id,
        );
        const customer = order.customer;
        if (customer) {
          assert(
            customer.status === db.status,
            "order-customer-status",
            `${order.id} ${customer.status} vs ${db.status}`,
          );
          assert(
            customer.number === db.number,
            "order-customer-number",
            `${order.id} ${customer.number} vs ${db.number}`,
          );
          assert(
            customer.shipping === view.shipping,
            "order-customer-shipping",
            `${order.id} ${customer.shipping} vs ${view.shipping}`,
          );
          assert(
            customer.fulfillments.every(
              ({ locationId }) => locationId === null,
            ),
            "order-customer-hidden-location",
            `${order.id} ${JSON.stringify(
              customer.fulfillments.map(({ locationId }) => locationId),
            )}`,
          );
          const customerById = new Map(
            customer.fulfillments.map(
              (parcel) => [parcel.id, parcel] as const,
            ),
          );
          assert(
            customer.fulfillments.length === view.fulfillments.length,
            "order-customer-parcel-count",
            `${order.id} ${customer.fulfillments.length} vs ${view.fulfillments.length}`,
          );
          for (const parcel of view.fulfillments) {
            const shown = customerById.get(parcel.id);
            assert(
              shown !== undefined,
              "order-customer-parcel-match",
              `${order.id}/${parcel.id}`,
            );
            if (shown) {
              assert(
                shown.status === parcel.status &&
                  shown.trackingNumber === parcel.trackingNumber &&
                  shown.preparedAt === parcel.preparedAt &&
                  shown.shippedAt === parcel.shippedAt &&
                  shown.deliveredAt === parcel.deliveredAt &&
                  JSON.stringify(shown.items) === JSON.stringify(parcel.items),
                "order-customer-parcel-detail",
                `${order.id}/${parcel.id}`,
              );
            }
          }
        }
      }
    }

    const orderById = new Map(
      s.orders.map((order) => [order.id, order] as const),
    );
    if (s.getOne.id === null) {
      assert(
        s.orders.length === 0,
        "order-get-empty",
        `${s.orders.length}`,
      );
    } else {
      const sampled = orderById.get(s.getOne.id);
      assert(sampled !== undefined, "order-get-known", s.getOne.id);
      assert(s.getOne.view !== null, "order-get-present", s.getOne.id);
      if (sampled?.view && s.getOne.view) {
        assert(
          JSON.stringify(s.getOne.view) === JSON.stringify(sampled.view),
          "order-get-matches-list",
          s.getOne.id,
        );
      }
    }

    const expectedAt = (locationId: string) =>
      s.orders
        .filter((order) =>
          order.db?.fulfillments.some(
            (parcel) =>
              parcel.locationId === locationId && parcel.status === "PENDING",
          ),
        )
        .map(({ id }) => id)
        .toSorted();
    assert(
      s.listed.length === s.orders.length,
      "list-all-count",
      `${s.listed.length} vs ${s.orders.length}`,
    );
    assert(
      JSON.stringify(s.listed.map(({ id }) => id).toSorted()) ===
        JSON.stringify(orderIds.toSorted()),
      "list-all-ids",
      JSON.stringify(s.listed.map(({ id }) => id)),
    );
    for (const entry of s.listed) {
      const order = orderById.get(entry.id);
      assert(order !== undefined, "list-all-order-known", entry.id);
      if (!order?.db) {
        continue;
      }
      assert(
        entry.number === order.db.number,
        "list-all-number",
        `${entry.id} ${entry.number} vs ${order.db.number}`,
      );
      assert(
        entry.status === order.db.status,
        "list-all-status",
        `${entry.id} ${entry.status} vs ${order.db.status}`,
      );
      assert(
        entry.shipping ===
          expectedShipping(order.db.status, order.db.fulfillments),
        "list-all-shipping",
        `${entry.id} ${entry.shipping}`,
      );
    }
    assert(
      JSON.stringify(s.listedPending.toSorted()) ===
        JSON.stringify(expectedAt(s.watchedLocationId)),
      "list-location-pending",
      `${JSON.stringify(s.listedPending)} vs ${JSON.stringify(expectedAt(s.watchedLocationId))}`,
    );

    for (const variant of s.variants) {
      const levels = s.levels.filter(
        (level) => level.inventoryId === variant.inventoryId,
      );
      for (const level of levels) {
        assert(
          level.onHand >= 0,
          "level-on-hand-non-negative",
          `${variant.key}/${level.locationId} ${level.onHand}`,
        );
        assert(
          level.reserved >= 0,
          "level-reserved-non-negative",
          `${variant.key}/${level.locationId} ${level.reserved}`,
        );
        assert(
          level.reserved <= level.onHand,
          "level-reserved-within-on-hand",
          `${variant.key}/${level.locationId} ${level.reserved}/${level.onHand}`,
        );
      }
      const held = s.heldAt.filter(
        (row) => row.inventoryId === variant.inventoryId,
      );
      for (const row of held) {
        assert(
          row.status === "PENDING" ||
            row.status === "PREPARED" ||
            row.status === "SHIPPED" ||
            row.status === "DELIVERED" ||
            row.status === "CANCELLED",
          "held-status-known",
          row.status,
        );
      }
      const totalOnHand = levels.reduce((sum, level) => sum + level.onHand, 0);
      const totalReserved = levels.reduce(
        (sum, level) => sum + level.reserved,
        0,
      );
      const fulfilled = held
        .filter(
          ({ status }) =>
            status === "PREPARED" ||
            status === "SHIPPED" ||
            status === "DELIVERED",
        )
        .reduce((sum, row) => sum + row.quantity, 0);
      const pending = held
        .filter(({ status }) => status === "PENDING")
        .reduce((sum, row) => sum + row.quantity, 0);
      assert(
        totalOnHand === variant.initial - fulfilled,
        "inventory-on-hand-conserved",
        `${variant.key} ${totalOnHand} vs ${variant.initial - fulfilled}`,
      );
      assert(
        totalReserved === pending,
        "inventory-reserved-matches-parcels",
        `${variant.key} ${totalReserved} vs ${pending}`,
      );
      for (const locationId of [
        s.roles.mainId,
        s.roles.nearId,
        s.roles.farId,
      ]) {
        const level = levels.find((row) => row.locationId === locationId);
        const expected = held
          .filter(
            (row) =>
              row.locationId === locationId && row.status === "PENDING",
          )
          .reduce((sum, row) => sum + row.quantity, 0);
        assert(
          (level?.reserved ?? 0) === expected,
          "level-reserved-matches-parcels",
          `${variant.key}/${locationId} ${level?.reserved ?? 0} vs ${expected}`,
        );
      }
    }

    const checkAttempt = (tag: string, attempt: Attempt) => {
      if (tag.startsWith("s1-prepare:")) {
        assert(
          attempt.status === 200 && attempt.code === null,
          "s1-prepare-status",
          `${tag} ${JSON.stringify(attempt)}`,
        );
        return;
      }
      if (tag.startsWith("s1-ship:")) {
        assert(
          attempt.status === 200 && attempt.code === null,
          "s1-ship-status",
          `${tag} ${JSON.stringify(attempt)}`,
        );
        return;
      }
      if (tag === "s1-checkout") {
        assert(
          attempt.status === 201 && attempt.code === null,
          "s1-checkout-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s1-pay") {
        assert(
          attempt.status === 200 && attempt.code === null,
          "s1-pay-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s2-a" || tag === "s2-b") {
        const ok =
          (attempt.status === 201 && attempt.code === null) ||
          (attempt.status === 409 && attempt.code === "INSUFFICIENT_STOCK");
        assert(ok, "s2-race-status", `${tag} ${JSON.stringify(attempt)}`);
        return;
      }
      if (tag === "s3-first") {
        assert(
          attempt.status === 201 && attempt.code === null,
          "s3-first-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s3-pay") {
        assert(
          attempt.status === 200 && attempt.code === null,
          "s3-pay-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s3-refund") {
        assert(
          attempt.status === 200 && attempt.code === null,
          "s3-refund-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s3-second") {
        const ok =
          (attempt.status === 201 && attempt.code === null) ||
          (attempt.status === 409 && attempt.code === "INSUFFICIENT_STOCK");
        assert(ok, "s3-second-status", JSON.stringify(attempt));
        return;
      }
      if (tag === "s4-first") {
        assert(
          attempt.status === 201 && attempt.code === null,
          "s4-first-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s4-cancel") {
        assert(
          attempt.status === 200 && attempt.code === null,
          "s4-cancel-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s4-buy") {
        const ok =
          (attempt.status === 201 && attempt.code === null) ||
          (attempt.status === 409 && attempt.code === "INSUFFICIENT_STOCK");
        assert(ok, "s4-buy-status", JSON.stringify(attempt));
        return;
      }
      if (tag === "s5-first") {
        assert(
          attempt.status === 201 && attempt.code === null,
          "s5-first-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s5-pay") {
        assert(
          attempt.status === 200 && attempt.code === null,
          "s5-pay-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s5-move") {
        const ok =
          (attempt.status === 200 && attempt.code === null) ||
          (attempt.status === 409 && attempt.code === "LOCATION_LACKS_STOCK");
        assert(ok, "s5-move-status", JSON.stringify(attempt));
        return;
      }
      if (tag === "s5-buy") {
        assert(
          attempt.status === 201 && attempt.code === null,
          "s5-buy-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s6-first") {
        assert(
          attempt.status === 201 && attempt.code === null,
          "s6-first-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s6-pay") {
        assert(
          attempt.status === 200 && attempt.code === null,
          "s6-pay-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s6-prepare") {
        assert(
          attempt.status === 200 && attempt.code === null,
          "s6-prepare-status",
          JSON.stringify(attempt),
        );
        return;
      }
      if (tag === "s6-buy") {
        assert(
          attempt.status === 201 && attempt.code === null,
          "s6-buy-status",
          JSON.stringify(attempt),
        );
        return;
      }
      assert(false, "attempt-tag-known", tag);
    };

    for (const [tag, attempt] of Object.entries(s.attempts)) {
      checkAttempt(tag, attempt);
    }

    const s1 = orderOf(s, "s1-checkout");
    if (s1?.view) {
      assert(
        s1.view.fulfillments.length === 2,
        "s1-parcel-count",
        `${s1.view.fulfillments.length}`,
      );
      for (const parcel of s1.view.fulfillments) {
        assert(
          parcel.locationId === s.roles.nearId ||
            parcel.locationId === s.roles.farId,
          "s1-parcel-pool",
          `${parcel.id} ${parcel.locationId}`,
        );
        const expectedQuantity =
          parcel.locationId === s.roles.nearId ? 2 : 1;
        assert(
          parcel.items.length === 1 &&
            parcel.items[0]?.quantity === expectedQuantity,
          "s1-parcel-quantity",
          `${parcel.id} ${JSON.stringify(parcel.items)} expected ${expectedQuantity}`,
        );
        const prepareTag = `s1-prepare:${parcel.id}`;
        const shipTag = `s1-ship:${parcel.id}`;
        if (has(s, shipTag)) {
          assert(
            parcel.status === "SHIPPED" &&
              parcel.trackingNumber === `TRACK-${parcel.id}`,
            "s1-ship-state",
            `${parcel.id} ${parcel.status} ${parcel.trackingNumber}`,
          );
        } else if (has(s, prepareTag)) {
          assert(
            parcel.status === "PREPARED",
            "s1-prepare-state",
            `${parcel.id} ${parcel.status}`,
          );
        } else {
          assert(
            parcel.status === "PENDING",
            "s1-pending-state",
            `${parcel.id} ${parcel.status}`,
          );
        }
      }
    }

    const s2A = s.attempts["s2-a"];
    const s2B = s.attempts["s2-b"];
    if (s2A && s2B) {
      const winners = [s2A, s2B].filter(
        ({ status }) => status === 201,
      ).length;
      assert(winners === 1, "s2-one-winner", `${JSON.stringify([s2A, s2B])}`);
      const winnerTag = s2A.status === 201 ? "s2-a" : "s2-b";
      const loserTag = winnerTag === "s2-a" ? "s2-b" : "s2-a";
      const winnerOrders = s.orders.filter(({ tag }) => tag === winnerTag);
      const loserOrders = s.orders.filter(({ tag }) => tag === loserTag);
      assert(
        winnerOrders.length === 1 && loserOrders.length === 0,
        "s2-one-order",
        `${winnerOrders.length}/${loserOrders.length}`,
      );
      const winner = winnerOrders[0];
      if (winner?.view) {
        assert(
          winner.view.status === "PENDING",
          "s2-winner-pending",
          winner.view.status,
        );
        assert(
          winner.view.fulfillments.length === 2,
          "s2-winner-parcel-count",
          `${winner.view.fulfillments.length}`,
        );
        const locations = winner.view.fulfillments
          .map(({ locationId }) => locationId)
          .toSorted();
        assert(
          JSON.stringify(locations) ===
            JSON.stringify([s.roles.nearId, s.roles.farId].toSorted()),
          "s2-winner-parcel-pool",
          JSON.stringify(locations),
        );
        for (const parcel of winner.view.fulfillments) {
          assert(
            parcel.items.length === 1 && parcel.items[0]?.quantity === 1,
            "s2-winner-parcel-quantity",
            JSON.stringify(parcel.items),
          );
        }
      }
    }

    const s3First = orderOf(s, "s3-first");
    if (s.attempts["s3-refund"]) {
      assert(
        s3First?.db?.status === "REFUNDED",
        "s3-base-refunded",
        s3First?.db?.status ?? "missing",
      );
      assert(
        s3First?.db?.fulfillments.every(
          ({ status }) => status === "CANCELLED",
        ) === true,
        "s3-base-refunded-parcels",
        JSON.stringify(s3First?.db?.fulfillments.map(({ status }) => status)),
      );
    }
    const s3Second = s.attempts["s3-second"];
    if (s3Second) {
      const secondOrders = s.orders.filter(({ tag }) => tag === "s3-second");
      if (s3Second.status === 201) {
        assert(
          secondOrders.length === 1,
          "s3-second-order",
          `${secondOrders.length}`,
        );
        const order = secondOrders[0];
        assert(
          order?.view?.status === "PENDING",
          "s3-second-pending",
          order?.view?.status ?? "missing",
        );
        assert(
          order?.view?.fulfillments.length === 2,
          "s3-second-parcel-count",
          `${order?.view?.fulfillments.length}`,
        );
        const locations = (order?.view?.fulfillments ?? [])
          .map(({ locationId }) => locationId)
          .toSorted();
        assert(
          JSON.stringify(locations) ===
            JSON.stringify([s.roles.nearId, s.roles.farId].toSorted()),
          "s3-second-parcel-pool",
          JSON.stringify(locations),
        );
        for (const parcel of order?.view?.fulfillments ?? []) {
          assert(
            parcel.items.length === 1 && parcel.items[0]?.quantity === 1,
            "s3-second-parcel-quantity",
            JSON.stringify(parcel.items),
          );
        }
      } else {
        assert(
          secondOrders.length === 0,
          "s3-second-no-order",
          `${secondOrders.length}`,
        );
      }
    }

    const s4First = orderOf(s, "s4-first");
    if (s.attempts["s4-cancel"]) {
      assert(
        s4First?.db?.status === "CANCELLED",
        "s4-base-cancelled",
        s4First?.db?.status ?? "missing",
      );
      assert(
        s4First?.db?.fulfillments.every(
          ({ status }) => status === "CANCELLED",
        ) === true,
        "s4-base-cancelled-parcels",
        JSON.stringify(s4First?.db?.fulfillments.map(({ status }) => status)),
      );
    }
    const s4Buy = s.attempts["s4-buy"];
    if (s4Buy) {
      const buyOrders = s.orders.filter(({ tag }) => tag === "s4-buy");
      if (s4Buy.status === 201) {
        assert(buyOrders.length === 1, "s4-buy-order", `${buyOrders.length}`);
        const order = buyOrders[0];
        assert(
          order?.view?.status === "PENDING",
          "s4-buy-pending",
          order?.view?.status ?? "missing",
        );
        assert(
          order?.view?.fulfillments.length === 2,
          "s4-buy-parcel-count",
          `${order?.view?.fulfillments.length}`,
        );
        const locations = (order?.view?.fulfillments ?? [])
          .map(({ locationId }) => locationId)
          .toSorted();
        assert(
          JSON.stringify(locations) ===
            JSON.stringify([s.roles.nearId, s.roles.farId].toSorted()),
          "s4-buy-parcel-pool",
          JSON.stringify(locations),
        );
        for (const parcel of order?.view?.fulfillments ?? []) {
          assert(
            parcel.items.length === 1 && parcel.items[0]?.quantity === 1,
            "s4-buy-parcel-quantity",
            JSON.stringify(parcel.items),
          );
        }
      } else {
        assert(
          buyOrders.length === 0,
          "s4-buy-no-order",
          `${buyOrders.length}`,
        );
      }
    }

    const s5Move = s.attempts["s5-move"];
    const s5Buy = s.attempts["s5-buy"];
    if (s5Move && s5Buy) {
      const first = orderOf(s, "s5-first");
      const bought = orderOf(s, "s5-buy");
      assert(
        first?.db?.status === "PAID",
        "s5-first-paid",
        first?.db?.status ?? "missing",
      );
      assert(
        first?.view?.fulfillments.length === 1,
        "s5-first-parcel-count",
        `${first?.view?.fulfillments.length}`,
      );
      const firstParcel = first?.view?.fulfillments.at(0);
      if (firstParcel) {
        if (s5Move.status === 200) {
          assert(
            firstParcel.id !== s.s5OldParcelId,
            "s5-move-new-id",
            `${firstParcel.id} vs ${s.s5OldParcelId}`,
          );
          assert(
            firstParcel.locationId === s.roles.farId,
            "s5-moved-to-far",
            `${firstParcel.locationId}`,
          );
        } else {
          assert(
            firstParcel.id === s.s5OldParcelId,
            "s5-move-kept-id",
            `${firstParcel.id} vs ${s.s5OldParcelId}`,
          );
          assert(
            firstParcel.locationId === s.roles.nearId,
            "s5-move-kept-location",
            `${firstParcel.locationId}`,
          );
        }
        assert(
          firstParcel.status === "PENDING",
          "s5-moved-pending",
          firstParcel.status,
        );
      }
      assert(
        bought?.db?.status === "PENDING" && bought?.view?.status === "PENDING",
        "s5-buy-pending",
        bought?.db?.status ?? "missing",
      );
      const boughtParcels = bought?.view?.fulfillments ?? [];
      if (s5Move.status === 200) {
        assert(
          boughtParcels.length === 1,
          "s5-buy-parcel-count",
          `${boughtParcels.length}`,
        );
        const parcel = boughtParcels.at(0);
        if (parcel) {
          assert(
            parcel.locationId === s.roles.nearId,
            "s5-buy-near",
            `${parcel.locationId}`,
          );
          assert(
            parcel.items.length === 1 && parcel.items[0]?.quantity === 2,
            "s5-buy-quantity",
            JSON.stringify(parcel.items),
          );
        }
      } else {
        assert(
          boughtParcels.length === 2,
          "s5-buy-split-count",
          `${boughtParcels.length}`,
        );
        const locations = boughtParcels
          .map(({ locationId }) => locationId)
          .toSorted();
        assert(
          JSON.stringify(locations) ===
            JSON.stringify([s.roles.nearId, s.roles.farId].toSorted()),
          "s5-buy-split-pool",
          JSON.stringify(locations),
        );
        for (const parcel of boughtParcels) {
          assert(
            parcel.items.length === 1 && parcel.items[0]?.quantity === 1,
            "s5-buy-split-quantity",
            JSON.stringify(parcel.items),
          );
        }
      }
    }

    const s6Prepare = s.attempts["s6-prepare"];
    const s6Buy = s.attempts["s6-buy"];
    if (s6Prepare && s6Buy) {
      const first = orderOf(s, "s6-first");
      const bought = orderOf(s, "s6-buy");
      assert(
        first?.db?.status === "PAID",
        "s6-first-paid",
        first?.db?.status ?? "missing",
      );
      assert(
        first?.view?.fulfillments.length === 1,
        "s6-first-parcel-count",
        `${first?.view?.fulfillments.length}`,
      );
      const prepared = first?.view?.fulfillments.at(0);
      assert(
        prepared !== undefined &&
          prepared.status === "PREPARED" &&
          prepared.locationId === s.roles.nearId &&
          prepared.items.length === 1 &&
          prepared.items[0]?.quantity === 1,
        "s6-first-prepared",
        JSON.stringify(prepared),
      );
      assert(
        bought?.db?.status === "PENDING" &&
          bought?.view?.status === "PENDING",
        "s6-buy-pending",
        bought?.db?.status ?? "missing",
      );
      assert(
        bought?.view?.fulfillments.length === 1,
        "s6-buy-parcel-count",
        `${bought?.view?.fulfillments.length}`,
      );
      const boughtParcel = bought?.view?.fulfillments.at(0);
      assert(
        boughtParcel !== undefined &&
          boughtParcel.status === "PENDING" &&
          boughtParcel.locationId === s.roles.nearId &&
          boughtParcel.items.length === 1 &&
          boughtParcel.items[0]?.quantity === 1,
        "s6-buy-parcel",
        JSON.stringify(boughtParcel),
      );
    }
  },
});
