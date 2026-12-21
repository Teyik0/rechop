import type {
  CheckWorld,
  Choice,
  DeepReadonly,
  World,
} from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import { newMerchant, newShopper, query } from "./clients";
import {
  fillCart,
  newDiscount,
  newShop,
  newSingle,
  percentOff,
  uniqueName,
} from "./fixtures";
import { stripe, testDb } from "./harness";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";

const { eq, sql } = await import("drizzle-orm");
const { orderTable } = await import("../../drizzle/schema");
const { shippingAddress } = await import("../utils/helper");
const { CHECKOUT_HOLD_MS } =
  await import("@rechop/server/modules/orders/constants");

type Session = "open" | "complete" | "expired";
/** A hold whose Stripe session lapsed, or that turned replaceable (30 s old). */
type Travel = "expired" | "complete" | "aged";
interface Options {
  /** Who races the holder's order: two other buyers, or the holder itself. */
  buyers: 0 | 2;
  /** A single-use code every order takes, once per customer when aged. */
  code: boolean;
  /** How a checkout that finds the unit or the code held loses. */
  loser: "INSUFFICIENT_STOCK" | "DISCOUNT_EXHAUSTED";
  /** Units of the one variant on sale. */
  stock: number;
}

interface Order {
  aged: boolean;
  /** The index of the shopper who placed it. */
  buyer: number;
  id: string;
  lapsed: boolean;
  session: Session | null;
  status: string;
  stripeSessionId: string;
}
type Act =
  | { op: "checkout"; buyer: number }
  | { op: Travel; order: Pick<Order, "id" | "stripeSessionId"> };
interface Reply extends Outcome {
  op: Act["op"];
}
interface Snap {
  codeUsed: number;
  drifts: Record<string, string>;
  left: number;
  orders: Order[];
  reserved: number;
}
interface State {
  /** This step's replies, and the open orders before its round. */
  round: { step: number; before: Order[]; replies: Reply[] };
}

/** Order-age time travel, the one database write of the suites: Stripe expired or completed the session after the hold ran out, or the order turned replaceable. */
const travel = async ({ op, order }: Act & { op: Travel }) => {
  const past = sql`now() - interval '1 minute'`;
  await testDb.db
    .update(orderTable)
    .set(op === "aged" ? { createdAt: past } : { expiresAt: past })
    .where(eq(orderTable.id, order.id));
  if (op !== "aged") {
    stripe.statuses.set(order.stripeSessionId, op);
  }
};

/** A holder's order holds the stock or the code; the buyers want the same, with it in cart. */
const openShop = async (o: Options) => {
  const { api } = await newMerchant();
  const shop = await newShop(api);
  const item = await newSingle(api, {
    prices: { [shop.id]: 1000 },
    quantity: o.stock,
  });
  const code = uniqueName("once", "-").toUpperCase();
  const discount = o.code
    ? await newDiscount(api, {
        ...percentOff(10, { code, usageLimit: 1, storeIds: [shop.id] }),
        oncePerCustomer: true,
      })
    : null;
  const shoppers = await Promise.all(
    Array.from({ length: o.buyers + 1 }, () => newShopper(shop)),
  );
  const items = [{ variantId: item.variantId, quantity: 1 }];
  await Promise.all(
    shoppers.map((one) => fillCart(one, items, discount ? code : undefined)),
  );
  const held = await shoppers[0]?.checkout.post({ shippingAddress }, query);
  if (!held?.data) {
    throw new Error(`hold: ${JSON.stringify(held?.error?.value)}`);
  }
  const baseline = await driftBaseline();
  return { api, baseline, discount, item, shop, shoppers };
};

const shopHost = (o: Options) =>
  host<Awaited<ReturnType<typeof openShop>>, Act, Reply, Snap>({
    open: () => openShop(o),
    async act(app, a) {
      if (a.op !== "checkout") {
        await travel(a);
        return { op: a.op, status: null, code: null };
      }
      const buyer = app.shoppers[a.buyer];
      const sent = await buyer?.checkout.post({ shippingAddress }, query);
      return {
        op: a.op,
        status: sent?.status ?? null,
        code: codeOf(sent?.error ?? null),
      };
    },
    async observe(app) {
      const [orders, stock, discount] = await Promise.all([
        app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
        app.api.inventories({ id: app.item.inventoryId }).get(),
        app.discount && app.api.discounts({ id: app.discount.id }).get(),
      ]);
      assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
      assert(stock.data, "read-stock", JSON.stringify(stock.error?.value));
      return {
        orders: orders.data.map(
          ({ id, userId, status, stripeSessionId, createdAt, expiresAt }) => ({
            id,
            buyer: app.shoppers.findIndex((one) => one.userId === userId),
            status,
            stripeSessionId,
            session: stripe.statuses.get(stripeSessionId) ?? null,
            lapsed: expiresAt < createdAt,
            aged:
              expiresAt.getTime() - createdAt.getTime() >
              CHECKOUT_HOLD_MS + 30_000,
          }),
        ),
        left: stock.data.quantity,
        reserved: stock.data.reserved,
        codeUsed: discount?.data?.codes[0]?.used ?? 0,
        drifts: await readDrifts(app.baseline),
      };
    },
  });
