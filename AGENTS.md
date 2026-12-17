# Rechop

Bun monorepo: `apps/server` (Elysia, Drizzle, Better Auth, Stripe), `apps/dashboard` and `apps/storefront` (React on Furin, Eden Treaty), `packages/ui` (shadcn), `packages/emails`.

Verify a change with `bun check <file>`, `bun run biome check <file>`, and from `apps/server`, `bun run test tests/<file>` for the test files you touched.

## Derived data

Keep derived (denormalized) data exact by design, never by repair:

- It lives in a derived table written only by its single refresh function (`ProductListing` and `PriceListListing`, written only by `refreshListing`). `PriceListListing` keeps, per price list and product, what the list sells alone and at which prices, and has a row only where the list prices a variant sold alone: every store on a list reads the same rows, so creating a store or changing its list writes none.
- `ShelfListing` keeps the stock state, total and level of each product per stock pool and price list (a shelf, one `Shelf` row), for every shelf a store sells from: `refreshListing` calls `refreshShelves`, its only writer, for all of them. A shelf is filled in the background, `SHELF_BATCH` products a transaction, when a store starts using it (`openShelf`) or its pool changes locations (`restartShelves`): until `Shelf.ready`, only the dashboard's stock filter, sort and counters may lag, and `preparing` says so. Orders, badges and quantities are never late: `shelfStates` reads the stored state once the shelf is ready and counts it from the levels before. A fill first marks the shelf as started (`startShelf`), in a transaction that locks that shelf alone, so the mark is newer than any edit that did not count it, then waits for every transaction older than that mark to end, so an edit that did not count the shelf yet is committed before the first batch, without a lock on the price list. `fillShelves` runs after the commit, any later read resumes a fill that stopped, and it empties the shelves no store uses.
- A derived column that must sit on its source table, because an index or a generated column reads it, carries the `c_` prefix in its database name (`Inventory.c_minPerUnit`, written only by `refreshPerUnit`).
- Stock lives in `InventoryLevel`, one row per stock and location, and `Inventory.c_onHand` and `c_reserved` are its sums: `moveLevels` alone writes the levels and both totals, in one call (`dropEmptyLevels` only removes zero rows before a location is deleted). A store sells the levels of its stock pool's locations (`leftIn`).
- An order ships in parcels (`Fulfillment`), one per location it leaves from, created at checkout by `splitParcels`; `OrderItemInventory` says what each holds, with one row without a stock for an item that draws none, so a parcel is never empty. A parcel's status moves with its stock: only `advanceFulfillment` (one step forward, its order paid) and `cancelParcels` (the parcels not shipped of an order cancelled, refunded or replaced) update it. How far an order is (`shipping`) is not stored: `shippingOf` reads its least advanced parcel. `fulfillmentDrift` checks it all after every test file.
- `CartItem.c_configKey` is the sha256 of the canonical text of a line's `CartItemSelection` rows (`configKey()`): `writeCartSelections` alone writes both, adding lines and dropping the choices an admin removes (options, slots, variants, collection memberships), called before the structural delete.
- `VariantInventory` is both: a source table for a single product's variants, written by `linkStock` and `updateVariants`, and a derived table for a pack's variants, written only by `refreshBundleStock`.
- Refresh it in the same transaction as every write to the source, after taking the locks in the shared order: locales, then stores, then price lists (`lockPricedStores` takes the stores FOR SHARE, then their lists FOR KEY SHARE, in every write that prices in a store or edits a product a store already prices, passed as `held`; a store that changes its prices takes its list FOR NO KEY UPDATE before counting the stores still on it, and FOR UPDATE once it releases it, then every product priced by the list it leaves or copies, FOR NO KEY UPDATE, in one statement, and bumps their version, so no refresh writes a row for a list that is going, two stores leaving one list never both keep it, two stores never both drop a published product's last prices, and a product edit read before the change is refused as stale), then the stock pool and locations (checkout takes its store's pool FOR SHARE and the pool's locations FOR KEY SHARE through `lockSelling`; every other stock move takes the locations it touches FOR KEY SHARE; a change of a pool's locations takes the pool, then every location it had or gets, FOR UPDATE, and a location's delete takes every location FOR UPDATE), then the shelves (a store that changes pool or prices takes the one it leaves and the one it joins FOR NO KEY UPDATE, so neither looks unused while the other store commits; a store create or patch always takes its pool FOR SHARE first; a fill takes its pool FOR SHARE, then its shelf FOR NO KEY UPDATE, or FOR UPDATE to empty one no store uses; `refreshShelves` takes the used ones FOR KEY SHARE after the products, which only an unused shelf being emptied makes wait), then inventories (the stock's row lock, FOR UPDATE, guards all its levels), then variants, then products, then collections, then their memberships (`CollectionProduct`), then carts (by store id, then user id), then the store's order counter (`nextOrderNumber`, last), each by id, all up front. An order's own row comes before all of these, FOR NO KEY UPDATE, so deleting a discount code it holds is refused instead of waiting: a cancel, a refund and a checkout that replaces the customer's unpaid orders (`lockReplaced`) take it first, and a step of a parcel takes it FOR SHARE, so two parcels move at once but never during a refund. Then its parcels by id, FOR NO KEY UPDATE (`lockParcels`), before the locations and the stocks they draw from. Discounts, then codes by id, then the user come after the stock and before the products a stock move refreshes (`lockOffers`, `moveUses`). `lockLocales` takes the languages FOR SHARE in every write that creates, edits or removes a translation; a write that touches no translation, like a delete or a product-only collection edit, cannot change what a language is missing and skips it. No periodic sync job.
- One exception: a counter that a single function moves by a delta, under its row lock, exactly once per status-guarded order transition. `shiftStock` moves `InventoryLevel.reserved` through `moveLevels` (reserve, release, fulfil, return), at the location of each parcel, since recomputing it would rescan every open order line of a shared stock on each checkout; `moveUses` moves `DiscountCode.used` the same way. A migration or the seed may set such a counter once in bulk from the orders, the same sums `reservedDrift` (per stock and location) and `discountUsedDrift` check after every test file; `levelDrift` checks the totals against the levels.
- `StoreOrderCounter.last` hands out each store's order numbers: `nextOrderNumber` alone moves it, in the checkout transaction and last in the lock order, so numbers run from 1001 without a gap (a rollback undoes its increment). A migration or the seed may set it once from the orders; `orderNumberDrift` checks it after every test file.
- Add each new derived table or `c_` column to `lint/derived-data-writers.grit`, which rejects writes from any other function.

