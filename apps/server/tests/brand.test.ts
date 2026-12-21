import { afterAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { env } from "@rechop/server/lib/env";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { storeRouter } from "@rechop/server/modules/stores";
import { auth, authHandler } from "@rechop/server/plugins/auth.plugin";

import { testDb } from "./setup";
import { lastEmailTo, sentEmails } from "./utils/auth-services";
import {
  createSessionCookie,
  createShop,
  expectDefined,
  LOCALE,
  mockStripe,
  payOrder,
  randomLowerString,
  shippingAddress,
  verifyEmail,
} from "./utils/helper";
import { openShop } from "./utils/parcels";
import { serveDomains } from "./utils/stores";

const stripe = await mockStripe();
afterAll(() => stripe.restore());

const password = "a-long-unique-test-passphrase";
const OTP = /\b\d{6}\b/u;
const PLATFORM = '"Rechop" <noreply@rechop.app>';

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

describe.concurrent("store brand", () => {
  test("signs a sign-in link with the store of the site it was asked on, in the reader's language", async () => {
    const [shop, email] = await Promise.all([servedShop(), customer()]);
    const signIn = async (headers: Record<string, string>) => {
      const response = await callAuth("/sign-in/magic-link", {
        body: { email },
        headers,
      });
      expect(response.status).toBe(200);
      return lastEmailTo(email);
    };

    expect(
      await signIn(on(shop.origin, "fr-FR,fr;q=0.9,en;q=0.8")),
    ).toMatchObject({
      from: `"${shop.name}" <noreply@rechop.app>`,
      subject: `${shop.name} - Votre lien de connexion`,
      html: expect.stringContaining(
        `${shop.origin}/api/auth/magic-link/verify`,
      ),
    });
    expect(await signIn(on(shop.origin, "en-GB,fr;q=0.5"))).toMatchObject({
      from: `"${shop.name}" <noreply@rechop.app>`,
      subject: `${shop.name} - Your sign-in link`,
    });
    expect(
      await signIn({
        origin: "http://localhost:5174",
        "accept-language": "fr",
      }),
    ).toMatchObject({
      from: PLATFORM,
      subject: "Rechop - Votre lien de connexion",
    });
    expect(await signIn(on("https://evil.example", "fr"))).toMatchObject({
      from: PLATFORM,
      subject: "Rechop - Votre lien de connexion",
    });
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
    const [{ origin }, email] = await Promise.all([served(store), customer()]);
    await callAuth("/sign-in/magic-link", {
      body: { email },
      headers: on(origin, "en"),
    });
    const shown = "rechop Bcc: x a@evil.example via Rechop";
    expect(lastEmailTo(email)).toMatchObject({
      from: `"${shown}" <noreply@rechop.app>`,
      subject: `${shown} - Your sign-in link`,
    });
  });

  test("sends a one-time code in the store's name", async () => {
    const [shop, email] = await Promise.all([servedShop(), customer()]);
    const response = await callAuth("/email-otp/send-verification-otp", {
      body: { email, type: "sign-in" },
      headers: on(shop.origin, "en"),
    });
    expect(response.status).toBe(200);
    const sent = lastEmailTo(email);
    const code = sent?.subject.match(OTP)?.[0];
    expectDefined(code);
    expect(sent).toMatchObject({
      from: `"${shop.name}" <noreply@rechop.app>`,
      subject: `${shop.name} - Your code: ${code}`,
      html: expect.stringContaining(`The ${shop.name} team`),
    });
  });

  test("names a passkey after the store it is made on, each request its own", async () => {
    const [first, second, email] = await Promise.all([
      servedShop(),
      servedShop(),
      customer(),
    ]);
    const { headers } = await auth.api.signInEmail({
      body: { email, password },
      returnHeaders: true,
    });
    const cookie = headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const optionsOn = async (origin?: string) => {
      const response = await callAuth("/passkey/generate-register-options", {
        headers: { cookie, ...(origin && on(origin)) },
      });
      expect(response.status).toBe(200);
      const { rp } = (await response.json()) as {
        rp: { id: string; name: string };
      };
      expect(rp.id).toBe(new URL(origin ?? env.BETTER_AUTH_URL).hostname);
      return rp.name;
    };

    const names = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        optionsOn([first.origin, second.origin, undefined][index % 3]),
      ),
    );
    expect(names).toEqual([
      first.name,
      second.name,
      "Rechop",
      first.name,
      second.name,
      "Rechop",
    ]);
  });

  test("confirms a paid order once, in its store's name and language", async () => {
    const shop = await openShop();
    const pepper = await shop.stockAt({ near: 3 }, 450);
    const order = await shop.place([{ variantId: pepper.id, quantity: 2 }]);
    await payOrder(order);
    const email = order.customer.email as string;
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
      shippingAddress.line1,
      "France",
      `équipe ${shop.store.name}`,
    ]) {
      expect(sent?.html).toContain(text);
    }
  });
});
