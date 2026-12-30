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

## For an agent building the site

- Read the types: `Data<"products">`, `Body<"checkout">`, `Problem<"quote">` and `Contract` describe every route.
- Handle `error` where each call is made; show `messageOf(error, locale)`.
- Keep `cart.close(order)` on the thanks page, and the terms link from `legal()` next to the checkbox.

MIT. Bundles [Eden](https://github.com/elysiajs/eden), MIT.
