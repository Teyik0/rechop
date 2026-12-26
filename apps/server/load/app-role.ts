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

const appUrl = new URL(ownerUrl);
appUrl.username = APP_ROLE;
appUrl.password = password;

const owner = new SQL(ownerUrl);
const app = new SQL(appUrl.href);
const countProducts = async (tx: SQL) => {
  const [row] = await tx<
    { count: number }[]
  >`select count(*)::int from "Product"`;
  return row?.count ?? 0;
};

try {
  await owner.unsafe(`alter role ${APP_ROLE} login password '${password}'`);
  const [role] = await app<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
    select rolsuper, rolbypassrls from pg_roles where rolname = current_user`;
  if (role?.rolsuper !== false || role.rolbypassrls !== false) {
    throw new Error(
      `${APP_ROLE} must be neither superuser nor bypass row security`,
    );
  }
  const hidden = await countProducts(app);
  if (hidden !== 0) {
    throw new Error(
      `${APP_ROLE} reads ${hidden} products outside a merchant transaction`,
    );
  }
  const { products, visible } = await owner.begin(
    "isolation level repeatable read",
    async (ownerTx) => {
      const [shared] = await ownerTx<
        { snapshot: string }[]
      >`select pg_export_snapshot() as snapshot`;
      const tenants = await ownerTx<
        { id: string }[]
      >`select id from organization`;
      const counts = await Promise.all(
        tenants.map(({ id }) =>
          app.begin("isolation level repeatable read", async (tx) => {
            await tx.unsafe(`set transaction snapshot '${shared?.snapshot}'`);
            await tx`select set_config('app.organization_id', ${id}, true)`;
            return await countProducts(tx);
          }),
        ),
      );
      return {
        products: await countProducts(ownerTx),
        visible: counts.reduce((sum, count) => sum + count, 0),
      };
    },
  );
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
  await Promise.all([owner.close(), app.close()]);
}
