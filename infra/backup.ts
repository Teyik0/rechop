import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";

import { S3Client, SQL } from "bun";

const PREFIX = "postgres/";
const SHRUNK = 0.5;
const NIGHTLY_TRANSFER = 100_000_000;
const ROLES = ["rechop_app", "neondb_owner", "neon_superuser"];
const ONLY_NEON_CAN_RESTORE =
  /DEFAULT ACL .* cloud_admin$|COMMENT - EXTENSION/u;
const COPY = /^COPY (?<table>.+?) \(.*\) FROM stdin;$/u;
const NEWLINE = 10;
const END_OF_ROWS = Buffer.from("\\.");
const USAGE = `bun infra/backup.ts <copy|restore>

  copy                          DATABASE_URL (role that owns the tables) to S3_*, encrypted for BACKUP_RECIPIENT
  restore <file.age> <key>      a copy to RESTORE_URL, an empty database`;

type Rows = Map<string, number>;

const [command, ...args] = Bun.argv.slice(2);
if (command === "copy") {
  await copy();
} else if (command === "restore" && args[0] && args[1]) {
  await restore(args[0], args[1]);
} else {
  console.error(USAGE);
  process.exit(1);
}

async function copy() {
  const folder = await mkdtemp(`${tmpdir()}/rechop-backup-`);
  const sealed = Bun.file(`${folder}/sealed`);
  const url = required("DATABASE_URL");
  const database = new SQL(url, { max: 1 });
  try {
    const { expected, copied, bytes } = await database.begin(
      "isolation level repeatable read read only",
      async (tx) => {
        await tx`set local row_security = off`;
        const [snapshot] = await tx<
          { id: string }[]
        >`select pg_export_snapshot() as id`;
        return {
          expected: await rowsOf(tx),
          ...(await seal(url, snapshot?.id as string, sealed)),
        };
      },
    );
    refuseDifference(expected, copied);
    await upload(sealed);
    console.log(
      `${expected.size} tables copied with every row, ${sealed.size} bytes encrypted`,
    );
    if (bytes > NIGHTLY_TRANSFER) {
      throw new Error(
        `The copy is stored, but it reads ${bytes} bytes a night: Neon's free plan suspends the database after 5 GB a month`,
      );
    }
  } finally {
    await database.close();
    await rm(folder, { recursive: true });
  }
}

async function seal(url: string, snapshot: string, sealed: Bun.BunFile) {
  const dump = Bun.spawn(
    ["pg_dump", "--format=custom", `--snapshot=${snapshot}`, `--dbname=${url}`],
    { stderr: "inherit" },
  );
  const [toSeal, toCount] = dump.stdout.tee();
  const age = Bun.spawn(
    ["age", "--encrypt", "--recipient", required("BACKUP_RECIPIENT")],
    { stdin: toSeal, stdout: sealed, stderr: "inherit" },
  );
  const [counted] = await Promise.all([
    rowsIn(toCount),
    succeeded("pg_dump", dump),
    succeeded("age", age),
  ]);
  return counted;
}

async function upload(sealed: Bun.BunFile) {
  const bucket = new S3Client();
  const key = `${PREFIX}${new Date().toISOString().replaceAll(":", "-")}.dump.age`;
  await bucket.write(key, sealed);
  const { contents = [] } = await bucket.list({ prefix: PREFIX });
  const [stored, previous] = contents.toSorted((a, b) =>
    b.key.localeCompare(a.key),
  );
  if (stored?.key !== key || stored.size !== sealed.size) {
    throw new Error(
      `${key} is not in the bucket with its ${sealed.size} bytes`,
    );
  }
  if (previous?.size && sealed.size < previous.size * SHRUNK) {
    throw new Error(
      `${key} is stored, but it weighs ${sealed.size} bytes and the copy before it ${previous.size}`,
    );
  }
}

