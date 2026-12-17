import type { Choice } from "@anomaly/tear/mbt";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { testDb } from "../tear/harness";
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
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createShopper,
  createSessionCookie,
  createTestVariant,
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
  orderDiscountDrift,
  orderNumberDrift,
  reservedDrift,
} = await import("../utils/drift");
const { spiceWorldStoreId } = await import("../tear/harness");

await mockStripe();
const adminHeaders = {
  headers: { cookie: await createSessionCookie(testDb) },
};
const { orders: adminOrders } = treaty(ordersRouter, adminHeaders);
const { inventories: adminInventories } = treaty(
  inventoryRouter,
  adminHeaders,
);
const { locations: adminLocations } = treaty(locationRouter, adminHeaders);
const adminPools = treaty(stockPoolRouter, adminHeaders)["stock-pools"];
const { stores: adminStores } = treaty(storeRouter, adminHeaders);
const buyer = await createShopper(testDb);
const intruder = await createShopper(testDb);

const PEPPER_PRICE = 500;
const SALT_PRICE = 500;
const SHIPPING = 500;
const SUBTOTAL = PEPPER_PRICE * 3 + SALT_PRICE;
const TOTAL = SUBTOTAL + SHIPPING;
const FIRST_ORDER_NUMBER = 1001;
const STEP_RANK: Record<string, number> = {
  PENDING: 0,
  PREPARED: 1,
  SHIPPED: 2,
  DELIVERED: 3,
};
const STEPS = ["PENDING", "PREPARED", "SHIPPED", "DELIVERED"] as const;
const STATUSES = ["PENDING", "PAID", "CANCELLED", "REFUNDED"] as const;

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

const kindOf = (seed: bigint) => {
  const rest = ((seed % 6n) + 6n) % 6n;
  const value = Number(rest);
  return {
    scenario: (value % 2) as 0 | 1,
    style: Math.floor(value / 2) as 0 | 1 | 2,
  };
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

const timeOf = (value: unknown) => {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? null : parsed;
};

let mainPromise: Promise<string> | undefined;
const ensureMain = () => {
  mainPromise ??= (async () => {
    const { data, error, status } = await adminLocations.get();
    if (error || !data?.length) {
      throw new Error(`locations list failed: ${status}`);
    }
    const main = data.find(({ name }) => name === "Principal") ?? data[0];
    if (!main) {
      throw new Error("no stock location");
    }
    return main.id;
  })();
  return mainPromise;
};

const transfer = async (
  inventoryId: string,
  from: string,
  to: string,
  quantity: number,
) => {
  const { error, status } = await adminInventories({ id: inventoryId })
    .transfers.post({ from, to, quantity });
  if (error) {
    throw new Error(
      `transfer ${quantity} failed: ${status} ${JSON.stringify(error)}`,
    );
  }
};

interface TrialOrder {
  id: string;
  stripeSessionId: string;
  totalAmount: number;
}

interface Trial {
  farId: string;
  mainId: string;
  nearId: string;
  order: TrialOrder;
  origin: string;
  pepperInventoryId: string;
  pepperVariantId: string;
  saltInventoryId: string;
  saltVariantId: string;
  storeId: string;
  suffix: string;
}

type Act =
  | { op: "pay"; orderId: string }
  | { op: "refundWebhook"; orderId: string }
  | { op: "refund"; orderId: string }
  | { op: "cancel"; orderId: string; orderStatus: string }
  | {
      op: "advance";
      orderId: string;
      fulfillmentId: string;
      step: "PREPARED" | "SHIPPED" | "DELIVERED";
      trackingNumber: string | null;
      mayBecomeValid: boolean;
    }
  | {
      op: "move";
      orderId: string;
      fulfillmentId: string;
      locationId: string;
      movable: boolean;
      shipped: boolean;
    };

interface ReturnedParcel {
  deliveredOrderOk: boolean | null;
  present: boolean;
  shippedAtSet: boolean;
  status: string;
  timeOrderOk: boolean | null;
  trackingNumber: string | null;
}

interface Reply {
  code: string | null;
  fulfillmentIds?: string[];
  orderShipping?: string | null;
  orderStatus?: string | null;
  parcel?: ReturnedParcel;
  status: number;
}

interface LevelSnap {
  locationId: string;
  onHand: number;
  quantity: number;
  reserved: number;
}

interface ParcelSnap {
  deliveredAt: boolean;
  deliveredOrderOk: boolean | null;
  id: string;
  items: { orderItemId: string; quantity: number | null }[];
  locationId: string | null;
  locationName: string | null;
  locationNull: boolean;
  preparedAt: boolean;
  shippedAt: boolean;
  status: string;
  timeOrderOk: boolean | null;
  trackingNumber: string | null;
}

interface OrderSnap {
  closedAt: boolean;
  currency: string;
  discountAmount: number;
  fulfillments: ParcelSnap[];
  id: string;
  items: {
    id: string;
    productName: string;
    quantity: number;
    totalPrice: number;
    unitPrice: number;
    variantId: string | null;
    variantSku: string | null;
  }[];
  number: number;
  paidAt: boolean;
  shipping: string | null;
  shippingAmount: number;
  status: string;
  subtotalAmount: number;
  totalAmount: number;
}

interface ListEntrySnap {
  allLocationsNull: boolean;
  id: string;
  number: number;
  parcelCount: number;
  shipping: string | null;
  status: string;
  totalAmount: number;
}

interface FacetSnap {
  inTransit: number;
  oldestMatches: boolean;
  oldestSet: boolean;
  paidOrders: number;
  shipping: { [step: string]: number };
  status: { [status: string]: number };
  toPrepare: number;
  toShip: number;
}

interface InventorySnap {
  initial: { locationId: string; onHand: number }[];
  inventoryId: string;
  levels: LevelSnap[];
  variantId: string;
}

interface Snap {
  drifts: {
    allocation: number;
    fulfillment: number;
    level: number;
    listing: number;
    orderDiscount: number;
    orderNumber: number;
    reserved: number;
  };
  facets: { far: FacetSnap; near: FacetSnap; store: FacetSnap };
  fixture: {
    farId: string;
    mainId: string;
    nearId: string;
    pepperVariantId: string;
    saltVariantId: string;
    storeId: string;
  };
  intruderOrder: { code: string | null; status: number };
  inventories: InventorySnap[];
  lists: {
    farShipped: ListEntrySnap[];
    nearAny: ListEntrySnap[];
    nearPending: ListEntrySnap[];
    paidPending: ListEntrySnap[];
    shopper: ListEntrySnap[];
    store: ListEntrySnap[];
  };
  order: OrderSnap | null;
  shopperOrder: { ok: boolean; order: OrderSnap | null; status: number };
}

const summarizeParcel = (
  parcel: OrderModel.orderResult["fulfillments"][number],
): ParcelSnap => {
  const prepared = timeOf(parcel.preparedAt);
  const shipped = timeOf(parcel.shippedAt);
  const delivered = timeOf(parcel.deliveredAt);
  return {
    id: parcel.id,
    status: parcel.status,
    locationId: parcel.location?.id ?? null,
    locationName: parcel.location?.name ?? null,
    locationNull: parcel.location === null,
    trackingNumber: parcel.trackingNumber,
    preparedAt: prepared !== null,
    shippedAt: shipped !== null,
    deliveredAt: delivered !== null,
    timeOrderOk:
      prepared !== null && shipped !== null ? shipped >= prepared : null,
    deliveredOrderOk:
      shipped !== null && delivered !== null ? delivered >= shipped : null,
    items: parcel.items.map(({ orderItemId, quantity }) => ({
      orderItemId,
      quantity,
    })),
  };
};

const summarizeOrder = (order: OrderModel.orderResult): OrderSnap => ({
  id: order.id,
  number: order.number,
  status: order.status,
  shipping: order.shipping,
  subtotalAmount: order.subtotalAmount,
  shippingAmount: order.shippingAmount,
  totalAmount: order.totalAmount,
  discountAmount: order.discountAmount,
  currency: order.currency,
  paidAt: order.paidAt !== null,
  closedAt: order.closedAt !== null,
  items: order.items.map(
    ({
      id,
      variantId,
      quantity,
      unitPrice,
      totalPrice,
      productName,
      variantSku,
    }) => ({
      id,
      variantId,
      quantity,
      unitPrice,
      totalPrice,
      productName,
      variantSku,
    }),
  ),
  fulfillments: order.fulfillments.map(summarizeParcel),
});

const summarizeListEntry = (
  order: OrderModel.orderResult,
): ListEntrySnap => ({
  id: order.id,
  status: order.status,
  shipping: order.shipping,
  number: order.number,
  totalAmount: order.totalAmount,
  parcelCount: order.fulfillments.length,
  allLocationsNull: order.fulfillments.every(
    (parcel) => parcel.location === null,
  ),
});

const summarizeFacet = (
  facets: OrderModel.facets,
  oldestMatches: boolean,
): FacetSnap => ({
  status: { ...facets.status },
  shipping: { ...facets.shipping },
  toPrepare: facets.toPrepare,
  toShip: facets.toShip,
  inTransit: facets.inTransit,
  paidOrders: facets.paidOrders,
  oldestSet: facets.oldestToPrepare !== null,
  oldestMatches,
});

const leastStatus = (parcels: { status: string }[]) => {
  let best: string | null = null;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const { status } of parcels) {
    if (status === "CANCELLED") {
      continue;
    }
    const rank = STEP_RANK[status] ?? Number.POSITIVE_INFINITY;
    if (rank < bestRank) {
      best = status;
      bestRank = rank;
    }
  }
  return best;
};

