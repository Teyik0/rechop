# @rechop/sdk

Sell from your own website with [Rechop](https://rechop.app): your catalog, a cart kept in the visitor's browser, prices and delivery from the server, and the order up to Stripe's payment page. No visual components: you keep your design.

```sh
npm install @rechop/sdk
```

<!-- snippet: readme.ts#readme -->

```ts
import { createRechop, messageOf } from "@rechop/sdk";

const rechop = createRechop({ storeId: "your-store-id" });

const { data: products, error } = await rechop.products.list({ locale: "en" });
if (error) {
  console.error(messageOf(error, "en")); // every call answers { data, error } and never throws
} else {
  console.log(products.map(({ name, priceMin }) => `${name}: ${priceMin}`));
}
```

It has no dependency. React (18 or later) is only needed for `@rechop/sdk/react`, and `@rechop/sdk/admin` runs on a server only.

## Documentation

**[rechop.app/docs](https://rechop.app/en/docs)**, from a Rechop account to a test order in [Start](https://rechop.app/en/docs), then:

- [Catalog](https://rechop.app/en/docs/catalog), [Cart and quote](https://rechop.app/en/docs/cart), [Checkout](https://rechop.app/en/docs/checkout) and [React](https://rechop.app/en/docs/react);
- [Customer accounts](https://rechop.app/en/docs/accounts) and [Back-office](https://rechop.app/en/docs/back-office), both a preview: pin the exact version while you use them;
- [Error codes](https://rechop.app/en/docs/errors), and [For AI agents](https://rechop.app/en/docs/agents).

For an AI agent: [`https://rechop.app/llms.txt`](https://rechop.app/llms.txt) indexes the same pages as Markdown. A complete shop to copy, MIT too: [`apps/storefront`](https://github.com/Teyik0/rechop/tree/main/apps/storefront).

The documentation follows the latest version. The pages of the version you installed are in the `docs` folder of its tag, `sdk-v<version>`, [on GitHub](https://github.com/Teyik0/rechop/tags).

Rechop takes payments in Stripe's test mode for now.

MIT. Bundles [Eden](https://github.com/elysiajs/eden), MIT.
