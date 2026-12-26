import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { withdrawalRouter } from "@rechop/server/modules/withdrawals";

import { testDb } from "../setup";
import { sentEmails } from "../utils/auth-services";
import {
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  mockUtapi,
} from "../utils/helper";
import {
  openPickup,
  openShop,
  orders,
  postPack,
  products,
} from "../utils/parcels";

await mockUtapi();

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

const readProduct = async (id: string) => {
  const { data } = await products({ id }).get({
    query: { locale: LOCALE },
  });
  expectDefined(data);
  return data;
};

const mark = async (id: string, perishable: boolean) => {
  const { version } = await readProduct(id);
  const { data, error } = await products({ id }).patch(
    { perishable },
    { headers: { "x-version": version } },
  );
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const confirmationOf = (id: string) => {
  const sent = sentEmails.find(({ key }) =>
    key?.endsWith(`/order-confirmed/${id}`),
  );
  expectDefined(sent);
  return {
    files: sent.attachments?.map(({ filename }) => filename),
    html: sent.html.replaceAll("<!-- -->", ""),
  };
};

describe.concurrent("Perishable products", () => {
  test("are marked one by one or together, and marking again changes nothing", async () => {
    const shop = await openShop();
    const [dish, soup] = await Promise.all([
      shop.stockAt({ near: 1 }),
      shop.stockAt({ near: 1 }),
    ]);
    expect((await readProduct(dish.productId)).perishable).toBe(false);
    const marked = await mark(dish.productId, true);
    expect(marked.perishable).toBe(true);
    expect((await mark(dish.productId, true)).version).toBe(marked.version);

    const { version } = await readProduct(soup.productId);
    const { error } = await products.bulk.patch({
      products: [
        { id: dish.productId, version: marked.version, perishable: false },
        { id: soup.productId, version, perishable: true },
      ],
    });
    expect(error).toBeNull();
    expect((await readProduct(dish.productId)).perishable).toBe(false);
    const spoils = await readProduct(soup.productId);
    expect(spoils.perishable).toBe(true);
    const { version: current } = await readProduct(dish.productId);
    const { data: again } = await products.bulk.patch({
      products: [
        { id: dish.productId, version: current, perishable: true },
        {
          id: soup.productId,
          version: spoils.version,
          perishable: true,
          collections: {},
          translations: {
            update: [
              { locale: LOCALE, name: spoils.translations[LOCALE]?.name ?? "" },
            ],
          },
        },
      ],
    });
    expect(again?.products).toEqual([
      { id: dish.productId, version: current + 1 },
      { id: soup.productId, version: spoils.version },
    ]);
    expect((await readProduct(soup.productId)).version).toBe(spoils.version);
  });

  test("an order of dishes only offers no withdrawal, and one received is still recorded", async () => {
    const shop = await openPickup();
    const dish = await shop.stockAt({ near: 3 });
    await mark(dish.productId, true);
    const { data: cart } = await shop.customer.cart.patch(
      { items: { add: [{ variantId: dish.id, quantity: 1 }] } },
      { query: { locale: LOCALE } },
    );
    expect(cart?.lines).toMatchObject([{ perishable: true }]);
    const order = await shop.collectPaid([{ variantId: dish.id, quantity: 1 }]);
    expect(order.items).toMatchObject([{ perishable: true }]);

    const { files, html } = confirmationOf(order.id);
    expect(files).toEqual(["conditions-generales-de-vente.pdf"]);
    expect(html).toContain("que des produits périssables");
    expect(html).not.toContain("Vous changez d’avis");

    await mark(dish.productId, false);
    const { data: own } = await shop.customer.orders.get({ query: {} });
    expect(own).toMatchObject([
      { withdrawable: false, items: [{ perishable: true }] },
    ]);

    const { error } = await treaty(withdrawalRouter)
      .stores({ storeId: shop.store.id })
      .withdrawals.post(
        {
          name: "Camille Durand",
          email: order.customer.email ?? "",
          orderNumber: order.number,
        },
        { query: { locale: LOCALE } },
      );
    expect(error).toBeNull();
    const { data: after } = await orders({ id: order.id }).get();
    expect(after?.withdrawals).toHaveLength(1);
  });

  test("an order that also holds a jar can be withdrawn from, and names what cannot", async () => {
    const shop = await openPickup();
    const [dish, jar] = await Promise.all([
      shop.stockAt({ near: 3 }),
      shop.stockAt({ near: 3 }),
    ]);
    await mark(dish.productId, true);
    const order = await shop.collectPaid([
      { variantId: dish.id, quantity: 1 },
      { variantId: jar.id, quantity: 1 },
    ]);
    const { files, html } = confirmationOf(order.id);
    expect(files).toEqual([
      "conditions-generales-de-vente.pdf",
      "formulaire-de-retractation.pdf",
    ]);
    expect(html).toContain(
      `Pas de droit de rétractation pour les produits périssables : ${dish.productName} (`,
    );
    const { data: own } = await shop.customer.orders.get({ query: {} });
    expect(own).toMatchObject([{ withdrawable: true }]);
  });

  test("a pack has its own mark, whatever it holds", async () => {
    const shop = await openPickup();
    const dish = await shop.stockAt({ near: 3 });
    await mark(dish.productId, true);
    const pack = await postPack([
      { quantity: 1, options: [{ variantId: dish.id }] },
    ]);
    const line = async () => {
      const { data } = await shop.customer.cart.quote.post(
        { items: [{ variantId: pack.id, quantity: 1 }] },
        { query: { locale: LOCALE } },
      );
      expectDefined(data?.lines[0]);
      return data.lines[0];
    };
    const { perishable, productId } = await line();
    expect(perishable).toBe(false);
    await mark(productId, true);
    expect((await line()).perishable).toBe(true);
  });
});
