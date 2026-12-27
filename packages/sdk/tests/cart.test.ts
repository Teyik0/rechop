import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { createRechop, MAX_LINES, MAX_QUANTITY, withItem } from "../src/index";
import { closeBrowser, openBrowser } from "./browser";

const STORE = "00000000-0000-7000-8000-0000000000d6";
const OTHER_STORE = "01a2b3da-78ff-707b-b37a-851e8a30d198";
const variantId = (index: number) =>
  `01a2b3da-0000-7000-8000-${String(index).padStart(12, "0")}`;
const PACK = {
  variantId: variantId(9),
  quantity: 1,
  selections: [
    { optionId: variantId(10), variantId: variantId(11), quantity: 1 },
  ],
};

beforeEach(openBrowser);
afterEach(closeBrowser);

describe("the cart", () => {
  test("adds the same line once, and a pack with other choices as its own line", () => {
    const { cart } = createRechop({ storeId: STORE });
    expect(cart.add({ variantId: variantId(1), quantity: 2 })).toBe("added");
    expect(cart.add({ variantId: variantId(1), quantity: 1 })).toBe("added");
    expect(cart.add(PACK)).toBe("added");
    expect(
      cart.add({
        ...PACK,
        selections: [
          { optionId: variantId(10), variantId: variantId(12), quantity: 1 },
        ],
      }),
    ).toBe("added");
    expect(cart.get().items.map(({ quantity }) => quantity)).toEqual([3, 1, 1]);
    expect(cart.count()).toBe(5);
  });

  test("withItem gives the cart an item would make, without saving it", () => {
    const { cart } = createRechop({ storeId: STORE });
    cart.add({ variantId: variantId(1), quantity: 2 });
    const saved = cart.get();
    const raised = withItem(saved, { variantId: variantId(1), quantity: 1 });
    expect(raised.items).toEqual([{ variantId: variantId(1), quantity: 3 }]);
    expect(withItem(raised, PACK).items).toEqual([
      { variantId: variantId(1), quantity: 3 },
      PACK,
    ]);
    expect(cart.get()).toEqual(saved);
  });

  test("refuses a line past what an order holds", () => {
    const { cart } = createRechop({ storeId: STORE });
    expect(
      cart.add({ variantId: variantId(1), quantity: MAX_QUANTITY + 1 }),
    ).toBe("full");
    for (let index = 0; index < MAX_LINES; index += 1) {
      cart.add({ variantId: variantId(index + 100), quantity: 1 });
    }
    expect(cart.add({ variantId: variantId(1), quantity: 1 })).toBe("full");
  });

  test("changes, removes and keeps the order it replaces until that order is paid", () => {
    const { cart } = createRechop({ storeId: STORE });
    cart.add({ variantId: variantId(1), quantity: 1 });
    cart.setQuantity({ variantId: variantId(1), quantity: 1 }, 4);
    cart.setCode("NOEL");
    cart.setReplaces("order-1");
    expect(cart.get()).toEqual({
      items: [{ variantId: variantId(1), quantity: 4 }],
      discountCode: "NOEL",
      replaces: "order-1",
    });
    expect(cart.close({ orderId: "order-1", status: "PENDING" })).toBe(false);
    expect(cart.close({ orderId: "order-2", status: "PAID" })).toBe(false);
    cart.clear();
    expect(cart.get()).toEqual({ items: [], replaces: "order-1" });
    cart.add({ variantId: variantId(2), quantity: 1 });
    expect(cart.close({ orderId: "order-1", status: "PAID" })).toBe(true);
    expect(cart.get()).toEqual({ items: [] });
    cart.add({ variantId: variantId(2), quantity: 1 });
    cart.setQuantity({ variantId: variantId(2), quantity: 1 }, 0);
    expect(cart.get().items).toEqual([]);
  });

  test("is emptied by the payment of the order it was placed as, with or without an order to replace", () => {
    const { cart } = createRechop({ storeId: STORE });
    cart.add({ variantId: variantId(1), quantity: 1 });
    cart.setPlaced("order-3");
    expect(cart.get().replaces).toBeUndefined();
    expect(cart.close({ orderId: "order-2", status: "PAID" })).toBe(false);
    expect(cart.close({ orderId: "order-3", status: "PENDING" })).toBe(false);
    expect(cart.close({ orderId: "order-3", status: "PAID" })).toBe(true);
    expect(cart.get()).toEqual({ items: [] });
    cart.add({ variantId: variantId(1), quantity: 1 });
    expect(cart.close({ orderId: "order-3", status: "PAID" })).toBe(false);
    expect(cart.get().items).toHaveLength(1);
  });

  test("keeps one cart per store and tells every copy of the page", () => {
    const one = createRechop({ storeId: STORE }).cart;
    const same = createRechop({ storeId: STORE }).cart;
    const other = createRechop({ storeId: OTHER_STORE }).cart;
    let told = 0;
    const stop = same.subscribe(() => {
      told += 1;
    });
    one.add({ variantId: variantId(1), quantity: 1 });
    stop();
    one.add({ variantId: variantId(1), quantity: 1 });
    expect(told).toBe(1);
    expect(same.get().items).toEqual([
      { variantId: variantId(1), quantity: 2 },
    ]);
    expect(same.get()).toBe(same.get());
    expect(other.get().items).toEqual([]);
  });

  test("reads a damaged cart as empty", () => {
    const window = openBrowser();
    window.localStorage.setItem(`rechop:${STORE}:cart`, "{not json");
    expect(createRechop({ storeId: STORE }).cart.get().items).toEqual([]);
  });

  test("keeps only the lines it can send from a cart written by hand or by another version", () => {
    const window = openBrowser();
    const kept = { variantId: "kept", quantity: 2 };
    window.localStorage.setItem(
      `rechop:${STORE}:cart`,
      JSON.stringify({
        items: [
          null,
          { variantId: "text", quantity: "2" },
          { variantId: "zero", quantity: 0 },
          { variantId: "picked", quantity: 1, selections: [{ quantity: 1 }] },
          kept,
        ],
        discountCode: 42,
        replaces: "order",
      }),
    );
    const { cart } = createRechop({ storeId: STORE });
    expect(cart.get()).toEqual({ items: [kept], replaces: "order" });
    expect(cart.count()).toBe(2);
    expect(cart.add({ variantId: "kept", quantity: 1 })).toBe("added");
    expect(cart.count()).toBe(3);
  });
});
