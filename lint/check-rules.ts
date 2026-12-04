import { $, Glob } from "bun";

const root = `${import.meta.dir}/..`;
const SERVER = "apps/server";
const SOURCE = /\.(?:ts|tsx)$/u;
const GENERATED = /(?:^|\/)sst-env\.d\.ts$/u;
const DIRECTIVE = /biome-ignore|@ts-expect-error|^\s*\/\/\/ <reference/u;
const STRINGS = /(?<quote>["'`])(?:\\.|(?!\k<quote>).)*\k<quote>/gu;
const COMMENT = /^\s*(?:\/\/|\/\*|\*\/|\*(?:\s|$)|\{\/\*)|\s\/\/|\/\*/u;
const HUNK = /\+(?<line>\d+)/u;
const STATEMENT = /[^;]+;/gu;
const EXECUTE = /\.execute\(/u;
const SQL_TAG = /\bsql(?:<[^`]*?>)?`/gu;
const QUOTED_COLUMN = /(?<!::)"[A-Za-z_]\w*"/u;
const DERIVED_COLUMN = /(?<key>\w+): \w+\("c_/gu;
const LISTING_WRITE = /\.(?:insert|update|delete)\(productListingTable\)/u;
const RESERVED_WRITE = /\.update\(inventoryTable\)[^;]*\breserved\s*:/u;

interface Writer {
  owner: string;
  what: string;
  write: RegExp;
}

const read = (path: string) => Bun.file(`${root}/${path}`).text();

async function baseRef() {
  if (Bun.env.RULES_BASE) {
    return Bun.env.RULES_BASE;
  }
  const bases = await Promise.all(
    ["origin/main", "main"].map((branch) =>
      $`git merge-base HEAD ${branch}`.cwd(root).nothrow().quiet(),
    ),
  );
  return (
    bases
      .find(({ exitCode }) => exitCode === 0)
      ?.text()
      .trim() ?? "HEAD"
  );
}

function linesOfDiff(diff: string) {
  const lines: { line: number; path: string; text: string }[] = [];
  let path = "";
  let line = 0;
  for (const row of diff.split("\n")) {
    if (row.startsWith("+++ ")) {
      path = row.slice(6);
    } else if (row.startsWith("@@")) {
      line = Number(HUNK.exec(row)?.groups?.line ?? 0);
    } else if (row.startsWith("+")) {
      lines.push({ path, line, text: row.slice(1) });
      line += 1;
    }
  }
  return lines;
}

async function addedLines() {
  const base = await baseRef();
  const diff =
    await $`git diff --unified=0 --no-color ${base} -- '*.ts' '*.tsx'`
      .cwd(root)
      .text();
  const untracked = (
    await $`git ls-files --others --exclude-standard -- '*.ts' '*.tsx'`
      .cwd(root)
      .text()
  )
    .split("\n")
    .filter(Boolean);
  const created = await Promise.all(
    untracked.map(async (path) =>
      (await read(path))
        .split("\n")
        .map((text, index) => ({ path, line: index + 1, text })),
    ),
  );
  return [...linesOfDiff(diff), ...created.flat()].filter(
    ({ path }) => SOURCE.test(path) && !GENERATED.test(path),
  );
}

async function newComments() {
  return (await addedLines())
    .filter(
      ({ text }) =>
        !DIRECTIVE.test(text) && COMMENT.test(text.replace(STRINGS, '""')),
    )
    .map(
      ({ path, line }) =>
        `${path}:${line} comment: name things so the code explains itself`,
    );
}

function interpolationEnd(source: string, from: number) {
  let depth = 1;
  let at = from;
  while (depth > 0 && at < source.length) {
    if (source[at] === "{") {
      depth += 1;
    }
    if (source[at] === "}") {
      depth -= 1;
    }
    at += 1;
  }
  return at;
}

function sqlLiterals(source: string) {
  return [...source.matchAll(SQL_TAG)].map((tag) => {
    let text = "";
    let at = (tag.index ?? 0) + tag[0].length;
    while (at < source.length && source[at] !== "`") {
      if (source.startsWith("${", at)) {
        at = interpolationEnd(source, at + 2);
      } else {
        text += source[at];
        at += 1;
      }
    }
    return text;
  });
}

function insideOwner(source: string, owner: string, at: number) {
  const start = Math.max(
    source.indexOf(`\nasync function ${owner}(`),
    source.indexOf(`\nexport async function ${owner}(`),
  );
  return start >= 0 && at > start && at < source.indexOf("\n}\n", start);
}

function statementProblems(
  path: string,
  source: string,
  writers: Writer[],
  statement: RegExpExecArray,
) {
  const problems = EXECUTE.test(statement[0])
    ? [`${path}: db.execute: write the query with the drizzle builder`]
    : [];
  for (const { owner, what, write } of writers) {
    if (
      write.test(statement[0]) &&
      !insideOwner(source, owner, statement.index)
    ) {
      problems.push(`${path}: ${what} is derived: only ${owner} writes it`);
    }
  }
  return problems;
}

function sourceProblems(path: string, source: string, writers: Writer[]) {
  const quoted = sqlLiterals(source)
    .filter((literal) => QUOTED_COLUMN.test(literal))
    .map(
      (literal) =>
        `${path}: sql\`${literal.trim().slice(0, 60)}\`: reference columns as \${table.column}`,
    );
  return [
    ...[...source.matchAll(STATEMENT)].flatMap((statement) =>
      statementProblems(path, source, writers, statement),
    ),
    ...quoted,
  ];
}

async function derivedWrites() {
  const schema = await read(`${SERVER}/drizzle/schema.ts`);
  const derived = [...schema.matchAll(DERIVED_COLUMN)].map(
    ({ groups }) => groups?.key,
  );
  const writers: Writer[] = [
    { owner: "refreshListing", what: "ProductListing", write: LISTING_WRITE },
    {
      owner: "refreshPerUnit",
      what: "c_ columns",
      write: new RegExp(
        `\\.(?:insert|update)\\(inventoryTable\\)[^;]*\\b(?:${derived.join("|")})\\b\\s*[:,}]`,
        "u",
      ),
    },
    { owner: "moveStock", what: "Inventory.reserved", write: RESERVED_WRITE },
  ];
  const paths = await Array.fromAsync(
    new Glob(`${SERVER}/src/**/*.{ts,tsx}`).scan(root),
  );
  const sources = await Promise.all(paths.map(read));
  return paths.flatMap((path, index) =>
    sourceProblems(path, sources[index] ?? "", writers),
  );
}

const problems = (await Promise.all([newComments(), derivedWrites()])).flat();
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
