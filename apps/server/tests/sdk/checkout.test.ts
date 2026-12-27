import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { api } from "@rechop/server/api";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { legalRouter } from "@rechop/server/modules/legal";
import { productsRouter } from "@rechop/server/modules/products";
import { refreshListing } from "@rechop/server/modules/products/helpers/listing";
import { eq } from "drizzle-orm";

import {
  createCheckout,
  createRechop,
  watchQuote,
} from "../../../../packages/sdk/src/index";
import { orderTable, priceTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import { DOUBTFUL_STREET } from "../utils/address-validation";
import {
  codeSentTo,
  customerEmail,
  PASSWORD,
  visitorOn,
} from "../utils/customers";
import { guestEmail } from "../utils/guests";
import {
  business,
  createSessionCookie,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  payOrder,
} from "../utils/helper";
import { edit, openPickup } from "../utils/parcels";

class MemoryStorage {
  readonly #items = new Map<string, string>();
  #swap: { key: string; reads: number; value: string } | undefined;

  getItem(key: string) {
    if (this.#swap?.key === key) {
      this.#swap.reads -= 1;
      if (this.#swap.reads === 0) {
        this.#items.set(key, this.#swap.value);
        this.#swap = undefined;
      }
    }
    return this.#items.get(key) ?? null;
  }

  swapAtRead(reads: number, key: string, value: string) {
    this.#swap = reads > 0 ? { key, reads, value } : undefined;
  }

  setItem(key: string, value: string) {
    this.#items.set(key, value);
  }

  removeItem(key: string) {
    this.#items.delete(key);
  }
}

const PAGES = {
  thanks: "/fr/thanks",
  cart: "/fr/cart",
  withdrawal: "/fr/withdrawal",
};
const ADDRESS = {
  name: "Camille Martin",
  line1: "8 rue Mercière",
  postalCode: "69002",
  city: "Lyon",
};

type Shop = Awaited<ReturnType<typeof openPickup>>;

let stripe: Awaited<ReturnType<typeof mockStripe>>;
let shop: Shop;
let origin: string;
const storage = new MemoryStorage();

beforeAll(async () => {
  stripe = await mockStripe();
  shop = await openPickup();
  origin = originOf(`${shop.store.handle}.example.com`);
  const window = Object.assign(new EventTarget(), {
    localStorage: storage,
    location: { href: `${origin}/fr/checkout` },
  });
  Object.assign(globalThis, { window, document: {} });
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
});

const buyAt = async ({
  at = shop,
  country,
  cutOnce,
  holdOnce,
  termsId,
}: {
  at?: Shop;
  country?: "FR";
  cutOnce?: (url: URL) => boolean;
  holdOnce?: {
    on: (url: URL) => boolean;
    reached: () => void;
    until: Promise<void>;
  };
  termsId?: string;
} = {}) => {
  let cut = cutOnce;
  let held = holdOnce;
  const fromSite: typeof fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (cut?.(new URL(String(input)))) {
        cut = undefined;
        throw new TypeError("Failed to fetch");
      }
      const headers = new Headers(init?.headers);
      headers.set("origin", origin);
      const answer = await api.handle(
        new Request(String(input), { ...init, headers }),
      );
      if (held?.on(new URL(String(input)))) {
        const { reached, until } = held;
        held = undefined;
        reached();
        await until;
      }
      return answer;
    },
    { preconnect: fetch.preconnect },
  );
  const rechop = createRechop({
    storeId: at.store.id,
    apiUrl: "http://localhost",
    fetch: fromSite,
  });
  const [{ data: store }, { data: legal }] = await Promise.all([
    rechop.store(),
    rechop.legal({ locale: LOCALE }),
  ]);
  expectDefined(store);
  expectDefined(legal?.terms);
  const left: string[] = [];
  const checkout = createCheckout(rechop, {
    country,
    locale: LOCALE,
    store,
    termsId: termsId ?? legal.terms.id,
    pages: PAGES,
    redirect: (url) => left.push(url),
  });
  const opened = checkout.get();
  checkout.start();
  const variant = await at.stockAt({ near: 5 }, 900);
  rechop.cart.clear();
  rechop.cart.setReplaces(undefined);
  rechop.cart.add({ variantId: variant.id, quantity: 1 });
  await checkout.price();
  checkout.accept(true);
  const email = guestEmail();
  const buyer = { email, name: "Camille Martin", address: ADDRESS };
  const ordersOf = () =>
    testDb.db
      .select({ id: orderTable.id, status: orderTable.status })
      .from(orderTable)
      .where(eq(orderTable.buyerEmail, email));
  return {
    buyer,
    checkout,
    cutOff: Boolean(cutOnce) && !cut,
    left,
    opened,
    ordersOf,
    rechop,
    variant,
  };
};

