import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";

import { SQL } from "bun";

const APP_ROLE = "rechop_app";
const PASSWORD = /^[A-Za-z0-9_-]{32,}$/u;

const ownerUrl = Bun.env.DATABASE_URL;
const password = Bun.env.APP_DATABASE_PASSWORD;
if (!(ownerUrl && password)) {
  throw new Error(
    "Usage: DATABASE_URL=<owner url> APP_DATABASE_PASSWORD=<password> bun load/app-role.ts",
  );
}
if (!PASSWORD.test(password)) {
  throw new Error(
    "APP_DATABASE_PASSWORD must hold at least 32 letters, digits, - or _ (openssl rand -hex 24)",
  );
}

const scramVerifier = (secret: string) => {
  const salt = randomBytes(16);
  const iterations = 4096;
  const salted = pbkdf2Sync(secret, salt, iterations, 32, "sha256");
  const key = (name: string) =>
    createHmac("sha256", salted).update(name).digest();
  const stored = createHash("sha256").update(key("Client Key")).digest();
  const server = key("Server Key");
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${stored.toString("base64")}:${server.toString("base64")}`;
};

const owner = new SQL(ownerUrl);
let products: number;
try {
  await owner.unsafe(
    `alter role ${APP_ROLE} login password '${scramVerifier(password)}'`,
  );
  const [row] = await owner<
    { count: number }[]
  >`select count(*)::int from "Product"`;
  products = row?.count ?? 0;
} finally {
  await owner.close();
}

const appUrl = new URL(ownerUrl);
appUrl.username = APP_ROLE;
appUrl.password = password;
const app = new SQL(appUrl.href);
try {
  const [role] = await app<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
    select rolsuper, rolbypassrls from pg_roles where rolname = current_user`;
  if (role?.rolsuper !== false || role.rolbypassrls !== false) {
    throw new Error(
      `${APP_ROLE} must be neither superuser nor bypass row security`,
    );
  }
  const [hidden] = await app<
    { count: number }[]
  >`select count(*)::int from "Product"`;
  if (hidden?.count !== 0) {
    throw new Error(
      `${APP_ROLE} reads ${hidden?.count} products outside a merchant transaction`,
    );
  }
  const tenants = await app<{ id: string }[]>`select id from organization`;
  const counts = await Promise.all(
    tenants.map(({ id }) =>
      app.begin(async (tx) => {
        await tx`select set_config('app.organization_id', ${id}, true)`;
        const [row] = await tx<
          { count: number }[]
        >`select count(*)::int from "Product"`;
        return row?.count ?? 0;
      }),
    ),
  );
  const visible = counts.reduce((sum, count) => sum + count, 0);
  if (visible !== products) {
    throw new Error(
      `${APP_ROLE} reads ${visible} of ${products} products inside their merchants`,
    );
  }
  console.error(
    `✓ ${APP_ROLE}: not superuser, no bypassrls, 0 products outside a merchant, ${visible}/${products} inside`,
  );
  console.log(appUrl.href);
} finally {
  await app.close();
}
