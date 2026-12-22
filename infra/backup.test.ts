import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

import { $, SQL } from "bun";

const SOURCE = "backup_source";
const TARGET = "backup_target";
const OWNER = "neondb_owner";
const PASSWORD = "only-for-this-test";
const NAME = "Marchand de Lyon";
const SLOW = 60_000;

const server = new SQL(Bun.env.DATABASE_URL as string, { max: 1 });
const urlOf = (database: string, role?: string) => {
  const url = new URL(Bun.env.DATABASE_URL as string);
  url.pathname = database;
  if (role) {
    url.username = role;
    url.password = PASSWORD;
  }
  return url.href;
};

const stored = new Map<string, Uint8Array>();
const bucket = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (request.method === "PUT") {
      stored.set(pathname.replace("/backups/", ""), await request.bytes());
      return new Response("", { headers: { ETag: "stored" } });
    }
    const contents = [...stored]
      .filter(([key]) => key.startsWith(searchParams.get("prefix") ?? ""))
      .map(
        ([key, { length }]) =>
          `<Contents><Key>${key}</Key><Size>${length}</Size></Contents>`,
      );
    return new Response(
      `<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated><KeyCount>${contents.length}</KeyCount>${contents.join("")}</ListBucketResult>`,
      { headers: { "Content-Type": "application/xml" } },
    );
  },
});

let folder: string;
let recipient: string;

