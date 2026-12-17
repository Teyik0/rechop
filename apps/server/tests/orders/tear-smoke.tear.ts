import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSessionCookie,
  createShopper,
  createTestVariant,
  mockStripe,
  shippingAddress,
  LOCALE,
} = await import("../utils/helper");

await mockStripe();
const shopper = await createShopper(testDb);
const admin = treaty(ordersRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

type Act = { op: "checkout" } | { op: "cancel"; orderId: string };
interface OrderRef {
  id: string;
  stripeSessionId: string;
  totalAmount: number;
}
interface Trial {
  orders: OrderRef[];
  variantId: string;
}
interface Reply {
  status: number;
}
interface Snap {
  onHand: number;
  orders: { id: string; status: string }[];
  reserved: number;
}

const shop = host<Trial, Act, Reply, Snap>({
  open: async () => {
    installStubs();
    const variant = await createTestVariant(testDb, { price: 1000, stock: 1 });
    return { variantId: variant.id, orders: [] };
  },
  act: async (trial, a) => {
    if (a.op === "checkout") {
      const { data, status } = await shopper.orders.checkout.post({
        items: [{ variantId: trial.variantId, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      });
      if (data?.order) {
        trial.orders.push({
          id: data.order.id,
          stripeSessionId: data.order.stripeSessionId,
          totalAmount: data.order.totalAmount,
        });
      }
      return { status };
    }
    const { status } = await admin.orders({ id: a.orderId }).status.patch({
      status: "CANCELLED",
    });
    return { status };
  },
  observe: async (trial) => {
    const [link] = await testDb.db.query.variantInventory.findMany({
      where: { variantId: trial.variantId },
      with: { inventory: { columns: { onHand: true, reserved: true } } },
    });
    if (!link) {
      throw new Error("variant without inventory");
    }
    const orders = await Promise.all(
      trial.orders.map(async ({ id }) => {
        const { data } = await admin.orders({ id }).get();
        return { id, status: data?.status ?? "MISSING" };
      }),
    );
    return {
      onHand: link.inventory.onHand,
      reserved: link.inventory.reserved,
      orders,
    };
  },
  close: () => {},
});

export default test<Act, {}, { shop: typeof shop }>({
  id: "tear-smoke",
  maxSteps: 4,
  concurrency: 2,
  hosts: { shop },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.shop;
    const acts: Choice<Act>[] = [];
    if (s.onHand - s.reserved > 0) {
      acts.push(choice<Act>({ op: "checkout" }));
    }
    for (const { id, status } of s.orders) {
      if (status === "PENDING") {
        acts.push(choice<Act>({ op: "cancel", orderId: id }));
      }
    }
    return acts;
  },
  act(w, a) {
    w.hosts.shop.send(a);
  },
  check(w) {
    const s = w.snapshots.shop;
    assert(s.reserved >= 0, "reserved-non-negative");
    assert(s.onHand >= s.reserved, "reserved-within-on-hand");
    assert(s.onHand === 1, "on-hand-initially");
  },
});
