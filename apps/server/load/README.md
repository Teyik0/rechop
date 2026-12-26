# Load Scripts

Scripts for populating the database with test data.

## Scripts

### `seed.data.ts`

Resets the catalog and orders (identities included), then seeds a fine-food spice shop, all in one transaction: a failure before the commit leaves the database as it was and exits with a non-zero code.

**What it creates:**

- 8 categories (peppers, spices, chillies, vanilla, herbs, blends, salts, teas and infusions), 2 attributes each
- 100,000 products: 97% single products named `base origin range house` (e.g. `smoked paprika from hungary grand cru maison verdier`) and 3% packs (below), 85% published, 10% draft, 5% archived, created over the last 400 days
- 5 variants and 2 images per single product; prices follow the weight for products sold by weight
- Stocks named like the dashboard does (`product`, `product · value`, `product · values`), in every layout:
  - one COUNT stock per variant by default
  - one shared MASS stock for products whose variants carry a `weight` value (`VariantInventory.quantityPerUnit` from the weight)
  - one stock per `harvest` value for half the products of chillies and vanilla
  - kits (~5%): each variant also draws one unit from a shared, ownerless packaging stock (`kraft pouch`, `glass jar`, `gift box`)
  - cross-product stocks (~2%): each variant draws from the stocks of two other products
  - untracked (~3%): variants without stock
- packs (`kind` BUNDLE, 3,000 at 100,000): no category, one image, 1 to 3 variants named in English and French (`classic`, `large`, `gift edition`), each with 2 to 4 slots of single variants (quantity 1 to 3, one option per slot) priced at 90% of their content; a fifth of the pack variants add a packaging slot. Strict status rules hold: a published pack only holds published components, no pack holds an archived component
  - sold only in packs: 1% of the single variants (~4,600) have no price, a fifth of them on products whose every variant has none. Each is held by at least one pack; those of draft products only by draft packs. A picked variant that no pack of the right status takes (a draft one when every pack is published) keeps its price
  - fan-out: one hot single variant with its own COUNT stock sits in every variant of 500 published packs (~1,000 pack variants), and one ownerless `pack sleeve` stock fills the packaging slot of 1,000 pack variants; the other packaging slots use the kit packaging
  - a pack's stock links (`VariantInventory`) come from `refreshBundleStock`, its listing from `refreshListing`, as in the API
  - packs au choix: 30% of the pack variants add a choice slot (quantity 2 or 3). Half of them pick from a collection (one option with `picks`, a surcharge of 0 or 50), the others offer 2 or 3 single variants (surcharges of 0, 100 and 200, in `BundleOptionPrice`). A pack variant with a choice slot has no `VariantInventory` of its own, as in the API