const ordersOfCustomer = (customerId: string) =>
  testDb.db
    .select({ id: orderTable.id })
    .from(orderTable)
    .where(eq(orderTable.customerId, customerId));

const ordersOfBuyer = (email: string) =>
  testDb.db
    .select({ id: orderTable.id })
    .from(orderTable)
    .where(eq(orderTable.buyerEmail, email));

type Checkout = Awaited<ReturnType<typeof buyAt>>["checkout"];

const until = (
  checkout: Checkout,
  done: (state: ReturnType<Checkout["get"]>) => boolean,
) =>
  new Promise<void>((resolve) => {
    let stop: () => void = () => undefined;
    const check = () => {
      if (done(checkout.get())) {
        stop();
        resolve();
      }
    };
    stop = checkout.subscribe(check);
    check();
  });

describe("The SDK's order flow against the API", () => {
  test.serial(
    "a second click while the first order leaves sends nothing",
    async () => {
      const { buyer, checkout, left, ordersOf } = await buyAt();
      expect(checkout.get().ready).toBe(true);
      const [first, second] = await Promise.all([
        checkout.order(buyer),
        checkout.order(buyer),
      ]);
      expect(first?.checkoutUrl).toBeString();
      expect(second).toBeUndefined();
      expect(left).toHaveLength(1);
      expect(await ordersOf()).toEqual([
        { id: expect.any(String), status: "PENDING" },
      ]);
    },
  );

  test.serial(
    "a cart changed while the order leaves does not change what it sends",
    async () => {
      const { buyer, checkout, left, ordersOf, rechop, variant } =
        await buyAt();
      const total = checkout.get().quote?.totalAmount;
      const stop = checkout.subscribe(() => {
        if (checkout.get().leaving) {
          stop();
          rechop.cart.add({ variantId: variant.id, quantity: 4 });
        }
      });
      const placed = await checkout.order(buyer);
      expect(placed?.checkoutUrl).toBeString();
      expect(checkout.get().refusal).toBeUndefined();
      expect(left).toHaveLength(1);
      const [order] = await ordersOf();
      expectDefined(order);
      const [row] = await testDb.db
        .select({ totalAmount: orderTable.totalAmount })
        .from(orderTable)
        .where(eq(orderTable.id, order.id));
      expect(row?.totalAmount).toBe(total);
    },
  );

  test.serial(
    "a new price is shown and nothing is sent again before the next click",
    async () => {
      const { buyer, checkout, left, ordersOf, variant } = await buyAt();
      const before = checkout.get().quote?.totalAmount;
      await testDb.db.transaction(async (tx) => {
        await tx
          .update(priceTable)
          .set({ amount: 1900 })
          .where(eq(priceTable.variantId, variant.id));
        await refreshListing(tx, [variant.productId]);
      });
      await checkout.order(buyer);
      expect(checkout.get()).toMatchObject({
        refusal: { code: "PRICE_CHANGED" },
        leaving: false,
        ready: true,
      });
      expect(checkout.get().quote?.totalAmount).toBe((before ?? 0) + 1000);
      expect(left).toEqual([]);
      expect(await ordersOf()).toEqual([]);
      await checkout.order(buyer);
      expect(left).toHaveLength(1);
    },
  );

  test.serial(
    "new terms uncheck the box and are the ones the order carries",
    async () => {
      const { buyer, checkout, left } = await buyAt({
        termsId: Bun.randomUUIDv7(),
      });
      await checkout.order(buyer);
      const { refusal, accepted, termsId } = checkout.get();
      expect(refusal?.code).toBe("TERMS_CHANGED");
      expect(accepted).toBe(false);
      await checkout.order(buyer);
      expect(checkout.get().refusal?.code).toBe("TERMS_NOT_ACCEPTED");
      checkout.accept(true);
      await checkout.order(buyer);
      expect(left).toHaveLength(1);
      expect(stripe.create.mock.calls.at(-1)?.[0]?.metadata).toMatchObject({
        orderId: expect.any(String),
      });
      const [order] = await testDb.db
        .select({ termsId: orderTable.termsId })
        .from(orderTable)
        .where(eq(orderTable.buyerEmail, buyer.email));
      expect(order?.termsId).toBe(termsId);
    },
  );

  test.serial(
    "an address Google doubts is sent as typed at the second click only",
    async () => {
      const { buyer, checkout, left } = await buyAt();
      const doubtful = {
        ...buyer,
        address: { ...ADDRESS, line1: DOUBTFUL_STREET },
      };
      await checkout.order(doubtful);
      expect(checkout.get()).toMatchObject({
        refusal: { code: "ADDRESS_UNCONFIRMED" },
        confirming: true,
      });
      await checkout.order(doubtful);
      expect(left).toHaveLength(1);
    },
  );

  test.serial(
    "back from Stripe, an order paid meanwhile is not replaced, and the cart is kept",
    async () => {
      const { buyer, checkout, left, ordersOf, rechop } = await buyAt();
      const placed = await checkout.order(buyer);
      expectDefined(placed);
      expect(rechop.cart.get().replaces).toBe(placed.order.id);
      await payOrder(placed.order);
      await checkout.order(buyer);
      expect(left).toHaveLength(1);
      window.dispatchEvent(
        Object.assign(new Event("pageshow"), { persisted: true }),
      );
      expect(checkout.get().leaving).toBe(false);
      await checkout.order(buyer);
      expect(checkout.get().refusal?.code).toBe("ORDER_NOT_REPLACEABLE");
      expect(rechop.cart.get().replaces).toBeUndefined();
      expect(rechop.cart.get().items).toHaveLength(1);
      await checkout.price();
      await checkout.order(buyer);
      expect(left).toHaveLength(2);
      expect((await ordersOf()).map(({ status }) => status).toSorted()).toEqual(
        ["PAID", "PENDING"],
      );
    },
  );

  test.serial(
    "a line no longer sold leaves the cart, and the watch says so",
    async () => {
      const { rechop, variant } = await buyAt();
      const { products } = treaty(productsRouter, {
        headers: { cookie: await createSessionCookie(testDb) },
      });
      const { data: product } = await products({ id: variant.productId }).get({
        query: { locale: LOCALE },
      });
      expectDefined(product);
      const { error } = await products({ id: variant.productId }).patch(
        { status: "ARCHIVED" },
        { headers: { "x-version": product.version } },
      );
      expect(error).toBeNull();
      const watch = watchQuote(rechop, { locale: LOCALE });
      const stop = watch.start();
      await watch.price();
      stop();
      expect(rechop.cart.get().items).toEqual([]);
      expect(watch.get()).toMatchObject({ removed: true, pending: false });
    },
  );

  test.serial(
    "dates become Dates only where the API types a Date",
    async () => {
      const { error } = await edit(shop.near.id, {
        exceptions: {
          create: [
            {
              startsOn: "2027-06-01",
              endsOn: "2027-06-02",
              label: "Congés",
              ranges: [],
            },
          ],
        },
      });
      expect(error).toBeNull();
      const { buyer, checkout, rechop } = await buyAt();
      checkout.collect(shop.near.id);
      await checkout.price();
      const { quote } = checkout.get();
      const [place] = quote?.pickupLocations ?? [];
      expectDefined(place);
      expect(place.times[0]).toBeInstanceOf(Date);
      expect(place.exceptions).toEqual([
        expect.objectContaining({
          startsOn: "2027-06-01",
          endsOn: "2027-06-02",
          label: "Congés",
        }),
      ]);
      const refused = await rechop.checkout(
        {
          guest: { ...rechop.cart.get(), email: buyer.email, name: buyer.name },
          delivery: {
            method: "PICKUP",
            locationId: shop.near.id,
            at: new Date("2026-01-06T10:00:00.000Z"),
          },
          termsId: checkout.get().termsId ?? "",
          returnUrl: `${origin}/fr/thanks`,
          cancelUrl: `${origin}/fr/cart`,
          withdrawalUrl: `${origin}/fr/withdrawal`,
        },
        { locale: LOCALE },
      );
      expect(
        refused.error?.status === 409 &&
          refused.error.code === "PICKUP_TIME_GONE" &&
          refused.error.times[0],
      ).toBeInstanceOf(Date);
    },
  );

  test.serial(
    "a delivery the API refuses goes back to the one priced, with its refusal",
    async () => {
      const { checkout } = await buyAt();
      const priced = checkout.get().quote?.totalAmount;
      checkout.collect("not-a-place");
      expect(checkout.get().method).toBe("PICKUP");
      await until(
        checkout,
        ({ method, pending, quote }) =>
          method === "HOME" && !pending && !!quote,
      );
      expect(checkout.get()).toMatchObject({
        method: "HOME",
        refusal: { code: expect.any(String) },
        ready: true,
      });
      expect(checkout.get().quote?.totalAmount).toBe(priced);
      checkout.ship();
      expect(checkout.get().refusal).toBeUndefined();
    },
  );

  test.serial(
    "a cart emptied meanwhile is refused as empty, and sends nothing",
    async () => {
      const { buyer, checkout, left, ordersOf, rechop } = await buyAt();
      rechop.cart.clear();
      await checkout.price();
      await checkout.order(buyer);
      expect(checkout.get().refusal?.code).toBe("CART_EMPTY");
      expect(left).toEqual([]);
      expect(await ordersOf()).toEqual([]);
    },
  );

  test.serial(
    "the country given at the start is the one priced first",
    async () => {
      const { checkout, opened } = await buyAt({ country: "FR" });
      expect(opened.country).toBe("FR");
      expect(checkout.get().quote?.shipping?.country).toBe("FR");
    },
  );

  test.serial(
    "a store that ships nothing for this cart opens on its pickup place",
    async () => {
      const { seller } = treaty(legalRouter, {
        headers: { cookie: await createSessionCookie(testDb) },
      });
      const { data: identity } = await seller.get();
      const { error: charging } = await seller.put(
        { ...business, vatExempt: false, vatNumber: `FR44${business.siren}` },
        { headers: { "x-version": identity?.version ?? 0 } },
      );
      expect(charging).toBeNull();
      const own = await openPickup(["near", "far"]);
      const { error } = await edit(own.far.id, {
        address: {
          line1: "1 rue de Paris",
          postalCode: "97400",
          city: "Saint-Denis",
          country: "FR",
        },
      });
      expect(error).toBeNull();
      const { checkout } = await buyAt({ at: own });
      expect(checkout.get()).toMatchObject({
        method: "PICKUP",
        locationId: own.near.id,
      });
      await until(checkout, ({ pending, quote }) => !pending && !!quote);
      expect(checkout.get().quote?.pickup?.id).toBe(own.near.id);
      const cut = await buyAt({
        at: own,
        cutOnce: (url) => url.searchParams.get("delivery") === "PICKUP",
      });
      expect(cut.cutOff).toBe(true);
      await cut.checkout.price();
      expect(cut.checkout.get()).toMatchObject({
        method: "PICKUP",
        locationId: own.near.id,
        quote: { pickup: { id: own.near.id } },
      });
    },
  );

  test.serial(
    "a pickup time gone is never replaced by another one",
    async () => {
      const { buyer, checkout, left, ordersOf } = await buyAt();
      checkout.collect(shop.near.id);
      await checkout.price();
      const times = checkout.get().quote?.pickup?.times ?? [];
      const chosen = times.at(-1);
      expectDefined(chosen);
      checkout.pickTime(chosen);
      const { error } = await edit(shop.near.id, {
        pickup: { readyMinutes: 60 * 24 * 6, instructions: null },
      });
      expect(error).toBeNull();
      await checkout.price();
      expect(checkout.get()).toMatchObject({
        at: undefined,
        ready: false,
        refusal: { code: "PICKUP_TIME_GONE" },
      });
      await checkout.order(buyer);
      expect(checkout.get().refusal?.code).toBe("NO_PICKUP_TIME");
      expect(await ordersOf()).toEqual([]);
      const next = checkout.get().quote?.pickup?.times[0];
      expectDefined(next);
      checkout.pickTime(next);
      await checkout.order(buyer);
      expect(left).toHaveLength(1);
    },
  );

  test.serial(
    "a customer signed in orders with their account, once it has a name",
    async () => {
      const { buyer, checkout, left, rechop } = await buyAt();
      const email = customerEmail();
      await rechop.account.sendCode(email);
      const { data: signedIn } = await rechop.account.signIn({
        email,
        code: codeSentTo(email).value,
      });
      expectDefined(signedIn);
      expect(checkout.get().pending).toBe(true);
      await until(checkout, ({ pending }) => !pending);

      await checkout.order({ address: buyer.address });
      expect(checkout.get().refusal?.code).toBe("ACCOUNT_NAME_REQUIRED");
      expect(left).toHaveLength(0);

      const placed = await checkout.order({
        address: buyer.address,
        name: "Camille Martin",
      });
      expectDefined(placed);
      expect(left).toHaveLength(1);
      expect(rechop.account.get().customer?.name).toBe("Camille Martin");
      expect(rechop.cart.get().replaces).toBeUndefined();
      const [row] = await testDb.db
        .select({
          buyerEmail: orderTable.buyerEmail,
          buyerName: orderTable.buyerName,
          customerId: orderTable.customerId,
          guestId: orderTable.guestId,
        })
        .from(orderTable)
        .where(eq(orderTable.id, placed.order.id));
      expect(row).toEqual({
        buyerEmail: email,
        buyerName: "Camille Martin",
        customerId: signedIn.customer.id,
        guestId: null,
      });
      await payOrder(placed.order);
      const { data: orders } = await rechop.account.orders();
      expect(orders).toMatchObject([{ id: placed.order.id, status: "PAID" }]);
      expect(rechop.cart.get().items).toHaveLength(1);
      expect(
        rechop.cart.close({ orderId: placed.order.id, status: "PAID" }),
      ).toBe(true);
      expect(rechop.cart.get()).toEqual({ items: [] });

      await rechop.account.signOut();
      expect(rechop.account.get()).toEqual({ customer: null });
    },
  );

  test.serial(
    "a page that orders before it read the account still orders for it",
    async () => {
      const { rechop: earlier } = await buyAt();
      const email = customerEmail();
      await earlier.account.sendCode(email);
      const { data: signedIn } = await earlier.account.signIn({
        email,
        code: codeSentTo(email).value,
      });
      expectDefined(signedIn);
      await earlier.account.update({ name: "Camille Martin" });

      const { buyer, checkout, cutOff, left, rechop } = await buyAt({
        cutOnce: ({ pathname }) => pathname.endsWith("/account"),
      });
      expect(rechop.account.get()).toEqual({ customer: undefined });
      expect(cutOff).toBe(false);
      await checkout.order(buyer);
      expect(checkout.get().refusal?.code).toBe("NETWORK_ERROR");
      expect(rechop.account.get()).toEqual({ customer: undefined });
      expect(left).toHaveLength(0);
      expect(await ordersOfBuyer(buyer.email)).toEqual([]);
      const placed = await checkout.order({ address: buyer.address });
      expectDefined(placed);
      expect(left).toHaveLength(1);
      expect(rechop.account.get().customer?.id).toBe(signedIn.customer.id);
      const [row] = await testDb.db
        .select({ customerId: orderTable.customerId })
        .from(orderTable)
        .where(eq(orderTable.id, placed.order.id));
      expect(row).toEqual({ customerId: signedIn.customer.id });
      await rechop.account.signOut();
    },
  );

  test.serial(
    "an order prepared for one customer never leaves with the session of another, nor names it",
    async () => {
      const { buyer, checkout, left, rechop } = await buyAt();
      const email = customerEmail();
      await rechop.account.sendCode(email);
      const { data: camille } = await rechop.account.signIn({
        email,
        code: codeSentTo(email).value,
      });
      expectDefined(camille);
      await until(checkout, ({ pending }) => !pending);
      const lea = await visitorOn(origin, shop.store.id).signUp({
        name: "Léa Durand",
      });
      storage.setItem(`rechop:${shop.store.id}:session`, lea.token);
      expect(rechop.account.get().customer?.id).toBe(camille.customer.id);
      const typed = { address: buyer.address, name: "Camille Martin" };

      expect(await checkout.order(typed)).toBeUndefined();
      expect(checkout.get().refusal?.code).toBe("ACCOUNT_CHANGED");
      expect(left).toHaveLength(0);
      expect(await ordersOfCustomer(lea.customer.id)).toEqual([]);
      expect(rechop.account.get().customer).toMatchObject({
        id: lea.customer.id,
        name: "Léa Durand",
      });

      await until(checkout, ({ pending }) => !pending);
      const placed = await checkout.order({ address: buyer.address });
      expectDefined(placed);
      expect(await ordersOfCustomer(lea.customer.id)).toEqual([
        { id: placed.order.id },
      ]);
      await rechop.account.signOut();
    },
  );

  test.serial(
    "an order confirmed before the account of another tab could be read waits for a new confirmation",
    async () => {
      const { buyer, checkout, left, rechop } = await buyAt({
        cutOnce: ({ pathname }) => pathname.endsWith("/account"),
      });
      const email = customerEmail();
      await rechop.account.sendCode(email, "password");
      const { data: camille } = await rechop.account.signUp({
        email,
        code: codeSentTo(email).value,
        password: PASSWORD,
        name: "Camille Martin",
      });
      expectDefined(camille);
      await until(checkout, ({ pending }) => !pending);
      const lea = await visitorOn(origin, shop.store.id).signUp({
        name: "Léa Durand",
      });
      storage.setItem(`rechop:${shop.store.id}:session`, lea.token);
      expect(await rechop.account.refresh()).toBeNull();
      expect(rechop.account.get()).toEqual({ customer: undefined });
      await until(checkout, ({ pending }) => !pending);

      expect(await checkout.order({ address: buyer.address })).toBeUndefined();
      expect(checkout.get().refusal?.code).toBe("ACCOUNT_CHANGED");
      expect(left).toHaveLength(0);
      expect(await ordersOfCustomer(lea.customer.id)).toEqual([]);
      expect(rechop.account.get().customer?.id).toBe(lea.customer.id);
      await rechop.account.signOut();
    },
  );

  test.serial(
    "an order confirmed while the account is first read waits too, when another tab signs in before the answer",
    async () => {
      const crossed = async (heard: boolean) => {
        const { rechop: earlier } = await buyAt();
        const email = customerEmail();
        await earlier.account.sendCode(email, "password");
        const { data: camille } = await earlier.account.signUp({
          email,
          code: codeSentTo(email).value,
          password: PASSWORD,
          name: "Camille Martin",
        });
        expectDefined(camille);
        const reached = Promise.withResolvers<void>();
        const gate = Promise.withResolvers<void>();
        const { buyer, checkout, left, rechop } = await buyAt({
          holdOnce: {
            on: ({ pathname }) => pathname.endsWith("/account"),
            reached: reached.resolve,
            until: gate.promise,
          },
        });
        expect(rechop.account.get()).toEqual({ customer: undefined });
        const ordering = checkout.order({ address: buyer.address });
        await reached.promise;
        const lea = await visitorOn(origin, shop.store.id).signUp({
          name: "Léa Durand",
        });
        storage.setItem(`rechop:${shop.store.id}:session`, lea.token);
        if (heard) {
          await rechop.account.refresh();
        }
        gate.resolve();

        expect(await ordering).toBeUndefined();
        expect(checkout.get().refusal?.code).toBe("ACCOUNT_CHANGED");
        expect(left).toHaveLength(0);
        expect(await ordersOfCustomer(lea.customer.id)).toEqual([]);
        expect(rechop.account.get().customer?.id).toBe(lea.customer.id);
        await rechop.account.signOut();
      };
      await crossed(true);
      await crossed(false);
    },
  );

  test.serial(
    "an order and the name saved with it leave with the session that was checked, at whichever read of the session another tab's sign-in lands",
    async () => {
      const session = `rechop:${shop.store.id}:session`;
      const there = visitorOn(origin, shop.store.id);
      const lea = await there.signUp({ name: "Léa Durand" });
      const landing = async (read: number, named: boolean) => {
        const visitor = visitorOn(origin, shop.store.id);
        const camille = named
          ? await visitor.signUp({ name: "Camille Martin" })
          : await visitor.enterByCode();
        storage.setItem(session, camille.token);
        const { buyer, checkout, left, rechop } = await buyAt();
        expect((await rechop.account.refresh())?.id).toBe(camille.customer.id);
        await until(checkout, ({ pending }) => !pending);
        storage.swapAtRead(read, session, lea.token);
        const placed = await checkout.order({
          address: buyer.address,
          ...(!named && { name: "Camille Martin" }),
        });
        storage.swapAtRead(0, session, lea.token);
        expect(await ordersOfCustomer(lea.customer.id)).toEqual([]);
        expect((await there.account.get()).data?.name).toBe("Léa Durand");
        if (!placed) {
          expect(checkout.get().refusal?.code).toBe("ACCOUNT_CHANGED");
          expect(left).toHaveLength(0);
          return "refused";
        }
        const [row] = await testDb.db
          .select({
            buyerName: orderTable.buyerName,
            customerId: orderTable.customerId,
          })
          .from(orderTable)
          .where(eq(orderTable.id, placed.order.id));
        expect(row).toEqual({
          buyerName: "Camille Martin",
          customerId: camille.customer.id,
        });
        return "placed";
      };
      const landings = async (
        reads: number[],
        named: boolean,
      ): Promise<string[]> => {
        const [read, ...later] = reads;
        return read === undefined
          ? []
          : [await landing(read, named), ...(await landings(later, named))];
      };
      const outcomes = new Set(["refused", "placed"]);
      const withName = await landings([4, 5, 6], true);
      expect(new Set(withName)).toEqual(outcomes);
      const withoutName = await landings([4, 5, 7, 8], false);
      expect(new Set(withoutName)).toEqual(outcomes);
      storage.removeItem(session);
    },
  );
});
