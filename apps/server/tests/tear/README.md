# tear route-level model tests

These are integration tests driven by tear's model-test runner (`tear test`). They talk to the real
Elysia routes through Eden Treaty (`@elysia/eden`) and assert invariants after every step.

No property-based tests of pure functions here. No direct service calls for behaviour under test:
actions go through `treaty(router, { headers })`, plus `auth.handler(...)` for the real Better Auth /
Stripe webhook route.

## Files

- `harness.ts` — creates an isolated Postgres database with the migrations (the same setup as
  `tests/setup.ts`), fixes `DATABASE_URL`, drops the database on process exit, calls tear's
  `releaseBoot()` so `Bun.SQL` is not the host-boot proxy when server modules load (otherwise
  `instanceof SQL.PostgresError` in `catchConstraints` fails and constraint errors surface as 500),
  and installs the third-party HTTP stubs.
- `env.ts` — loads `apps/server/.env` when the tear host process does not inherit it.
- `stubs.ts` — `installStubs()` stands in for third-party HTTP services (Vercel CDN purge, Google
  address validation, Resend, Pwned Passwords). Keep calling it at the start of every host `open`;
  it is idempotent after the harness call.
- `../orders/tear-smoke.tear.ts` — minimal working example.

## Boilerplate

```ts
import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { assert, choice, expect, host, test } =
  await import("@anomaly/tear/mbt");
const {
  createSessionCookie,
  createShopper,
  createTestVariant,
  mockStripe,
  shippingAddress,
  LOCALE,
} = await import("../utils/helper");
```

Why the dynamic imports:

- Import `harness` **first** (static): it sets `DATABASE_URL`, releases tear's boot hooks and
  prepares the DB before any server module loads `lib/env` / `lib/db`.
- Everything else uses top-level `await import(...)` so it is evaluated after the harness.
- Declare tear's assertion function with an explicit type:
  `const mbt = await import("@anomaly/tear/mbt"); const assert: typeof mbt.assert = mbt.assert;`
  (TS2775 otherwise requires every name in an assertion call target to be typed).
- When calling the Stripe webhook/auth HTTP routes many times, send a unique `x-forwarded-for`
  header per request (Better Auth rate limit is 100 requests per 10s by IP).

## tear API gotchas

- `assert(condition, "stable-name", "optional message")` is best.
- tear's `expect(actual, "name")` only has `.toEqual(expected)` and `.toMatch(partial)` — **not**
  `.toBe` / `.toThrow`.
- Every assertion name should be stable and unique per test; failures shrink by that name.
- `choices(w)` must be synchronous and must only read `w.snapshots` / `w.apps` / `w.state`; return
  `choice<Act>(action, weight?)`. Empty list ends the trial.
- Local host shape:
  `host<App, Action, Reply, Snap>({ open, act, observe?, close? })`.
  `open` creates one isolated fixture world per trial. `observe` returns JSON snapshots;
  `act` performs an action against the real route and returns a reply.
- `concurrency: 2` (or 3) sends 2+ actions in the same round/tick. This is how races are found.
- `test<Action, State, { hostName: typeof hostName }>({ id, maxSteps, concurrency, hosts, state, choices, act, reply?, check })`.
  `state` is optional JSON-only bookkeeping when snapshots alone are not enough.
- The trial calls `check` at step 0 (after `open` + `observe`) and after every quiet step.

## Invariants and drifts

- Read state via route GETs (e.g. `admin.orders({ id }).get()`) and/or DB reads on `testDb` (like
  existing integration tests do).
- `tests/utils/drift.ts` exports the derivations to assert empty: `listingDrift`,
  `priceListListingDrift`, `levelDrift`, `usageDrift`, `reservedDrift`, `discountUsedDrift`,
  `bundleStockDrift`, `allocationDrift`, `cartKeyDrift`, `orderDiscountDrift`,
  `orderNumberDrift`.
- Assert business invariants too: stock conservation, non-negative stock/reserved, a code used no
  more than its limit, one transition wins, version conflicts, tenant isolation, exact totals.

## Run

```sh
cd apps/server
bunx tear test tests/orders/tear-smoke.tear.ts --runs 20 --concurrency 2
```

Useful flags: `--seed N`, `--replay TOKEN --twice`, `--plant-bug`, `--keep-going`, `--time 2m`,
`--jobs 1`. Keep `maxSteps` around 6-10 and `--runs` around 20-40 while authoring; raise later.
Use `TEAR_OPEN_TIMEOUT_MS=45000 TEAR_CALL_TIMEOUT_MS=45000` when the machine is under load: tear's
default 10s host-open timeout can trip while the host process imports the whole server and runs
migrations.

Run the whole route-level suite serially (one host process per file):

```sh
bun run test:tear
```

Files:

- `tests/tear/order-hold-races.tear.ts` — last-unit checkout races, pay-vs-cancel, double cancel/paid webhook.
- `tests/tear/cart-promotions.tear.ts` — usage-limited codes, cart price vs variant edit, concurrent cart mutations.
- `tests/tear/product-patch-races.tear.ts` — same-version product PATCH conflicts, price/stock/publish races, invalid PATCH.
- `tests/tear/stock-races.tear.ts` — shared stock pools, location/pool changes, bundle stock.
- `tests/tear/store-prices-races.tear.ts` — shared price lists, store detaching, assortment edits, version conflicts.
- `tests/tear/tenant-isolation.tear.ts` — cross-tenant route lockout, cross-tenant references, store/shopper isolation.
- `tests/tear/catalog-patch-races.tear.ts` — category/collection/locale version races, `PATCH_REJECTED`, delete races.
- `tests/tear/fulfil-refund-races.tear.ts` — fulfil/refund/cancel transitions, duplicate webhooks, order-number invariants.
- `tests/tear/pricing-totals-races.tear.ts` — totals/shipping/expected total, percent floor, combos/caps, quote-vs-price races.
- `tests/tear/expiry-reconcile-races.tear.ts` — expired holds, reconcile, late paid webhooks, contiguous order numbers.
- `tests/tear/bundle-assembly-races.tear.ts` — pack slots/components, bundle stock derivation, assembly/disassembly races.
- `tests/tear/location-pool-behavior.tear.ts` — locations/pools/transfers/rebalances/delete guards vs orders and stock.
- `tests/tear/product-behavior-races.tear.ts` — product create/patch/bulk/delete, variants, images, translations, publish validation.
- `tests/tear/category-behavior-races.tear.ts` — category attributes/values/images/translations, deletes and concurrent PATCHes.
- `tests/tear/collection-behavior-races.tear.ts` — ordered memberships, references, translations, delete races.
- `tests/tear/store-behavior-races.tear.ts` — store lifecycle/locales/assortment/pool/price-list races.
- `tests/tear/discount-behavior-races.tear.ts` — discount CRUD/rules/stacking/gifts/usage/attempts races.
- `tests/tear/cart-pack-races.tear.ts` — configKey selections, pack/gift cart lines, quote/checkout races.
- `tests/tear/auth-routes-races.tear.ts` — API keys, scopes, roles, revocation and sign-in rate limits.
- `tests/tear/isolation-deep-races.tear.ts` — deeper cross-tenant/store isolation across every module.
- `tests/tear/mcp-behavior-races.tear.ts` — MCP auth/tools parity with HTTP routes and races.
