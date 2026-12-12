---
name: ready-check
description: Run before telling the user a change is ready, done, tested or mergeable, and before opening or marking a PR ready. Proves the effect, checks every surface, and gets an independent review.
---

# Ready check

Do every step. Report each one in the final reply; a step you skip is named with its reason.

## 1. Prove the effect

For each behaviour the task promises, show the proof that it happens, not a signal that something ran:

- an API change: the real request and response, then the database row it wrote (query the worktree's own database: `bun scripts/thread-env.ts status`);
- a revoke, delete or permission change: the follow-up call that is now refused;
- UI: a screenshot of the real flow after the click; for a change to SSR, hydration, translations or routing, also in a production build (`bun run build`, then start the app);
- CI: open the run and check the test job ran, not only that the checks are green.

## 2. Check every surface

Go through this list and write, for each, "changed", "not affected (why)" or "missing":

- server routes and their OpenAPI schema (no open `additionalProperties`);
- MCP tools for the routes the change adds or edits;
- dashboard pages and forms;
- storefront pages;
- translations: every user-facing text, `alt` and `aria-label`, in every locale;
- seed and migrations, run on a copy of real data (`bun scripts/thread-env.ts up --copy-dev`);
- a list, search or query: timed on that copy, not on test fixtures;
- a breaking API change: deploy order in the PR description.

Fix every "missing" inside the scope. Do not offer to fix it.

## 3. Independent review

Start the `reviewer` agent in the foreground. Give it the branch, the task or spec text, and the list of surfaces; give it none of your conclusions. It runs on Opus 5.5 at high effort; pass `model: "fable"` instead only for very hard architecture or review work: a multi-PR plan, cross-store isolation, auth, concurrency.

Fix every blocker it returns, re-run the affected checks, and run the reviewer again when a fix changed the design.

## 4. Report

```md
Ready check

- Effect: <proof per behaviour>
- Surfaces: <one line per surface>
- Review: <n> blockers found, <n> fixed; <should-fix left, with why>
- Not done: <anything skipped, with why>
```