const paidWebhook = async (order: TrialOrder) => {
  const payload = JSON.stringify({
    id: `evt_${order.id}`,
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
        "stripe-signature":
          await stripeClient.webhooks.generateTestHeaderStringAsync({
            payload,
            secret: Bun.env.STRIPE_WEBHOOK_SECRET as string,
          }),
      },
      body: payload,
    }),
  );
  return response.status;
};

const refundWebhook = async (order: TrialOrder) => {
  const payload = JSON.stringify({
    id: `evt_refund_${order.id}`,
    object: "event",
    type: "refund.created",
    data: {
      object: {
        id: `re_${order.id}`,
        object: "refund",
        status: "succeeded",
        charge: `ch_${order.id}`,
        payment_intent: `pi_${order.id}`,
      },
    },
  });
  const response = await authPlugin.auth.handler(
    new Request("http://localhost:3000/api/auth/stripe/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": webhookIp(),
        "stripe-signature":
          await stripeClient.webhooks.generateTestHeaderStringAsync({
            payload,
            secret: Bun.env.STRIPE_WEBHOOK_SECRET as string,
          }),
      },
      body: payload,
    }),
  );
  return response.status;
};

const orderOf = (trial: Trial, orderId: string) => {
  if (trial.order.id !== orderId) {
    throw new Error(`unknown order ${orderId}`);
  }
  return trial.order;
};

const summarizeReturnedParcel = (
  parcel: OrderModel.orderResult["fulfillments"][number],
): ReturnedParcel => {
  const prepared = timeOf(parcel.preparedAt);
  const shipped = timeOf(parcel.shippedAt);
  const delivered = timeOf(parcel.deliveredAt);
  return {
    present: true,
    status: parcel.status,
    trackingNumber: parcel.trackingNumber,
    shippedAtSet: shipped !== null,
    timeOrderOk:
      prepared !== null && shipped !== null ? shipped >= prepared : null,
    deliveredOrderOk:
      shipped !== null && delivered !== null ? delivered >= shipped : null,
  };
};

