# Start: from a Rechop account to a test order

[Rechop](https://rechop.app) keeps the catalog, the stock, the prices and the orders of a merchant. `@rechop/sdk` lets any website sell them: it reads the catalog, keeps the cart in the visitor's browser, asks the server for the prices, and sends the order to Stripe's payment page. It has no visual component: the site keeps its own design.

> **Test mode.** Rechop takes payments in Stripe's test mode for now: no money moves. Pay with the card `4242 4242 4242 4242`, any future date and any CVC.

There are two ways to a shop that takes orders:

- **Copy the example site**, a complete shop in React with accounts, packs, pickup and the legal pages: `bunx giget gh:Teyik0/rechop/apps/storefront my-shop`, then follow its [`AGENTS.md`](https://github.com/Teyik0/rechop/blob/main/apps/storefront/AGENTS.md). It is MIT, like the SDK.
- **Add the SDK to your own site**, which this page does with three HTML pages and no framework. The same calls work in any framework; [React](react.md) has hooks.

## 1. Get a store

Sign up at [dashboard.rechop.app](https://dashboard.rechop.app/signup) and name your store. Its id is the end of the address of its page in **Settings › Stores**, or what `list_stores` answers on Rechop's MCP server (`https://dashboard.rechop.app/mcp`).

The store id is public: the SDK needs no key and no secret.

## 2. Install

```sh
mkdir my-shop && cd my-shop
bun add @rechop/sdk
```

npm, pnpm and yarn work too. The SDK has no dependency.

## 3. Write the pages

One file creates the client. Write your store's id there, and a language your store serves.

<!-- snippet: start/rechop.ts -->

```ts
import { createRechop } from "@rechop/sdk";

// A language your store serves: store() lists them in locales.
export const locale = "en";
export const rechop = createRechop({ storeId: "your-store-id" });

export const element = <Kind extends HTMLElement>(id: string) =>
  document.querySelector(`#${id}`) as Kind;
```

The shop page lists the products, keeps the cart, and shows the checkout:

<!-- snippet: start/index.html -->

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta content="width=device-width, initial-scale=1" name="viewport">
    <title>My shop</title>
  </head>
  <body>
    <main>
      <h1>My shop</h1>
      <section id="products"></section>
      <p id="added" role="status"></p>
      <h2>Cart</h2>
      <pre id="lines"></pre>
      <p id="delivery"></p>
      <p>Total <output id="total"></output></p>
      <form id="buyer">
        <label>Name <input autocomplete="name" name="name" required></label>
        <label>
          Email
          <input autocomplete="email" name="email" required type="email">
        </label>
        <label>Address <input autocomplete="address-line1" name="line1"></label>
        <label>
          Postal code
          <input autocomplete="postal-code" name="postalCode">
        </label>
        <label>City <input autocomplete="address-level2" name="city"></label>
        <label>
          <input id="accepted" type="checkbox">
          I accept the terms of sale
        </label>
        <details>
          <summary>Read the terms of sale</summary>
          <pre id="terms"></pre>
        </details>
        <p id="alert" role="alert"></p>
        <button disabled id="pay" type="submit">Pay</button>
      </form>
    </main>
    <footer><a href="/withdrawal">Withdraw from an order</a></footer>
    <script src="./shop.ts" type="module"></script>
  </body>
</html>
```

<!-- snippet: start/shop.ts -->

```ts
import type { CheckoutState } from "@rechop/sdk";
import { createCheckout, messageOf } from "@rechop/sdk";

import { element, locale, rechop } from "./rechop";

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    cents / 100,
  );

// The products, each with a button that adds its first variant in stock.
const { data: products, error } = await rechop.products.list({
  locale,
  kind: "SINGLE",
  take: 12,
});
if (error) {
  element("products").textContent = messageOf(error, locale);
}
for (const product of products ?? []) {
  const add = document.createElement("button");
  add.type = "button";
  add.textContent = `Add ${product.name}`;
  add.disabled = product.stockState === "out";
  add.addEventListener("click", async () => {
    const { data, error: unread } = await rechop.products.get(product.id, {
      locale,
    });
    const variant = data?.variants.find(
      ({ stockState }) => stockState !== "out",
    );
    if (unread || !variant) {
      element("added").textContent = messageOf(unread ?? undefined, locale);
      return;
    }
    // "added", "full", or "unsaved" when the browser keeps nothing
    element("added").textContent = rechop.cart.add({
      variantId: variant.id,
      quantity: 1,
    });
  });
  element("products").append(add);
}

// The terms the box accepts, read again when the server says they changed.
// The box stays off until the text of the checkout's termsId is on the page.
let latest: CheckoutState | undefined;
let shownTerms: string | null | undefined;
let askedTerms: string | null | undefined;
const showTerms = async (termsId: string | null) => {
  if (termsId === shownTerms || termsId === askedTerms) {
    return;
  }
  askedTerms = termsId;
  const { data } = await rechop.legal({ locale });
  if (askedTerms !== termsId) {
    return; // newer terms were asked for meanwhile
  }
  askedTerms = undefined;
  if (data && (data.terms?.id ?? null) === termsId) {
    shownTerms = termsId;
    element("terms").textContent = data.terms?.text ?? "";
  } else {
    // The browser keeps a read for a minute: read again until the new terms come.
    element("terms").textContent =
      "The terms just changed: they show here in a moment.";
    setTimeout(() => {
      if (latest?.termsId === termsId) {
        showTerms(termsId);
      }
    }, 15_000);
  }
  if (latest) {
    render(latest);
  }
};

// Everything the page shows comes from the state of the checkout.
const render = (state: CheckoutState) => {
  latest = state;
  const { quote } = state;
  const termsShown = state.termsId === shownTerms;
  const currency = quote?.currency ?? "EUR";
  element("lines").textContent = (quote?.lines ?? [])
    .map(({ productName, quantity, totalPrice, issue, perishable }) =>
      [
        `${productName} × ${quantity}  ${money(totalPrice, currency)}`,
        // A line with an issue cannot be ordered as it is.
        issue && messageOf({ code: issue }, locale),
        // The law gives no right to withdraw from what spoils quickly.
        perishable && "cannot be returned",
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join("\n");
  element("delivery").textContent =
    state.method === "PICKUP"
      ? `Pickup at ${quote?.pickup?.name ?? ""}, ${state.at?.toLocaleString(locale) ?? ""}`
      : `Delivery within ${quote?.shipping?.maxDays ?? ""} days`;
  element("total").textContent = quote
    ? money(quote.totalAmount, currency)
    : "";
  // Why Pay is disabled, or why the last order was refused.
  element("alert").textContent =
    state.refusal?.message ?? state.failed?.message ?? quote?.blockedBy ?? "";
  const accepted = element<HTMLInputElement>("accepted");
  accepted.checked = state.accepted;
  accepted.disabled = !termsShown;
  const pay = element<HTMLButtonElement>("pay");
  pay.disabled = !(state.ready && termsShown);
  pay.textContent = state.confirming ? "Send the address as typed" : "Pay";
  showTerms(state.termsId);
};

const [store, legal] = await Promise.all([
  rechop.store(),
  rechop.legal({ locale }),
]);
if (store.data && legal.data) {
  const checkout = createCheckout(rechop, {
    locale,
    store: store.data,
    termsId: legal.data.terms?.id ?? null,
    pages: { thanks: "/thanks", cart: "/", withdrawal: "/withdrawal" },
  });
  checkout.subscribe(() => render(checkout.get()));
  checkout.start();
  render(checkout.get());
  element("accepted").addEventListener("change", (event) =>
    checkout.accept((event.target as HTMLInputElement).checked),
  );
  element("buyer").addEventListener("submit", (event) => {
    event.preventDefault();
    const typed = new FormData(event.target as HTMLFormElement);
    const text = (name: string) => String(typed.get(name) ?? "");
    // Sends the order, then leaves for Stripe's payment page.
    checkout.order({
      email: text("email"),
      name: text("name"),
      address: {
        name: text("name"),
        line1: text("line1"),
        postalCode: text("postalCode"),
        city: text("city"),
      },
    });
  });
} else {
  element("alert").textContent = messageOf(
    store.error ?? legal.error ?? undefined,
    locale,
  );
}
```

Stripe sends the customer back to the thanks page, which settles the order and empties the cart once it is paid:

<!-- snippet: start/thanks.html -->

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta content="width=device-width, initial-scale=1" name="viewport">
    <title>Thank you</title>
  </head>
  <body>
    <main>
      <h1>Thank you</h1>
      <p id="thanks"></p>
      <button hidden id="again" type="button">Check again</button>
      <a href="/">Back to the shop</a>
    </main>
    <script src="./thanks.ts" type="module"></script>
  </body>
</html>
```

<!-- snippet: start/thanks.ts -->

```ts
import { messageOf } from "@rechop/sdk";

import { element, locale, rechop } from "./rechop";

// Stripe sends the customer back here with the id of its session.
const sessionId = new URLSearchParams(window.location.search).get("session_id");
const again = element<HTMLButtonElement>("again");
const settleOrder = async (id: string) => {
  const { data, error } = await rechop.settle({ sessionId: id });
  // The payment may have gone through even when the answer failed: offer to read it again.
  again.hidden = data !== null;
  if (data) {
    // Empties the cart once the order placed from this browser is paid.
    rechop.cart.close(data);
    element("thanks").textContent =
      data.status === "PAID"
        ? `Thank you: order ${data.orderNumber} is paid.`
        : `Order ${data.orderNumber}: ${data.status}`;
  } else {
    element("thanks").textContent = messageOf(error, locale);
  }
};
if (sessionId) {
  again.addEventListener("click", () => settleOrder(sessionId));
  await settleOrder(sessionId);
}
```

French law gives customers 14 days to withdraw from most orders: every page links to a withdrawal form, and the confirmation email links to it too.

<!-- snippet: start/withdrawal.html -->

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta content="width=device-width, initial-scale=1" name="viewport">
    <title>Withdraw from an order</title>
  </head>
  <body>
    <main>
      <h1>Withdraw from an order</h1>
      <form id="withdrawal">
        <label>
          Order number
          <input inputmode="numeric" name="orderNumber" required>
        </label>
        <label>
          Email used for the order
          <input name="email" required type="email">
        </label>
        <label>Name <input name="name" required></label>
        <button type="submit">Withdraw from this order</button>
      </form>
      <p id="answer" role="status"></p>
    </main>
    <script src="./withdrawal.ts" type="module"></script>
  </body>
</html>
```

<!-- snippet: start/withdrawal.ts -->

```ts
import { messageOf } from "@rechop/sdk";

import { element, locale, rechop } from "./rechop";

const form = element<HTMLFormElement>("withdrawal");
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const typed = new FormData(form);
  const { data, error } = await rechop.withdraw(
    {
      orderNumber: Number(typed.get("orderNumber")),
      email: String(typed.get("email") ?? ""),
      name: String(typed.get("name") ?? ""),
    },
    { locale },
  );
  if (error) {
    element("answer").textContent = messageOf(error, locale);
    return;
  }
  const recorded = `Recorded on ${data.receivedAt.toLocaleString(locale)}.`;
  const receipts = {
    SENDING: "A receipt is on its way by email.",
    SENT_BEFORE: "Its receipt was already sent by email.",
    HELD: "The seller will send your receipt.",
  };
  element("answer").textContent = `${recorded} ${receipts[data.receipt]}`;
});
```

## 4. Run it

```sh
bun ./index.html ./thanks.html ./withdrawal.html
```

Bun bundles the TypeScript and serves the pages at `http://localhost:3000`, `/thanks` and `/withdrawal` (`bun --port=4000 ./index.html …` for another port). To check the types with `tsc`, add `"DOM"` to `lib` in your `tsconfig.json`: these files run in the browser. Another bundler works the same way: name the addresses it serves in `pages` (`/thanks.html` with Vite, for example). A checkout from `http://localhost` needs no domain proof.

## 5. Open the store for sale

Until the store can sell, the checkout refuses: `STORE_NOT_READY` lists in `state.refusal.problem.missing` what the merchant has not published yet (`SELLER`, `TERMS`, `PRIVACY`), and `PAYMENTS_NOT_READY` says its Stripe account is not active. A store sells once it has:

- published products with a price in this store;
- a way to deliver: a shipping rate for a country, or a pickup place with its address and opening hours;
- the merchant's legal identity, terms of sale and privacy policy, in the language of the checkout;
- a Stripe account, opened by an owner of the store.

Fill the catalog in the dashboard or with an AI agent connected to Rechop's MCP server. `get_launch_status` on that server lists every step left and who does it: the identity, the legal texts and Stripe are signed by the merchant in the dashboard, never by an agent.

## 6. Place a test order

Open `http://localhost:3000`, add a product, fill the form, tick the terms and pay. Stripe's page says it is in test mode: pay with `4242 4242 4242 4242`. Stripe sends you back to `/thanks`, which shows the order paid. The order is in **Orders** on the dashboard, and its confirmation email goes to the address typed.

## 7. Put the site online

A checkout from another address than `http://localhost` needs a domain proven for the store, otherwise it answers `RETURN_URL_NOT_ALLOWED`: add the domain in **Settings › Domains**, add the TXT record it shows at your DNS host, then verify it. Keep the record: Rechop reads it again. [Checkout](checkout.md#your-domain) says more.

## Next

- [Catalog](catalog.md): product pages, packs, categories, places and opening hours.
- [Cart and quote](cart.md) and [Checkout](checkout.md): every state and refusal the page should show.
- [Error codes](errors.md): what each refusal means.
- [For AI agents](agents.md): the rules a shop must keep, and these pages as Markdown.
