# For AI agents

These pages are written for the people who build a merchant's site, and for the AI agents they ask to do it. An agent reads them as Markdown:

- [`https://rechop.app/llms.txt`](https://rechop.app/llms.txt): the index of these pages, with the rules below;
- `https://rechop.app/docs/<page>.md`: one page, such as [`checkout.md`](https://rechop.app/docs/checkout.md);
- [`https://rechop.app/llms-full.txt`](https://rechop.app/llms-full.txt): every page in one file.

They describe the latest version of `@rechop/sdk` on npm. For an older version, read the `README.md` of the package installed, or, from 0.9.1, the `docs` folder of its tag on GitHub (`sdk-v0.9.1`, for example).

## Start from the example

[`apps/storefront`](https://github.com/Teyik0/rechop/tree/main/apps/storefront) is a complete shop to copy: `bunx giget gh:Teyik0/rechop/apps/storefront my-shop`. Its [`AGENTS.md`](https://github.com/Teyik0/rechop/blob/main/apps/storefront/AGENTS.md) is the guide for an agent that adapts it and opens the store with the merchant, step by step. Start there unless the merchant already has a site; [Start](start.md) adds the SDK to any site.

## Rules that protect the buyer and the merchant

Change how they look, never what they do.

1. **The terms.** The checkout shows a checkbox, unticked, beside the terms of `legal()`, and sends the `termsId` of the terms shown (`createCheckout` does). When the terms change, show the new ones.
2. **The withdrawal.** Every page links to a withdrawal page, with a label that says what it does, and every checkout passes it as `pages.withdrawal`.
3. **Refusals are shown.** Show `refusal.message`, or `messageOf(error, locale)`, where each call is made: a line out of stock, a code that does not apply, a price that changed, a pickup time gone, an address to confirm. Never retry an order by yourself and never hide an error.
4. **The price shown is the price paid.** Show the prices of the quote; never compute one in the site. The checkout sends the total and the delivery time the customer saw.
5. **Before paying, the customer sees** the total with shipping, the longest delivery time, or the pickup place and time; why the order cannot go yet (`quote.blockedBy`); which lines cannot be withdrawn from (`line.perishable`); and no VAT when `taxScheme` is `FRANCHISE`.
6. **Reads on the server, orders from the browser.** Read the catalog where the pages render. The quote, the checkout, the sign-in and the withdrawal go from the browser: Rechop counts orders per network.
7. **The thanks page** calls `settle()` then `cart.close(order)`.
8. **No secret in a page.** The store id is public; `@rechop/sdk/admin` runs on a server only and throws in a browser.
9. **Rechop stays behind its API.** Import nothing but `@rechop/sdk`.

## What only the merchant does

The merchant signs for the business: an agent never writes their legal identity, their terms or their privacy policy, and never opens their Stripe account. `get_launch_status`, on Rechop's MCP server (`https://dashboard.rechop.app/mcp`), lists what is left before the store sells and who does each step: do the steps whose `who` is `agent`, and give the merchant the `url` of the others.

Rechop takes payments in Stripe's test mode for now: a test order is paid with `4242 4242 4242 4242`, and no money moves.

## Types

Every route is typed from the server: `Data<"products">`, `Body<"checkout">`, `Query<"quote">`, `Problem<"quote">` and `Contract` describe them. Read them in your editor rather than guessing a field.