const shop = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const mainId = await ensureMain();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;
    const { scenario } = kindOf(ctx.seed);

    const [nearRes, farRes] = await Promise.all([
      adminLocations.post({ name: `Near ${suffix}` }),
      adminLocations.post({ name: `Far ${suffix}` }),
    ]);
    if (nearRes.error || !nearRes.data || farRes.error || !farRes.data) {
      throw new Error(
        `location create failed: ${nearRes.status}/${farRes.status}`,
      );
    }
    const near = nearRes.data;
    const far = farRes.data;

    const poolRes = await adminPools.post({
      name: `Pool ${suffix}`,
      locations: [near.id, far.id],
    });
    if (poolRes.error || !poolRes.data) {
      throw new Error(`pool create failed: ${poolRes.status}`);
    }

    const handle = `p-${suffix}`;
    const storeRes = await adminStores.post({
      name: `Parcel shop ${suffix}`,
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      currency: "EUR",
      prices: { shareWith: spiceWorldStoreId },
      stockPoolId: poolRes.data.id,
    });
    if (storeRes.error || !storeRes.data) {
      throw new Error(`store create failed: ${storeRes.status}`);
    }
    const store = storeRes.data;
    const domain = `${handle}.example.com`;
    await serveDomains(testDb, store.id, { add: [domain] });
    const origin = originOf(domain);

    const [pepper, salt] = await Promise.all([
      createTestVariant(testDb, { price: PEPPER_PRICE, stock: 6 }),
      createTestVariant(testDb, { price: SALT_PRICE, stock: 3 }),
    ]);
    await transfer(pepper.inventoryId, mainId, near.id, 2);
    await transfer(pepper.inventoryId, mainId, far.id, 1);
    await transfer(salt.inventoryId, mainId, far.id, 2);

    const customer = buyer.shopAt(origin);
    const checkout = await customer.orders.checkout.post({
      items: [
        { variantId: pepper.id, quantity: 3 },
        { variantId: salt.id, quantity: 1 },
      ],
      shippingAddress,
      locale: LOCALE,
    });
    if (checkout.error || !checkout.data) {
      throw new Error(
        `checkout failed: ${checkout.status} ${JSON.stringify(checkout.error)}`,
      );
    }
    const order: TrialOrder = {
      id: checkout.data.order.id,
      stripeSessionId: checkout.data.order.stripeSessionId,
      totalAmount: checkout.data.order.totalAmount,
    };
    if (scenario === 0) {
      const paid = await paidWebhook(order);
      if (paid !== 200) {
        throw new Error(`open paid webhook failed: ${paid}`);
      }
    }

    return {
      farId: far.id,
      mainId,
      nearId: near.id,
      order,
      origin,
      saltInventoryId: salt.inventoryId,
      saltVariantId: salt.id,
      storeId: store.id,
      suffix,
      pepperInventoryId: pepper.inventoryId,
      pepperVariantId: pepper.id,
    };
  },
  act: async (trial, a) => {
    if (a.op === "pay") {
      const status = await paidWebhook(orderOf(trial, a.orderId));
      return { status, code: null };
    }
    if (a.op === "refundWebhook") {
      const status = await refundWebhook(orderOf(trial, a.orderId));
      return { status, code: null };
    }
    if (a.op === "refund" || a.op === "cancel") {
      const { data, error, status } = await adminOrders({ id: a.orderId })
        .status.patch({
          status: a.op === "refund" ? "REFUNDED" : "CANCELLED",
        });
      return {
        status: Number(status),
        code: problemCode(error),
        orderStatus: data?.status ?? null,
        orderShipping: data?.shipping ?? null,
      };
    }
    if (a.op === "advance") {
      const body =
        a.step === "SHIPPED"
          ? { status: "SHIPPED" as const, trackingNumber: a.trackingNumber ?? "" }
          : { status: a.step };
      const { data, error, status } = await adminOrders({ id: a.orderId })
        .fulfillments({ fulfillmentId: a.fulfillmentId })
        .patch(body);
      const parcel = data?.fulfillments.find(
        ({ id }) => id === a.fulfillmentId,
      );
      return {
        status: Number(status),
        code: problemCode(error),
        parcel: parcel
          ? summarizeReturnedParcel(parcel)
          : { present: false } as ReturnedParcel,
      };
    }
    const { data, error, status } = await adminOrders({ id: a.orderId })
      .fulfillments({ fulfillmentId: a.fulfillmentId })
      .move.post({ locationId: a.locationId });
    return {
      status: Number(status),
      code: problemCode(error),
      fulfillmentIds: data?.fulfillments.map(({ id }) => id),
    };
  },
  observe: async (trial) => {
    const customer = buyer.shopAt(trial.origin);
    const intruderShop = intruder.shopAt(trial.origin);
    const readList = async (query: OrderModel.getQuery) => {
      const { data, error, status } = await adminOrders.get({ query });
      if (error || !data) {
        throw new Error(`orders list failed: ${status}`);
      }
      return data.map(summarizeListEntry);
    };
    const readShopperList = async (query: OrderModel.getQuery) => {
      const { data, error, status } = await customer.orders.get({ query });
      if (error || !data) {
        throw new Error(`shopper list failed: ${status}`);
      }
      return data.map(summarizeListEntry);
    };
    const readLevels = async (inventoryId: string) => {
      const { data, error, status } = await adminInventories({
        id: inventoryId,
      }).levels.get();
      if (error || !data) {
        throw new Error(`levels failed: ${status}`);
      }
      return data
        .filter(({ locationId }) =>
          [trial.mainId, trial.nearId, trial.farId].includes(locationId),
        )
        .map(({ locationId, onHand, quantity, reserved }) => ({
          locationId,
          onHand,
          reserved,
          quantity,
        }));
    };

    const [
      adminRes,
      shopperRes,
      intruderRes,
      listStore,
      listPaidPending,
      listNearAny,
      listNearPending,
      listFarShipped,
      listShopper,
      storeFacetsRes,
      nearFacetsRes,
      farFacetsRes,
      pepperLevels,
      saltLevels,
      levelRows,
      reservedRows,
      allocationRows,
      listingRows,
      orderNumberRows,
      orderDiscountRows,
      fulfillmentRows,
    ] = await Promise.all([
      adminOrders({ id: trial.order.id }).get(),
      customer.orders({ id: trial.order.id }).get(),
      intruderShop.orders({ id: trial.order.id }).get(),
      readList({ storeId: trial.storeId }),
      readList({
        storeId: trial.storeId,
        status: ["PAID"],
        shipping: ["PENDING"],
      }),
      readList({ storeId: trial.storeId, locationId: trial.nearId }),
      readList({
        storeId: trial.storeId,
        locationId: trial.nearId,
        shipping: ["PENDING"],
      }),
      readList({
        storeId: trial.storeId,
        locationId: trial.farId,
        shipping: ["SHIPPED"],
      }),
      readShopperList({ locationId: trial.nearId }),
      adminOrders.facets.get({ query: { storeId: trial.storeId } }),
      adminOrders.facets.get({
        query: { storeId: trial.storeId, locationId: trial.nearId },
      }),
      adminOrders.facets.get({
        query: { storeId: trial.storeId, locationId: trial.farId },
      }),
      readLevels(trial.pepperInventoryId),
      readLevels(trial.saltInventoryId),
      levelDrift(testDb),
      reservedDrift(testDb),
      allocationDrift(testDb),
      listingDrift(testDb),
      orderNumberDrift(testDb),
      orderDiscountDrift(testDb),
      fulfillmentDrift(testDb),
    ]);

    const adminOrder = adminRes.error ? null : adminRes.data;
    const shopperOrderData = shopperRes.error ? null : shopperRes.data;
    const facetOldestMatches = (
      facets: OrderModel.facets,
      qualify: (order: OrderModel.orderResult) => boolean,
    ) => {
      if (!adminOrder) {
        return false;
      }
      const qualifying =
        adminOrder.status === "PAID" && qualify(adminOrder) ? [adminOrder] : [];
      const times = qualifying
        .map(({ paidAt }) => timeOf(paidAt))
        .filter((value): value is number => value !== null);
      if (!times.length) {
        return facets.oldestToPrepare === null;
      }
      return timeOf(facets.oldestToPrepare) === Math.min(...times);
    };
    const atNear = (parcel: OrderModel.orderResult["fulfillments"][number]) =>
      parcel.location?.id === trial.nearId;
    const activeAt = (
      parcel: OrderModel.orderResult["fulfillments"][number],
      status: string,
    ) => parcel.status === status;

    if (
      storeFacetsRes.error ||
      !storeFacetsRes.data ||
      nearFacetsRes.error ||
      !nearFacetsRes.data ||
      farFacetsRes.error ||
      !farFacetsRes.data
    ) {
      throw new Error(
        `facets failed: ${storeFacetsRes.status}/${nearFacetsRes.status}/${farFacetsRes.status}`,
      );
    }
    const storeFacet = storeFacetsRes.data;
    const nearFacet = nearFacetsRes.data;
    const farFacet = farFacetsRes.data;

    return {
      fixture: {
        storeId: trial.storeId,
        mainId: trial.mainId,
        nearId: trial.nearId,
        farId: trial.farId,
        pepperVariantId: trial.pepperVariantId,
        saltVariantId: trial.saltVariantId,
      },
      order: adminOrder ? summarizeOrder(adminOrder) : null,
      shopperOrder: {
        ok: shopperRes.status === 200 && shopperOrderData !== null,
        status: Number(shopperRes.status),
        order: shopperOrderData ? summarizeOrder(shopperOrderData) : null,
      },
      intruderOrder: {
        status: Number(intruderRes.status),
        code: problemCode(intruderRes.error),
      },
      lists: {
        store: listStore,
        paidPending: listPaidPending,
        nearAny: listNearAny,
        nearPending: listNearPending,
        farShipped: listFarShipped,
        shopper: listShopper,
      },
      facets: {
        store: summarizeFacet(
          storeFacet,
          facetOldestMatches(
            storeFacet,
            (o) => leastStatus(o.fulfillments) === "PENDING",
          ),
        ),
        near: summarizeFacet(
          nearFacet,
          facetOldestMatches(nearFacet, (o) =>
            o.fulfillments.some(
              (parcel) => atNear(parcel) && activeAt(parcel, "PENDING"),
            ),
          ),
        ),
        far: summarizeFacet(
          farFacet,
          facetOldestMatches(farFacet, (o) =>
            o.fulfillments.some(
              (parcel) =>
                parcel.location?.id === trial.farId &&
                activeAt(parcel, "PENDING"),
            ),
          ),
        ),
      },
      inventories: [
        {
          variantId: trial.pepperVariantId,
          inventoryId: trial.pepperInventoryId,
          initial: [
            { locationId: trial.mainId, onHand: 3 },
            { locationId: trial.nearId, onHand: 2 },
            { locationId: trial.farId, onHand: 1 },
          ],
          levels: pepperLevels,
        },
        {
          variantId: trial.saltVariantId,
          inventoryId: trial.saltInventoryId,
          initial: [
            { locationId: trial.mainId, onHand: 1 },
            { locationId: trial.nearId, onHand: 0 },
            { locationId: trial.farId, onHand: 2 },
          ],
          levels: saltLevels,
        },
      ],
      drifts: {
        level: levelRows.length,
        reserved: reservedRows.length,
        allocation: allocationRows.length,
        listing: listingRows.length,
        orderNumber: orderNumberRows.length,
        orderDiscount: orderDiscountRows.length,
        fulfillment: fulfillmentRows.length,
      },
    };
  },
  close: () => {},
});