- collections: one per 2,000 products (50 at 100,000), even without packs, each holding 40 published single products (all of them when there are fewer), named in English and French (`smoky picks 1`, `sélection fumée 1`)
- two live languages: English (`en`, the default) and French (`fr`); every category, attribute, value and product is written in both, stocks and orders use English
- 1 customer per product (100,000) and a dev admin (`admin@seed.spiceworld.test` / `spice-world-admin`, owner of the Spice World organization, two-factor setup on first sign-in), all under `@seed.spiceworld.test` and recreated on each run; other users are kept
- the Spice World payment account (`PaymentAccount`), kept across runs like the auth tables: a run without one opens a Stripe Connect test account the way `POST /payment-account/link` does, in `ACTION_REQUIRED` until the owner completes its onboarding at `/settings`; with `--offline` (CI, no Stripe) it writes a placeholder `acct_seed_…` instead, whose orders can be read but not paid or refunded. Every seeded order is on that account, with Rechop's fee of the Free plan in `applicationFeeAmount`
- the plan of Spice World (`Subscription`): Max, which its products need, unless it already pays for one. The customer it names does not exist on Stripe: to try a payment, delete the row
- the Spice World legal identity (`Seller`), an invented business the migration writes, kept across runs, exempt from VAT: its orders hold none, though its spices carry a rate of 5.5 % and its packs 20 %
- the Spice World store (handle `spice-world`) of that organization, serving both languages (English the default) on `localhost:4172`, the local storefront
- its stock location `Principal`, with an address, a week of opening hours (closed on Monday and Sunday) and two special dates counted from the day of the seed: a short day in 10 days, then two weeks of holidays, where customers collect one order in six
- its flat rate for France (5.00 € at home, 3.90 € at a relay point); one order in six goes to one of two invented relay points. The merchant has no Boxtal account, so the storefront offers relay delivery only once its keys are saved in Settings > Shipping
- 0.6 order per product (60,000) over the last 90 days, priced by `priceCart`, each placed by one of the buyers (one customer in three, so two thirds of the accounts never order), whose `Customer` sheet starts at their first order, one in four as a guest with another email (`guest.…`, a sheet without an account; a guest's cancelled order has no sheet, name nor address, as after an abandoned checkout), and for products that existed at that time: paid, cancelled and refunded orders, each with one parcel (`Fulfillment`): to prepare, ready, shipped, delivered, or cancelled with its order. About 5% of the lines are published packs, split into child lines by `bundleChildren` as checkout does: the child lines hold the stock and share the pack price in `allocatedAmount`. A pack with a choice slot gets random choices (a collection member, or one of the offered variants, split over one or two picks): its child lines follow them and the pack line keeps their `configKey`. `onHand` is the stock left today, after the past sales; paid orders reserve their stock on top of it. No PENDING order: its fake Stripe session could never be cancelled or reconciled
- carts for one customer in 50 (2,000 at 100,000), each on the shopper's `Customer` sheet (opened for those who never ordered), 1 to 3 lines of sellable variants. When published packs with a choice slot exist (there are no packs below 34 products), each cart has a one-in-two chance to start with one, with random choices. `checkLines` then fits each cart to the stock as the cart API counts it: a short line drops to what is left, a line that cannot be sold is removed. They are written by `writeCartSelections`, the single writer of `CartItemSelection` and `CartItem.c_configKey`, so cart line ids are random UUIDv7
- 8 demo merchants (`merchants.ts`, organizations `demo-…`), dropped and recreated on each run, one per state of `/platform`: two that sell, one ready without a sale, five stopped at a different setup step, one of them with a Stripe account waiting for information. Their payment accounts are placeholders (`acct_seed_…`) and their owners have no password: they fill the platform screens, nobody signs in as them. The dev admin opens `/platform` once two-factor is set up

**Usage:**

```bash
bun run load/seed.data.ts        # 100,000 products
bun run load/seed.data.ts 2000   # any count up to 106,886 (103,680 distinct single names), checked before the reset
bun run load/seed.data.ts 100 --offline   # no Stripe call: a placeholder payment account
```

Before the commit it checks the derived data with the drifts the tests use (`listingDrift`, `surchargeDrift`, `usageDrift`, `reservedDrift`, `fulfillmentDrift`, `bundleStockDrift`, `allocationDrift`, `taxDrift`, `cartKeyDrift` from `tests/utils/drift.ts`): any drift throws and rolls the whole seed back.

After the commit it runs `VACUUM (ANALYZE)`: without it, the first reads after a bulk load rewrite every page and the dashboard hits the 8s statement timeout. A failure there keeps the seeded data: rerun `VACUUM (ANALYZE)` alone, no new reset needed.

Reproducible: random choices use a fixed seed and ids are deterministic (sequential UUIDs, `md5` for rows created in SQL), so two runs with the same count produce the same products, packs, collections, variants, stocks, order structure and cart contents (variants, quantities and choices, not the cart line ids, which `writeCartSelections` draws as UUIDv7). Timestamps follow the run time and password hashes are salted, so they differ between runs.

### `serve-domain.ts`

Makes a store serve more domains, or fewer with `--remove` (`addDomains`, `removeDomains`, the only writers of `StoreDomain` and of its shop MCP resource): the storefront answers on them, Better Auth trusts their origin and the shop MCP accepts tokens for them. Only the platform writes domains: no route takes one, until a store can prove it owns its domain (DNS verification, multi-store PR 16). No origin lives in an environment variable: production gets its domain from the migration that creates the stores, a PR preview from this script (`.github/workflows/preview.yaml`), a local database from the seed, or from this script to keep its data.

```bash
DATABASE_URL=<url> bun load/serve-domain.ts spice-world localhost:4172
DATABASE_URL=<url> bun load/serve-domain.ts --remove spice-world localhost:4172
```

A server keeps a domain for 30 seconds (`lib/hosts`): every instance stops serving and trusting a removed domain within that time. `--remove` then needs the server's environment (`lib/env.ts`), with `STOREFRONT_SOCKET` and `PROXY_SECRET` to purge the storefront: it drops every page tagged `host:<domain>`, waits those 30 seconds and drops them again, since an API process can still answer from its memory until then. It fails when the storefront still rejects a purge after its retries: run the same command again, which purges the domains even when they are already removed. Wait for it to finish before giving the domain to another store, and remove the domain from the tunnel too, so the server stops answering on it.

For production, from a machine with root access to the server, bring its storefront socket here first:

```bash
ssh -fNL /tmp/shop.sock:/var/lib/rechop/production/shop.sock root@<address>
STOREFRONT_SOCKET=/tmp/shop.sock PROXY_SECRET=$(ssh root@<address> cat /etc/rechop/production.secret) \
  DATABASE_URL=<url> bun load/serve-domain.ts --remove <store> <host>
```

### `app-role.ts`

Gives `rechop_app` a password and checks it is bound by row security. A migration creates that role without a password: not superuser, no `bypassrls`, owner of nothing, so every merchant table shows it only the rows of the organization in `app.organization_id` (`withTenant`). The server connects with it; migrations, the seed and these scripts keep the owner's URL. The script connects as the owner, sets the password, then connects as the role and fails unless it is neither superuser nor `bypassrls`, reads no product outside a merchant transaction and reads every product inside them. It prints the role's URL.

- PR preview: a new random password per run (`.github/workflows/preview.yaml`), the URL goes to the preview's settings.
- Production: the GitHub secret `APP_DATABASE_PASSWORD`, after each migration (`.github/workflows/production.yaml`), the URL goes to the release's settings.
- Tests: not used. `tests/utils/db-manager.ts` connects with the owner's URL, so `isolation.test.ts` fails if the server stops taking the role.
- Local: not needed. The server takes the role `rechop_app` on every connection (`src/lib/db/index.ts`), so it is bound by row security with the owner's URL too.

```bash
DATABASE_URL=<owner url> APP_DATABASE_PASSWORD=$(openssl rand -hex 24) bun load/app-role.ts
```

### `load.test.ts`

Load testing suite using Bombardier for API performance benchmarking.

**What it tests:**

- `/products` endpoint under high load
- `/products?sortBy=priceMin` with sorting
- `/categories` endpoint
- Stress test with 500 concurrent connections

**Metrics measured:**

- RPS (Requests per second)
- Latency percentiles (p50, p95, p99)
- Success/error rates

**Usage:**

```bash
bun test load/load.test.ts
```

**Requirements:**

- `bombardier` installed: `brew install bombardier` (macOS)
- Server running on port 3001

**Note:** Test database setup/teardown is currently disabled (commented out).
