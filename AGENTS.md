# Project

A full-stack e-commerce platform.
Key features: product management, categories with dynamic attributes, user authentication, order processing.

## Structure

**apps/server** (port 3000): Elysia API with Drizzle, Better Auth, Stripe

- `/src/modules`: Business logic (products, categories, orders)
- `/drizzle/schema.ts`: Database models

**apps/dashboard** (port 5174): React/Furin admin dashboard

- Uses Eden Treaty for type-safe API calls
- TanStack Form for form management
- shadcn/ui components

**apps/storefront** (port 4172): React/Furin storefront

- Uses Eden Treaty for type-safe API calls
- TanStack Form for form management
- shadcn/ui components

**packages/emails**: React Email templates
**packages/ui**: UI shadcn shared components

# Relevant code sample

using @elysia/eden in the frontend to fetch data from the elysia backend

```ts
api.<route>(<params>).<method>(<body>)
// example:
const { data, status, error } = await api.attributes({ id: testAttr.id }).get();
const { data, status, error } = await api.attributes.post(newAttrData);
```

- MUST NOT wrap Eden calls in helpers (`unwrap`, etc.): destructure `{ data, error }` and handle the error inline, right where the call is made (loader, action...)

# Code rules

- GUIDELINE correctness > completeness > speed. each phase must be thorough before proceeding
- MUST always create the feature using the fewest possible lines of code. The best code you can produce is the one you never write.
- MUST always use Bun, not npm/node/pnpm
- MUST reuse backend models in frontend, no type duplication
- MUST always use async/await, never `.then()`/`.catch()` chains
- MUST NOT write any comment (`//`, `/* */`, JSDoc, JSX `{/* */}`): 0 comments allowed. Names and code must explain themselves. Only tool directives (`biome-ignore`, `@ts-expect-error`) are allowed
- MUST ABSOLUTELY propose YOUR recommendations (considering production-grade / industry standard apps) AND alternatives, regardless of what the user prompts
- MUST check for type error after diff: `bun check <file_path>`
- MUST check for lint error after diff: `bun run biome check <file_path>`
- MUST create test without any mock, the only exception is third party such as the image upload (utapi)

## Required code examples in responses

- MUST include a concrete code example and its target file path for every proposed code change, even when answering a question without editing files.
- MUST also show code for each proposed alternative.
- MUST use the project’s actual names and conventions in examples.
- MUST briefly explain differences, limitations, and effects on type inference.
- MUST distinguish proposed code from changes actually applied and tested.
- Before sending a response, MUST verify that every proposed code change has an accompanying code example; add any missing examples.
- Keep explanations short and let the code explain itself.

## Running the project

**Start development environment**

```sh
cd apps/server && bun dev
cd apps/dashboard && bun dev
cd apps/storefront && bun dev
```

**Formatting, linting and typechecking**

```sh
bun fmt
bun run biome check
bun check -p apps/server
bun check -p apps/storefront
bun check -p apps/dashboard
```

## Task involving backend end change (apps/server)

- MUST ensure for any services that post, patch and getById return the same object, output type should be the same
- MUST strictly follow atomicity principle: one transaction = many change. E.g. creating a product with attributes and category in one API call. Revert all if any part fails
- MUST keep derived (denormalized) data exact by design, never by repair, and make it visible as such:
  - derived data lives in a derived table written only by its single refresh function, never by any other query (e.g. `ProductListing`, written only by `refreshListing`; routes read it through a join and return its fields under their plain names)
  - a derived column that must sit on its source table (an index or a generated column reads it) carries the `c_` prefix in its database name (e.g. `Inventory.c_minPerUnit`, written only by `refreshPerUnit`)
  - refresh in the same transaction as every write to the source, after taking the locks in the shared order (inventories, then variants, then products, each by id, every lock taken up front). No periodic sync job
  - one exception: a counter moved by a delta under its row lock, exactly once per status-guarded transition (e.g. `Inventory.reserved`, moved only by `moveStock`); recomputing it would rescan every open order line of a shared stock. A migration or the seed may set it once in bulk from the open orders (PENDING, PAID), the same sum `reservedDrift` checks
  - tests assert there is no drift (`expectNoDrift` in tests/utils/helper.ts, which also checks `reserved`), including under concurrent writes
- MUST create test that run concurrently and in parallel, each test should be isolated
- MUST use tests/utils/helper.ts pattern when needed
- MUST use expect().toMatchObject() when doing asserting api error call (to avoid type issue)
- MUST check how others test are setup and follow the same pattern
- MUST run the associated file(s) test when an endpoint is modified `bun run test tests/<test_file>`, don't rerun the whole tests suite on each pass
- MUST ABSOLUTELY load and apply `elysia` skill for any backend change
- MUST reject any bad input, no magic behavior (no thumbnail auto assign, no input normalization on server side...)
- MUST express every rule that reads only the request body in the schema (`model.ts`: constraints, `t.Union`, `t.Refine`, shared helpers like `onceEach` in `modules/shared.ts`). Validators and services only check rules that need the database (current row, category, other products). A rule that needs the database on one route stays in its validator for every route: never implement the same rule twice
- MUST write every query (services, tests, seed) with drizzle's typed API first, raw SQL only where drizzle has no API:
  - statement structure through the builder: `select`, `insert().select()`, `update().from()`, `delete().returning()`, `$with`/`with` (data-modifying CTEs included), joins, `.for()`, `onConflictDo*`. Never `db.execute(sql...)` for a query the builder can express
  - conditions and aggregates through helpers: `eq`, `gt`, `and`, `inArray`, `exists`, `count`, `min`, `max`, `asc`/`desc`...
  - `sql` only for what drizzle lacks (window functions, `filter`, `coalesce`, `case`, casts, Postgres functions, DDL, `analyze`), as a typed fragment (`sql<T>`) inside the builder. A correlated scalar subquery is a builder embedded as `sql\`${subquery}\`` (drizzle adds the parentheses)
  - columns only through `${table.column}`, or `rowColumn("old" | "new" | "excluded", column)` from `lib/db.ts`, never a hardcoded quoted name

## Task involving frontend end change (apps/dashboard or apps/storefront)

- MUST ABSOLUTELY load and apply `frontend-design` and `web-design-guidelines` skills for ANY task involving frontend/UI, regardless of what the user asks
- MUST report to the users if the problem come from furin, we should fix furin first if the issue is in it. No workaround