const hasAnyAt = (order: OrderSnap, locationId: string) =>
  order.fulfillments.some((parcel) => parcel.locationId === locationId);

const hasActiveAt = (order: OrderSnap, locationId: string, status: string) =>
  order.fulfillments.some(
    (parcel) => parcel.locationId === locationId && parcel.status === status,
  );

const expectedList = (
  label: string,
  entries: ListEntrySnap[],
  expectedIds: string[],
  order: OrderSnap,
  shopper: boolean,
) => {
  const actualIds = entries.map(({ id }) => id).toSorted();
  const wantedIds = expectedIds.toSorted();
  assert(
    actualIds.length === wantedIds.length &&
      actualIds.every((id, index) => id === wantedIds[index]),
    `${label}-ids`,
    `${JSON.stringify(actualIds)} vs ${JSON.stringify(wantedIds)}`,
  );
  for (const entry of entries) {
    assert(
      entry.status === order.status,
      `${label}-entry-status`,
      `${entry.status} vs ${order.status}`,
    );
    assert(
      entry.shipping === order.shipping,
      `${label}-entry-shipping`,
      `${entry.shipping} vs ${order.shipping}`,
    );
    assert(
      entry.number === order.number,
      `${label}-entry-number`,
      `${entry.number} vs ${order.number}`,
    );
    assert(
      entry.totalAmount === order.totalAmount,
      `${label}-entry-total`,
      `${entry.totalAmount} vs ${order.totalAmount}`,
    );
    assert(
      entry.parcelCount === order.fulfillments.length,
      `${label}-entry-parcels`,
      `${entry.parcelCount} vs ${order.fulfillments.length}`,
    );
    assert(
      entry.allLocationsNull === shopper,
      `${label}-entry-locations`,
      `${entry.allLocationsNull} vs ${shopper}`,
    );
  }
};

const checkFacet = (
  label: string,
  facet: FacetSnap,
  expectedStatus: Record<string, number>,
  expectedShipping: Record<string, number>,
  expected: {
    inTransit: number;
    paidOrders: number;
    toPrepare: number;
    toShip: number;
    oldestSet: boolean;
  },
) => {
  assert(
    STATUSES.every(
      (key) => (facet.status[key] ?? 0) === expectedStatus[key],
    ),
    `${label}-status`,
    `${JSON.stringify(facet.status)} vs ${JSON.stringify(expectedStatus)}`,
  );
  assert(
    STEPS.every(
      (key) => (facet.shipping[key] ?? 0) === expectedShipping[key],
    ),
    `${label}-shipping`,
    `${JSON.stringify(facet.shipping)} vs ${JSON.stringify(expectedShipping)}`,
  );
  assert(
    facet.toPrepare === expected.toPrepare,
    `${label}-to-prepare`,
    `${facet.toPrepare} vs ${expected.toPrepare}`,
  );
  assert(
    facet.toShip === expected.toShip,
    `${label}-to-ship`,
    `${facet.toShip} vs ${expected.toShip}`,
  );
  assert(
    facet.inTransit === expected.inTransit,
    `${label}-in-transit`,
    `${facet.inTransit} vs ${expected.inTransit}`,
  );
  assert(
    facet.paidOrders === expected.paidOrders,
    `${label}-paid-orders`,
    `${facet.paidOrders} vs ${expected.paidOrders}`,
  );
  assert(
    facet.oldestSet === expected.oldestSet,
    `${label}-oldest-set`,
    `${facet.oldestSet} vs ${expected.oldestSet}`,
  );
  assert(
    facet.oldestMatches,
    `${label}-oldest-matches`,
    "oldestToPrepare does not match the expected order",
  );
};

