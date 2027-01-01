# Back-office

`@rechop/sdk/admin` lets the back-office of your own site write in Rechop in the name of a member of the merchant's team: dishes, menus, prices, stock, the photos of a store and the opening hours of a location. It runs **on your server only** (Node 20 or later, Bun, or any runtime with `fetch` and `crypto`): it holds a client secret and the tokens of a person, so both of its functions throw in a browser. Its code is in neither `@rechop/sdk` nor `@rechop/sdk/react`.

> **Preview.** Its routes may change from one minor version to the next (from 0.9 to 0.10): pin the exact version of `@rechop/sdk`, without `^` or `~`, and read the [release notes](https://github.com/Teyik0/rechop/releases?q=sdk-v) before you upgrade.

## Connect the site

An owner opens **Settings › Team** on the dashboard and connects the site: its name, its return address (`https://your-site/admin/callback`, on a domain proven for a store, or `http://localhost`) and what it may do. The client secret is shown once: keep it, and a random 32-byte key to seal your cookies, in the environment of your server.

| Scope           | Opens                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalog:read`  | reading products, categories, collections and stock                                                                                                             |
| `catalog:write` | the same, and changing products and categories, **with their prices and their stock**                                                                           |
| `gallery:write` | the photos of the stores, and nothing else of a store                                                                                                           |
| `hours:write`   | changing the opening hours and the exceptions of the locations, nothing else of them; reading them with their name, address, pickup, stores and `missedPickups` |

Rechop has no scope that changes a dish without its stock: `inventories` in the body of a product moves the real quantities.

What a site may do is fixed when it is connected. To give it one more scope, the owner deletes it, connects it again with every box it needs, and you replace its client id and secret; each member then signs in again and agrees to the new access. A site connected before a scope existed never gets it by itself.

## Sign a member in

<!-- snippet: admin.ts#sign-in -->

```ts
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
```

`finish` checks the `state` itself: a return this browser did not start is `SIGN_IN_EXPIRED`. The code uses PKCE, and the secret leaves your server for Rechop alone.

Keep the tokens in **a sealed cookie**: encrypted by your server (AES-256-GCM), `HttpOnly`, `Secure`, `SameSite=Lax`, limited to the path of the back-office. Never in `localStorage`, in a page, in a URL or in a log. Send the new cookie whatever the page answers, even when it fails: the refresh token it replaces is dead. Check the `Origin` of every request that writes. [`back-office.ts`](https://github.com/Teyik0/rechop/blob/main/packages/sdk/consumer/back-office.ts) is a whole one to copy: the sign-in, the cookie, the refresh and the sign-out, in one file with no dependency.

## Which answer signs the member out

| Answer                                                                  | What it means                                                                 | What to do                                                                                    |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `401`, from any call                                                    | the access was withdrawn, or the member left the team                         | send them to `start()`; an access token past its hour answers the same, so refresh it in time |
| `SIGN_IN_ENDED`, from `refresh`                                         | the same, 30 days without a visit, or an old refresh token sent again (below) | send them to `start()`                                                                        |
| `403` `INSUFFICIENT_SCOPE`                                              | the site was not given this scope                                             | say it: neither a refresh nor a new sign-in changes it                                        |
| `TWO_FACTOR_SETUP_REQUIRED`, from a call (`403`), `refresh` or `finish` | the member turned two-factor off                                              | say it: a new sign-in is refused the same way until it is on                                  |
| `503`, `NETWORK_ERROR`, `TOO_MANY_REQUESTS`, `UNEXPECTED_ANSWER`        | Rechop could not answer (`SITE_SIGN_IN_UNAVAILABLE` included)                 | **keep the session**, try again later                                                         |
| `SITE_NOT_ACCEPTED`                                                     | the client id, secret, return address or scopes are wrong                     | fix the site, not the member                                                                  |

An access token lasts an hour. A refresh token lasts 30 days and changes at each use: always store the new one. Two requests that refresh at the same time (two tabs, a page and its images) are expected: the same refresh token sent again within 30 seconds gives the same tokens, and when both arrive at the very same instant Rechop refuses one, which `refresh` sends again by itself for a second. So a member is signed out only on `SIGN_IN_ENDED`, and each answer may set its own cookie.

A refresh token sent again after those 30 seconds looks stolen: Rechop then ends **every** session of this member on this site, their other devices included. It happens when an answer that carried the new cookie never reached the browser, so refresh only when the access token is about to end, never at each page.

Signing out removes the cookie of this browser and nothing at Rechop: while the member stays signed in to Rechop there, the next `start()` signs them back in without asking. On a shared device, they sign out of Rechop too. To close an access at once, everywhere, the member removes the site on their Rechop account, or an owner disconnects it in Settings › Team.

## Change the catalog

<!-- snippet: admin.ts#create -->

```ts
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
```

One method per route of the dashboard, with the body and the answer of that route:

- `products.{list, count, facets, components, get, bySlug, picks, create, update, updateMany, delete}`
- `categories.{list, count, get, create, update, delete}`, `collections.{list, get}`, `locales.list`
- `inventories.{list, facets, get, levels, products, assembly}`, to read the stock
- `stores.{list, get, update}`, where `update` takes `gallery` alone
- `locations.{list, get, update}`, where `update` takes `hours` and `exceptions` alone

`createRechopAdmin` takes the member's `accessToken`, and also `apiUrl` (`ADMIN_API_URL`, the dashboard's API, by default) and your own `fetch`.

A change names the version it was read at, and only what changes:

<!-- snippet: admin.ts#update -->

```ts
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
```

## Change the opening hours

<!-- snippet: admin.ts#hours -->

```ts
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
```

- Show `missedPickups` after each change: nobody moves these orders nor tells their customers. Open at their time, call the customers, or refund them on the dashboard.
- `hours` replaces the whole week: send back the days you leave alone. A place without hours starts to show on the sites of its stores once it has some.
- `hours: null`, which hides a place and deletes its exceptions, is refused (`INSUFFICIENT_SCOPE`), and so is any other field, even beside `hours`: they stay on the dashboard.
- `EXCEPTIONS_OVERLAP`, `EXCEPTION_DATES`, `EXCEPTION_LIMIT` and `HOURS_MISSING` are codes of `error`; `EXCEPTION_PAST` and `EXCEPTION_NOT_FOUND` come in `error.details.problems` of a `PATCH_REJECTED`.

## In every change

- Amounts are in cents, VAT included; `taxRate` is in hundredths of a percent (`1000` is 10 %).
- `products.list`, `get`, `bySlug`, `picks`, `facets` and `categories.list` need a `locale`.
- The names of the catalog are stored in lowercase: put the capital in your page.
- `409` `VERSION_CONFLICT`: someone changed it meanwhile. Read it again and show it to the member: sending your change again with the new version would erase theirs.
- `PATCH_REJECTED` lists everything the change named that is gone, and saves nothing: show `messageOf` of each of `error.details.problems`.
- Nothing is ever sent again by itself: after a `NETWORK_ERROR` on a write, read before you retry, since it may have been saved.

`error` is typed for each method (`Problem<"productUpdate">`), and `messageOf(error, "fr")` gives a sentence for each code, listed in [Error codes](errors.md#back-office). `Body<"productCreate">` and `Data<"product">` type your forms.

<!-- snippet: admin.ts#problem -->

```ts
const refused: Problem<"productUpdate"> | null = null;
if (refused) {
  show(messageOf(refused, "fr"));
}
```

## Every method

<!-- snippet: admin.ts#reads -->

```ts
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
```