type Hosts = { shop: ReturnType<typeof shopHost> };

const OPEN: readonly string[] = ["PENDING", "PAID"];
/** What a checkout does to each held order: settles a lapsed one as Stripe says, replaces an aged one. */
const settled = ({
  lapsed,
  aged,
  session,
}: DeepReadonly<Order>): Pick<Order, "status" | "session"> => {
  if (lapsed) {
    return session === "complete"
      ? { status: "PAID", session }
      : { status: "CANCELLED", session };
  }
  return aged
    ? { status: "CANCELLED", session: "expired" }
    : { status: "PENDING", session: "open" };
};

const send = (w: World<State, Hosts>, a: Act) => {
  if (w.state.round.step !== w.step) {
    const before = w.snapshots.shop.orders
      .filter(({ status }) => OPEN.includes(status))
      .map((order) => ({ ...order }));
    w.state.round = { step: w.step, before, replies: [] };
  }
  w.hosts.shop.send(a);
};

const checkExpiry = (
  w: CheckWorld<DeepReadonly<State>, Hosts>,
  o: Options,
  race: string,
) => {
  const s = w.snapshots.shop;
  assertNoDrift(s.drifts);
  const open = s.orders.filter(({ status }) => OPEN.includes(status)).length;
  expect(
    { left: s.left, reserved: s.reserved },
    "stock-held-by-open-orders",
  ).toEqual({
    left: o.stock - open,
    reserved: open,
  });
  expect(s.codeUsed, "code-used-by-open-orders").toEqual(o.code ? open : 0);
  const { before, replies } = w.state.round;
  const checkouts =
    w.state.round.step === w.step
      ? replies.filter(({ op }) => op === "checkout")
      : [];
  if (!checkouts.length) {
    return;
  }
  for (const held of before) {
    const now = s.orders.find(({ id }) => id === held.id);
    expect(
      { status: now?.status, session: now?.session },
      "held-order-settled",
    ).toEqual(settled(held));
    if (held.lapsed && held.session === "complete") {
      w.collect("paid-late");
    }
  }
  const free = before.every((held) => settled(held).status === "CANCELLED");
  const won = checkouts.filter(({ status }) => status === 201).length;
  expect(won, "checkout-wins-what-is-free").toEqual(free ? 1 : 0);
  if (free && checkouts.length === 2) {
    w.collect(race);
    assertOneWinner(
      checkouts,
      { status: 409, code: o.loser },
      `${race}-one-winner`,
    );
  }
};

/** A fresh hold lapses (two buyers) or ages (its own buyer); once none is fresh, they check out. */
const choicesOf = (s: Snap, o: Options): Choice<Act>[] => {
  const fresh = s.orders.filter(
    ({ status, lapsed, aged }) => status === "PENDING" && !(lapsed || aged),
  );
  if (fresh.length) {
    const travels = o.buyers
      ? (["expired", "complete"] as const)
      : (["aged"] as const);
    return fresh.flatMap((order) =>
      travels.map((op) => choice<Act>({ op, order })),
    );
  }
  // A paid order empties its buyer's cart.
  const paid = new Set(
    s.orders.flatMap((x) => (x.status === "PAID" ? [x.buyer] : [])),
  );
  const buyers = (o.buyers ? [1, 2] : [0]).filter((one) => !paid.has(one));
  return buyers.map((buyer) => choice<Act>({ op: "checkout", buyer }));
};

const expiryTest = (
  id: string,
  description: string,
  o: Options,
  race: string,
) => {
  const shop = shopHost(o);
  return test<Act, State, { shop: typeof shop }>({
    id,
    description,
    // A customer may try codes 10 times a minute: its cart, its first order and 8 checkouts.
    maxSteps: o.code ? 8 : 10,
    concurrency: 2,
    cover: o.buyers ? { [race]: 10, "paid-late": 10 } : { [race]: 10 },
    hosts: { shop },
    state: () => ({ round: { step: 0, before: [], replies: [] } }),
    choices: (w) => choicesOf(w.snapshots.shop, o),
    act: send,
    reply(w, _sent, raw) {
      const r = raw as Reply;
      w.state.round.replies.push(r);
      assert(
        r.op !== "checkout" ||
          r.status === 201 ||
          (r.status === 409 && r.code === o.loser),
        "checkout-outcome",
        JSON.stringify(r),
      );
    },
    check: (w) => checkExpiry(w, o, race),
  });
};

export default expiryTest(
  "expiry-last-unit",
  "A lapsed hold on the last unit is settled as Stripe says, then one buyer gets it.",
  { stock: 1, code: false, buyers: 2, loser: "INSUFFICIENT_STOCK" },
  "one-buyer-race",
);

export const lastCode = expiryTest(
  "expiry-last-code",
  "A lapsed hold on a single-use code is settled, then one buyer gets the code.",
  { stock: 2, code: true, buyers: 2, loser: "DISCOUNT_EXHAUSTED" },
  "one-buyer-race",
);

export const replacement = expiryTest(
  "expiry-replacement",
  "Two checkouts replacing one aged order with a once-per-customer code: one wins.",
  { stock: 5, code: true, buyers: 0, loser: "DISCOUNT_EXHAUSTED" },
  "one-replacement-race",
);
