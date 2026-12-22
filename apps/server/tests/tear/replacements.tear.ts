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
  codeOf,
  driftBaseline,
  onePerCustomer,
  OVERLAPPED,
  readDrifts,
} from "./invariants";
import type { SeenOrder } from "./orders";
import { CANCEL_LOST, customerPays, seenOrder, sessionState } from "./orders";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { shippingAddress, shopperAt } = await import("../utils/helper");

const RIVALS = [0, 1] as const;
type Rival = (typeof RIVALS)[number];
interface Options {
  id: string;
  lost: string;
  stock: number;
  twoStores: boolean;
}

type Order = SeenOrder & { by: number; session: string | null };
type Act =
  { op: "checkout"; by: Rival } | { op: "cancel" | "pay"; order: Order };
type Reply = Outcome & { op: Act["op"]; by: number };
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

const openRivals = async (o: Options) => {
  const { api } = await newMerchant();
  const first = await newShop(api);
  const shops = [first, o.twoStores ? await newShop(api) : first] as const;
  const prices = Object.fromEntries(shops.map(({ id }) => [id, 1000]));
  const item = await newSingle(api, { prices, quantity: o.stock });
  const code = uniqueName("once", "-").toUpperCase();
  const storeIds = shops.map(({ id }) => id);
  const discount = o.twoStores
    ? await newDiscount(api, {
        ...percentOff(10, { code, storeIds }),
        oncePerCustomer: true,
      })
    : null;
  const one = await newShopper(shops[0]);
  const same = { cookie: one.cookie, [PUBLIC_ORIGIN_HEADER]: shops[1].origin };
  const two = o.twoStores
    ? { ...one, ...(await shopperAt(same, shops[1].id)) }
    : await newShopper(shops[1]);
  const rivals = [one, two] as const;
  const items = [{ variantId: item.variantId, quantity: 1 }];
  await fillCart(one, items, discount ? code : undefined);
  await fillCart(two, items, discount ? code : undefined);
  return {
    api,
    baseline: await driftBaseline(),
    discountId: discount?.id,
    item,
    rivals,
    storeIds,
  };
};

const rivalHost = (o: Options) =>
  host<Awaited<ReturnType<typeof openRivals>>, Act, Reply, Snap>({
    open: () => openRivals(o),
    async act(app, a) {
      if (a.op === "checkout") {
        const { checkout } = app.rivals[a.by];
        const { error, status } = await checkout.post(
          { shippingAddress },
          query,
        );
        return { op: a.op, by: a.by, status, code: codeOf(error) };
      }
      const { by, id } = a.order;
      if (a.op === "pay") {
        const { status } = await customerPays(a.order);
        return { op: a.op, by, status, code: null };
      }
      const { error, status } = await app.api
        .orders({ id })
        .status.patch({ status: "CANCELLED" });
      return { op: a.op, by, status, code: codeOf(error) };
    },
    async observe(app) {
      const { discountId: id } = app;
      const [orders, stock, discount] = await Promise.all([
        app.api.orders.get({ query: { take: 100 } }),
        app.api.inventories({ id: app.item.inventoryId }).get(),
        id && app.api.discounts({ id }).get(),
      ]);
      assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
      assert(stock.data, "read-stock", JSON.stringify(stock.error?.value));
      return {
        orders: orders.data.map((order) => ({
          ...seenOrder(order),
          by: app.rivals.findIndex(
            ({ email }, index) =>
              email === order.customer.email &&
              order.storeId === app.storeIds[index],
          ),
          session: sessionState(order).session,
        })),
        left: stock.data.quantity,
        reserved: stock.data.reserved,
        codeUsed: discount ? (discount.data?.codes[0]?.used ?? 0) : 0,
        drifts: await readDrifts(app.baseline),
      };
    },
  });
type Hosts = { rivals: ReturnType<typeof rivalHost> };

const isOpen = ({ status }: DeepReadonly<Order>) =>
  status === "PENDING" || status === "PAID";

const checkState = (s: DeepReadonly<Snap>, o: Options) => {
  assertNoDrift(s.drifts);
  const open = s.orders.filter(isOpen);
  assert(open.length <= 1, "one-order-holds-it", JSON.stringify(s.orders));
  const { left, reserved, codeUsed } = s;
  expect({ left, reserved, codeUsed }, "held-by-the-open-order").toEqual({
    left: o.stock - open.length,
    reserved: open.length,
    codeUsed: o.twoStores ? open.length : 0,
  });
  const ends: Record<string, string> = { PENDING: "open", PAID: "complete" };
  for (const { session, status } of s.orders) {
    expect(session, "session-follows-its-order").toEqual(
      ends[status] ?? "expired",
    );
  }
};

