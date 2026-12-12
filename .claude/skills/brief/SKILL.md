---
name: brief
description: Write the brief for a subagent or child thread before delegating work in this repo. The brief is all the child knows, so it carries the reading list, scope, rules and the definition of done.
---

# Brief

The child knows nothing of this conversation. Write the brief in the template below, 400 to 1000 words, and send it as the whole prompt.

```md
You work in <worktree path> on branch <branch>, created from origin/main. Stay inside it. <Commit and push rules: "commit, do not push" / "open the PR" / "no commit".>

## Goal

<What the user wants, and why, in their terms. The phase of the spec this is, with its link.>

## Read first

- AGENTS.md
- <spec artifact or issue>
- <the files and existing code to copy the style of, with paths>

## Scope

- <each change, by file or module>

## Out of scope

- <what the child must not touch, and later phases>

## Decisions already made

- <validated choices the child must not reopen, e.g. "PATCH with operations(), not PUT">

## Rules to repeat

- <the AGENTS.md and memory rules this task is most likely to break: no Eden wrappers, tests through treaty, no Furin workaround, derived data writers, no new comments, never --no-verify>

## Done when

- <observable proofs: request and response, row, screenshot, test files that pass>
- the `ready-check` skill passes, with the `reviewer` agent run

## Report

- what changed, per file
- the proof for each "Done when" line
- every deviation from this brief, and every question you had to settle yourself
```

## Choosing the child

- Opus 5.5 at high effort by default.
- Fable 5.2 instead, only for very hard architecture or review work: a multi-PR plan, cross-store isolation, auth, concurrency.
- One child per independent phase. Two children never share a worktree or a database: each runs `bun scripts/thread-env.ts up` in its own worktree.
