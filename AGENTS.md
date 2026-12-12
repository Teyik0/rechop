# Rechop

Bun monorepo: `apps/server` (Elysia, Drizzle, Better Auth, Stripe), `apps/dashboard` and `apps/storefront` (React on Furin, Eden Treaty), `packages/ui` (shadcn), `packages/emails`.

Verify a change with `bun check <file>`, `bun run biome check <file>`, and from `apps/server`, `bun run test tests/<file>` for the test files you touched.

## Derived data

Keep derived (denormalized) data exact by design, never by repair:

- It lives in a derived table written only by its single refresh function (`ProductListing`, written only by `refreshListing`).
- A derived column that must sit on its source table, because an index or a generated column reads it, carries the `c_` prefix in its database name (`Inventory.c_minPerUnit`, written only by `refreshPerUnit`).
- `CartItem.c_configKey` is the sha256 of the canonical text of a line's `CartItemSelection` rows (`configKey()`): `writeCartSelections` alone writes both, adding lines and dropping the choices an admin removes (options, slots, variants, collection memberships), called before the structural delete.
- `VariantInventory` is both: a source table for a single product's variants, written by `linkStock` and `updateVariants`, and a derived table for a pack's variants, written only by `refreshBundleStock`.
- Refresh it in the same transaction as every write to the source, after taking the locks in the shared order: locales, then stores, then inventories, then variants, then products, then collections, then their memberships (`CollectionProduct`), then carts (by store id, then user id), then the store's order counter (`nextOrderNumber`, last), each by id, all up front. `lockLocales` takes the languages FOR SHARE in every write that creates, edits or removes a translation; a write that touches no translation, like a delete or a product-only collection edit, cannot change what a language is missing and skips it. No periodic sync job.
- One exception: a counter that a single function moves by a delta, under its row lock, exactly once per status-guarded order transition. `moveStock` moves `Inventory.reserved` (reserve, release, fulfil), since recomputing it would rescan every open order line of a shared stock on each checkout; `moveUses` moves `DiscountCode.used` the same way. A migration or the seed may set such a counter once in bulk from the orders, the same sums `reservedDrift` and `discountUsedDrift` check after every test file.
- `StoreOrderCounter.last` hands out each store's order numbers: `nextOrderNumber` alone moves it, in the checkout transaction and last in the lock order, so numbers run from 1001 without a gap (a rollback undoes its increment). A migration or the seed may set it once from the orders; `orderNumberDrift` checks it after every test file.
- Add each new derived table or `c_` column to `lint/derived-data-writers.grit`, which rejects writes from any other function.

## Operations in a PATCH body

A PATCH edits a nested collection with `{ create?, update?, delete? }`, built by `operations()` in `modules/shared.ts` (`translationEdits()` for texts keyed by locale):

- Use it for items that have their own id or locale and their own fields: variants, stocks, images, attributes, attribute values, translations.
- Do not use it for a plain scalar field, which is an optional property. Responses keep maps (`name: { fr: "épices" }`).
- A set of references to resources that live elsewhere takes `{ add?, remove? }`, built by `references()`: `collections` on a product, `products` on a collection. Adding one already there, or removing one that is not, is a no-op. Only an ordered list is replaced whole, to reorder it (`productIds` on a collection).
- Empty is a no-op: `{}`, an omitted operation or an empty list changes nothing, and a PATCH that changes nothing returns the resource without bumping its version.
- An id or a locale appears once across the operations, and an update changes at least one field.
- 404 is for the resource in the URL, 422 for a body reference that does not resolve, with its ids or locales, and 409 for a state conflict (stale version, language already there).
- A single PATCH lists every unresolved reference at once in `PATCH_REJECTED` (`details.problems`), through `patchProblem()`.

## Infrastructure

`sst.config.ts` keeps the names that key its state, even where they still say `spice-world`: the app name, and the first argument of every resource (its Pulumi name). Renaming one deletes and recreates the resource, and for `spice-world-db` that is the production database. Rename a resource's own `name` property instead, or move it with `aliases`, and check that `sst diff --stage production` replaces and deletes nothing.

## Rules no lint can check

- Tests use no mocks, except for third-party services (email, UploadThing, Stripe).
- Never wrap Eden calls in helpers (`unwrap`, etc.): destructure `{ data, error }` and handle the error where the call is made.
- Tests run in `describe.concurrent` and stay isolated from each other, unless they share a global spy.
- Never work around a Furin problem (bug, missing API, wrong types, dev/build error) in app code. Stop, report it to the user with a minimal reproduction, and fix it in the framework itself. No workaround is accepted, not even a temporary one.
