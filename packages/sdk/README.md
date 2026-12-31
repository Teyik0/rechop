# @rechop/sdk

Sell from your own website with [Rechop](https://rechop.app): your catalog, a cart kept in the visitor's browser, prices and delivery from the server, and the order up to Stripe's payment page. No visual components: you keep your design.

```sh
npm install @rechop/sdk
```

It has no dependency. React (18 or later) is only needed for `@rechop/sdk/react`.

## The store

```ts
import { createRechop, messageOf } from "@rechop/sdk";

const rechop = createRechop({ storeId: "your-store-id" });

const { data: products, error } = await rechop.products.list({
  locale: "fr",
  take: 12,
});
if (error) {
  console.error(messageOf(error, "fr"));
}
```

Every call answers `{ data, error }` and never throws. `error` is the refusal itself: `error.status`, `error.code` (`PRICE_CHANGED`, `TERMS_CHANGED`…), and its own fields, such as `error.times` for a pickup time that is gone. `messageOf(error, locale)` gives one sentence in French or English for each code; pass your own sentences as a third argument. A network failure answers `NETWORK_ERROR`, never an exception.

The store calls: `store()`, `locations()`, `gallery()`, `legal()`, `products.{list, count, get, bySlug, picks}`, `categories.{list, count, get}`, `quote()`, `checkout()`, `settle()`, `withdraw()`. Their types come from the server: an editor shows each field.

## The cart

```ts
rechop.cart.add({ variantId, quantity: 1 }); // "added", "full", or "unsaved" outside a browser
rechop.cart.setQuantity(item, 3);
rechop.cart.setCode("WELCOME10");
const { data: quote, removed } = await rechop.cart.quote({ locale: "fr" });
```

The cart lives in the visitor's `localStorage`, one per store, shared by their tabs. On a server it is always empty and nothing is saved, so two visitors' carts never mix. `quote()` asks the server for the prices and drops the lines no longer sold (`removed`). Each line of the quote gives back the `item` it prices, or `null` for a gift: change that one, `rechop.cart.setQuantity(line.item, 0)`, since the line itself leaves out a choice its pack no longer offers.

`withItem(cart, item)` gives the cart an `add` would make, without saving it: price it with `rechop.quote()` before adding. A code typed too many times from one network in a minute is refused (`DISCOUNT_ATTEMPTS_EXCEEDED`): the price is then given without the code, with the refusal beside it, and an order sent meanwhile leaves the code out, as priced. `rechop.cart.quote(query, { withoutCode: true })` prices the saved cart that way.

## The order

```ts
import { createCheckout } from "@rechop/sdk";

const { data: store } = await rechop.store();
const { data: legal } = await rechop.legal({ locale: "fr" });
if (!(store && legal)) throw new Error("The store did not answer");
const checkout = createCheckout(rechop, {
  locale: "fr",
  store,
  termsId: legal.terms?.id ?? null,
  pages: { thanks: "/thanks", cart: "/cart", withdrawal: "/withdrawal" },
});
checkout.start();
checkout.subscribe(() => render(checkout.get()));

checkout.ship("FR"); // or checkout.collect() and checkout.pickTime(time)
checkout.accept(true);
await checkout.price();
await checkout.order({
  email,
  name,
  address: { name, line1, postalCode, city },
});
```

`checkout.get()` says what to show: the quote, `ready` for the pay button, `refusal.message`, `confirming` when the address should be sent as typed. `order()` sends the order and goes to Stripe; a call while the price is being asked again or while the visitor is leaving does nothing, so a second click never orders twice. When the server refuses, the SDK follows it: a new price is shown before the visitor pays again, new terms uncheck the box, a pickup time that is gone is cleared for the visitor to choose another, an address Google doubts is sent as typed at the second click, and an order paid elsewhere is not replaced. Nothing is sent again without a click.

Pass `country` to `createCheckout` to price the first quote there. A store that ships nothing for this cart opens on its pickup place. When the price of a new delivery fails, the checkout goes back to the one already priced and keeps the refusal, which goes as soon as the visitor changes their choice. A cart emptied in another tab is refused as `CART_EMPTY`, and nothing is sent.

On the thanks page, settle the order and empty the cart once it is paid:

```ts
const sessionId = new URL(location.href).searchParams.get("session_id");
if (sessionId) {
  const { data } = await rechop.settle({ sessionId });
  if (data) rechop.cart.close(data);
}
```

## The customer account

A customer has an account at your store: it is theirs at this merchant only, and opens nothing elsewhere. They sign in with a password, with Google or with a 6-digit code sent by email, and a code is also how they sign up. The accounts are a preview: `account` and its routes may change from one minor version to the next, so pin the exact version of `@rechop/sdk` while your site uses them.

```ts
// sign up, or choose a new password: one email, one code
await rechop.account.sendCode(email, "password");
await rechop.account.signUp({ email, code, password, name }); // or resetPassword({ email, code, password })

// sign in
await rechop.account.signIn({ email, password });
await rechop.account.sendCode(email); // then:
await rechop.account.signIn({ email, code });
await rechop.account.signInWithGoogle({ locale: "fr" }); // leaves the page for Google

rechop.account.start(); // once per page: reads the session kept by the browser
rechop.account.subscribe(() => render(rechop.account.get().customer));

const { data: orders } = await rechop.account.orders();
await rechop.account.update({ name });
await rechop.account.signOut();
```

`account.get().customer` is `undefined` until the session was read, `null` when nobody is signed in. It stays `undefined` when the read failed (offline, for example): call `account.refresh()` again, and until then `checkout.order` orders nothing rather than ordering as a guest. A sign-in answered after `signOut()` was called opens nothing, so read who is signed in from `account.get()`, not from the answer of `signIn`. When another tab signs in to another account, `customer` is `undefined` again until that account was read, and an order confirmed meanwhile is refused (`ACCOUNT_CHANGED`) rather than placed for the other account: the customer checks it and confirms again. An order leaves with the session it was confirmed with, whatever another tab does while it is sent, and a guest's order carries none. A sign-out in another tab signs this page out too once it had seen that session, and a sign-in answered after it opens nothing either. `signOut()` forgets the session on the device even when the server could not be reached: that session then ends by itself after 30 days without a visit, or when the customer closes it from `account.sessions()` or chooses a new password. The digits are the only thing the customer types: the SDK keeps the id of each code in the tab, and a code only does what its email says (`signIn`, `password` or `deletion`). Every refusal has its sentence in `messageOf`: `INVALID_CREDENTIALS`, `CODE_INVALID`, `PASSWORD_COMPROMISED`, `CODE_LIMIT_REACHED` and `SIGN_IN_LIMIT_REACHED` (both with `error.resetAt`).

The session is a token kept in `localStorage`, sent as `Authorization: Bearer`, never a cookie: it works on any domain, and a browser can use it only from the site it was opened on. Like any bearer token, whoever holds it can use it for that store outside a browser until it ends, so never put it in a URL or a log. It lasts 30 days without a visit, 180 at most. Pass `session: "memory"` to `createRechop` to forget it when the page is left, or your own `{ get, set }`, whose `get` answers at once what `set` last wrote and which keeps the token from one page to the next (one that does not is `session: "memory"`). Signing in and asking for a code must come from the browser, on a page of a site linked to the store in the dashboard, or on `http://localhost`: a call without the `Origin` of such a site is refused (`ORIGIN_NOT_ALLOWED`), so call them from the page, not from your backend.

The token goes only with the calls that read the account: `account.*`, `quote` and `checkout`. The catalog (`products`, `categories`, `store`, `legal`...) never carries it, so it stays cacheable. A session that ended (`SESSION_REQUIRED`) is forgotten at once, and the cart is then priced again without it. `watchQuote`, `useQuote` and the checkout price the cart again whenever the customer signs in or out. Signing out in one tab signs out the others at their next call.

Once signed in, the cart is priced as the account's order (what this customer alone is offered, their own unpaid order counted as free) and `checkout.order({ address })` orders with the account: no email to type, and `name` only while the account has none. An order left unpaid as a guest is not replaced by one placed after signing in: its stock stays held until it expires (`order.expiresAt`). `account.sessions()` lists the devices signed in, each with `via`, how it signed in (`code`, `password` or `google`), and `account.revokeSession(id)` signs one out: the answer says `current: true` when it was this one, and the page is then signed out at once, like `signOut()`; `account.export()` gives everything the store holds on the customer; `account.sendCode(email, "deletion")` then `account.delete(code)` deletes the account, whose paid orders the merchant keeps. `account.addresses.suggest()` and `.read()` complete an address while a signed-in customer types it.

### Google

`account.signInWithGoogle()` sends the customer to Google, which always asks which account to use, then back to **the home page of your site** (`https://your-site/`), never to another address: run `account.start()` there (or `useAccount`), as on every page. The SDK then ends the sign-in and returns the customer to the page they left, signed in. Nothing is to declare at Google and no secret is involved: Google names Rechop on its screen, and the session is the same token as with a password.

```ts
const { error } = await rechop.account.signInWithGoogle({ locale });
// error: GOOGLE_UNAVAILABLE (hide the button), GOOGLE_LIMIT_REACHED, ORIGIN_NOT_ALLOWED

const { customer, googleError } = rechop.account.get(); // back on the page left
if (googleError && "email" in googleError) {
  // EMAIL_CODE_REQUIRED: show the code field for googleError.email, then
  await rechop.account.signIn({ email: googleError.email, code });
}
```

`googleError` is what a sign-in that came back from Google was refused for, to show with `messageOf`: `GOOGLE_SIGN_IN_CANCELLED` (the customer gave up at Google), `GOOGLE_EMAIL_UNVERIFIED`, `GOOGLE_UNAVAILABLE`, `SIGN_IN_EXPIRED` (start again) and `EMAIL_CODE_REQUIRED`. That last one is not a failure: Google proves a mailbox by itself only for the addresses it runs (`@gmail.com` and Google Workspace). For any other address, the first sign-in with Google at your store emails a code to it, once: `signIn({ email, code })` with that code signs the customer in and links Google, and Google alone is enough from then on. A sign-in with Google joins the account that already has this email, with its orders and its password. `customer.google` says whether Google is linked, the customer gets an email each time it is, and `account.unlinkGoogle()` removes the link: it signs out the other devices that came in with Google, and the code by email always remains. Choosing a new password (`resetPassword`) removes the link too, with every other session: it is what a customer does when someone else got into their account, so nothing that person linked may still open it. A customer who uses Google signs in with it again, and is linked again.

The sign-in needs the tab to keep a secret while the customer is at Google (`sessionStorage`): a return that this tab did not start is ignored, and its code is removed from the address bar. Where the browser keeps nothing, `signInWithGoogle()` answers `GOOGLE_UNAVAILABLE` without leaving the page. With `session: "memory"`, or when the browser refuses `localStorage`, the customer stays on the home page, signed in until they leave it: a session kept in memory would not survive the way back. A page left for another part of the home page (`/#menu`, or a router that lives in the hash) gets its hash back and its answer in place. Offer the code by email beside Google, since Google can be unavailable (on a preview of Rechop, for example): `googleSignIn` of `rechop.store()` says whether to show its button.

## What the pages show

The rules the server follows, shipped as they are, so a page reads the store the way it does:

```ts
import {
  hasPostalCode,
  INLINE_PICKS,
  legalBlocks,
  localNow,
  openState,
  postalCodePattern,
  SKIP_MAX,
  TAKE_MAX,
  WEEKDAYS,
  weekLines,
} from "@rechop/sdk";

const { data: places } = await rechop.locations();
const place = places?.[0];
const state = place && openState(place, new Date()); // { open: true, closes } or { open: false, next: { on, at } }
```

- `openState(place, now)`, `weekLines(week)`, `localNow(timeZone, now)` and `WEEKDAYS`: whether a place of `locations()` is open, when it opens next, its week with the days of equal hours grouped, in its own time zone.
- `legalBlocks(text)`: the headings and paragraphs of a text of `legal()`.
- `hasPostalCode(country)` and `postalCodePattern(country)`: whether an address there needs a postal code, and the `pattern` of its field.
- `TAKE_MAX` (the longest page of a list), `SKIP_MAX` (how far `skip` goes) and `INLINE_PICKS` (the choices of a pack option a product carries, before `products.picks`).

`store()` also gives `mcpUrl`, the address of the store's MCP server, where an AI assistant buys for its customer without an account: link it from the site, for those who shop through an assistant. It is null while Rechop serves no domain for the store.

## React

```tsx
import { useAccount, useCart, useCheckout, useQuote } from "@rechop/sdk/react";

const { customer, signIn, signOut } = useAccount(rechop);
const cart = useCart(rechop);
const { quote, pending } = useQuote(rechop, { locale: "fr" });
const checkout = useCheckout(rechop, { locale: "fr", store, termsId, pages });
```

They render on a server without `window` and pick up the cart and the customer after hydration.

## A back-office on the merchant's site

`@rechop/sdk/admin` lets the back-office of your own site write in Rechop in the name of a member of the merchant's team: dishes, menus, prices, stock, the photos of a store and the opening hours of a location. It runs **on your server only** (Node 20 or later, Bun, or any runtime with `fetch` and `crypto`): it holds a client secret and the tokens of a person, so both of its functions throw in a browser. Its code is in neither `@rechop/sdk` nor `@rechop/sdk/react`.

It is a preview: its routes may change from one minor version to the next, so pin the exact version of `@rechop/sdk`.

### Connect the site

An owner opens **Settings › Team** on the dashboard and connects the site: its name, its return address (`https://your-site/admin/callback`, on a domain proven for a store, or `http://localhost`) and what it may do. The client secret is shown once: keep it, and a random 32-byte key to seal your cookies, in the environment of your server.

| Scope           | Opens                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `catalog:read`  | reading products, categories, collections and stock                                                                                                             |
| `catalog:write` | the same, and changing products and categories, **with their prices and their stock**                                                                           |
| `gallery:write` | the photos of the stores, and nothing else of a store                                                                                                           |
| `hours:write`   | changing the opening hours and the exceptions of the locations, nothing else of them; reading them with their name, address, pickup, stores and `missedPickups` |

Rechop has no scope that changes a dish without its stock: `inventories` in the body of a product moves the real quantities.

What a site may do is fixed when it is connected. To give it one more scope, the owner deletes it, connects it again with every box it needs, and you replace its client id and secret; each member then signs in again and agrees to the new access. A site connected before a scope existed never gets it by itself.

### Sign a member in

```ts
import { rechopSignIn } from "@rechop/sdk/admin";

const signIn = rechopSignIn({
  clientId: process.env.RECHOP_CLIENT_ID!,
  clientSecret: process.env.RECHOP_CLIENT_SECRET!,
  redirectUri: "https://your-site/admin/callback",
  scopes: ["catalog:write", "gallery:write"],
});

// 1. GET /admin, nobody signed in
const { state, url, verifier } = await signIn.start();
// keep { state, verifier } in a sealed cookie for 10 minutes, then redirect to url

// 2. GET /admin/callback
const { data: tokens, error } = await signIn.finish({
  url: request.url,
  state: kept?.state,
  verifier: kept?.verifier,
});
// tokens: { accessToken, refreshToken, expiresAt, scopes }

// 3. before a call, once tokens.expiresAt is near
const { data: next, error: ended } = await signIn.refresh(tokens.refreshToken);
```

`finish` checks the `state` itself: a return this browser did not start is `SIGN_IN_EXPIRED`. The code uses PKCE, and the secret leaves your server for Rechop alone.

Keep the tokens in **a sealed cookie**: encrypted by your server (AES-256-GCM), `HttpOnly`, `Secure`, `SameSite=Lax`, limited to the path of the back-office. Never in `localStorage`, in a page, in a URL or in a log. Send the new cookie whatever the page answers, even when it fails: the refresh token it replaces is dead. Check the `Origin` of every request that writes. [`back-office.ts`](https://github.com/Teyik0/rechop/blob/main/packages/sdk/consumer/back-office.ts) is a whole one to copy: the sign-in, the cookie, the refresh and the sign-out, in one file with no dependency.

### Which answer signs the member out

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

### Change the catalog

```ts
import { createRechopAdmin, messageOf } from "@rechop/sdk/admin";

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
```

One method per route of the dashboard, with the body and the answer of that route:

- `products.{list, count, facets, components, get, bySlug, picks, create, update, updateMany, delete}`
- `categories.{list, count, get, create, update, delete}`, `collections.{list, get}`, `locales.list`
- `inventories.{list, facets, get, levels, products, assembly}`, to read the stock
- `stores.{list, get, update}`, where `update` takes `gallery` alone
- `locations.{list, get, update}`, where `update` takes `hours` and `exceptions` alone

A change names the version it was read at, and only what changes:

```ts
// take a dish off sale, then put it back
await admin.products.update(dish.id, dish.version, { status: "DRAFT" });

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

### Change the opening hours

```ts
const { data: places } = await admin.locations.list();
const [place] = places ?? [];

// closed for two weeks in August, and the whole week again
const { data: saved, error } = await admin.locations.update(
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
saved?.missedPickups; // [{ orderId, number, pickupAt, timeZone }]
```

- Show `missedPickups` after each change: nobody moves these orders nor tells their customers. Open at their time, call the customers, or refund them on the dashboard.
- `hours` replaces the whole week: send back the days you leave alone. A place without hours starts to show on the sites of its stores once it has some.
- `hours: null`, which hides a place and deletes its exceptions, is refused (`INSUFFICIENT_SCOPE`), and so is any other field, even beside `hours`: they stay on the dashboard.
- `EXCEPTIONS_OVERLAP`, `EXCEPTION_DATES`, `EXCEPTION_LIMIT` and `HOURS_MISSING` are codes of `error`; `EXCEPTION_PAST` and `EXCEPTION_NOT_FOUND` come in `error.details.problems` of a `PATCH_REJECTED`.

### In every change

- Amounts are in cents, VAT included; `taxRate` is in hundredths of a percent (`1000` is 10 %).
- `products.list`, `get`, `bySlug`, `picks`, `facets` and `categories.list` need a `locale`.
- The names of the catalog are stored in lowercase: put the capital in your page.
- `409` `VERSION_CONFLICT`: someone changed it meanwhile. Read it again and show it to the member: sending your change again with the new version would erase theirs.
- `PATCH_REJECTED` lists everything the change named that is gone, and saves nothing: show `messageOf` of each of `error.details.problems`.
- Nothing is ever sent again by itself: after a `NETWORK_ERROR` on a write, read before you retry, since it may have been saved.

`error` is typed for each method (`Problem<"productUpdate">`), and `messageOf(error, "fr")` gives a sentence for each code. `Body<"productCreate">` and `Data<"product">` type your forms.

## For an agent building the site

- Read the types: `Data<"products">`, `Body<"checkout">`, `Problem<"quote">` and `Contract` describe every route.
- Handle `error` where each call is made; show `messageOf(error, locale)`.
- `@rechop/sdk/admin` belongs in server files: importing it in a page puts a secret at risk, and throws.
- Keep `cart.close(order)` on the thanks page, and the terms link from `legal()` next to the checkbox.

MIT. Bundles [Eden](https://github.com/elysiajs/eden), MIT.
