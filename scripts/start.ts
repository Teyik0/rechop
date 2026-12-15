import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");

for (const file of [
  "apps/server/.env",
  "apps/dashboard/.env",
  "apps/storefront/.env",
]) {
  const path = resolve(root, file);
  if (existsSync(path)) {
    process.loadEnvFile(path);
  }
}

const gatewayDir = resolve(root, ".gateway");

process.env.DASHBOARD_HOST ??= "app.localhost";
process.env.STOREFRONT_HOST ??= "shop.localhost";
process.env.SOCKET_PATH ??= resolve(gatewayDir, "gateway.sock");
process.env.API_SOCKET ??= resolve(gatewayDir, "api.sock");
process.env.API_URL ??= "http://localhost:3001";
process.env.BEHIND_EDGE ??= "1";

await import("../infra/gateway");
