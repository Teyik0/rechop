import type { Body, Data, Problem, Tokens } from "@rechop/sdk/admin";
import { createRechopAdmin, messageOf, rechopSignIn } from "@rechop/sdk/admin";

declare const show: (...values: unknown[]) => void;
declare const kept: { state: string; verifier: string } | undefined;
declare const request: Request;
declare const tokens: Tokens;
declare const photo: File;
declare const categoryId: string;
declare const storeId: string;
declare const id: string;
declare const version: number;
declare const variantId: string;
declare const dal: string;
declare const curry: string;
declare const dessert: string;
declare const store: Data<"store">;
declare const oven: string;
declare const old: string;
declare const easter: string;
declare const week: Body<"locationUpdate">["hours"] extends infer Hours
  ? NonNullable<Hours> extends { week: infer Week }
    ? Week
    : never
  : never;

// #region sign-in
const signIn = rechopSignIn({
  clientId: process.env.RECHOP_CLIENT_ID ?? "",
  clientSecret: process.env.RECHOP_CLIENT_SECRET ?? "",
  redirectUri: "https://your-site/admin/callback",
  scopes: ["catalog:write", "gallery:write"],
});

// 1. GET /admin, nobody signed in
const { state, url, verifier } = await signIn.start();
// keep { state, verifier } in a sealed cookie for 10 minutes, then redirect to url

// 2. GET /admin/callback
const { data: signedIn, error: notSignedIn } = await signIn.finish({
  url: request.url,
  state: kept?.state,
  verifier: kept?.verifier,
});
// signedIn: { accessToken, refreshToken, expiresAt, scopes }

// 3. before a call, once tokens.expiresAt is near
const { data: next, error: ended } = await signIn.refresh(tokens.refreshToken);
// #endregion
show(state, url, verifier, signedIn, notSignedIn, next, ended);

// #region create
const admin = createRechopAdmin({ accessToken: tokens.accessToken });

const { data: dish, error } = await admin.products.create({
  categoryId,
  status: "DRAFT",
  taxRate: 1000, // 10 %
  translations: [
    {
      locale: "fr",
      name: "dal makhani",
      description: "Lentilles noires, beurre, crème.",
    },
  ],
  images: [{ position: 0, file: photo }], // a File, or { url }
  variants: [
    { attributeValueIds: [], prices: [{ storeId, amount: 1290 }], stock: null }, // 12,90 €
  ],
});
if (error) {
  show(messageOf(error, "fr"));
}
// #endregion

// #region update
if (dish) {
  // take a dish off sale, then put it back
  await admin.products.update(dish.id, dish.version, { status: "DRAFT" });
}

// a price
await admin.products.update(id, version, {
  variants: {
    update: [
      { id: variantId, prices: { update: [{ storeId, amount: 1390 }] } },
    ],
  },
});

// a menu: one dish among two, and a dessert
await admin.products.create({
  kind: "BUNDLE",
  status: "PUBLISHED",
  taxRate: null, // each dish keeps its own
  translations: [
    { locale: "fr", name: "menu midi", description: "Un plat et un dessert." },
  ],
  images: [{ position: 0, file: photo }],
  variants: [
    {
      names: [{ locale: "fr", name: "midi" }],
      prices: [{ storeId, amount: 1590 }],
      slots: [
        {
          quantity: 1,
          options: [
            { variantId: dal },
            { variantId: curry, surcharges: [{ storeId, amount: 200 }] },
          ],
        },
        { quantity: 1, options: [{ variantId: dessert }] },
      ],
    },
  ],
});

// the photos of a store, all in one change
await admin.stores.update(store.id, store.version, {
  gallery: {
    create: [
      {
        file: photo,
        position: 1,
        translations: [{ locale: "fr", caption: "La salle" }],
      },
    ],
    update: [{ id: oven, position: 0 }],
    delete: [old],
  },
});
// #endregion

// #region hours
const { data: places } = await admin.locations.list();
const [place] = places ?? [];
if (place) {
  // closed for two weeks in August, and the whole week again
  const { data: saved } = await admin.locations.update(
    place.id,
    place.version,
    {
      hours: { timeZone: "Europe/Paris", week }, // every day, [] for a closed one
      exceptions: {
        create: [
          {
            startsOn: "2027-08-02",
            endsOn: "2027-08-15", // included
            label: "Congés d’été", // shown to customers
            ranges: [], // closed; [{ opens: "10:00", closes: "13:00" }] opens then
          },
        ],
        update: [{ id: easter, endsOn: "2027-03-29" }],
        delete: [old],
      },
    },
  );
  // orders already paid, to collect at a time the place is now closed
  show(saved?.missedPickups); // [{ orderId, number, pickupAt, timeZone }]
}
// #endregion

// #region problem
const refused: Problem<"productUpdate"> | null = null;
if (refused) {
  show(messageOf(refused, "fr"));
}
// #endregion

// #region reads
await admin.products.list({ locale: "fr", take: 50 });
await admin.products.count();
await admin.products.facets({ locale: "fr" });
await admin.products.components({ q: "dal" });
await admin.products.get(id, { locale: "fr" });
await admin.products.bySlug("dal-makhani", { locale: "fr" });
await admin.products.picks(id, "option-id", { locale: "fr" });
await admin.products.updateMany({ products: [] });
await admin.products.delete(id);
await admin.categories.list({ locale: "fr" });
await admin.categories.count();
await admin.categories.get(categoryId);
await admin.categories.create({
  translations: [{ locale: "fr", name: "plats" }],
});
await admin.categories.update(categoryId, version, { defaultTaxRate: 1000 });
await admin.categories.delete(categoryId);
await admin.collections.list();
await admin.collections.get(id);
await admin.locales.list();
await admin.inventories.list();
await admin.inventories.facets();
await admin.inventories.get(id);
await admin.inventories.levels(id);
await admin.inventories.products(id);
await admin.inventories.assembly(variantId);
await admin.stores.list();
await admin.stores.get(storeId);
await admin.locations.get(id);
// #endregion