const backup = async (args: string[], env: Record<string, string> = {}) => {
  const run = Bun.spawn(["bun", `${import.meta.dir}/backup.ts`, ...args], {
    env: {
      ...Bun.env,
      TMPDIR: `${folder}/tmp`,
      DATABASE_URL: urlOf(SOURCE),
      BACKUP_RECIPIENT: recipient,
      S3_ACCESS_KEY_ID: "id",
      S3_SECRET_ACCESS_KEY: "secret",
      S3_BUCKET: "backups",
      S3_ENDPOINT: bucket.url.origin,
      ...env,
    },
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    run.exited,
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  return { code, output: `${stdout}${stderr}` };
};

const query = async (database: string, statement: string) => {
  const sql = new SQL(urlOf(database), { max: 1 });
  try {
    return await sql.unsafe(statement);
  } finally {
    await sql.close();
  }
};

const leftovers = async () => (await $`ls -A ${folder}/tmp`.text()).trim();

const ACCESS = `
  select 'policy' as kind, tablename as name, policyname || coalesce(qual, '') || coalesce(with_check, '') as rule from pg_policies
  union all select 'security', relname, relrowsecurity::text || coalesce((
    select string_agg(privilege_type, ',' order by privilege_type) from aclexplode(relacl)
    where grantee = 'rechop_app'::regrole), '')
    from pg_class where relkind in ('r', 'S') and relnamespace = 'public'::regnamespace
  union all select 'function', oid::regprocedure::text, md5(pg_get_functiondef(oid))
    || has_function_privilege('rechop_app', oid, 'execute')
    from pg_proc where pronamespace = 'public'::regnamespace and prolang <> (select oid from pg_language where lanname = 'c')
  union all select 'trigger', tgrelid::regclass || '.' || tgname, md5(pg_get_triggerdef(oid)) from pg_trigger where not tgisinternal
  union all select 'default', defaclrole::regrole::text, defaclacl::text from pg_default_acl
    where defaclrole <> 'cloud_admin'::regrole
  order by 1, 2, 3`;

beforeAll(async () => {
  folder = await mkdtemp(`${tmpdir()}/rechop-backup-test-`);
  await $`mkdir ${folder}/tmp`;
  await $`age-keygen -o ${folder}/key`.quiet();
  recipient = (await $`age-keygen -y ${folder}/key`.text()).trim();
  const [{ name } = { name: "" }] = await server<
    { name: string }[]
  >`select current_database() as name`;
  await server.unsafe(`drop database if exists ${SOURCE}`);
  await server.unsafe(`drop database if exists ${TARGET}`);
  await $`pg_dump --format=custom --file=${folder}/seed ${urlOf(name)}`;
  await $`pg_restore --list ${folder}/seed | grep -vE 'DEFAULT ACL|COMMENT - EXTENSION' > ${folder}/list`;
  await server.unsafe(`
    do $$ begin
      if to_regrole('cloud_admin') is null then create role cloud_admin nologin; end if;
      if to_regrole('neon_superuser') is null then create role neon_superuser nologin; end if;
      if to_regrole('${OWNER}') is null then create role ${OWNER}; end if;
    end $$;
    alter role ${OWNER} login createrole password '${PASSWORD}'`);
  await server.unsafe(`create database ${SOURCE} owner ${OWNER}`);
  await server.unsafe(`create database ${TARGET} owner ${OWNER}`);
  await $`pg_restore --no-owner --use-list=${folder}/list --dbname=${urlOf(SOURCE, OWNER)} ${folder}/seed`;
  await query(
    SOURCE,
    `alter default privileges for role cloud_admin in schema public grant all on tables to neon_superuser with grant option;
     alter default privileges for role ${OWNER} in schema public grant select, insert, update, delete on tables to rechop_app;
     grant usage on schema drizzle to rechop_app;
     grant select on all tables in schema drizzle to rechop_app;
     insert into organization (id, name, slug, "createdAt") values ('second', '${NAME}', 'second', now());
     insert into "Location" (id, "organizationId", name, "updatedAt")
       values (gen_random_uuid(), 'second', E'Entrepôt\\n\\\\.\\nCOPY public.x (a) FROM stdin;', now())`,
  );
}, SLOW);

afterAll(async () => {
  await bucket.stop(true);
  await server.unsafe(`drop database if exists ${SOURCE}`);
  await server.unsafe(`drop database if exists ${TARGET}`);
  await server.close();
  await rm(folder, { recursive: true });
});

describe("backup", () => {
  test(
    "restores every merchant's rows, rules and rights as a role that is not superuser",
    async () => {
      const copied = await backup(["copy"]);
      expect(copied).toMatchObject({ code: 0 });
      expect(await leftovers()).toBe("");
      const [[key, sealed] = ["", new Uint8Array()]] = stored;
      expect(key).toEndWith(".dump.age");
      expect(Buffer.from(sealed).includes(NAME)).toBe(false);
      expect(Buffer.from(sealed).includes("PGDMP")).toBe(false);

      const file = `${folder}/copy.age`;
      await Bun.write(file, Buffer.from(sealed));
      const RESTORE_URL = urlOf(TARGET, OWNER);
      const restored = await backup(["restore", file, `${folder}/key`], {
        RESTORE_URL,
      });
      expect(restored).toMatchObject({ code: 0 });
      expect(await leftovers()).toBe("");
      const merchants = `select "organizationId", count(*)::int from "Location" group by 1 order by 1`;
      const [locations, restoredLocations, access, restoredAccess] =
        await Promise.all([
          query(SOURCE, merchants),
          query(TARGET, merchants),
          query(SOURCE, ACCESS),
          query(TARGET, ACCESS),
        ]);
      expect(locations.length).toBeGreaterThan(1);
      expect(
        new Set(access.map(({ kind }: { kind: string }) => kind)).size,
      ).toBe(5);
      expect(restoredLocations).toEqual(locations);
      expect(restoredAccess).toEqual(access);

      const again = await backup(["restore", file, `${folder}/key`], {
        RESTORE_URL,
      });
      expect(again.code).toBe(1);
      expect(again.output).toContain("already holds tables");
    },
    SLOW,
  );

  test(
    "refuses to copy as the role row security binds",
    async () => {
      const before = stored.size;
      await server.unsafe(`alter role rechop_app login password '${PASSWORD}'`);
      const { code, output } = await backup(["copy"], {
        DATABASE_URL: urlOf(SOURCE, "rechop_app"),
      });
      expect(code).toBe(1);
      expect(output).toContain("row-level security");
      expect(output).not.toContain(PASSWORD);
      expect(stored.size).toBe(before);
      expect(await leftovers()).toBe("");
    },
    SLOW,
  );

  test(
    "fails when the copy is half the one before",
    async () => {
      stored.set("postgres/2000-01-01.dump.age", new Uint8Array(50_000_000));
      stored.forEach((_, key) => {
        if (key !== "postgres/2000-01-01.dump.age") {
          stored.delete(key);
        }
      });
      const { code, output } = await backup(["copy"]);
      expect(code).toBe(1);
      expect(output).toContain("is stored, but it weighs");
      expect(stored.size).toBe(2);
    },
    SLOW,
  );

  test(
    "fails when the bucket refuses the copy",
    async () => {
      const { code } = await backup(["copy"], {
        S3_ENDPOINT: "http://127.0.0.1:9",
      });
      expect(code).toBe(1);
      expect(await leftovers()).toBe("");
    },
    SLOW,
  );
});
