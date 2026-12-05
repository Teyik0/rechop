# Spice World

Bun monorepo: `apps/server` (Elysia, Drizzle, Better Auth, Stripe), `apps/dashboard` and `apps/storefront` (React on Furin, Eden Treaty), `packages/ui` (shadcn), `packages/emails`.

Verify a change with `bun check <file>`, `bun run biome check <file>`, and from `apps/server`, `bun run test tests/<file>` for the test files you touched.

## Derived data

Keep derived (denormalized) data exact by design, never by repair:

- It lives in a derived table written only by its single refresh function (`ProductListing`, written only by `refreshListing`).
- A derived column that must sit on its source table, because an index or a generated column reads it, carries the `c_` prefix in its database name (`Inventory.c_minPerUnit`, written only by `refreshPerUnit`).
- Refresh it in the same transaction as every write to the source, after taking the locks in the shared order: inventories, then variants, then products, each by id, all up front. No periodic sync job.
- One exception: `Inventory.reserved` is a counter that `moveStock` moves by a delta, under the inventory row lock, exactly once per status-guarded order transition (reserve, release, fulfil). Recomputing it would rescan every open order line of a shared stock on each checkout. A migration or the seed may set it once in bulk from the open orders (PENDING, PAID), the same sum `reservedDrift` checks after every test file.
- Add each new derived table or `c_` column to `lint/derived-data-writers.grit`, which rejects writes from any other function.

## Rules no lint can check

- Tests use no mocks, except for third-party services (email, UploadThing, Stripe).
- Never wrap Eden calls in helpers (`unwrap`, etc.): destructure `{ data, error }` and handle the error where the call is made.
- Tests run in `describe.concurrent` and stay isolated from each other, unless they share a global spy.
