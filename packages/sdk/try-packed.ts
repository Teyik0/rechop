import { cp, mkdir, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";

import { $ } from "bun";

const ROOT = import.meta.dir;
const FIXTURE = `${ROOT}/consumer`;
const SHIPPED = ["README.md", "LICENSE"];
const ADMIN_ON_NODE = `
  import { rechopSignIn } from "@rechop/sdk/admin";
  const site = { clientId: "id", clientSecret: "secret", redirectUri: "https://shop.example/admin/callback", scopes: ["catalog:read"] };
  const { url } = await rechopSignIn(site).start();
  if (!url.startsWith("https://dashboard.rechop.app/api/auth/oauth2/authorize?")) throw new Error(url);
`;
const INTERNAL =
  /"(?:elysia|@elysia\/[\w-]+|typebox|@rechop\/(?!sdk")[\w-]+)"/u;

await $`bun build.ts`.cwd(ROOT);
const {
  devDependencies: _built,
  scripts: _run,
  ...published
} = await Bun.file(`${ROOT}/package.json`).json();
const stage = await mkdtemp(`${tmpdir()}/rechop-sdk-stage-`);
await Promise.all([
  cp(`${ROOT}/dist`, `${stage}/dist`, { recursive: true }),
  ...SHIPPED.map((file) => cp(`${ROOT}/${file}`, `${stage}/${file}`)),
  Bun.write(`${stage}/package.json`, `${JSON.stringify(published, null, 2)}\n`),
]);

const app = Bun.env.CONSUMER_DIR ?? (await mkdtemp(`${tmpdir()}/rechop-sdk-`));
await mkdir(app, { recursive: true });
const packed = await $`bun pm pack --destination ${app} --quiet`
  .cwd(stage)
  .text();
const tarball = packed.trim().split("\n").at(-1) ?? "";
if (!tarball.endsWith(".tgz")) {
  throw new Error(`bun pm pack printed no archive: ${packed}`);
}

await cp(FIXTURE, app, {
  recursive: true,
  filter: (path) => !path.includes("node_modules"),
});
const manifest = await Bun.file(`${app}/package.json`).json();
manifest.dependencies["@rechop/sdk"] =
  `file:${tarball.startsWith("/") ? tarball : `${app}/${tarball}`}`;
await Bun.write(`${app}/package.json`, JSON.stringify(manifest, null, 2));
await $`bun install --no-save`.cwd(app).quiet();

const shippedManifest = await Bun.file(
  `${app}/node_modules/@rechop/sdk/package.json`,
).text();
const installed = [
  ...(await readdir(`${app}/node_modules`)),
  ...(await readdir(`${app}/node_modules/@rechop`)).map(
    (name) => `@rechop/${name}`,
  ),
];
const problems = [
  ...Object.keys(JSON.parse(shippedManifest).dependencies ?? {}).map(
    (name) => `@rechop/sdk depends on ${name}`,
  ),
  ...SHIPPED.filter(
    (file) => !Bun.file(`${app}/node_modules/@rechop/sdk/${file}`).size,
  ).map((file) => `${file} is not in the package`),
  ...(INTERNAL.test(shippedManifest)
    ? [
        `the published package.json names ${INTERNAL.exec(shippedManifest)?.[0]}`,
      ]
    : []),
  ...installed
    .filter((name) => INTERNAL.test(`"${name}"`))
    .map((name) => `${name} was installed with the SDK`),
];
if (problems.length) {
  throw new Error(problems.join("\n"));
}

await $`bunx tsc -p .`.cwd(app);
await $`bunx tsc -p tsconfig.nodenext.json`.cwd(app);
await $`bunx tsc -p tsconfig.admin.json`.cwd(app);
await $`node --input-type=module --eval ${ADMIN_ON_NODE}`.cwd(app);
console.log(`The packed SDK installs and compiles alone in ${app}`);
