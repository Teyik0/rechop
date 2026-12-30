import { expect } from "bun:test";

import { treaty } from "@elysia/eden";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { locationRouter } from "@rechop/server/modules/locations";
import { ordersRouter } from "@rechop/server/modules/orders";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";

import { priced, spiceWorldStoreId, testDb } from "../setup";
import {
  createSessionCookie,
  createTestVariant,
  delivery,
  expectDefined,
  file,
  FR_SHIPPING,
  LOCALE,
  named,
  payOrder,
  randomLowerString,
  translated,
} from "./helper";
import { hours, pickup, place as address } from "./pickup-place";
import { createShopper } from "./shoppers";
import { serveDomains } from "./stores";

const member = { headers: { cookie: await createSessionCookie(testDb) } };
export const { inventories } = treaty(inventoryRouter, member);
export const { locations } = treaty(locationRouter, member);
export const { orders } = treaty(ordersRouter, member);
export const { products } = treaty(productsRouter, member);
export const { stores } = treaty(storeRouter, member);

const { data: startLocations } = await locations.get();
const [main] = startLocations ?? [];
expectDefined(main);

export const newLocation = async (name: string) => {
  const { data } = await locations.post({
    name: `${name} ${randomLowerString(10)}`,
  });
  expectDefined(data);
  return data;
};

export const send = async (
  { inventoryId }: { inventoryId: string },
  to: { id: string },
  quantity: number,
) => {
  const { error } = await inventories({ id: inventoryId }).transfers.post({
    from: main.id,
    to: to.id,
    quantity,
  });
  expect(error).toBeNull();
};

export const openShop = async () => {
  const [near, far] = await Promise.all([
    newLocation("Proche"),
    newLocation("Loin"),
  ]);
  const handle = `shop-${randomLowerString(10)}`;
  const { data: store } = await stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    shipping: FR_SHIPPING,
    prices: { shareWith: spiceWorldStoreId },
    locations: [near.id, far.id],
  });
  expectDefined(store);
  await serveDomains(testDb, store.id, { add: [`${handle}.example.com`] });
  const shopper = await createShopper(testDb);
  const customer = await shopper.shopAt(
    originOf(`${handle}.example.com`),
    store.id,
  );
  const place = async (
    items: { quantity: number; variantId: string }[],
    paid = true,
  ) => {
    const { data, error } = await customer.order({
      items,
      delivery,
      locale: LOCALE,
    });
    expect(error).toBeNull();
    expectDefined(data);
    if (paid) {
      await payOrder(data.order);
    }
    const { data: order } = await orders({ id: data.order.id }).get();
    expectDefined(order);
    return order;
  };
  const stockAt = async (
    quantities: { far?: number; near?: number },
    price = 500,
  ) => {
    const variant = await createTestVariant(testDb, { price, stock: 10 });
    if (quantities.near) {
      await send(variant, near, quantities.near);
    }
    if (quantities.far) {
      await send(variant, far, quantities.far);
    }
    return variant;
  };
  return { customer, far, near, place, stockAt, store };
};

export const levelsOf = async (inventoryId: string) => {
  const { data } = await inventories({ id: inventoryId }).levels.get();
  return Object.fromEntries(
    (data ?? []).map(({ locationId, onHand, reserved }) => [
      locationId,
      { onHand, reserved },
    ]),
  );
};

export type Order = Awaited<
  ReturnType<Awaited<ReturnType<typeof openShop>>["place"]>
>;

export const parcelAt = (order: Order | null, location: { id: string }) => {
  const parcel = order?.fulfillments.find(
    (one) => one.location?.id === location.id,
  );
  expectDefined(parcel);
  return parcel;
};

export const advance = (
  { id }: { id: string },
  fulfillmentId: string,
  body: OrderModel.fulfillmentStep,
) => orders({ id }).fulfillments({ fulfillmentId }).patch(body);

export const SHIPPED = { status: "SHIPPED", trackingNumber: "6A123" } as const;

export const splitOrder = async () => {
  const shop = await openShop();
  const [pepper, salt] = await Promise.all([
    shop.stockAt({ near: 3 }),
    shop.stockAt({ far: 3 }),
  ]);
  const order = await shop.place([
    { variantId: pepper.id, quantity: 2 },
    { variantId: salt.id, quantity: 1 },
  ]);
  return {
    ...shop,
    order,
    pepper,
    salt,
    nearParcel: parcelAt(order, shop.near),
    farParcel: parcelAt(order, shop.far),
  };
};

export const postPack = async (
  slots: ProductModel.bundleVariantCreate["slots"],
) => {
  const { data: pack, error } = await products.post({
    kind: "BUNDLE",
    translations: translated(`coffret ${randomLowerString(8)}`),
    status: "PUBLISHED",
    images: [
      { position: 0, file: file(`${import.meta.dir}/../public/cumin.webp`) },
    ],
    variants: [{ prices: priced(900), names: named("duo"), slots }],
  });
  expect(error).toBeNull();
  const variant = pack?.variants[0];
  expectDefined(variant);
  return variant;
};

export const readLocation = async (id: string) => {
  const { data } = await locations({ locationId: id }).get();
  expectDefined(data);
  return data;
};

export const edit = async (
  id: string,
  body: Parameters<ReturnType<typeof locations>["patch"]>[0],
) => {
  const { version } = await readLocation(id);
  return await locations({ locationId: id }).patch(body, {
    headers: { "x-version": version },
  });
};

type Shop = Awaited<ReturnType<typeof openShop>>;

export const pickupAt = async (
  customer: Pick<Shop["customer"], "cart">,
  { id }: { id: string },
  items: { quantity: number; variantId: string }[],
) => {
  const { data } = await customer.cart.quote.post(
    { items },
    { query: { locale: LOCALE } },
  );
  const place = data?.pickupLocations.find((one) => one.id === id);
  return {
    method: "PICKUP" as const,
    locationId: id,
    at: place?.times.at(-1) ?? new Date(),
  };
};

export const openPickup = async (places: ("far" | "near")[] = ["near"]) => {
  const shop = await openShop();
  for (const which of places) {
    // biome-ignore lint/performance/noAwaitInLoops: both locations share the lock of their store
    const { error } = await edit(shop[which].id, {
      address,
      hours,
      pickup,
    });
    expect(error).toBeNull();
  }
  const collect = async (
    items: { quantity: number; variantId: string }[],
    at: { id: string } = shop.near,
  ) => {
    const { data, error } = await shop.customer.order({
      items,
      delivery: await pickupAt(shop.customer, at, items),
    });
    expect(error).toBeNull();
    expectDefined(data);
    return data.order;
  };
  const collectPaid = async (...order: Parameters<typeof collect>) => {
    const { id } = await collect(...order);
    const { data: unpaid } = await orders({ id }).get();
    expectDefined(unpaid);
    await payOrder(unpaid);
    const { data: paid } = await orders({ id }).get();
    expectDefined(paid);
    return paid;
  };
  return { ...shop, collect, collectPaid };
};
