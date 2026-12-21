# tear model tests

Each `*.tear.ts` drives the real routes through Eden Treaty in seeded sequences of actions, with
concurrent rounds, and checks every invariant and every drift after each step. A failure shrinks to
a minimal case and replays exactly from its `tpbt1_` token. `checkout.tear.ts` is the reference
suite: copy its shape.

## Run

From `apps/server`, with the worktree's Postgres up (`bun scripts/thread-env.ts up`):

```sh
bun run test:tear tests/tear/checkout.tear.ts             # every test of a file, 20 runs
bunx tear test tests/tear/checkout.tear.ts --test checkout-offers --runs 50
bunx tear test tests/tear/checkout.tear.ts --test checkout-offers --replay tpbt1_…
```

Each process creates its own database and drops it on exit. Add `--host-stderr` to see the
server's errors.

## Modules

- `harness.ts`: import it first, statically. It creates the database, releases tear's boot hooks,
  then loads the third-party stubs (storefront purge, address validation, email, Pwned Passwords)
  and the Stripe and UploadThing mocks. Exports `testDb`, `stripe` and `spiceWorldStoreId`.
- `clients.ts`: `merchantApi(cookie)`, `spiceWorldMerchant()`, `newMerchant()`,
  `newShopper(shop)`, `query` (the locale), `nextIp()`.
- `fixtures.ts`: setup for `open` only, which throws on any refusal: `uniqueName`, `newShop`,
  `newSingle`, `newPack`, `newDiscount`, `percentOff`, `waitForShelf`, `fillCart`, `placeOrder`,
  `homeOf` (the merchant's first location and pool), `newLocation`, `newPool`, `sendStock`,
  `failed` (the error a setup call throws).
- `rounds.ts`: a round's replies, in `State.round: Round<Reply, Before>`. `newRound()` in `state`,
  `startRound(w, before)` in `act`, `w.state.round.replies.push(r)` in `reply`, and in `check`
  `roundOf(w)` gives `{ before, replies, of(...ops) }`, empty when the step sent nothing. For writes
  with a version, `replyOf(op, done, version, sent)` and `assertWrite(reply, refusals)`.
- `orders.ts`: Stripe webhooks, each returning its status, or null when Stripe would send nothing:
  `payWebhook` (completes the session first), `expireWebhook`. `CANCEL_LOST`: the codes of a
  cancel that came too late.
- `invariants.ts`: `driftBaseline` (end of `open`) and `readDrifts(baseline)` (in `observe`), so a
  trial fails only on the drifts it made; `assertNoDrift`, `codeOf`, `Outcome`, `assertOneWinner`.

## Rules

1. One file per domain (`<domain>.tear.ts`), at most 400 lines, 150 per test; several tests are
   several exports, never a seed switch.
2. `choices` reads the snapshot only: never `w.step`, a phase or a "started" flag. A fixed sequence
   is a bun:test.
3. A race is a round: offer the racing action twice with `concurrency: 2`, label it with
   `w.collect` in `check` and require it in `cover` (a percentage of trials). No `Promise.all` in
   one act, no skipped second copy. tear may draw the same choice twice in a round.
4. Eden at the call site: `act` destructures `{ data, error, status }` and returns JSON. Only
   `fixtures.ts` throws, and only in `open`.
5. Read error codes with `codeOf` only.
6. Assert facts the app shows, or values the actions chose, never a copy of server logic or the
   test's own bookkeeping.
7. Each reply assertion lists exactly the allowed outcomes, and a refusal is followed by a check
   that nothing changed.
8. Every test checks all drifts every step: `readDrifts(app.baseline)` in `observe`,
   `assertNoDrift` in `check`.
9. Types: the one cast is `reply as Reply`. No `as never`, no hand-written response types: use
   the routers' and `model.ts` types.
10. `@anomaly/tear/mbt` and the shared modules import statically; server modules and
    `../utils/*` load with `await import` after `./harness`.
11. Test ids are `<domain>-<invariant>`, assertion names kebab `subject-fact` and unique in a
    test, ops are verbs (`checkout`, `cancel`).
12. No comments, except a one-line why for an allowed outcome that is not obvious.
13. Actions never write the database nor call `src` internals; the one exception is order-age
    time travel in the expiry suite, in one local helper.
14. `maxSteps` at most 12, and no step cutoff in `choices`.
