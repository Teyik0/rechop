import type { CheckWorld, Choice, DeepReadonly } from "@anomaly/tear/mbt";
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
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  onePerCustomer,
  OVERLAPPED,
  readDrifts,
} from "./invariants";
import { sessionState, travel } from "./orders";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { shippingAddress } = await import("../utils/helper");

type Session = ReturnType<typeof sessionState>["session"];
type Travel = "expired" | "complete";
interface Options {
  code: boolean;
  loser: "INSUFFICIENT_STOCK" | "DISCOUNT_EXHAUSTED";
  stock: number;
}

interface Order {
  buyer: number;
  id: string;
  lapsed: boolean;
  session: Session;
  status: string;
  stripeSessionId: string;
}
type Act =
  | { op: "checkout"; buyer: number }
  | { op: Travel; order: Pick<Order, "id" | "stripeSessionId"> };
interface Reply extends Outcome {
  buyer: number | null;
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
  round: Round<Reply, Snap>;
}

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
  const shoppers = await Promise.all([0, 1, 2].map(() => newShopper(shop)));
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
        await travel(a.order, a.op);
        return { op: a.op, buyer: null, status: null, code: null };
      }
      const buyer = app.shoppers[a.buyer];
      const sent = await buyer?.checkout.post({ shippingAddress }, query);
      return {
        op: a.op,
        buyer: a.buyer,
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
          ({
            id,
            customer,
            status,
            stripeSessionId,
            createdAt,
            expiresAt,
          }) => ({
            id,
            buyer: app.shoppers.findIndex(
              ({ email }) => email === customer.email,
            ),
            status,
            stripeSessionId,
            session: sessionState({ stripeSessionId }).session,
            lapsed: expiresAt < createdAt,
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
const checkExpiry = (w: CheckWorld<DeepReadonly<State>, Hosts>, o: Options) => {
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
  const { before, of } = roundOf(w);
  const checkouts = of("checkout");
  if (!(before && checkouts.length)) {
    return;
  }
  const held = before.orders.find(({ status }) => status === "PENDING");
  const paid = held?.session === "complete";
  const now = s.orders.find(({ id }) => id === held?.id);
  expect(now?.status, "lapsed-order-settled").toEqual(
    held && (paid ? "PAID" : "CANCELLED"),
  );
  expect(now?.session, "lapsed-session-kept").toEqual(held?.session);
  const lost = { status: 409, code: o.loser };
  if (paid) {
    w.collect("paid-late");
    for (const r of checkouts) {
      const codes: string[] = [];
      if (r.buyer === held.buyer) {
        w.collect("holder-told-of-its-payment");
        codes.push(OVERLAPPED);
      }
      if (r.buyer !== held.buyer || checkouts.length > 1) {
        codes.push(o.loser);
      }
      const refused = r.status === 409 && codes.includes(r.code ?? "");
      assert(refused, "nobody-gets-what-was-paid", JSON.stringify(r));
    }
    return;
  }
  const buys = onePerCustomer(checkouts, ({ buyer }) => buyer);
  assertOneWinner(buys, lost, "one-buyer-gets-it");
  if (buys.length === 2) {
    w.collect("one-buyer-race");
  }
};

const choicesOf = ({ orders }: Snap): Choice<Act>[] => {
  if (orders.some(({ status }) => status === "PAID")) {
    return [];
  }
  const open = orders.find((o) => o.status === "PENDING" && !o.lapsed);
  if (open) {
    return [
      choice<Act>({ op: "expired", order: open }, 2),
      choice<Act>({ op: "complete", order: open }),
    ];
  }
  return [1, 2].map((buyer) => choice<Act>({ op: "checkout", buyer }));
};

const expiryTest = (id: string, description: string, o: Options) => {
  const shop = shopHost(o);
  return test<Act, State, { shop: typeof shop }>({
    id,
    description,
    maxSteps: 8,
    concurrency: 2,
    cover: {
      "one-buyer-race": 10,
      "paid-late": 10,
      "holder-told-of-its-payment": 10,
    },
    hosts: { shop },
    state: () => ({ round: newRound() }),
    choices: (w) => choicesOf(w.snapshots.shop),
    act(w, a) {
      startRound(w, w.snapshots.shop);
      w.hosts.shop.send(a);
    },
    reply(w, _sent, raw) {
      const r = raw as Reply;
      w.state.round.replies.push(r);
      assert(
        r.op !== "checkout" ||
          r.status === 201 ||
          (r.status === 409 && [o.loser, OVERLAPPED].includes(r.code ?? "")),
        "checkout-outcome",
        JSON.stringify(r),
      );
    },
    check: (w) => checkExpiry(w, o),
  });
};

export default expiryTest(
  "expiry-last-unit",
  "A lapsed hold on the last unit is settled as Stripe says, then one buyer gets it.",
  { stock: 1, code: false, loser: "INSUFFICIENT_STOCK" },
);

export const lastCode = expiryTest(
  "expiry-last-code",
  "A lapsed hold on a single-use code is settled, then one buyer gets the code.",
  { stock: 2, code: true, loser: "DISCOUNT_EXHAUSTED" },
);
