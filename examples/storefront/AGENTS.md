# Rechop storefront

A complete shop website for a store on [Rechop](https://rechop.app): catalog, product pages (packs included), cart, checkout with delivery or pickup, payment on Stripe, thank-you page, legal pages and the withdrawal form that French law requires. TanStack Start, React 19, Tailwind CSS 4, hosted on Cloudflare Workers by default.

It talks to the public API of Rechop only (`https://api.rechop.app`, described at `/openapi/public`), through `openapi-fetch` and the types in `src/lib/rechop.d.ts`. There is no key and no secret: the store id is public. The routes a site uses are under `/stores/{storeId}/`: `profile`, `products`, `products/slug/{slug}`, `categories`, `locations` (shops and their hours), `gallery` (photos of the store), `legal`, `cart/quote`, `checkout`, `checkout/return` and `withdrawals`; most take `?locale=`. `src/lib/rechop.d.ts` lists them all with their answers.

```sh
bun install
bun run dev        # http://localhost:3000
bun run check      # type check
bun run build      # production build, then bun run preview
bun run types:api  # regenerate src/lib/rechop.d.ts when the API changes
```

## What you may change

Everything a visitor sees: colors and fonts (`@theme` in `src/styles.css`), layout, components, the home page, wording (`src/lib/texts.ts`, one dictionary per language), extra pages (about, contact, a story), images, the favicon. Add a dictionary to `texts.ts` for a language the store serves beyond French and English.

The data comes from the store: products, prices, photos, shipping rates, pickup places and legal texts are edited in Rechop (MCP tools or dashboard), never written in the site.

## What must keep working

These protect the buyer and the merchant. Change how they look, never what they do.

1. **Terms checkbox.** Checkout shows a checkbox, unticked, that links to `/terms`, and the order sends the `termsId` of the terms shown. On `TERMS_CHANGED` the page takes the new id and asks to tick again (`src/lib/checkout.ts`).
2. **Withdrawal.** Every page links to `/withdrawal` (footer) with a label that says plainly what it does (« Se rétracter du contrat ici », as the EU asks of a withdrawal function since June 2026), and every checkout sends `withdrawalUrl`, this site's withdrawal page: the confirmation email and its PDFs link to it. The form asks for the name, the order number and the email.
3. **Refusals are shown.** Whatever the API refuses is told to the buyer in words (`refusalOf` in `src/lib/texts.ts`): a line out of stock, a code that does not apply, a price that changed (`PRICE_CHANGED`: the cart is priced again and the buyer pays only after seeing the new total), a pickup time gone (`PICKUP_TIME_GONE`), an address to confirm (`ADDRESS_UNCONFIRMED`). Never retry an order by yourself and never hide an error.
4. **The price shown is the price paid.** Checkout sends the total and the delivery time the buyer saw (`expected`). Never compute a price in the site: show the ones of the quote (`POST /stores/{storeId}/cart/quote`).
5. **Before paying, the buyer sees** the total with shipping, the longest delivery time, or the pickup place and time.
6. **Reads on the server, orders from the browser.** Catalog pages read in route `loader`s, so search engines get the HTML. The checkout, the quote and the withdrawal are sent from the browser only: Rechop allows 20 orders an hour per network and store, and from a server every buyer would share one network.
7. **Legal pages.** `/terms`, `/privacy` and `/legal` show what the store publishes. The legal notice names the host of the site: `HOST` in `src/routes/{-$locale}/legal.tsx` is Cloudflare; change it if you host elsewhere.
8. **Rechop stays behind its API.** Import nothing from Rechop's own code, and never edit `src/lib/rechop.d.ts` by hand.

## Where things are

| Path                                      | What                                                                                               |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `.env`                                    | `VITE_RECHOP_STORE_ID` and `VITE_RECHOP_API_URL`, read at build time. `.env.local` overrides them. |
| `src/lib/rechop.ts`                       | API client and the types the pages use                                                             |
| `src/lib/store.ts`                        | Store profile, kept a minute per server                                                            |
| `src/lib/cart.ts`                         | Cart in `localStorage`, per store                                                                  |
| `src/lib/quote.ts`, `src/lib/checkout.ts` | Pricing and ordering, with every refusal                                                           |
| `src/lib/texts.ts`                        | Every text, in French and English                                                                  |
| `src/routes/{-$locale}/`                  | Pages; `/en/...` for English, no prefix for the store's default language                           |
| `src/components/pack-view.tsx`            | Packs: fixed items and choices                                                                     |

## From nothing to a store that sells

Steps marked **Person** need the merchant: give them the link and wait. Never do them in their place, even if they ask: they sign for the business.

From step 2 on, `get_launch_status` with the store id says what is left before the store can sell: each step names `who` does it. Do the ones whose `who` is `agent`; for `who: "person"`, give the merchant its `url` and wait until they say it is done, then read it again.

### 1. Start the site on the demo catalog

```sh
bunx giget gh:Teyik0/rechop/examples/storefront my-shop
cd my-shop && bun install && bun run dev
```

`http://localhost:3000` shows Spice World, the demo store of Rechop. Browse it, but do not order from it. Show it to the merchant and adapt the design while they open their account.

### 2. Connect to Rechop

Add the MCP server `https://dashboard.rechop.app/mcp`:

- Claude Code: `claude mcp add --transport http rechop https://dashboard.rechop.app/mcp`, then the person runs `/mcp`, picks `rechop` and chooses Authenticate.
- Codex: `codex mcp add rechop --url https://dashboard.rechop.app/mcp && codex mcp login rechop`.
- Any other client: add that URL as a remote HTTP MCP server, with OAuth.

**Person**, in the browser that opens: sign up (Google or email), turn on two-factor authentication (required for every member of a store), name the store, then approve your access. If approving fails after ten minutes, they tell you to continue and you connect again.

Then call `list_stores` and write the id of their store in `.env.local`:

```sh
printf "VITE_RECHOP_STORE_ID=<store id>\n" > .env.local
```

`.env.local` overrides `.env`; add `VITE_RECHOP_API_URL` there only to reach another Rechop API than `https://api.rechop.app`. Restart `bun run dev`: the header now shows the name of their store, and its products once they exist. Call `get_launch_status` with that store id: it lists the steps below that are still left.

### 3. Fill the store

Read the server's instructions and `get_subscription` first (a free plan has limits). Then, with the merchant's list of products, even a photo of it:

- categories (`create_category`) and products (`create_product`) with a photo, a description, a price in the store, and `perishable` for food that spoils quickly; publish them;
- delivery: `update_store` with `shipping` (country, rate, longest delivery time: ask the merchant, it binds them), and/or pickup at a location (`update_location` with an address, opening hours and `pickup`);
- packs, discounts and other languages if the merchant wants them.

Call `get_launch_status` again: what is left now needs the merchant.

### 4. What only the merchant signs (**Person**)

In the dashboard, `https://dashboard.rechop.app/settings`:

- **Settings › Legal › Your Business**: who sells (company name, SIREN, address, contact).
- **Settings › Legal › Terms and Privacy**: read the drafts, adapt them, publish them, in each language the store serves.
- **Settings › Stripe Account**: open the Stripe account the payments go to.

You may read them (`get_seller`, `list_legal_texts`, `get_payment_account`) and tell what is missing; a checkout refused with `STORE_NOT_READY` lists it in `missing`. Never write the identity or the legal texts yourself. Once the merchant says they are done, call `get_launch_status`: give them the `url` of any step still left.

### 5. Test it locally

With `bun run dev` (or `bun run build && bun run preview`), place an order on `localhost`: a checkout from `http://localhost` needs no domain proof. It goes to Stripe, then comes back to `/thanks`. When Stripe's page says it is in test mode, pay with the card 4242 4242 4242 4242, any future date and any CVC; otherwise the payment is real: refund it on the merchant's Stripe Dashboard. An order left on Stripe's page without paying expires by itself, and the next checkout from the same browser replaces it: nothing to clean up. Then declare a withdrawal for it on `/withdrawal` with the name, the order number and the email of the order.

### 6. Put the site online

**Person**: a Cloudflare account. Ask before deploying, then:

```sh
bunx wrangler login
bun run deploy
```

Attach the merchant's domain to the Worker in the Cloudflare dashboard (Workers › your Worker › Domains), or keep the `workers.dev` address it gives.

Then prove the domain, which lets the site take orders (otherwise the checkout answers `RETURN_URL_NOT_ALLOWED`):

1. `update_store` with `sites: { add: ["shop.example.com"] }` (no scheme): it answers a TXT record.
2. **Person**: add that TXT record at the domain's DNS host.
3. `verify_store_site`; a DNS change can take up to an hour to show.

Then call `get_launch_status`.

A `workers.dev` address can be proven only by its owner's DNS, which Cloudflare holds: use the merchant's own domain to sell.

### 7. First real order

Call `get_launch_status` first: it must answer `ready: true`. Otherwise do what is left, or give the merchant its `url`.

Order on the live site with a real card, check the confirmation email (and its PDFs), declare a withdrawal, then refund the order on Stripe. The store sells.

## Keep it up to date

When Rechop's public API changes, run `bun run types:api` and `bun run check`: the type errors show what to adapt.