const assertSnapshots = (s: Snap, atStep: number) => {
  assert(s.order !== null, "order-present", "admin order GET failed");
  if (!s.order) {
    return;
  }
  const order = s.order;

  assert(
    s.drifts.level === 0 &&
      s.drifts.reserved === 0 &&
      s.drifts.allocation === 0 &&
      s.drifts.listing === 0 &&
      s.drifts.orderNumber === 0 &&
      s.drifts.orderDiscount === 0 &&
      s.drifts.fulfillment === 0,
    "drifts-empty",
    JSON.stringify(s.drifts),
  );

  assert(
    order.number === FIRST_ORDER_NUMBER,
    "order-number-first",
    `${order.number}`,
  );
  assert(
    order.currency === "EUR",
    "order-currency",
    order.currency,
  );
  assert(
    order.subtotalAmount === SUBTOTAL,
    "order-subtotal",
    `${order.subtotalAmount} vs ${SUBTOTAL}`,
  );
  assert(
    order.shippingAmount === SHIPPING,
    "order-shipping",
    `${order.shippingAmount} vs ${SHIPPING}`,
  );
  assert(
    order.totalAmount === TOTAL,
    "order-total",
    `${order.totalAmount} vs ${TOTAL}`,
  );
  assert(
    order.discountAmount === 0,
    "order-discount",
    `${order.discountAmount}`,
  );
  assert(order.items.length === 2, "order-item-count", `${order.items.length}`);
  const pepperLine = order.items.find(
    ({ variantId }) => variantId === s.fixture.pepperVariantId,
  );
  const saltLine = order.items.find(
    ({ variantId }) => variantId === s.fixture.saltVariantId,
  );
  assert(pepperLine !== undefined, "order-has-pepper-line");
  assert(saltLine !== undefined, "order-has-salt-line");
  if (pepperLine) {
    assert(
      pepperLine.quantity === 3 &&
        pepperLine.unitPrice === PEPPER_PRICE &&
        pepperLine.totalPrice === PEPPER_PRICE * 3,
      "order-pepper-line-exact",
      JSON.stringify(pepperLine),
    );
  }
  if (saltLine) {
    assert(
      saltLine.quantity === 1 &&
        saltLine.unitPrice === SALT_PRICE &&
        saltLine.totalPrice === SALT_PRICE,
      "order-salt-line-exact",
      JSON.stringify(saltLine),
    );
  }

  const parcels = order.fulfillments;
  assert(parcels.length >= 1, "order-has-parcels", `${parcels.length}`);
  for (const parcel of parcels) {
    assert(
      parcel.locationId !== null,
      "admin-parcel-location",
      `${parcel.id} has no location`,
    );
    assert(
      parcel.locationId === s.fixture.nearId ||
        parcel.locationId === s.fixture.farId ||
        parcel.locationId === s.fixture.mainId,
      "parcel-location-known",
      `${parcel.locationId}`,
    );
    assert(
      parcel.locationName !== null && parcel.locationName.length > 0,
      "admin-parcel-location-name",
      `${parcel.id}`,
    );
    assert(
      parcel.items.length > 0,
      "parcel-not-empty",
      `${parcel.id}`,
    );
    for (const item of parcel.items) {
      assert(
        item.quantity !== null &&
          Number.isInteger(item.quantity) &&
          item.quantity > 0,
        "parcel-item-quantity",
        `${parcel.id} ${JSON.stringify(item)}`,
      );
      assert(
        order.items.some(({ id }) => id === item.orderItemId),
        "parcel-item-belongs",
        `${item.orderItemId}`,
      );
    }
    if (parcel.status === "PENDING") {
      assert(
        !(parcel.preparedAt || parcel.shippedAt || parcel.deliveredAt) &&
          parcel.trackingNumber === null,
        "pending-parcel-shape",
        `${parcel.id}`,
      );
    } else if (parcel.status === "PREPARED") {
      assert(
        parcel.preparedAt &&
          !parcel.shippedAt &&
          !parcel.deliveredAt &&
          parcel.trackingNumber === null,
        "prepared-parcel-shape",
        `${parcel.id}`,
      );
    } else if (parcel.status === "SHIPPED") {
      assert(
        parcel.preparedAt &&
          parcel.shippedAt &&
          !parcel.deliveredAt &&
          parcel.trackingNumber !== null &&
          parcel.trackingNumber.trim().length > 0,
        "shipped-parcel-shape",
        `${parcel.id} ${JSON.stringify(parcel)}`,
      );
      assert(
        parcel.timeOrderOk === true,
        "shipped-after-prepared",
        `${parcel.id}`,
      );
    } else if (parcel.status === "DELIVERED") {
      assert(
        parcel.preparedAt &&
          parcel.shippedAt &&
          parcel.deliveredAt &&
          parcel.trackingNumber !== null &&
          parcel.trackingNumber.trim().length > 0,
        "delivered-parcel-shape",
        `${parcel.id}`,
      );
      assert(
        parcel.timeOrderOk === true,
        "delivered-shipped-after-prepared",
        `${parcel.id}`,
      );
      assert(
        parcel.deliveredOrderOk === true,
        "delivered-after-shipped",
        `${parcel.id}`,
      );
    } else if (parcel.status === "CANCELLED") {
      assert(
        !(parcel.shippedAt ||
          parcel.deliveredAt ) &&
          parcel.trackingNumber === null,
        "cancelled-parcel-not-shipped",
        `${parcel.id}`,
      );
    } else {
      assert(false, "parcel-status-known", parcel.status);
    }
  }

  for (const line of order.items) {
    const totalQty = parcels
      .flatMap(({ items }) => items)
      .filter(({ orderItemId }) => orderItemId === line.id)
      .reduce((sum, { quantity }) => sum + (quantity ?? 0), 0);
    assert(
      totalQty === line.quantity,
      "parcel-quantities-conserve-line",
      `${totalQty} vs ${line.quantity}`,
    );
  }

  const least = leastStatus(parcels);
  if (order.status === "PAID") {
    assert(order.paidAt && !order.closedAt, "paid-order-dates", `${order.id}`);
    assert(
      parcels.every(({ status }) => status !== "CANCELLED"),
      "paid-parcels-not-cancelled",
      JSON.stringify(parcels.map(({ status }) => status)),
    );
    assert(least !== null, "paid-order-least-parcel");
    assert(
      order.shipping === least,
      "shipping-least-advanced",
      `${order.shipping} vs ${least}`,
    );
  } else {
    assert(
      order.shipping === null,
      "non-paid-no-shipping",
      `${order.status} shipping ${order.shipping}`,
    );
    if (order.status === "PENDING") {
      assert(
        !(order.paidAt || order.closedAt),
        "pending-order-dates",
        `${order.id}`,
      );
      assert(
        parcels.every(({ status }) => status === "PENDING"),
        "pending-order-parcels-pending",
        JSON.stringify(parcels.map(({ status }) => status)),
      );
    } else if (order.status === "CANCELLED") {
      assert(
        !order.paidAt && order.closedAt,
        "cancelled-order-dates",
        `${order.id}`,
      );
      assert(
        parcels.every(({ status }) => status === "CANCELLED"),
        "cancelled-order-parcels-cancelled",
        JSON.stringify(parcels.map(({ status }) => status)),
      );
    } else if (order.status === "REFUNDED") {
      assert(
        order.paidAt && order.closedAt,
        "refunded-order-dates",
        `${order.id}`,
      );
      assert(
        parcels.every(
          ({ status }) =>
            status === "SHIPPED" ||
            status === "DELIVERED" ||
            status === "CANCELLED",
        ),
        "refunded-order-parcels-settled",
        JSON.stringify(parcels.map(({ status }) => status)),
      );
    } else {
      assert(false, "order-status-known", order.status);
    }
  }

  if (atStep === 0) {
    assert(parcels.length === 2, "initial-two-parcels", `${parcels.length}`);
    const nearParcel = parcels.find(
      ({ locationId }) => locationId === s.fixture.nearId,
    );
    const farParcel = parcels.find(
      ({ locationId }) => locationId === s.fixture.farId,
    );
    assert(nearParcel !== undefined, "initial-near-parcel");
    assert(farParcel !== undefined, "initial-far-parcel");
    if (nearParcel && farParcel && pepperLine && saltLine) {
      assert(
        nearParcel.items.length === 1 &&
          nearParcel.items[0]?.orderItemId === pepperLine.id &&
          nearParcel.items[0]?.quantity === 2,
        "initial-near-contents",
        JSON.stringify(nearParcel.items),
      );
      const farPepper = farParcel.items.find(
        ({ orderItemId }) => orderItemId === pepperLine.id,
      );
      const farSalt = farParcel.items.find(
        ({ orderItemId }) => orderItemId === saltLine.id,
      );
      assert(
        farPepper?.quantity === 1 &&
          farSalt?.quantity === 1 &&
          farParcel.items.length === 2,
        "initial-far-contents",
        JSON.stringify(farParcel.items),
      );
    }
  }

  assert(
    s.shopperOrder.ok && s.shopperOrder.order !== null,
    "shopper-order-get-ok",
    `status ${s.shopperOrder.status}`,
  );
  const shopperOrder = s.shopperOrder.order;
  if (shopperOrder) {
    assert(shopperOrder.id === order.id, "shopper-order-id", shopperOrder.id);
    assert(
      shopperOrder.number === order.number,
      "shopper-order-number",
      `${shopperOrder.number}`,
    );
    assert(
      shopperOrder.status === order.status,
      "shopper-order-status",
      `${shopperOrder.status} vs ${order.status}`,
    );
    assert(
      shopperOrder.shipping === order.shipping,
      "shopper-order-shipping",
      `${shopperOrder.shipping} vs ${order.shipping}`,
    );
    assert(
      shopperOrder.subtotalAmount === order.subtotalAmount &&
        shopperOrder.shippingAmount === order.shippingAmount &&
        shopperOrder.totalAmount === order.totalAmount &&
        shopperOrder.discountAmount === order.discountAmount &&
        shopperOrder.currency === order.currency,
      "shopper-order-amounts",
      JSON.stringify([
        shopperOrder.subtotalAmount,
        shopperOrder.shippingAmount,
        shopperOrder.totalAmount,
        shopperOrder.discountAmount,
        shopperOrder.currency,
      ]),
    );
    assert(
      shopperOrder.paidAt === order.paidAt &&
        shopperOrder.closedAt === order.closedAt,
      "shopper-order-dates",
      `${shopperOrder.paidAt}/${shopperOrder.closedAt}`,
    );
    assert(
      JSON.stringify(shopperOrder.items) === JSON.stringify(order.items),
      "shopper-order-items",
      JSON.stringify(shopperOrder.items),
    );
    assert(
      shopperOrder.fulfillments.length === order.fulfillments.length,
      "shopper-parcel-count",
      `${shopperOrder.fulfillments.length} vs ${order.fulfillments.length}`,
    );
    for (let index = 0; index < order.fulfillments.length; index += 1) {
      const adminParcel = order.fulfillments[index];
      const shopperParcel = shopperOrder.fulfillments[index];
      assert(
        adminParcel !== undefined && shopperParcel !== undefined,
        "shopper-parcel-aligned",
        `${index}`,
      );
      if (!(adminParcel && shopperParcel)) {
        continue;
      }
      assert(
        shopperParcel.id === adminParcel.id,
        "shopper-parcel-id",
        `${shopperParcel.id} vs ${adminParcel.id}`,
      );
      assert(
        shopperParcel.status === adminParcel.status,
        "shopper-parcel-status",
        `${shopperParcel.status} vs ${adminParcel.status}`,
      );
      assert(
        shopperParcel.trackingNumber === adminParcel.trackingNumber,
        "shopper-parcel-tracking",
        `${shopperParcel.trackingNumber} vs ${adminParcel.trackingNumber}`,
      );
      assert(
        shopperParcel.preparedAt === adminParcel.preparedAt &&
          shopperParcel.shippedAt === adminParcel.shippedAt &&
          shopperParcel.deliveredAt === adminParcel.deliveredAt,
        "shopper-parcel-dates",
        `${index}`,
      );
      assert(
        JSON.stringify(shopperParcel.items) ===
          JSON.stringify(adminParcel.items),
        "shopper-parcel-items",
        `${index}`,
      );
      assert(
        shopperParcel.locationNull &&
          shopperParcel.locationId === null &&
          shopperParcel.locationName === null,
        "shopper-parcel-location-hidden",
        `${index}`,
      );
    }
  }

  assert(
    s.intruderOrder.status === 404,
    "intruder-order-not-found",
    `${s.intruderOrder.status}`,
  );
  assert(
    s.intruderOrder.code === "ORDER_NOT_FOUND",
    "intruder-order-code",
    `${s.intruderOrder.code}`,
  );

  expectedList("list-store", s.lists.store, [order.id], order, false);
  expectedList(
    "list-paid-pending",
    s.lists.paidPending,
    order.status === "PAID" && least === "PENDING" ? [order.id] : [],
    order,
    false,
  );
  expectedList(
    "list-near-any",
    s.lists.nearAny,
    hasAnyAt(order, s.fixture.nearId) ? [order.id] : [],
    order,
    false,
  );
  expectedList(
    "list-near-pending",
    s.lists.nearPending,
    order.status === "PAID" &&
      hasActiveAt(order, s.fixture.nearId, "PENDING")
      ? [order.id]
      : [],
    order,
    false,
  );
  expectedList(
    "list-far-shipped",
    s.lists.farShipped,
    order.status === "PAID" &&
      hasActiveAt(order, s.fixture.farId, "SHIPPED")
      ? [order.id]
      : [],
    order,
    false,
  );
  expectedList("list-shopper", s.lists.shopper, [order.id], order, true);

  const zeroStatuses = () =>
    Object.fromEntries(STATUSES.map((status) => [status, 0])) as Record<
      string,
      number
    >;
  const zeroShipping = () =>
    Object.fromEntries(STEPS.map((step) => [step, 0])) as Record<
      string,
      number
    >;
  const paid = order.status === "PAID";
  const storeStatus = zeroStatuses();
  storeStatus[order.status] = 1;
  const storeShipping = zeroShipping();
  if (paid && least) {
    storeShipping[least] = 1;
  }
  checkFacet("facet-store", s.facets.store, storeStatus, storeShipping, {
    toPrepare: paid && least === "PENDING" ? 1 : 0,
    toShip: paid && least === "PREPARED" ? 1 : 0,
    inTransit: paid && least === "SHIPPED" ? 1 : 0,
    paidOrders: paid ? 1 : 0,
    oldestSet: paid && least === "PENDING",
  });

  for (const side of ["near", "far"] as const) {
    const locationId =
      side === "near" ? s.fixture.nearId : s.fixture.farId;
    const any = hasAnyAt(order, locationId);
    const status = zeroStatuses();
    if (any) {
      status[order.status] = 1;
    }
    const shipping = zeroShipping();
    if (paid) {
      for (const stepKey of STEPS) {
        if (hasActiveAt(order, locationId, stepKey)) {
          shipping[stepKey] = 1;
        }
      }
    }
    checkFacet(
      `facet-${side}`,
      side === "near" ? s.facets.near : s.facets.far,
      status,
      shipping,
      {
        toPrepare:
          paid && hasActiveAt(order, locationId, "PENDING") ? 1 : 0,
        toShip: paid && hasActiveAt(order, locationId, "PREPARED") ? 1 : 0,
        inTransit: paid && hasActiveAt(order, locationId, "SHIPPED") ? 1 : 0,
        paidOrders: paid && any ? 1 : 0,
        oldestSet: paid && hasActiveAt(order, locationId, "PENDING"),
      },
    );
  }

  const expectedLevels = new Map<
    string,
    { onHand: number; reserved: number }
  >();
  for (const inventory of s.inventories) {
    for (const initial of inventory.initial) {
      expectedLevels.set(`${inventory.inventoryId}:${initial.locationId}`, {
        onHand: initial.onHand,
        reserved: 0,
      });
    }
  }
  for (const parcel of order.fulfillments) {
    if (!parcel.locationId) {
      continue;
    }
    for (const item of parcel.items) {
      const line = order.items.find(({ id }) => id === item.orderItemId);
      if (!line) {
        assert(false, "parcel-item-resolves-line", item.orderItemId);
        continue;
      }
      if (!line.variantId) {
        assert(false, "parcel-item-resolves-line", item.orderItemId);
        continue;
      }
      const inventory = s.inventories.find(
        ({ variantId }) => variantId === line.variantId,
      );
      if (!inventory) {
        assert(false, "parcel-item-resolves-inventory", line.variantId);
        continue;
      }
      const key = `${inventory.inventoryId}:${parcel.locationId}`;
      const held = expectedLevels.get(key) ?? { onHand: 0, reserved: 0 };
      const quantity = item.quantity ?? 0;
      if (parcel.status === "PENDING") {
        held.reserved += quantity;
      } else if (
        parcel.status === "PREPARED" ||
        parcel.status === "SHIPPED" ||
        parcel.status === "DELIVERED"
      ) {
        held.onHand -= quantity;
      }
      expectedLevels.set(key, held);
    }
  }
  for (const inventory of s.inventories) {
    const observed = new Map(
      inventory.levels.map((level) => [level.locationId, level]),
    );
    assert(
      inventory.levels.length === inventory.initial.length,
      "level-count",
      `${inventory.levels.length} vs ${inventory.initial.length}`,
    );
    for (const initial of inventory.initial) {
      const level = observed.get(initial.locationId);
      assert(level !== undefined, "level-present", initial.locationId);
      if (!level) {
        continue;
      }
      const expected = expectedLevels.get(
        `${inventory.inventoryId}:${initial.locationId}`,
      ) ?? { onHand: 0, reserved: 0 };
      assert(level.onHand >= 0, "level-on-hand-non-negative", `${level.onHand}`);
      assert(
        level.reserved >= 0,
        "level-reserved-non-negative",
        `${level.reserved}`,
      );
      assert(
        level.reserved <= level.onHand,
        "level-reserved-within-on-hand",
        `${level.onHand}/${level.reserved}`,
      );
      assert(
        level.quantity === level.onHand - level.reserved,
        "level-quantity-exact",
        `${level.quantity} vs ${level.onHand - level.reserved}`,
      );
      assert(
        level.onHand === expected.onHand &&
          level.reserved === expected.reserved,
        "level-exact",
        `${initial.locationId}: got ${level.onHand}/${level.reserved}, expected ${expected.onHand}/${expected.reserved}`,
      );
    }
  }
};

