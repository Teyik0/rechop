import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sql";
import { migrate } from "drizzle-orm/bun-sql/migrator";

import { relations } from "../../drizzle/relations";
import { organizationTable } from "../../drizzle/schema";

export interface TestDatabase {
  databaseName: string;
  db: ReturnType<typeof drizzle<typeof relations>>;
  destroy: () => Promise<void>;
  shopOrganizationId: string;
}

/** Runs a statement outside the test database, on a connection of its own. */
async function runAdmin(adminUrl: string, statement: string) {
  const admin = drizzle({ connection: adminUrl });
  try {
    await admin.execute(sql.raw(statement));
  } finally {
    await admin.$client.close();
  }
}

export const APP_ROLE = "spice_world_app";
const APP_PASSWORD = "spice-world-tests";

async function loginAppRole(adminUrl: string) {
  const admin = drizzle({ connection: adminUrl });
  try {
    await admin.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${APP_ROLE}))`,
      );
      await tx.execute(
        sql.raw(
          `do $$ begin create role ${APP_ROLE} login password '${APP_PASSWORD}'; exception when duplicate_object then alter role ${APP_ROLE} login password '${APP_PASSWORD}'; end $$`,
        ),
      );
    });
  } finally {
    await admin.$client.close();
  }
}

const TEST_FILE_SUFFIX = /\.test\.ts$/u;
const NON_ALPHANUMERIC = /[^a-zA-Z0-9]/gu;

/**
 * Creates an isolated EMPTY database for a test file
 * Each test file gets its own PostgreSQL database to prevent conflicts
 * when running tests concurrently
 *
 * The database is created empty and the schema is applied using the drizzle migrations.
 * This avoids copying data from the main database (which could have 100k+ products).
 *
 * IMPORTANT: This function modifies process.env.DATABASE_URL to point to the test database.
 * Make sure to call cleanup() in afterAll() to restore the original DATABASE_URL.
 * The cleanup drops the created database — always call it, otherwise test databases accumulate.
 */
export async function createTestDatabase(
  testFileName: string,
): Promise<TestDatabase> {
  if (Bun.env.NODE_ENV === "production") {
    throw new Error("You can't create test databases in production");
  }

  const BASE_DB_URL = Bun.env.DATABASE_URL;
  if (!BASE_DB_URL) {
    throw new Error("DATABASE_URL environment variable is not defined");
  }

  const adminUrl = new URL(BASE_DB_URL);
  adminUrl.pathname = "/postgres";

  // Generate unique database name from test file name + UUID
  // Input: testFileName = "product.test.ts"
  // Output: databaseName = "test_product_<uuid>"
  const sanitizedFileName = testFileName
    .replace(TEST_FILE_SUFFIX, "")
    .replace(NON_ALPHANUMERIC, "_")
    .toLowerCase();
  const [uniqueId] = randomUUID().split("-"); // First part of UUID for brevity
  const databaseName = `test_${sanitizedFileName}_${uniqueId}`;

  // Parse the connection string to extract connection details
  const url = new URL(BASE_DB_URL.replace("postgres://", "http://"));

  // Create an EMPTY database (no template = uses template0 which is empty)
  await runAdmin(adminUrl.toString(), `CREATE DATABASE "${databaseName}"`);
  await loginAppRole(adminUrl.toString());

  // Create connection string for the new test database
  const testConnectionString = `postgres://${url.username}:${url.password}@${url.host}/${databaseName}?sslmode=disable`;

  Bun.env.DATABASE_URL = `postgres://${APP_ROLE}:${APP_PASSWORD}@${url.host}/${databaseName}?sslmode=disable`;
  const migrator = drizzle({ connection: testConnectionString, relations });
  let testDrizzle = migrator;

  // Cleanup function to drop the database and restore original DATABASE_URL
  const destroy = async () => {
    await testDrizzle.$client.close();
    Bun.env.DATABASE_URL = BASE_DB_URL;
    // WITH (FORCE): terminate any leaked connections before dropping (PG >= 13),
    // otherwise concurrent tests can leave a connection open and the drop fails with 55006.
    await runAdmin(
      adminUrl.toString(),
      `DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`,
    );
  };

  let shopOrganizationId: string;
  try {
    await migrate(migrator, {
      migrationsFolder: `${import.meta.dir}/../../drizzle`,
    });
    const [shop] = await migrator
      .select({ id: organizationTable.id })
      .from(organizationTable)
      .where(eq(organizationTable.slug, "spice-world"));
    if (!shop) {
      throw new Error("The migrations create the Spice World organization");
    }
    shopOrganizationId = shop.id;
    await migrator.execute(
      sql.raw(
        `ALTER ROLE "${url.username}" IN DATABASE "${databaseName}" SET app.organization_id = '${shopOrganizationId}'`,
      ),
    );
    await migrator.$client.close();
    testDrizzle = drizzle({ connection: testConnectionString, relations });
  } catch (error) {
    await destroy();
    throw error;
  }

  return { db: testDrizzle, databaseName, destroy, shopOrganizationId };
}
