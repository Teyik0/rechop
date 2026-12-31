# Checkout

`createCheckout` holds everything between the cart and Stripe's payment page: the delivery or the pickup, the terms, the price shown, and every refusal of the server. It sends nothing again by itself: each order is one click of the customer.

## Create it

<!-- snippet: checkout.ts#create -->

```ts
const [store, legal] = await Promise.all([
  rechop.store(),
  rechop.legal({ locale }),
]);
if (!(store.data && legal.data)) {
  throw new Error(messageOf(store.error ?? legal.error ?? undefined, locale));
}
const checkout = createCheckout(rechop, {
  locale,
  store: store.data,
  termsId: legal.data.terms?.id ?? null, // the terms shown beside the box
  pages: { thanks: "/thanks", cart: "/cart", withdrawal: "/withdrawal" },
});
const stop = checkout.start(); // prices the cart, again at each change
checkout.subscribe(() => show(checkout.get()));
```

`pages` are the addresses of your thanks page, your cart (where Stripe's back button leads) and your withdrawal page, relative to the page or absolute. Run the checkout in the browser: Rechop counts orders per network (20 an hour per store), and from a server every customer would share one. A checkout called outside a browser refuses with `NOT_IN_BROWSER`.

## Delivery or pickup

<!-- snippet: checkout.ts#choose -->

```ts
const countries: Country[] = checkout.get().countries; // where the store ships
checkout.ship(countries[0]); // delivery, priced in that country
checkout.collect(); // or pickup, at the first place open
checkout.collect("location-id"); // or at that place
const times = checkout.get().quote?.pickup?.times ?? [];
checkout.pickTime(times[2]); // the first time is chosen until then
checkout.accept(true); // the box of the terms
```

The checkout starts with delivery to the country the visitor connects from when the store ships there, otherwise to the cheapest one: `quote.shipping.country` says which. A store that ships nothing for this cart opens on its pickup place. Pass `country` to `createCheckout` to price the first quote elsewhere. When the price of a new choice fails, the checkout goes back to the one already priced and keeps the refusal, which goes as soon as the customer changes their choice.

For pickup, `quote.pickup` is the place chosen, with its address and `times`, every quarter of an hour of the first day it can be ready; `quote.pickupLocations` lists the places the customer can choose.

## What to show

<!-- snippet: checkout.ts#state -->

```ts
const state = checkout.get();
show(
  state.quote, // the lines and the total, with shipping
  state.pending, // a price is being asked
  state.ready, // the pay button can be enabled
  state.refusal?.message, // what the server or the SDK refused, in words
  state.failed?.message, // the last price could not be asked
  state.confirming, // the address is doubtful: the next order sends it as typed
  state.leaving, // on the way to Stripe
  state.method, // "HOME" or "PICKUP"
  state.country,
  state.locationId,
  state.at, // the pickup time
  state.termsId, // changes when the terms changed, and unticks the box
);
```

Before the pay button, the customer sees the total with shipping, and the longest delivery time (`quote.shipping.maxDays`) or the pickup place and time. Show the prices of the quote: never compute one in the page. The order sends the total and the delivery time the customer saw, and the server refuses it if they changed (`PRICE_CHANGED`).

## Order

<!-- snippet: checkout.ts#order -->

```ts
await checkout.order({
  email,
  name,
  address: { name, ...typed }, // the country is the one priced
});
```

`order()` sends the order and leaves for Stripe. For a pickup, `address` is not needed. A call while the price is asked again, or while the customer is leaving, does nothing, so a second click never orders twice. Once signed in (see [Customer accounts](accounts.md)), `order({ address })` orders with the account: no email to type, and `name` only while the account has none.

When the server refuses, the checkout follows it, and `refusal.message` says it:

| Refusal                 | What the checkout does                                                          |
| ----------------------- | ------------------------------------------------------------------------------- |
| `PRICE_CHANGED`         | prices again: the customer sees the new total before paying                     |
| `TERMS_CHANGED`         | sets the new `termsId` and unticks the box: show the new terms                  |
| `PICKUP_TIME_GONE`      | clears the time, for the customer to choose another one                         |
| `PICKUP_NOT_OFFERED`    | forgets the place: the customer chooses another one                             |
| `ADDRESS_UNCONFIRMED`   | sets `confirming`: the next click sends the address as typed                    |
| `ORDER_NOT_REPLACEABLE` | an earlier order was paid meanwhile: the next order is a new one                |
| `CHECKOUT_IN_PROGRESS`  | another payment of this order is open: finish it, or try again in a moment      |
| `STORE_NOT_READY`       | the store cannot sell yet: `state.refusal.problem.missing` lists what the merchant must publish |
| `CART_EMPTY`            | the cart was emptied, in another tab for example: nothing is sent               |

The full list is in [Error codes](errors.md).

## The thanks page

<!-- snippet: checkout.ts#thanks -->

```ts
const sessionId = new URL(window.location.href).searchParams.get("session_id");
const settleOrder = async (id: string) => {
  const { data, error } = await rechop.settle({ sessionId: id });
  if (data) {
    rechop.cart.close(data); // only once paid, and only for the order of this browser
    show(data.orderNumber, data.status, data.deliveryMethod, data.pickupAt);
  } else {
    show(messageOf(error, locale)); // the payment may have gone through
    offerRetry(() => settleOrder(id)); // a button that reads it again
  }
};
if (sessionId) {
  await settleOrder(sessionId);
}
```

Stripe sends the customer to `pages.thanks` with `session_id` in its address. `settle()` reads the order and records its payment if Stripe's event has not come yet, so the page shows it paid at once. `cart.close()` empties the cart only once the order is paid, and only for the order placed from this browser: a customer who comes back from Stripe without paying keeps their cart.

## Options

<!-- snippet: checkout.ts#options -->

```ts
createCheckout(rechop, {
  locale,
  store: store.data,
  termsId: legal.data.terms?.id ?? null,
  pages: { thanks: "/thanks", cart: "/cart", withdrawal: "/withdrawal" },
  country: "BE", // the first price, before the customer chooses
  messages: { CART_EMPTY: "Nothing in your basket yet." }, // your own sentences
  redirect: (url) => window.location.replace(url), // instead of location.assign
});
stop();
```

## Withdrawals

French law gives customers 14 days to withdraw from most orders. Link to your withdrawal page from every page, with a label that says what it does, and pass it as `pages.withdrawal`: the confirmation email and its PDFs link to it.

<!-- snippet: checkout.ts#withdraw -->

```ts
const { data: withdrawn, error } = await rechop.withdraw(
  { orderNumber: 1042, email, name },
  { locale },
);
show(error ? messageOf(error, locale) : withdrawn.receipt); // "SENDING", "SENT_BEFORE" or "HELD"
```

`withdraw()` records the declaration on the paid order with that number and email, for the whole order: `items` names some lines only, for a customer signed in who sees their order (`account.orders()`); it never asks for a sign-in. A wrong number or email is refused (`WITHDRAWAL_ORDER_NOT_FOUND`), and nothing is recorded. `receipt` says whether its receipt is on its way by email (`SENDING`), was sent for the same declaration before (`SENT_BEFORE`), or waits for the merchant (`HELD`, after many declarations from one email in a day).

## Your domain

A checkout from `http://localhost` needs no proof. Anywhere else, `pages` must be on a domain proven for the store, otherwise the checkout answers `RETURN_URL_NOT_ALLOWED`:

1. **Settings › Domains** on the dashboard (or `update_store` with `sites` on the MCP server): add the domain, such as `shop.example.com`.
2. Add the TXT record it shows at your DNS host, then verify it. A DNS change can take up to an hour to show.
3. Keep the record: Rechop reads it again, and once it no longer finds it, the site can no longer take orders nor sign customers in.

An address of a host (`*.vercel.app`, `*.up.railway.app`) cannot be proven, since its DNS belongs to the host: sell on your own domain.