const checkRound = (w: CheckWorld<DeepReadonly<State>, Hosts>, o: Options) => {
  const s = w.snapshots.rivals;
  checkState(s, o);
  const { before, of } = roundOf(w);
  const checkouts = of("checkout");
  if (!(before && checkouts.length)) {
    return;
  }
  const held = before.orders.find(({ status }) => status === "PENDING");
  const now = s.orders.find(({ id }) => id === held?.id)?.status;
  if (held && now === "PAID") {
    for (const { by, code, status } of checkouts) {
      const own = by === held.by;
      const codes = [o.lost, "DISCOUNT_ALREADY_USED"];
      codes.push(...(own ? [OVERLAPPED, "CART_EMPTY"] : []));
      const refused = status === 409 && codes.includes(code ?? "");
      assert(refused, "paid-order-not-replaced", JSON.stringify(checkouts));
      if (own) {
        w.collect("pay-vs-own-checkout");
      }
    }
    return;
  }
  const buys = onePerCustomer(checkouts, ({ by }) => by);
  if (checkouts.length === 2 && buys.length === 1) {
    w.collect("overlapping-checkouts");
  }
  const ending = of("cancel", "pay").length > 0;
  for (const { by, code, status } of buys) {
    const must = held ? by === held.by : buys.length === 1;
    const may = must || !held || ending;
    const lost = status === 409 && code === o.lost;
    assert(
      status === 201 ? may : lost && !must,
      "holder-first-then-anyone",
      JSON.stringify({ held, buys, ending }),
    );
  }
  const placed = buys.filter(({ status }) => status === 201).length;
  if (!held) {
    expect(placed, "free-for-one").toEqual(1);
  }
  if (held && (placed || ending)) {
    expect(now, "ended-order-cancelled").toEqual("CANCELLED");
  }
  if (buys.length === 2) {
    w.collect(held ? "holder-vs-rival" : "free-race");
  }
};

const replacementTest = (o: Options, description: string) => {
  const rivals = rivalHost(o);
  return test<Act, State, { rivals: typeof rivals }>({
    id: o.id,
    description,
    maxSteps: o.twoStores ? 2 : 10,
    concurrency: 3,
    cover: {
      "free-race": 10,
      "holder-vs-rival": 10,
      "overlapping-checkouts": 10,
      ...(o.twoStores ? {} : { "pay-vs-own-checkout": 10 }),
    },
    hosts: { rivals },
    state: () => ({ round: newRound() }),
    choices({ snapshots: { rivals: s } }): Choice<Act>[] {
      const open = s.orders.filter(isOpen);
      if (open.some(({ status }) => status === "PAID")) {
        return [];
      }
      return [
        ...RIVALS.map((by) =>
          choice<Act>(
            { op: "checkout", by },
            o.twoStores || open[0]?.by === by ? 6 : 3,
          ),
        ),
        ...open.flatMap((order) => [
          choice<Act>({ op: "cancel", order }, o.twoStores ? 1 : 2),
          ...(o.twoStores ? [] : [choice<Act>({ op: "pay", order })]),
        ]),
      ];
    },
    act(w, a) {
      startRound(w, w.snapshots.rivals);
      w.hosts.rivals.send(a);
    },
    reply(w, _sent, raw) {
      const r = raw as Reply;
      w.state.round.replies.push(r);
      const refused = r.status === 409;
      const allowed = {
        checkout: r.status === 201 || refused,
        cancel:
          r.status === 200 || (refused && CANCEL_LOST.includes(r.code ?? "")),
        pay: r.status === 200,
      };
      assert(allowed[r.op], `${r.op}-outcome`, JSON.stringify(r));
    },
    check: (w) => checkRound(w, o),
  });
};

export default replacementTest(
  {
    id: "replacements-last-unit",
    lost: "INSUFFICIENT_STOCK",
    stock: 1,
    twoStores: false,
  },
  "Who holds the last unit can check out again; another customer cannot.",
);

export const twoStores = replacementTest(
  {
    id: "replacements-two-stores",
    lost: "DISCOUNT_ALREADY_USED",
    stock: 5,
    twoStores: true,
  },
  "A customer's order in one store keeps its code from their other store.",
);