async function restore(file: string, key: string) {
  const url = required("RESTORE_URL");
  const target = new SQL(url, { max: 1 });
  const folder = await mkdtemp(`${tmpdir()}/rechop-restore-`);
  try {
    if ((await rowsOf(target)).size > 0) {
      throw new Error(
        "RESTORE_URL already holds tables: give an empty database",
      );
    }
    const age = Bun.spawn(["age", "--decrypt", "--identity", key, file], {
      stderr: "inherit",
    });
    const [archive] = await Promise.all([
      new Response(age.stdout).blob(),
      succeeded("age", age),
    ]);
    await createRoles(target);
    const list = `${folder}/list`;
    await Bun.write(list, await restorable(archive));
    await succeeded(
      "pg_restore",
      Bun.spawn(
        [
          "pg_restore",
          "--no-owner",
          "--single-transaction",
          `--use-list=${list}`,
          `--dbname=${url}`,
        ],
        { stdin: archive, stderr: "inherit" },
      ),
    );
    const { copied } = await rowsIn(archive);
    refuseDifference(copied, await rowsOf(target));
    for (const [table, count] of [...copied].toSorted()) {
      console.log(`${count}\t${table}`);
    }
    console.log(`${copied.size} tables restored with every row`);
  } finally {
    await target.close();
    await rm(folder, { recursive: true });
  }
}

async function restorable(archive: Blob) {
  const list = Bun.spawn(["pg_restore", "--list"], {
    stdin: archive,
    stderr: "inherit",
  });
  const [text] = await Promise.all([
    new Response(list.stdout).text(),
    succeeded("pg_restore", list),
  ]);
  return text
    .split("\n")
    .filter((line) => !ONLY_NEON_CAN_RESTORE.test(line.trimEnd()))
    .join("\n");
}

async function createRoles(target: SQL) {
  const existing = await target<
    { rolname: string }[]
  >`select rolname from pg_roles`;
  const missing = ROLES.filter(
    (role) => !existing.some(({ rolname }) => rolname === role),
  );
  for (const role of missing) {
    // biome-ignore lint/performance/noAwaitInLoops: one connection, one role after the other
    await target.unsafe(`create role ${role} nologin`);
  }
}

async function rowsOf(database: SQL): Promise<Rows> {
  const tables = await database<{ name: string }[]>`
    select format('%I.%I', nspname, relname) as name
    from pg_class join pg_namespace on pg_namespace.oid = relnamespace
    where relkind = 'r' and nspname !~ '^pg_' and nspname <> 'information_schema'
      and not exists (select from pg_depend where objid = pg_class.oid and deptype = 'e')`;
  if (tables.length === 0) {
    return new Map();
  }
  const counts = await database.unsafe<{ name: string; count: string }[]>(
    tables
      .map(
        ({ name }) =>
          `select '${name.replaceAll("'", "''")}' as name, count(*) as count from ${name}`,
      )
      .join(" union all "),
  );
  return new Map(counts.map(({ name, count }) => [name, Number(count)]));
}

async function rowsIn(archive: Blob | ReadableStream) {
  const sql = Bun.spawn(["pg_restore", "--data-only", "--file=-"], {
    stdin: archive,
    stderr: "inherit",
  });
  const [counted] = await Promise.all([
    countRows(sql.stdout),
    succeeded("pg_restore", sql),
  ]);
  return counted;
}

async function countRows(sql: ReadableStream<Uint8Array>) {
  const copied: Rows = new Map();
  let bytes = 0;
  let table: string | undefined;
  let rest = Buffer.alloc(0);
  for await (const chunk of sql) {
    const text = Buffer.concat([rest, chunk]);
    let start = 0;
    for (
      let end = text.indexOf(NEWLINE);
      end !== -1;
      end = text.indexOf(NEWLINE, start)
    ) {
      const line = text.subarray(start, end);
      start = end + 1;
      if (!table) {
        table = COPY.exec(line.toString())?.groups?.table;
        if (table) {
          copied.set(table, 0);
        }
      } else if (line.equals(END_OF_ROWS)) {
        table = undefined;
      } else {
        copied.set(table, (copied.get(table) ?? 0) + 1);
        bytes += line.length + 1;
      }
    }
    rest = text.subarray(start);
  }
  return { copied, bytes };
}

function refuseDifference(expected: Rows, found: Rows) {
  const tables = new Set([...expected.keys(), ...found.keys()]);
  const wrong = [...tables].filter(
    (table) => expected.get(table) !== found.get(table),
  );
  if (tables.size === 0 || wrong.length > 0) {
    throw new Error(
      `Not every row is there: ${wrong.join(", ") || "no table at all"}`,
    );
  }
}

async function succeeded(name: string, child: Bun.Subprocess) {
  const code = await child.exited;
  if (code !== 0) {
    throw new Error(`${name} failed with code ${code}`);
  }
}

function required(name: string) {
  const value = Bun.env[name];
  if (!value) {
    throw new Error(`${name} is missing`);
  }
  return value;
}
