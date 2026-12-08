# Load Scripts

Scripts for populating the database with test data.

## Scripts

### `seed.data.ts`

Resets the catalog and orders (identities included), then seeds a fine-food spice shop, all in one transaction: a failure before the commit leaves the database as it was and exits with a non-zero code.

**What it creates:**

- 8 categories (peppers, spices, chillies, vanilla, herbs, blends, salts, teas and infusions), 2 attributes each
- 100,000 products named `base origin range house` (e.g. `smoked paprika from hungary grand cru maison verdier`), 85% published, 10% draft, 5% archived, created over the last 400 days
- 5 variants and 2 images per product; prices follow the weight for products sold by weight
- Stocks named like the dashboard does (`product`, `product · value`, `product · values`), in every layout:
  - one COUNT stock per variant by default
  - one shared MASS stock for products whose variants carry a `weight` value (`VariantInventory.quantityPerUnit` from the weight)
  - one stock per `harvest` value for half the products of chillies and vanilla
  - kits (~5%): each variant also draws one unit from a shared, ownerless packaging stock (`kraft pouch`, `glass jar`, `gift box`)
  - bundles (~2%): `BUNDLE` products whose variants each hold one variant of two standard products (`BundleItem`), tracked or not, and draw from their stocks through them
  - untracked (~3%): variants without stock
- two live languages: English (`en`, the default) and French (`fr`); every category, attribute, value and product is written in both, stocks and orders use English
- 1 customer per product (100,000) and a dev admin (`admin@seed.spiceworld.test` / `spice-world-admin`, two-factor setup on first sign-in), all under `@seed.spiceworld.test` and recreated on each run; other users are kept
- 0.6 order per product (60,000) over the last 90 days, priced by `priceCart`, each placed by one of the buyers (one customer in three, so two thirds of the accounts never order) and for products that existed at that time: paid, fulfilled, shipped, delivered, cancelled and refunded orders. `onHand` is the stock left today, after the past sales; paid orders reserve their stock on top of it. No PENDING order: its fake Stripe session could never be cancelled or reconciled

**Usage:**

```bash
bun run load/seed.data.ts        # 100,000 products
bun run load/seed.data.ts 2000   # any count up to 103,680 (distinct names), checked before the reset
```

Before the commit it checks the derived data with the drifts the tests use (`listingDrift`, `usageDrift`, `reservedDrift` from `tests/utils/drift.ts`): any drift throws and rolls the whole seed back.

After the commit it runs `VACUUM (ANALYZE)`: without it, the first reads after a bulk load rewrite every page and the dashboard hits the 8s statement timeout. A failure there keeps the seeded data: rerun `VACUUM (ANALYZE)` alone, no new reset needed.

Reproducible: random choices use a fixed seed and ids are deterministic (sequential UUIDs, `md5` for rows created in SQL), so two runs with the same count produce the same products, variants, stocks and order structure. Timestamps follow the run time and password hashes are salted, so they differ between runs.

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
