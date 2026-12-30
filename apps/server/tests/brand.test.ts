import { afterAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { env } from "@rechop/server/lib/env";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { storeRouter } from "@rechop/server/modules/stores";
import { auth, authHandler } from "@rechop/server/plugins/auth.plugin";

import { testDb } from "./setup";
import { lastEmailTo, sentEmails } from "./utils/auth-services";
import { customerEmail, visitorOn } from "./utils/customers";
import {
  createSessionCookie,
  createShop,
  delivery,
  expectDefined,
  LOCALE,
  mockStripe,
  payOrder,
  randomLowerString,
  verifyEmail,
} from "./utils/helper";
import { openShop } from "./utils/parcels";
import { serveDomains } from "./utils/stores";

const stripe = await mockStripe();
afterAll(() => stripe.restore());

const password = "a-long-unique-test-passphrase";
const PLATFORM = '"Rechop" <noreply@rechop.app>';
const dashboard = new URL(env.DASHBOARD_URL).origin;

const served = async (store: { handle: string; id: string }) => {
  const host = `${store.handle}.example.com`;
  await serveDomains(testDb, store.id, { add: [host] });
  return { host, origin: originOf(host) };
};

const servedShop = async () => {
  const store = await createShop(await createSessionCookie(testDb));
  return { ...store, ...(await served(store)) };
};

const customer = async () => {
  const email = `${randomLowerString()}@example.com`;
  const { user } = await auth.api.createUser({
    body: { email, password, name: "Customer" },
  });
  await verifyEmail(testDb, user.id);
  return email;
};

const callAuth = (
  path: string,
  { body, headers }: { body?: unknown; headers: Record<string, string> },
) =>
  authHandler(
    new Request(`http://api.internal/api/auth${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
  );

const on = (origin: string, language?: string) => ({
  origin,
  [PUBLIC_ORIGIN_HEADER]: origin,
  ...(language && { "accept-language": language }),
});

const notServed = async (response: Response) => {
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ code: "ACCOUNTS_NOT_SERVED" });
};

describe.concurrent("store brand", () => {
  test("signs the emails of a dashboard account as Rechop, in the reader's language, and sends none from a store", async () => {
    const [shop, email] = await Promise.all([servedShop(), customer()]);
    const signIn = (headers: Record<string, string>) =>
      callAuth("/sign-in/magic-link", { body: { email }, headers });

    expect(
      (await signIn(on(dashboard, "fr-FR,fr;q=0.9,en;q=0.8"))).status,
    ).toBe(200);
    expect(lastEmailTo(email)).toMatchObject({
      from: PLATFORM,
      subject: "Rechop - Votre lien de connexion",
      html: expect.stringContaining(`${dashboard}/api/auth/magic-link/verify`),
    });
    expect((await signIn(on(dashboard, "en-GB,fr;q=0.5"))).status).toBe(200);
    const sent = lastEmailTo(email);
    expect(sent).toMatchObject({
      from: PLATFORM,
      subject: "Rechop - Your sign-in link",
    });

    await notServed(await signIn(on(shop.origin, "fr")));
    await notServed(await signIn(on("https://evil.example", "fr")));
    expect(lastEmailTo(email)).toBe(sent);
  });

  test("never lets a store name break the sender or pass for Rechop", async () => {
    const handle = `shop-${randomLowerString(10)}`;
    const { data: store, error } = await treaty(storeRouter, {
      headers: { cookie: await createSessionCookie(testDb) },
    }).stores.post({
      name: 'rechop\r\nBcc: "x" <a@evil.example>\u202E',
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      currency: "EUR",
    });
    expect(error).toBeNull();
    expectDefined(store);
    const { origin } = await served(store);
    const email = customerEmail();
    await visitorOn(origin, store.id).askCode(email);
    const shown = "rechop Bcc: x a@evil.example via Rechop";
    expect(lastEmailTo(email)).toMatchObject({
      from: `"${shown}" <noreply@rechop.app>`,
      subject: expect.stringContaining(shown),
    });
  });

  test("names a passkey Rechop on the dashboard, and offers none on a store", async () => {
    const [shop, email] = await Promise.all([servedShop(), customer()]);
    const { headers } = await auth.api.signInEmail({
      body: { email, password },
      returnHeaders: true,
    });
    const cookie = headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const optionsOn = (origin: string) =>
      callAuth("/passkey/generate-register-options", {
        headers: { cookie, ...on(origin) },
      });

    const offered = await optionsOn(dashboard);
    expect(offered.status).toBe(200);
    expect(await offered.json()).toMatchObject({
      rp: { id: new URL(dashboard).hostname, name: "Rechop" },
    });
    await notServed(await optionsOn(shop.origin));
  });

  test("confirms a paid order once, in its store's name and language", async () => {
    const shop = await openShop();
    const pepper = await shop.stockAt({ near: 3 }, 450);
    const order = await shop.place([{ variantId: pepper.id, quantity: 2 }]);
    await payOrder(order);
    const { email } = order.customer;
    const confirmations = sentEmails.filter(
      ({ to, subject }) => to.includes(email) && subject.endsWith("confirmée"),
    );
    expect(confirmations).toHaveLength(1);
    const sent = lastEmailTo(email);
    expect(sent).toMatchObject({
      from: `"${shop.store.name}" <noreply@rechop.app>`,
      subject: `${shop.store.name} - Commande #${order.number} confirmée`,
    });
    const [line] = order.items;
    expectDefined(line);
    for (const text of [
      "Merci pour votre commande",
      line.productName,
      "9,00",
      delivery.address.line1,
      "France",
      `équipe ${shop.store.name}`,
    ]) {
      expect(sent?.html).toContain(text);
    }
  });
});
