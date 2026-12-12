import { existsSync } from "node:fs";
import { dirname } from "node:path";

import { $ } from "bun";

interface Worktree {
  branch: string | null;
  path: string;
}

type Verdict = "merged" | "open" | "dirty" | "current" | "missing";

const apply = Bun.argv.includes("--apply");
const mainCheckout = dirname(
  (
    await $`git rev-parse --path-format=absolute --git-common-dir`.text()
  ).trim(),
);
const here = (await $`git rev-parse --show-toplevel`.text()).trim();

const mergedHeads = await mergedPullRequestHeads();
const worktrees = (await listWorktrees()).filter(
  ({ path }) => path !== mainCheckout,
);
const mainBranch = (
  await $`git -C ${mainCheckout} branch --show-current`.text()
).trim();
const branchesInWorktrees = new Set(worktrees.map(({ branch }) => branch));
const branches = (
  await $`git -C ${mainCheckout} for-each-ref refs/heads --format=${"%(refname:short)"}`.text()
)
  .split("\n")
  .filter(
    (branch) =>
      branch &&
      branch !== "main" &&
      branch !== mainBranch &&
      !branchesInWorktrees.has(branch),
  );

const worktreeRows = await Promise.all(
  worktrees.map(async (worktree) => ({
    ...worktree,
    verdict: await worktreeVerdict(worktree),
  })),
);
const branchRows = await Promise.all(
  branches.map(async (branch) => ({
    branch,
    verdict: (await isMerged(branch)) ? "merged" : "open",
  })),
);

for (const { branch, path, verdict } of worktreeRows) {
  console.log(`${verdict.padEnd(8)} ${branch ?? "(detached)"}  ${path}`);
}
for (const { branch, verdict } of branchRows) {
  console.log(`${verdict.padEnd(8)} ${branch}  (no worktree)`);
}

if (!apply) {
  console.log(
    "\nDry run. `bun scripts/worktree-clean.ts --apply` removes the merged and missing rows.",
  );
  process.exit(0);
}

await $`git -C ${mainCheckout} worktree prune`;
for (const { branch, path, verdict } of worktreeRows) {
  if (verdict !== "merged") {
    continue;
  }
  // biome-ignore lint/performance/noAwaitInLoops: git holds a repository lock, so removals run one at a time
  await stopThreadEnv(path);
  await $`git -C ${mainCheckout} worktree remove ${path}`;
  if (branch) {
    await $`git -C ${mainCheckout} branch -D ${branch}`;
  }
}
for (const { branch, verdict } of branchRows) {
  if (verdict === "merged") {
    // biome-ignore lint/performance/noAwaitInLoops: git holds a repository lock, so deletions run one at a time
    await $`git -C ${mainCheckout} branch -D ${branch}`;
  }
}

async function worktreeVerdict({ branch, path }: Worktree): Promise<Verdict> {
  if (!existsSync(path)) {
    return "missing";
  }
  if (path === here) {
    return "current";
  }
  const changes = await $`git -C ${path} status --porcelain`.text();
  if (changes.trim()) {
    return "dirty";
  }
  return branch && (await isMerged(branch)) ? "merged" : "open";
}

async function isMerged(branch: string) {
  const mergedHead = mergedHeads.get(branch);
  if (!mergedHead) {
    return false;
  }
  const { exitCode } =
    await $`git -C ${mainCheckout} merge-base --is-ancestor ${branch} ${mergedHead}`
      .nothrow()
      .quiet();
  return exitCode === 0;
}

async function mergedPullRequestHeads() {
  const pulls: { headRefName: string; headRefOid: string }[] =
    await $`gh pr list --state merged --limit 500 --json headRefName,headRefOid`
      .cwd(mainCheckout)
      .json();
  return new Map(pulls.map((pull) => [pull.headRefName, pull.headRefOid]));
}

async function listWorktrees() {
  const porcelain =
    await $`git -C ${mainCheckout} worktree list --porcelain`.text();
  return porcelain
    .split("\n\n")
    .filter(Boolean)
    .map((block): Worktree => {
      const lines = block.split("\n");
      const path = lines.find((line) => line.startsWith("worktree "))?.slice(9);
      const ref = lines.find((line) => line.startsWith("branch "))?.slice(7);
      return {
        path: path ?? "",
        branch: ref ? ref.replace("refs/heads/", "") : null,
      };
    });
}

async function stopThreadEnv(path: string) {
  const dataDir = `${path}/.thread-env/pg`;
  if (existsSync(dataDir)) {
    await $`bun ${import.meta.dir}/thread-env.ts down`.cwd(path).nothrow();
  }
}