## Operations in a PATCH body

A PATCH edits a nested collection with `{ create?, update?, delete? }`, built by `operations()` in `modules/shared.ts` (`translationEdits()` for texts keyed by locale):

- Use it for items that have their own id or locale and their own fields: variants, stocks, images, attributes, attribute values, translations.
- Do not use it for a plain scalar field, which is an optional property. Responses keep maps (`name: { fr: "épices" }`).
- A set of references to resources that live elsewhere takes `{ add?, remove? }`, built by `references()`: `collections` on a product, `products` on a collection, `products` on a store (what the store sells: the server turns them into the exception rows of `StoreProduct`, which hold the removed products of an `ALL` store and the only products of a `SELECTED` one). Adding one already there, or removing one that is not, is a no-op. Only an ordered list is replaced whole: `productIds` on a collection, to reorder it, and `slots` on a pack variant, whose options are matched by what they hold (a slot or an option left as it was writes nothing).
- Empty is a no-op: `{}`, an omitted operation or an empty list changes nothing, and a PATCH that changes nothing returns the resource without bumping its version.
- An id or a locale appears once across the operations, and an update changes at least one field.
- 404 is for the resource in the URL, 422 for a body reference that does not resolve, with its ids or locales, and 409 for a state conflict (stale version, language already there).
- A single PATCH lists every unresolved reference at once in `PATCH_REJECTED` (`details.problems`), through `patchProblem()`.

