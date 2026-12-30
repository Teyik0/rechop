# tear model tests

Each `*.tear.ts` drives the real routes through Eden Treaty in seeded sequences of actions, with
concurrent rounds, and checks every invariant and every drift after each step. A failure shrinks to
a minimal case with a `tpbt1_` token. The token replays the same actions, not the same interleaving
in Postgres: replay a race a few times before calling it fixed. `checkout.tear.ts` is the reference
suite: copy its shape.

## Run

From `apps/server`, with the worktree's Postgres up (`bun scripts/thread-env.ts up`, from the repository root):

```sh
bun run test:tear tests/tear/checkout.tear.ts             # every test of a file, 20 runs, a new seed
TEAR_SEED=1797897787 bun run test:tear tests/tear/checkout.tear.ts        # the seed a run printed
bunx tear test tests/tear/checkout.tear.ts --test checkout-offers --runs 50
bunx tear test tests/tear/checkout.tear.ts --test checkout-offers --replay tpbt1_…
```

`bunx tear test` without `--seed` always plays the same sequences. Each process creates its own
database, `test_tear_<pid>_<id>`, and drops it on exit; the next run drops those a killed process
left. Above a load of about 15, a `host timed out` proves nothing: rerun it. Add `--host-stderr` to
see the server's errors.

## Modules

- `harness.ts`: import it first, statically. It creates the database, releases tear's boot hooks,
  then loads the third-party stubs (storefront purge, address validation, email, Pwned Passwords)
  and the Stripe and UploadThing mocks, opens Spice World's Stripe account and puts it on Max. Exports `testDb`,
  `stripe` and `spiceWorldStoreId`. The mock refuses a call that names no merchant account.
- `clients.ts`: `merchantApi(cookie)`, `spiceWorldMerchant()`, `newMerchant()` (on Max, with
  an active Stripe account, whose id is `account`), `newShopper(shop)`, `query` (the locale).
  The server keeps no cart: a shopper holds its `basket`, as a site keeps it in the browser with
  `@rechop/sdk`, and its `checkout.post` sends it as `items` and `discountCode`. Price it with
  `cart.quote.post(basket)`.
- `fixtures.ts`: setup for `open` only, which throws on any refusal: `uniqueName`, `newShop`,
  `newSingle`, `newPack`, `newDiscount`, `percentOff`, `waitForShelf`, `fillCart` (adds to the
  basket, then quotes it and throws on a line short), `placeOrder`,
  `homeOf` (the merchant's first location), `newLocation`, `sendStock`,
  `inStores` (amounts by store id, as a body sends them), `failed` (the error a setup call throws).
- `rounds.ts`: a round's replies, in `State.round: Round<Reply, Before>`. `newRound()` in `state`,
  `startRound(w, before)` in `act`, `w.state.round.replies.push(r)` in `reply`, and in `check`
  `roundOf(w)` gives `{ before, replies, of(...ops) }`, empty when the step sent nothing. For writes
  with a version, `replyOf(op, done, version, sent)` and `assertWrite(reply, refusals)`.
  `watchOverlap()` sends a call, after a few milliseconds if asked, and tells whether another one
  was open at the same time.
- `orders.ts`: what happens at Stripe, on the account each session was opened on. `payWebhook` and
  `expireWebhook` end the session if it is open, send its event and return the status, or null when
  Stripe would send nothing; `disconnectAccount` tells a merchant left Rechop;
  `customerPays` pays, or sends the expired event when the app closed the session first.
  `sessionState` tells the session's status and whether its event was sent, `travel` lapses an order,
  `seenOrder` keeps the fields these take, `CANCEL_LOST` lists the codes of a cancel that came too
  late. `whileClosing(order, moment, request, rival)` sends `rival` at the moment `request` reads or
  closes the order's session.
- `invariants.ts`: `driftBaseline` (end of `open`) and `readDrifts(baseline)` (in `observe`), so a
  trial fails only on the drifts it made; `assertNoDrift`, `codeOf`, `Outcome`, `assertOneWinner`.
  `onePerCustomer(checkouts, customerOf)`: of the checkouts one customer sends at once in a store,
  one is placed and the others get `CHECKOUT_IN_PROGRESS` (`OVERLAPPED`, `isOverlapped`); it returns
  one reply per customer, to compare with the stock. Every suite that offers a checkout uses it.

## Rules

1. One file per domain (`<domain>.tear.ts`), at most 400 lines, 150 per test; several tests are
   several exports, never a seed switch.
2. `choices` reads the snapshot only: never `w.step`, a phase or a "started" flag. It offers no
   action that can no longer change anything, and an empty list ends the trial. A fixed sequence is
   a bun:test.
3. A race is a round: offer the racing action twice with `concurrency: 2`, label it with
   `w.collect` in `check` and require it in `cover` (a percentage of trials). No `Promise.all` in
   one act, no skipped second copy. tear may draw the same choice twice in a round. When one call
   would always finish before the other reaches the contended row, use `whileClosing`.
4. Collect a race label only when both requests were sent and neither was refused before the
   contended row. Every seed must meet `cover`: aim for a label in a third of the trials.
5. Eden at the call site: `act` destructures `{ data, error, status }` and returns JSON. Setup in
   `open` throws on a refusal; `act`, `reply` and `check` only assert.
6. Read error codes with `codeOf` only.
7. Assert facts the app shows, or values the actions chose, never a copy of server logic or the
   test's own bookkeeping. An accepted write is compared with what the action sent.
8. Each reply assertion lists exactly the allowed outcomes, and a refusal is followed by a check
   that nothing changed.
9. Every test checks all drifts every step: `readDrifts(app.baseline)` in `observe`,
   `assertNoDrift` in `check`.
10. Types: the one cast is `reply as Reply`. No `as never`, no hand-written response types: use
    the routers' and `model.ts` types.
11. `@anomaly/tear/mbt` and the shared modules import statically; server modules and
    `../utils/*` load with `await import` after `./harness`.
12. Test ids are `<domain>-<invariant>`, assertion names kebab `subject-fact` and unique in a
    test, ops are verbs (`checkout`, `cancel`).
13. No comments, except a one-line why for an allowed outcome that is not obvious.
14. Actions never write the database nor call `src` internals; the one exception is
    `travel` in `orders.ts`, which puts an order's expiry in the past.
15. `maxSteps` at most 12, and no step cutoff in `choices`. A shopper may try 10 discount codes a
    minute, counting each quote and checkout with a code: `maxSteps` keeps a trial under it.
