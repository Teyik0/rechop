import { describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";

const PUBLISHED = `${import.meta.dir}/../src/contract.gen.ts`;
const ADMIN = `${import.meta.dir}/../src/admin.gen.ts`;
const CHECK = `${import.meta.dir}/../contract/compatible.ts`;
const ACCOUNT_NAME = "data: { id: string; name: null | string; email: string;";
const PROFILE_NAME = "data: { id: string; name: string; locales:";

const checked = async (
  change: (contract: string) => string,
  { file = PUBLISHED, flags = [] }: { file?: string; flags?: string[] } = {},
) => {
  const published = await Bun.file(file).text();
  const changed = change(published);
  expect(changed).not.toBe(published);
  const next = `${await mkdtemp(`${tmpdir()}/rechop-compatible-`)}/next.ts`;
  await Bun.write(next, changed);
  const run = Bun.spawn(["bun", CHECK, file, next, ...flags], {
    stderr: "pipe",
    stdout: "pipe",
  });
  const [code, out, refused] = await Promise.all([
    run.exited,
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  return { code, out, refused };
};

const without = (route: string) => (contract: string) => {
  const from = contract.indexOf(`  ${route}: {\n`);
  const to = contract.indexOf("\n  };\n", from) + "\n  };\n".length;
  return from < 0 ? contract : contract.slice(0, from) + contract.slice(to);
};

describe("the compatibility check of the contract", () => {
  test("warns of a break on an account route, a preview, without failing", async () => {
    const lost = await checked((contract) =>
      contract.replace(ACCOUNT_NAME, "data: { id: string; email: string;"),
    );
    expect(lost.out).toContain(
      "::warning title=A preview route of @rechop/sdk broke::account.data.name: a field sites read is gone",
    );
    expect(lost.code).toBe(0);

    const gone = await checked(without("addressRead"));
    expect(gone.out).toContain(
      "::warning title=A preview route of @rechop/sdk broke::addressRead: the route is gone",
    );
    expect(gone.code).toBe(0);
  }, 60_000);

  test("fails on the same break on any other route, with or without a preview one beside it", async () => {
    const lost = await checked((contract) =>
      contract.replace(PROFILE_NAME, "data: { id: string; locales:"),
    );
    expect(lost.refused).toContain(
      "profile.data.name: a field sites read is gone",
    );
    expect(lost.out).not.toContain("::warning");
    expect(lost.code).toBe(1);

    const both = await checked((contract) =>
      without("legal")(
        contract.replace(ACCOUNT_NAME, "data: { id: string; email: string;"),
      ),
    );
    expect(both.out).toContain("account.data.name: a field sites read is gone");
    expect(both.refused).toContain("legal: the route is gone");
    expect(both.refused).not.toContain("account.data.name");
    expect(both.code).toBe(1);
  }, 60_000);

  test("warns only, for every admin route, while no back-office uses them", async () => {
    const admin = { file: ADMIN, flags: ["--preview"] };
    const gone = await checked(without("productCreate"), admin);
    expect(gone.out).toContain(
      "::warning title=A preview route of @rechop/sdk broke::productCreate: the route is gone",
    );
    expect(gone.code).toBe(0);
  }, 60_000);
});