export default test<
  Act,
  { paidWebhookSent: boolean },
  { shop: typeof shop }
>({
  id: "parcel-lifecycle-races",
  maxSteps: 16,
  concurrency: 2,
  hosts: { shop },
  state: () => ({ paidWebhookSent: false }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.shop;
    const order = s.order;
    if (!order) {
      return [];
    }
    const { style } = kindOf(w.seed);
    if (order.status === "PENDING") {
      const pay = () =>
        choice<Act>({ op: "pay", orderId: order.id }, 1);
      const cancel = () =>
        choice<Act>(
          { op: "cancel", orderId: order.id, orderStatus: order.status },
          1,
        );
      if (style === 0) {
        return [pay(), cancel()];
      }
      if (style === 1) {
        return [pay(), pay()];
      }
      return [cancel(), cancel()];
    }
    if (order.status !== "PAID") {
      return [];
    }
    const allDelivered =
      order.fulfillments.length > 0 &&
      order.fulfillments.every(({ status }) => status === "DELIVERED");
    if (allDelivered) {
      return [
        choice<Act>({ op: "refund", orderId: order.id }, 1),
        choice<Act>({ op: "refund", orderId: order.id }, 1),
      ];
    }
    const allPending = order.fulfillments.every(
      ({ status }) => status === "PENDING",
    );
    if (style === 1 && allPending && !w.state.paidWebhookSent) {
      return [
        choice<Act>({ op: "pay", orderId: order.id }, 1),
        choice<Act>({ op: "pay", orderId: order.id }, 1),
      ];
    }
    if (style === 0) {
      const prepared = order.fulfillments.find(
        ({ status }) => status === "PREPARED",
      );
      if (prepared) {
        const index = order.fulfillments.indexOf(prepared);
        return [
          choice<Act>(
            {
              op: "advance",
              orderId: order.id,
              fulfillmentId: prepared.id,
              step: "SHIPPED",
              trackingNumber: `TRK-${order.number}-${index + 1}`,
              mayBecomeValid: true,
            },
            1,
          ),
          choice<Act>(
            {
              op: "advance",
              orderId: order.id,
              fulfillmentId: prepared.id,
              step: "DELIVERED",
              trackingNumber: null,
              mayBecomeValid: true,
            },
            1,
          ),
        ];
      }
    }
    const shippedParcel = order.fulfillments.find(
      ({ status }) => status === "SHIPPED",
    );
    if (style === 1 && shippedParcel) {
      const moveTarget =
        shippedParcel.locationId === s.fixture.mainId
          ? s.fixture.nearId
          : s.fixture.mainId;
      return [
        choice<Act>({ op: "refund", orderId: order.id }, 1),
        choice<Act>(
          {
            op: "move",
            orderId: order.id,
            fulfillmentId: shippedParcel.id,
            locationId: moveTarget,
            movable: false,
            shipped: true,
          },
          1,
        ),
      ];
    }
    if (style === 2 && shippedParcel) {
      return [
        choice<Act>({ op: "refundWebhook", orderId: order.id }, 1),
        choice<Act>({ op: "refundWebhook", orderId: order.id }, 1),
      ];
    }
    const acts: Choice<Act>[] = [];
    for (const [index, parcel] of order.fulfillments.entries()) {
      const base = { orderId: order.id, fulfillmentId: parcel.id };
      const trackingNumber = `TRK-${order.number}-${index + 1}`;
      if (parcel.status === "PENDING") {
        const step = {
          ...base,
          op: "advance" as const,
          step: "PREPARED" as const,
          trackingNumber: null,
          mayBecomeValid: true,
        };
        acts.push(
          choice<Act>(step, 3),
          choice<Act>({ ...step }, 3),
          choice<Act>(
            {
              ...base,
              op: "advance",
              step: "DELIVERED",
              trackingNumber: null,
              mayBecomeValid: false,
            },
            1,
          ),
        );
      } else if (parcel.status === "PREPARED") {
        const ship = {
          ...base,
          op: "advance" as const,
          step: "SHIPPED" as const,
          trackingNumber,
          mayBecomeValid: true,
        };
        acts.push(
          choice<Act>(ship, 3),
          choice<Act>({ ...ship }, 3),
          choice<Act>(
            {
              ...base,
              op: "advance",
              step: "DELIVERED",
              trackingNumber: null,
              mayBecomeValid: true,
            },
            1,
          ),
          choice<Act>(
            {
              ...base,
              op: "advance",
              step: "PREPARED",
              trackingNumber: null,
              mayBecomeValid: false,
            },
            1,
          ),
        );
      } else if (parcel.status === "SHIPPED") {
        const deliver = {
          ...base,
          op: "advance" as const,
          step: "DELIVERED" as const,
          trackingNumber: null,
          mayBecomeValid: true,
        };
        acts.push(
          choice<Act>(deliver, 3),
          choice<Act>({ ...deliver }, 3),
          choice<Act>(
            {
              ...base,
              op: "advance",
              step: "PREPARED",
              trackingNumber: null,
              mayBecomeValid: false,
            },
            1,
          ),
        );
      } else if (parcel.status === "DELIVERED") {
        acts.push(
          choice<Act>(
            {
              ...base,
              op: "advance",
              step: "DELIVERED",
              trackingNumber: null,
              mayBecomeValid: false,
            },
            1,
          ),
        );
      }
      const atMain = parcel.locationId === s.fixture.mainId;
      const mainTarget = atMain ? s.fixture.nearId : s.fixture.mainId;
      const otherPool =
        parcel.locationId === s.fixture.nearId
          ? s.fixture.farId
          : parcel.locationId === s.fixture.farId
            ? s.fixture.nearId
            : s.fixture.farId;
      const movable =
        parcel.status === "PENDING" || parcel.status === "PREPARED";
      if (movable) {
        acts.push(
          choice<Act>(
            {
              ...base,
              op: "move",
              locationId: mainTarget,
              movable: true,
              shipped: false,
            },
            1,
          ),
          choice<Act>(
            {
              ...base,
              op: "move",
              locationId: otherPool,
              movable: true,
              shipped: false,
            },
            1,
          ),
        );
      } else {
        acts.push(
          choice<Act>(
            {
              ...base,
              op: "move",
              locationId: mainTarget,
              movable: false,
              shipped: true,
            },
            1,
          ),
        );
      }
    }
    const progressed =
      order.fulfillments.some(({ status }) => status !== "PENDING") ||
      w.step >= 4;
    if (progressed) {
      acts.push(
        choice<Act>({ op: "refund", orderId: order.id }, 1),
        choice<Act>({ op: "refundWebhook", orderId: order.id }, 1),
        choice<Act>({ op: "refundWebhook", orderId: order.id }, 1),
        choice<Act>({ op: "pay", orderId: order.id }, 1),
        choice<Act>(
          { op: "cancel", orderId: order.id, orderStatus: order.status },
          1,
        ),
      );
    }
    return acts;
  },
  act(w, a) {
    w.hosts.shop.send(a);
  },
  reply(w, sent, raw) {
    const action = sent.action as Act;
    const reply = raw as Reply;
    if (action.op === "pay") {
      w.state.paidWebhookSent = true;
      assert(
        reply.status === 200,
        "paid-webhook-ok",
        `paid webhook returned ${reply.status}`,
      );
      return;
    }
    if (action.op === "refundWebhook") {
      assert(
        reply.status === 200,
        "refund-webhook-ok",
        `refund webhook returned ${reply.status}`,
      );
      return;
    }
    if (action.op === "advance") {
      if (reply.status === 200) {
        assert(
          reply.parcel?.present === true,
          "advance-returns-parcel",
          `${action.fulfillmentId}`,
        );
        if (!reply.parcel) {
          return;
        }
        assert(
          reply.parcel.status === action.step,
          "advance-returns-step",
          `${reply.parcel.status} vs ${action.step}`,
        );
        if (action.step === "SHIPPED") {
          assert(
            reply.parcel.trackingNumber === action.trackingNumber,
            "advance-returns-tracking",
            `${reply.parcel.trackingNumber} vs ${action.trackingNumber}`,
          );
        }
        assert(
          action.mayBecomeValid,
          "invalid-advance-refused",
          `${action.fulfillmentId} ${action.step}`,
        );
        if (action.step === "DELIVERED" && action.mayBecomeValid) {
          assert(
            reply.parcel.shippedAtSet,
            "delivered-parcel-was-shipped",
            `${action.fulfillmentId}`,
          );
          assert(
            reply.parcel.deliveredOrderOk === true,
            "delivered-not-before-shipped",
            `${action.fulfillmentId}`,
          );
        }
        return;
      }
      assert(
        reply.status === 409 || reply.status === 404,
        "advance-refused-status",
        `${reply.status}`,
      );
      if (reply.status === 404) {
        assert(
          reply.code === "FULFILLMENT_NOT_FOUND",
          "advance-missing-code",
          `${reply.code}`,
        );
      } else {
        assert(
          reply.code === "INVALID_FULFILLMENT_TRANSITION" ||
            reply.code === "ORDER_NOT_PAID",
          "advance-conflict-code",
          `${reply.code}`,
        );
      }
      return;
    }
    if (action.op === "move") {
      if (reply.status === 200) {
        assert(
          action.movable,
          "immovable-move-refused",
          `${action.fulfillmentId}`,
        );
        assert(
          reply.fulfillmentIds !== undefined &&
            !reply.fulfillmentIds.includes(action.fulfillmentId),
          "move-drops-old-id",
          `${action.fulfillmentId}`,
        );
        return;
      }
      assert(
        reply.status === 409 || reply.status === 404,
        "move-refused-status",
        `${reply.status}`,
      );
      if (reply.status === 404) {
        assert(
          reply.code === "FULFILLMENT_NOT_FOUND",
          "move-missing-code",
          `${reply.code}`,
        );
        assert(
          !action.shipped,
          "shipped-parcel-still-there",
          `${action.fulfillmentId}`,
        );
      } else {
        assert(
          reply.code === "FULFILLMENT_NOT_MOVABLE" ||
            reply.code === "ORDER_NOT_PAID" ||
            reply.code === "FULFILLMENT_ALREADY_THERE" ||
            reply.code === "LOCATION_LACKS_STOCK",
          "move-conflict-code",
          `${reply.code}`,
        );
        if (action.shipped) {
          assert(
            reply.code === "FULFILLMENT_NOT_MOVABLE" ||
              reply.code === "ORDER_NOT_PAID",
            "shipped-parcel-not-movable",
            `${reply.code}`,
          );
        }
      }
      return;
    }
    if (action.op === "refund") {
      if (reply.status === 200) {
        assert(
          reply.orderStatus === "REFUNDED",
          "refund-returns-refunded",
          `${reply.orderStatus}`,
        );
        assert(
          reply.orderShipping === null,
          "refund-returns-no-shipping",
          `${reply.orderShipping}`,
        );
        return;
      }
      assert(
        reply.status === 409,
        "refund-conflict-status",
        `${reply.status}`,
      );
      assert(
        reply.code === "INVALID_STATUS_TRANSITION" ||
          reply.code === "ORDER_REQUIRES_REFUND" ||
          reply.code === "NO_PAYMENT_TO_REFUND",
        "refund-conflict-code",
        `${reply.code}`,
      );
      return;
    }
    if (action.orderStatus === "PAID") {
      assert(
        reply.status === 409,
        "paid-cancel-refused-status",
        `${reply.status}`,
      );
      assert(
        reply.code === "ORDER_REQUIRES_REFUND" ||
          reply.code === "INVALID_STATUS_TRANSITION",
        "paid-cancel-refused-code",
        `${reply.code}`,
      );
      return;
    }
    if (reply.status === 200) {
      assert(
        reply.orderStatus === "CANCELLED" || reply.orderStatus === "PAID",
        "cancel-returns-status",
        `${reply.orderStatus}`,
      );
      return;
    }
    assert(
      reply.status === 409,
      "cancel-conflict-status",
      `${reply.status}`,
    );
    assert(
      reply.code === "INVALID_STATUS_TRANSITION" ||
        reply.code === "ORDER_REQUIRES_REFUND" ||
        reply.code === "ORDER_ALREADY_PAID",
      "cancel-conflict-code",
      `${reply.code}`,
    );
  },
  check(w) {
    assertSnapshots(w.snapshots.shop, w.step);
  },
});
