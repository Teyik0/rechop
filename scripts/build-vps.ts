import { resolve } from "node:path";

import { $ } from "bun";

const root = resolve(import.meta.dir, "..");

await $`rm -rf ${root}/dist/vps ${root}/apps/server/dist/app.js ${root}/apps/dashboard/.furin/build/bun ${root}/apps/storefront/.furin/build/bun`.quiet();

await $`bun run build:app`.cwd(`${root}/apps/server`);
await $`bun run build:app`.cwd(`${root}/apps/dashboard`);
await $`bun run build:app`.cwd(`${root}/apps/storefront`);

await $`mkdir -p ${root}/dist/vps/apps/server/dist ${root}/dist/vps/apps/dashboard/.furin/build ${root}/dist/vps/apps/storefront/.furin/build ${root}/dist/vps/infra`;
await $`cp ${root}/apps/server/dist/app.js ${root}/dist/vps/apps/server/dist/app.js`;
await $`cp -R ${root}/apps/dashboard/.furin/build/bun ${root}/dist/vps/apps/dashboard/.furin/build/bun`;
await $`cp -R ${root}/apps/storefront/.furin/build/bun ${root}/dist/vps/apps/storefront/.furin/build/bun`;
await $`bun build infra/gateway.ts --target bun --outfile ${root}/dist/vps/infra/gateway.js`.cwd(
  root,
);

console.info("Built VPS bundle in dist/vps");