## Working environment

- One thread, one worktree from `origin/main`, one PR. Never commit from a checkout another session uses.
- `bun scripts/thread-env.ts up` gives the worktree its own Postgres and points its `apps/server/.env` at it (`--copy-dev` fills it with a copy of the dev database, for browser checks and queries at real size). The pre-push hook runs against it. Never migrate or seed the shared dev database, and never push with `--no-verify`.
- `bun scripts/worktree-clean.ts` lists the worktrees and branches whose PR is merged; `--apply` removes them with their `.thread-env` database, so dump any local data you want to keep first.

## New features

Before any code, write a spec artifact: the data model, the phases, how two market products solve it (Shopify, Medusa, Katana...), and the open decisions numbered Q1..Qn. Code starts once the user has validated it: features coded before a validated spec were redone (#38). Each phase is one PR from `origin/main`, under 100 files so the review bot still reads it.

## Before saying "ready"

These are the completion criteria; how you meet them is up to you. Past threads said "done" on a signal (a 200, green CI, a dev page) while the effect was missing, and the user found the gaps.

- The effect is shown: the response and the row it wrote, the refused call after a revoke, a screenshot after the click. Green CI counts once you checked the test job ran.
- Each surface the change could touch is done or named as untouched: routes and OpenAPI, MCP tools, dashboard, storefront, translations (text, `alt`), seed, migrations on real data. Each of these was once found missing by the user.
- A change to SSR, hydration, translations or routing is also checked in a production build: Paraglide and hydration bugs showed only there.
- A list, search or query change is timed on real-size data (`thread-env up --copy-dev`): a search over 490K variants timed out only in preview.
- A change to auth, store isolation, locks or derived data, or a feature spanning many files, gets one final review by the `reviewer` agent, given the spec and not your conclusions. Authors never found those blockers; a fresh reviewer did. Skip it for small, local changes.
- A defect found inside the scope is fixed, not offered. Setup steps (env secrets, remotes) are yours, except destructive or outward-facing ones.
- A breaking API change states its deploy order in the PR: `locale` turning required caused a 500 in production.

## Delegating

Delegate when parts are independent (one spec phase each, in parallel) or when reading many files would only bring back a conclusion; otherwise work yourself. A child knows only its brief: give it the goal and why, the spec, the decisions already made, and what "ready" means. Each child works in its own worktree with its own `thread-env`. Use Opus 5.5 at high effort by default. Use Fable 5.2 instead only for very hard architecture or review work: a multi-PR plan, cross-store isolation, auth, concurrency.

## Infrastructure

Production and the previews run on one server, described in `infra/README.md`: native Bun processes under systemd, no container, reached only through Cloudflare Tunnel. A change in `infra/` is checked by the CI job `Deploy to a server`, and reaches the server only when its setup is run again.

`sst.config.ts` keeps the names that key its state, even where they still say `spice-world`: the app name, and the first argument of every resource (its Pulumi name). Renaming one deletes and recreates the resource, and for `spice-world-db` that is the production database. Rename a resource's own `name` property instead, or move it with `aliases`, and check that `sst diff --stage production` replaces and deletes nothing.

## Rules no lint can check

- Tests use no mocks, except for third-party services (email, UploadThing, Stripe).
- Never wrap Eden calls in helpers (`unwrap`, etc.): destructure `{ data, error }` and handle the error where the call is made.
- Tests run in `describe.concurrent` and stay isolated from each other, unless they share a global spy.
- Never work around a Furin problem (bug, missing API, wrong types, dev/build error) in app code. Stop, report it to the user with a minimal reproduction, and fix it in the framework itself. No workaround is accepted, not even a temporary one.
