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

The cart lives in the visitor's `localStorage`, one per store, shared by their tabs. On a server it is always empty and nothing is saved, so two visitors' carts never mix. `quote()` asks the server for the prices and drops the lines no longer sold (`removed`).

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

## React

```tsx
import { useCart, useCheckout, useQuote } from "@rechop/sdk/react";

const cart = useCart(rechop);
const { quote, pending } = useQuote(rechop, { locale: "fr" });
const checkout = useCheckout(rechop, { locale: "fr", store, termsId, pages });
```

They render on a server without `window` and pick up the cart after hydration.

## For an agent building the site

- Read the types: `Data<"products">`, `Body<"checkout">`, `Problem<"quote">` and `Contract` describe every route.
- Handle `error` where each call is made; show `messageOf(error, locale)`.
- Keep `cart.close(order)` on the thanks page, and the terms link from `legal()` next to the checkbox.

MIT. Bundles [Eden](https://github.com/elysiajs/eden), MIT.
