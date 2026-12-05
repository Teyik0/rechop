# Spice World

Bun monorepo: `apps/server` (Elysia, Drizzle, Better Auth, Stripe), `apps/dashboard` and `apps/storefront` (React on Furin, Eden Treaty), `packages/ui` (shadcn), `packages/emails`.

Verify a change with `bun check <file>`, `bun run biome check <file>`, and from `apps/server`, `bun run test tests/<file>` for the test files you touched.

## Derived data

Keep derived (denormalized) data exact by design, never by repair:

- It lives in a derived table written only by its single refresh function (`ProductListing`, written only by `refreshListing`).
- A derived column that must sit on its source table, because an index or a generated column reads it, carries the `c_` prefix in its database name (`Inventory.c_minPerUnit`, written only by `refreshPerUnit`).
- Refresh it in the same transaction as every write to the source, after taking the locks in the shared order: locales, then inventories, then variants, then products, each by id, all up front. `lockLocales` takes the languages FOR SHARE in every write that creates, edits or removes a translation; a write that touches no translation, like a delete or a product-only collection edit, cannot change what a language is missing and skips it. No periodic sync job.
- One exception: a counter that a single function moves by a delta, under its row lock, exactly once per status-guarded order transition. `moveStock` moves `Inventory.reserved` (reserve, release, fulfil), since recomputing it would rescan every open order line of a shared stock on each checkout; `moveUses` moves `DiscountCode.used` the same way. A migration or the seed may set such a counter once in bulk from the orders, the same sums `reservedDrift` and `discountUsedDrift` check after every test file.
- Add each new derived table or `c_` column to `lint/derived-data-writers.grit`, which rejects writes from any other function.

## Rules no lint can check

- Tests use no mocks, except for third-party services (email, UploadThing, Stripe).
- Never wrap Eden calls in helpers (`unwrap`, etc.): destructure `{ data, error }` and handle the error where the call is made.
- Tests run in `describe.concurrent` and stay isolated from each other, unless they share a global spy.
- Never work around a Furin problem (bug, missing API, wrong types, dev/build error) in app code. Stop, report it to the user with a minimal reproduction, and fix it in the framework itself. No workaround is accepted, not even a temporary one.
