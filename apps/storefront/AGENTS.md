# Rechop storefront

A complete shop website for a store on [Rechop](https://rechop.app): catalog, product pages (packs included), cart, customer accounts (code by email, password, Google), checkout with delivery or pickup, payment on Stripe, thank-you page, legal pages and the withdrawal form that French law requires. React 19 on [Furin](https://github.com/Teyik0/furin) (Bun, Elysia), Tailwind CSS 4, French and English with Paraglide.

It talks to Rechop's public API only (`https://api.rechop.app`, described at `/openapi/public`), through [`@rechop/sdk`](https://www.npmjs.com/package/@rechop/sdk). No key, no secret: the store id is public. Every method of the SDK and every error code it can answer are described at <https://rechop.app/en/docs>, and as Markdown for an agent at <https://rechop.app/llms-full.txt>.

```sh
bun install
bun run dev         # http://localhost:4172 (PORT=4190 bun run dev for another port)
bun run check       # types
bun run lint        # Biome
bun fmt             # format
bun run i18n:check  # every message in every language
bun run build       # production build, then bun run start
```

## What you may change

Everything a visitor sees:

- **Texts**: `messages/<locale>/*.json`, one file per area. `grep -rn "Spice World" messages` finds the name of the demo store and the meta titles. The home page (`src/app/page.tsx`, `messages/*/home.json`) is written for Spice World, its pack teaser and its texts about spices included: rewrite or remove them. Keep a message's markup (`{#em}…{/em}`) and its variables (`{count}`) in every language, or `bun run i18n:check` fails. `bun run dev` compiles the messages when it starts: after editing one, run `bun run i18n` (or restart it).
- **Theme**: colors and fonts in `@theme` of `src/app/globals.css`, the font in `public/fonts/`. `ink` is the text and the main buttons, `fog` the page, `mute` the secondary text, `night` the announcement bar, the footer and the checkout summary, `soft` the text on them, `ember` the errors and sold-out, `leaf` and `ochre` the stock. The clouds and grain of the background are `public/img/clouds.webp` and `grain.webp`.
- **Images**: `public/img/` (the tins of the home page, the background noise) and `public/favicon.ico`. Products, categories and the store's gallery come from Rechop.
- **Layout and pages**: `src/app/` (a folder per page, `layout.tsx` around them all), `src/components/`.
- **Languages**: the site serves the languages of the store that it also has messages for. To add one, keep three places in step: `locales` in `src/server.ts`, `locales` in `project.inlang/settings.json`, and a `messages/<locale>/` folder with every file. `bun run check` fails until `src/server.ts` lists every locale of Paraglide; `bun run i18n:check` fails on a missing message.
- **Legal notice host**: `HOST` in `src/app/legal/constants.ts` names who hosts the site (Hetzner for Spice World). Write the merchant's host there.

The data comes from the store: products, prices, photos, shipping rates, pickup places, opening hours and legal texts are edited in Rechop (MCP tools or dashboard), never written in the site.

## What must keep working

These protect the buyer and the merchant. Change how they look, never what they do.

1. **Terms checkbox.** Checkout shows a checkbox, unticked, that links to `/terms`, and the order sends the `termsId` of the terms shown (`src/app/checkout/components/terms.tsx`).
2. **Withdrawal.** The footer of every page links to `/withdrawal` with a label that says plainly what it does (`withdrawal_open`), and every checkout sends this page as `withdrawal` (`src/app/checkout/components/shop-checkout.tsx`): the confirmation email and its PDFs link to it.
3. **Refusals are shown.** Whatever the API refuses is told to the buyer in words (`src/lib/refusals.ts`): a line out of stock, a code that does not apply, a price that changed, a pickup time gone, an address to confirm. Never retry an order by yourself and never hide an error.
4. **The price shown is the price paid.** `useCheckout` sends the total and the delivery time the buyer saw. Never compute a price in the site: show the ones of the quote.
5. **Before paying, the buyer sees** the total with shipping, the longest delivery time, or the pickup place and time.
6. **Reads on the server, orders from the browser.** Pages read in their `loader`, so search engines get the HTML. The quote, the checkout, the sign-in and the withdrawal are sent from the browser only: Rechop counts orders per network (20 an hour per store), and from a server every buyer would share one.
7. **Legal pages.** `/terms`, `/privacy` and `/legal` show what the store publishes.
8. **Rechop stays behind its API.** Import nothing from Rechop's own code: only `@rechop/sdk`.

## Where things are

| Path                                        | What                                                           |
| ------------------------------------------- | -------------------------------------------------------------- |
| `.env.local`                                | `RECHOP_STORE_ID`, `SITE_URL` (see `.env.example`)             |
| `src/server.ts`                             | The server: languages, port (`PORT`, default 4172)             |
| `src/lib/rechop.ts`                         | The SDK client, on the server                                  |
| `src/components/shopper.tsx`                | The SDK in the browser: cart, signed-in customer, their orders |
| `src/lib/refusals.ts`                       | Every refusal, in words                                        |
| `src/app/`                                  | Pages: `/fr/...` and `/en/...`                                 |
| `src/app/checkout/components/`              | Checkout: address or pickup, terms, payment                    |
| `src/app/products/[slug]/components/`       | Product page; `pack.tsx` for packs (fixed items and choices)   |
| `src/components/not-found.tsx`, `error.tsx` | The 404 and error screens                                      |

## Rules of the platform

- **Never upgrade Furin alone.** Furin is in alpha: `@teyik0/furin`, `@rechop/sdk`, `elysia` and React are pinned to versions Rechop tests together. To update, take `package.json` and `bun.lock` of the latest `apps/storefront` on [GitHub](https://github.com/Teyik0/rechop/tree/main/apps/storefront), keep your own dependencies, then `bun install`, `bun run check` and `bun run build`.
- **Keep the pages cached.** Pages are ISR (`.config({ mode: "isr", revalidate: 60, expire: 120 })`): the server reads the API at most once a minute per page, and a change in Rechop shows within two minutes. `/cart`, `/checkout`, `/terms` and `/privacy` are rendered at each visit and read the API each time. Past 300 calls in 10 seconds from one address, the API answers 429 for 10 seconds: read lists rather than one product after another, keep the cache, and know that a shared host may share its address with other sites.
- **No `PROXY_SECRET`**, nor any other secret of Rechop: the site needs none and must hold none.
- **Google sign-in** is offered when `googleSignIn` of the store is true. It works on `http://localhost` and on a proven domain only (below), and Google brings the customer back to the home page.

## From nothing to a store that sells

Steps marked **Person** need the merchant: give them the link and wait. Never do them in their place, even if they ask: they sign for the business.

From step 2 on, `get_launch_status` with the store id says what is left before the store can sell: each step names `who` does it. Do the ones whose `who` is `agent`; for `who: "person"`, give the merchant its `url`, wait until they say it is done, then read it again.

### 1. Start the site on the demo catalog

It needs Bun 1.5 or later (`bun --version`). If it is missing, tell the merchant, then install it from https://bun.sh.

```sh
bunx giget gh:Teyik0/rechop/apps/storefront my-shop
cd my-shop && bun install && bun run dev
```

`http://localhost:4172` shows Spice World, Rechop's demo store. Browse it, but do not order from it. Show it to the merchant and adapt the design while they open their account.

### 2. Connect to Rechop

Add the MCP server `https://dashboard.rechop.app/mcp`:

- Claude Code: `claude mcp add --transport http rechop https://dashboard.rechop.app/mcp`, then the person runs `/mcp`, picks `rechop` and chooses Authenticate.
- Codex: `codex mcp add rechop --url https://dashboard.rechop.app/mcp && codex mcp login rechop`.
- Any other client: add that URL as a remote HTTP MCP server, with OAuth.

Add it from the site's folder: Claude Code keeps a server per folder and reads it in a new session opened there. Claude or ChatGPT in the browser: add the URL as a custom connector. They can fill the store, not build the site.

**Person**, in the browser that opens: sign in, or sign up (Google or email) and name the store; turn on two-factor authentication (required for every member of a store), then approve your access.

If the merchant gave you the store id, write it now: `list_stores` confirms that their account holds it. Otherwise call `list_stores` and write the id of their store in `.env.local`:

```sh
printf "RECHOP_STORE_ID=<store id>\n" > .env.local
```

Restart `bun run dev`: `/fr/collection` now shows their products once they exist, and the header their store's name. The build and the server both read `RECHOP_STORE_ID` (from `.env.local`, or the host's variables): a production build or server refuses to start without it.

### 3. Fill the store

A store may already hold products: read them first (`list_products`) and ask the merchant before changing one.

Read the server's instructions and `get_subscription` first (a free plan has limits). Then, with the merchant's list of products, even a photo of it:

- categories (`create_category`) and products (`create_product`) with a photo, a description, a price in the store, and `perishable` for food that spoils quickly; publish them;
- delivery: `update_store` with `shipping` (country, rate, longest delivery time: ask the merchant, it binds them), and/or pickup at a location (`update_location` with an address, opening hours and `pickup`);
- the products of the home page: a collection whose `handle` is `featured` (`create_collection`), the first four of which the home page shows; without it, the home page shows no products;
- packs, discounts and other languages if the merchant wants them.

Call `get_launch_status` again: what is left now needs the merchant.

### 4. What only the merchant signs (**Person**)

In the dashboard, `https://dashboard.rechop.app`, Settings (`get_launch_status` gives the `url` of each):

- **Legal**: who sells (company name, SIREN, address, contact), then the terms and the privacy policy: read the drafts, adapt them, publish them, in each language the store serves.
- **Stripe**: open the Stripe account the payments go to.

You may read them (`get_seller`, `list_legal_texts`, `get_payment_account`) and tell what is missing; a checkout refused with `STORE_NOT_READY` lists it in `missing`. Never write the identity or the legal texts yourself.

### 5. Test it locally

With `bun run dev` (or `bun run build && bun run start`), the merchant (**Person**) places an order on `localhost`: a checkout from `http://localhost` needs no domain proof. It goes to Stripe, then comes back to the thank-you page. When Stripe's page says it is in test mode, pay with the card 4242 4242 4242 4242, any future date and any CVC; otherwise the payment is real: refund it on the merchant's Stripe Dashboard. An order left on Stripe's page without paying expires by itself. Then declare a withdrawal for it on `/withdrawal`.

### 6. Put the site online

Ask the merchant before deploying anything, on an account of theirs (**Person**).

**Railway** (default). The `Dockerfile` builds and runs the site; Railway finds it at the root of the folder.

1. Push the folder to a GitHub repository of the merchant, then on Railway: New Project › Deploy from GitHub repo. Or, from the folder, `railway login`, `railway init`, `railway up`.
2. Variables of the service: `RECHOP_STORE_ID`, and `SITE_URL` once the address is known. Railway passes them to the build as well (the `Dockerfile` declares them as `ARG`), and sets `PORT` itself. Healthcheck path: `/_furin/health/ready`.
3. Settings › Networking: Generate Domain, or Custom Domain with the merchant's domain (a CNAME at their DNS host).

Railway's terms allow business use; its Hobby plan is presented for personal projects, so a merchant who relies on the site takes Pro. Never host several merchants' sites on one account: Railway forbids hosting for third parties.

**Vercel**. Add the adapter in `furin.config.ts` (`import { vercel } from "@teyik0/furin/adapters/vercel"`, `targets: ["bun", vercel({ regions: ["cdg1"] })]`), build with `bunx furin build --target vercel`, which writes `.vercel/output`, then `vercel deploy --prebuilt`. Vercel's Hobby plan is for non-commercial use only: a shop needs Pro.

**A server of your own**. `docker build --build-arg RECHOP_STORE_ID=<store id> --build-arg SITE_URL=https://shop.example.com -t shop .`, then `docker run -p 4172:4172 -e RECHOP_STORE_ID=<store id> -e SITE_URL=https://shop.example.com shop`, behind a proxy that serves HTTPS. Without Docker: `bun run build`, then copy `.furin/build/bun/` whole (the `server` binary needs the folders beside it) and run `./server` with `NODE_ENV=production`, `RECHOP_STORE_ID` and `SITE_URL`.

Whatever the host, write it in `HOST` of `src/app/legal/constants.ts`.

### 7. Prove the domain

A checkout or a sign-in from another address than `http://localhost` needs a domain proven for the store; otherwise the checkout answers `RETURN_URL_NOT_ALLOWED`.

1. `update_store` with `sites: { add: ["shop.example.com"] }` (no scheme): it answers a TXT record.
2. **Person**: add that TXT record at the domain's DNS host.
3. `verify_store_site`; a DNS change can take up to an hour to show.

An address of the host (`*.up.railway.app`, `*.vercel.app`) cannot be proven, since its DNS belongs to the host: sell on the merchant's own domain.

### 8. First real order

Call `get_launch_status`: it must answer `ready: true`. Otherwise do what is left, or give the merchant its `url`.

Order on the live site with a real card, check the confirmation email and its PDFs, declare a withdrawal, then refund the order on Stripe. The store sells.
