import { describe, expect, test } from "bun:test";

import {
  createCheckout,
  createRechop,
  EMPTY_CART,
  watchQuote,
} from "../src/index";

const STORE = "00000000-0000-7000-8000-0000000000d6";
const ITEM = { variantId: "01a2b3da-0000-7000-8000-000000000001", quantity: 1 };

describe("on a server", () => {
  test("a cart is always empty and never written, so two visitors never share one", () => {
    const rechop = createRechop({ storeId: STORE });
    expect(typeof window).toBe("undefined");
    expect(rechop.cart.add(ITEM)).toBe("unsaved");
    expect(rechop.cart.setCode("NOEL")).toBe(false);
    expect(rechop.cart.get()).toBe(EMPTY_CART);
    expect(createRechop({ storeId: STORE }).cart.get()).toBe(EMPTY_CART);
    const unsubscribe = rechop.cart.subscribe(() => undefined);
    expect(typeof unsubscribe).toBe("function");
    unsubscribe();
  });

  test("a checkout renders its first state and refuses to order", async () => {
    const rechop = createRechop({ storeId: STORE });
    const checkout = createCheckout(rechop, {
      locale: "fr",
      store: { shipping: [{ country: "FR", amount: 500, maxDays: 5 }] },
      termsId: "terms",
      pages: { thanks: "/thanks", cart: "/cart", withdrawal: "/withdrawal" },
    });
    expect(checkout.get()).toBe(checkout.get());
    expect(checkout.get()).toMatchObject({
      method: "HOME",
      ready: false,
      pending: true,
    });
    checkout.accept(true);
    await checkout.order({
      email: "camille@example.com",
      name: "Camille Martin",
    });
    expect(checkout.get().refusal?.code).toBe("NOT_IN_BROWSER");
    expect(watchQuote(rechop, { locale: "fr" }).get().cart).toBe(EMPTY_CART);
  });

  test("nobody is signed in, and a session is kept for one render only", async () => {
    const rechop = createRechop({ storeId: STORE });
    expect(rechop.account.get()).toEqual({ customer: undefined });
    expect(await rechop.account.refresh()).toBeNull();
    expect(rechop.account.get()).toEqual({ customer: null });
    expect(createRechop({ storeId: STORE }).account.get().customer).toBe(
      undefined,
    );
    const stop = rechop.account.start();
    expect(typeof stop).toBe("function");
    stop();
  });
});
