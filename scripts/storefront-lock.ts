import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { $ } from "bun";

const example = join(import.meta.dir, "../apps/storefront");
const copy = await mkdtemp(join(tmpdir(), "rechop-storefront-"));

try {
  const files = (
    await $`git ls-files --cached --others --exclude-standard`
      .cwd(example)
      .text()
  )
    .split("\n")
    .filter((file) => file && file !== "bun.lock");
  await Promise.all(
    files.map(async (file) => {
      await $`mkdir -p ${dirname(join(copy, file))}`.quiet();
      await cp(join(example, file), join(copy, file));
    }),
  );
  await $`bun install`.cwd(copy);
  await cp(join(copy, "bun.lock"), join(example, "bun.lock"));
  console.info(
    "apps/storefront/bun.lock now holds what npm gives a copy of the example",
  );
} finally {
  await rm(copy, { force: true, recursive: true });
}
