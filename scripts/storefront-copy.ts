import { cp, mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { $ } from "bun";

import { EXAMPLE_COPY } from "../apps/dashboard/src/lib/example-site";

const ROOT = join(import.meta.dir, "..");
const SDK = join(ROOT, "packages/sdk");
const SHIPPED = ["README.md", "LICENSE"];

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  options: { sdk: { type: "string", default: "npm" } },
});
const [destination] = positionals;
if (!(destination && ["npm", "branch"].includes(values.sdk))) {
  throw new Error(
    "Usage: bun scripts/storefront-copy.ts <empty folder> [--sdk=npm|branch]",
  );
}

await mkdir(destination, { recursive: true });
await $`git archive HEAD:apps/storefront | tar -x -C ${destination}`.cwd(ROOT);

const guide = await Bun.file(join(destination, "AGENTS.md")).text();
if (!guide.includes(`${EXAMPLE_COPY} `)) {
  throw new Error(
    `apps/storefront/AGENTS.md no longer gives "${EXAMPLE_COPY}", which the dashboard's AI instructions quote: change both (apps/dashboard/src/lib/example-site.ts)`,
  );
}

const example = await Bun.file(join(destination, "package.json")).json();
const named: string = example.dependencies["@rechop/sdk"];
const { version: branch } = await Bun.file(join(SDK, "package.json")).json();
const published = (await $`npm view ${`@rechop/sdk@${named}`} version`.text())
  .trim()
  .split("\n")
  .at(-1);
if (published !== named) {
  throw new Error(
    `The example names @rechop/sdk ${named}, which npm does not have: name a published version`,
  );
}
if (Bun.semver.order(named, branch) > 0) {
  throw new Error(
    `The example names @rechop/sdk ${named}, newer than packages/sdk (${branch})`,
  );
}
console.info(`The example names @rechop/sdk ${named}, published on npm`);

if (values.sdk === "npm") {
  await $`bun install --frozen-lockfile`.cwd(destination);
} else {
  await $`bun run build`.cwd(SDK);
  const {
    devDependencies: _built,
    scripts: _run,
    ...manifest
  } = await Bun.file(join(SDK, "package.json")).json();
  const stage = await mkdtemp(join(tmpdir(), "rechop-sdk-stage-"));
  await Promise.all([
    cp(join(SDK, "dist"), join(stage, "dist"), { recursive: true }),
    ...SHIPPED.map((file) => cp(join(SDK, file), join(stage, file))),
    Bun.write(
      join(stage, "package.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    ),
  ]);
  const packed = (
    await $`bun pm pack --destination ${tmpdir()} --quiet`.cwd(stage).text()
  )
    .trim()
    .split("\n")
    .at(-1);
  if (!packed?.endsWith(".tgz")) {
    throw new Error(`bun pm pack printed no archive: ${packed}`);
  }
  const tarball = packed.startsWith("/") ? packed : join(tmpdir(), packed);
  await $`bun install --frozen-lockfile`.cwd(destination);
  await $`bun add ${`@rechop/sdk@file:${tarball}`}`.cwd(destination);
  console.info(`The copy runs on the SDK of this branch (${branch})`);
}
